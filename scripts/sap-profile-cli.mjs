#!/usr/bin/env node
/**
 * sc4sap Profile CLI — backend for the sap-option skill's multi-profile flows.
 *
 * All side effects (profile file writes, keychain updates, active-profile
 * pointer changes) live here so the skill markdown can stay declarative.
 *
 * Contracts:
 *   - JSON in / JSON out on stdin and stdout. Errors go to stderr and exit != 0.
 *   - Passwords are never accepted on the command line. Preferred: stdin
 *     payload field `passwordPrompt: true` — the CLI opens a masked dialog
 *     window (scripts/lib/password-prompt.mjs) so the secret never enters the
 *     chat. Legacy: stdin payload field `password`.
 *   - Password store (lib/password-store.mjs): Windows Credential Manager on
 *     Windows, macOS Keychain on macOS — never plaintext there; a failed store
 *     write exits 5 with nothing written. Other platforms fall back to
 *     plaintext in sap.env with a warning. Success JSON reports `passwordStore`.
 *   - Exit codes: 0 ok, 1 usage, 2 validation, 3 not-found, 4 conflict,
 *     5 keychain, 9 unknown.
 *
 * Commands (subcommand is the first arg):
 *   list              — list all profiles with active marker
 *   show <alias>      — dump one profile (password never included)
 *   switch <alias>    — write active-profile.txt in cwd
 *   add               — read JSON from stdin: {alias, tier, host, client,
 *                       username, password, description?, language?,
 *                       systemType?, version?, abapRelease?, industry?,
 *                       activeModules?, copyFrom?, passwordPrompt?,
 *                       usernamePrompt?, connection?, country?}
 *                       usernamePrompt=true (no username / password sent):
 *                       one window asks the SAP user, then the password;
 *                       the success JSON reports `username`
 *                       → create profile dir. connection=offline: no host,
 *                       client, user or password (no SAP connection; the
 *                       MCP bridge stays down — common/offline-mode.md)
 *   set-connection <online|offline> [<alias>]
 *                     — flip SAP_CONNECTION in sap.env + config.json;
 *                       online needs SAP_URL in the profile env
 *   set-password <alias> [--ask-user] — open the masked dialog, store the new
 *                       password in the OS keychain, point SAP_PASSWORD at it;
 *                       --ask-user asks the SAP user in the same window first
 *                       and writes SAP_USERNAME too
 *   set-blocklist <strict|standard|minimal|custom|off> [<alias>]
 *                     — set `blocklistProfile` (L3 PreToolUse hook) in the
 *                       active (or given) profile's config.json; `off`
 *                       disables the hook's table check (NOT recommended)
 *   remove <alias>    — archive to .trash (user must confirm alias in skill)
 *   purge [--all]     — permanently delete .trash entries > 7 days old
 *   migrate           — read JSON from stdin: {alias, tier} → convert
 *                       <cwd>/.sc4sap/sap.env into
 *                       $SC4SAP_HOME_DIR/profiles/<alias>/ and archive source
 *   detect-legacy     — print JSON with legacy detection state (for
 *                       SessionStart banner)
 *   keychain-set      — read JSON from stdin: {service, account, password}
 *   keychain-delete   — read JSON from stdin: {service, account}
 *   validate [<alias>] — run sanity checks against one or all profiles.
 *                        Output: {errors: [...], warnings: [...]}.
 *   version           — print CLI version + plugin-declared feature version
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promptCredentials, promptPassword } from './lib/password-prompt.mjs';
import {
  PasswordStoreError,
  keychainDelete,
  keychainWrite,
  storeFailureHint,
  storeSapPassword,
} from './lib/password-store.mjs';

// Polyfill `require` for ESM so CJS modules load without breaking pure-ESM
// execution paths. Used by non-keyring imports; the keyring uses a dedicated
// require anchored at runtime-deps/keyring/ — see lib/password-store.mjs.
globalThis.require ||= createRequire(import.meta.url);

const KEYCHAIN_SERVICE_DEFAULT = 'sc4sap';

const CLI_VERSION = '1.0.0';
// Multi-profile infrastructure was introduced here. Used by detect-legacy
// banner so the plugin can tell users what changed.
const MULTI_PROFILE_SINCE = '0.6.0';

function sc4sapHome() {
  return process.env.SC4SAP_HOME_DIR || join(homedir(), '.sc4sap');
}
function profilesDir() {
  return join(sc4sapHome(), 'profiles');
}
function trashDir() {
  return join(profilesDir(), '.trash');
}
function legacyFiles(cwd) {
  return {
    env: join(cwd, '.sc4sap', 'sap.env'),
    config: join(cwd, '.sc4sap', 'config.json'),
    pointer: join(cwd, '.sc4sap', 'active-profile.txt'),
  };
}

function die(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}
function jsonOut(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function parseDotenv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}
function formatDotenv(record) {
  const lines = [];
  for (const [k, v] of Object.entries(record)) {
    if (v == null) continue;
    lines.push(`${k}=${v}`);
  }
  return `${lines.join('\n')}\n`;
}

function normalizeTier(v) {
  const s = String(v || '').trim().toUpperCase();
  if (s === 'DEV' || s === 'QA' || s === 'PRD') return s;
  return null;
}

// SAP_CONNECTION: `online` (default — MCP bridge connects) | `offline` (no SAP connection; skills
// work from the profile identity + local knowledge files only). Independent of SAP_TIER.
function normalizeConnection(v) {
  const s = String(v || '').trim().toLowerCase();
  if (s === '' || s === 'online') return 'online';
  if (s === 'offline') return 'offline';
  return null;
}

// SAP_SYSTEM_TYPE is the MCP server's deployment axis: `onprem` | `cloud` (`legacy` kept for old
// profiles). The older `s4hana` / `ecc` values, an empty value and typos become `onprem`: MCP servers
// before pin c2cfa00 read them as `cloud` and hide the on-prem-only tools. ECC vs S/4HANA is
// SAP_VERSION / ABAP_RELEASE, not this key.
function normalizeSystemType(v) {
  const s = String(v || '').trim().toLowerCase();
  if (s === 'onprem' || s === 'cloud' || s === 'legacy') return s;
  return 'onprem';
}

// Store a SAP password in the OS store. Windows / macOS: a failed write exits 5
// before the caller writes any file (no plaintext there); other platforms fall
// back to plaintext with a warning (lib/password-store.mjs).
function savePassword(command, service, account, password) {
  try {
    return storeSapPassword({ service, account, password, command });
  } catch (e) {
    if (e instanceof PasswordStoreError) die(5, e.message);
    throw e;
  }
}

async function readStdinJson() {
  let buf = '';
  for await (const chunk of process.stdin) buf += chunk;
  if (!buf.trim()) return {};
  try {
    return JSON.parse(buf);
  } catch (e) {
    die(1, `Invalid JSON on stdin: ${e.message}`);
  }
}

function listProfiles() {
  const dir = profilesDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f !== '.trash' && statSync(join(dir, f)).isDirectory())
    .sort();
}
// Mask SAP_PASSWORD for display. Output must NEVER reveal a plaintext
// password. Accepted display values:
//   ""                                 — no password configured
//   "keychain:<service>/<account>"     — safe reference (no secret leaks)
//   "plaintext (masked)"               — a raw password sits in the env
//                                        file; surface the fact without
//                                        revealing the value so the user
//                                        knows to re-run `sap-option edit`.
function maskPasswordField(raw) {
  const v = String(raw || '');
  if (v === '') return '';
  if (v.startsWith('keychain:')) return v;
  return 'plaintext (masked)';
}

function readProfile(alias) {
  const envPath = join(profilesDir(), alias, 'sap.env');
  if (!existsSync(envPath)) return null;
  const env = parseDotenv(readFileSync(envPath, 'utf8'));
  return {
    alias,
    // unset / empty = DEV; set but unknown (QAS, PROD, typo) fails closed to PRD
    tier: normalizeTier(env.SAP_TIER) || (String(env.SAP_TIER ?? '').trim() ? 'PRD' : 'DEV'),
    connection: normalizeConnection(env.SAP_CONNECTION) || 'online',
    host: env.SAP_URL || '',
    client: env.SAP_CLIENT || '',
    username: env.SAP_USERNAME || '',
    language: env.SAP_LANGUAGE || '',
    systemType: env.SAP_SYSTEM_TYPE || '',
    version: env.SAP_VERSION || '',
    abapRelease: env.ABAP_RELEASE || '',
    industry: env.SAP_INDUSTRY || '',
    activeModules: env.SAP_ACTIVE_MODULES || '',
    description: env.SAP_DESCRIPTION || '',
    passwordRef: maskPasswordField(env.SAP_PASSWORD),
  };
}
function readActiveAlias(cwd) {
  const p = legacyFiles(cwd).pointer;
  if (!existsSync(p)) return null;
  const raw = readFileSync(p, 'utf8').trim();
  return raw.length > 0 ? raw : null;
}

async function cmdList(cwd) {
  const profiles = listProfiles().map((alias) => readProfile(alias)).filter(Boolean);
  const active = readActiveAlias(cwd);
  jsonOut({ active, profiles });
}
async function cmdShow(cwd, alias) {
  if (!alias) die(1, 'show: alias required');
  const p = readProfile(alias);
  if (!p) die(3, `profile not found: ${alias}`);
  jsonOut({ active: readActiveAlias(cwd) === alias, ...p });
}
async function cmdSwitch(cwd, alias) {
  if (!alias) die(1, 'switch: alias required');
  if (!existsSync(join(profilesDir(), alias))) die(3, `profile not found: ${alias}`);
  const f = legacyFiles(cwd);
  mkdirSync(dirname(f.pointer), { recursive: true });
  writeFileSync(f.pointer, `${alias}\n`);
  jsonOut({ ok: true, active: alias });
}
async function cmdAdd() {
  const payload = await readStdinJson();
  const alias = String(payload.alias || '').trim();
  const connection = normalizeConnection(payload.connection);
  if (!connection) die(2, 'add: connection must be online | offline');
  const offline = connection === 'offline';
  // Offline profiles have no system to protect; tier only labels the target system and defaults to DEV.
  const tier = normalizeTier(payload.tier) || (offline && !payload.tier ? 'DEV' : null);
  if (!alias) die(2, 'add: alias required');
  if (!/^[A-Z0-9_-]+$/i.test(alias)) die(2, 'add: alias must match [A-Z0-9_-]');
  if (!tier) die(2, 'add: tier must be DEV | QA | PRD');
  if (offline && (payload.host || payload.password || payload.passwordPrompt || payload.usernamePrompt)) {
    die(2, 'add: an offline profile takes no host / password — create it online or switch later with set-connection');
  }
  // Setup connects on-premise systems only (S/4HANA or ECC). SAP BTP / S/4HANA Cloud (xsuaa auth, cloud system type)
  // is not supported: refuse it here so no wizard misroute writes such a profile.
  if (payload.authType && String(payload.authType).trim().toLowerCase() !== 'basic') {
    die(2, 'add: authType must be basic — SAP BTP / xsuaa is not supported');
  }
  if (String(payload.systemType || '').trim().toLowerCase() === 'cloud') {
    die(2, 'add: systemType cloud is not supported — on-premise (S/4HANA or ECC) only');
  }
  const targetDir = join(profilesDir(), alias);
  if (existsSync(targetDir)) die(4, `profile already exists: ${alias}`);

  let base = {};
  if (payload.copyFrom) {
    const src = readProfile(String(payload.copyFrom));
    if (!src) die(3, `copyFrom profile not found: ${payload.copyFrom}`);
    base = {
      SAP_LANGUAGE: src.language,
      SAP_SYSTEM_TYPE: normalizeSystemType(src.systemType) === 'cloud' ? 'onprem' : normalizeSystemType(src.systemType),
      SAP_VERSION: src.version,
      ABAP_RELEASE: src.abapRelease,
      SAP_INDUSTRY: src.industry,
      SAP_ACTIVE_MODULES: src.activeModules,
    };
  }

  // Identity-field guardrail (cross-profile corruption defense).
  // sapVersion / abapRelease / industry drive version-specific table selection,
  // ABAP syntax availability, and industry-aware agent behavior. Refuse to create
  // a profile with empty identity fields — the wizard must collect them per-profile
  // (or supply `copyFrom` explicitly). See wizard-step-04-profile-creation.md §4.4b.
  const identityFields = [
    ['version', 'SAP_VERSION'],
    ['abapRelease', 'ABAP_RELEASE'],
    ['industry', 'SAP_INDUSTRY'],
  ];
  const missingIdentity = [];
  for (const [payloadKey, envKey] of identityFields) {
    const fromPayload = payload[payloadKey] ? String(payload[payloadKey]).trim() : '';
    const fromBase = base[envKey] ? String(base[envKey]).trim() : '';
    if (!fromPayload && !fromBase) missingIdentity.push(payloadKey);
  }
  if (missingIdentity.length) {
    die(
      2,
      `add: identity field(s) missing: ${missingIdentity.join(', ')}. ` +
      `Supply via stdin payload or set copyFrom=<sibling-alias>. ` +
      `Refusing to create "${alias}" with empty sapVersion/abapRelease/industry — ` +
      `these drive version/industry-aware decisions. ` +
      `See wizard-step-04-profile-creation.md §4.4b.`,
    );
  }

  // Blocklist profile — kept in sync between config.json (L1 PreToolUse hook reads)
  // and sap.env (L2 MCP server guard reads; `custom` maps to `standard` there).
  // Case-insensitive, like set-blocklist. Default `standard` per decision §12A
  // when unspecified. Validate against the 5 accepted values (`off` disables
  // both guards — for analysis-only DEV profiles that must read business rows).
  const BLOCKLIST_VALID = ['strict', 'standard', 'minimal', 'custom', 'off'];
  const blocklistProfile = payload.blocklistProfile
    ? String(payload.blocklistProfile).trim().toLowerCase()
    : 'standard';
  // The MCP server has no `custom` tier and reads unknown values as `standard`,
  // so sap.env gets `standard` for `custom` — same effective guard, stated explicitly.
  const mcpBlocklistProfile = blocklistProfile === 'custom' ? 'standard' : blocklistProfile;
  if (!BLOCKLIST_VALID.includes(blocklistProfile)) {
    die(
      2,
      `add: invalid blocklistProfile "${blocklistProfile}" — must be one of: ${BLOCKLIST_VALID.join(' | ')}`,
    );
  }

  const service = String(payload.keychainService || KEYCHAIN_SERVICE_DEFAULT);
  let username = String(payload.username || '');
  let password = payload.password;
  if (payload.usernamePrompt && (password || username)) {
    die(2, 'add: usernamePrompt asks user and password in the window — send neither username nor password');
  }
  if (payload.usernamePrompt) {
    // one window for the SAP user and the password: neither passes through the chat or this payload
    ({ username, password } = askCredentials(alias, ''));
  } else if (!password && payload.passwordPrompt) {
    password = askPassword(alias, username);
  }
  // Stored before the profile folder exists: a refused write (Windows / macOS) leaves nothing behind.
  let passwordRef = '';
  let passwordStore = 'none';
  if (password) {
    ({ ref: passwordRef, store: passwordStore } = savePassword('add', service, `${alias}/${username}`, String(password)));
  }

  const env = {
    SAP_URL: payload.host || '',
    SAP_CLIENT: payload.client || '',
    SAP_AUTH_TYPE: 'basic',
    SAP_USERNAME: username,
    SAP_PASSWORD: passwordRef,
    SAP_LANGUAGE: payload.language || base.SAP_LANGUAGE || 'EN',
    SAP_SYSTEM_TYPE: normalizeSystemType(payload.systemType || base.SAP_SYSTEM_TYPE),
    SAP_VERSION: payload.version || base.SAP_VERSION || '',
    ABAP_RELEASE: payload.abapRelease || base.ABAP_RELEASE || '',
    SAP_INDUSTRY: payload.industry || base.SAP_INDUSTRY || '',
    SAP_ACTIVE_MODULES: payload.activeModules || base.SAP_ACTIVE_MODULES || '',
    SAP_TIER: tier,
    SAP_CONNECTION: connection,
    SAP_COUNTRY: payload.country ? String(payload.country).trim().toLowerCase() : null,
    SAP_DESCRIPTION: payload.description || '',
    MCP_BLOCKLIST_PROFILE: mcpBlocklistProfile,
  };

  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(targetDir, 'sap.env'), formatDotenv(env));
  const configJson = {
    sapVersion: env.SAP_VERSION,
    abapRelease: env.ABAP_RELEASE,
    industry: env.SAP_INDUSTRY,
    activeModules: env.SAP_ACTIVE_MODULES.split(',').map((s) => s.trim()).filter(Boolean),
    blocklistProfile,
    tier,
    connection,
    ...(env.SAP_COUNTRY ? { country: env.SAP_COUNTRY } : {}),
    createdAt: new Date().toISOString(),
  };
  writeFileSync(join(targetDir, 'config.json'), `${JSON.stringify(configJson, null, 2)}\n`);
  jsonOut({
    ok: true,
    alias,
    tier,
    connection,
    readonly: tier !== 'DEV',
    username, // not secret; the caller learns the user typed in the window (usernamePrompt)
    passwordStored: passwordStoredKind(passwordRef),
    passwordStore,
  });
}

async function cmdSetConnection(cwd, value, aliasArg) {
  const connection = normalizeConnection(value);
  if (!value || !connection) die(1, 'set-connection: value must be online | offline');
  const alias = aliasArg || readActiveAlias(cwd);
  if (!alias) die(1, 'set-connection: no alias given and no active profile in cwd');
  const dir = join(profilesDir(), alias);
  const envPath = join(dir, 'sap.env');
  if (!existsSync(envPath)) die(3, `profile not found: ${alias}`);
  const env = parseDotenv(readFileSync(envPath, 'utf8'));
  if (connection === 'online' && !env.SAP_URL) {
    die(2, `set-connection: ${alias} has no SAP_URL — fill the connection fields first (/sc4sap:sap-option edit)`);
  }
  const previous = normalizeConnection(env.SAP_CONNECTION) || 'online';
  writeFileSync(envPath, formatDotenv({ ...env, SAP_CONNECTION: connection }));
  const configPath = join(dir, 'config.json');
  if (existsSync(configPath)) {
    let config;
    try {
      config = JSON.parse(readFileSync(configPath, 'utf8'));
    } catch (e) {
      die(2, `set-connection: cannot parse ${configPath}: ${e.message}`);
    }
    writeFileSync(configPath, `${JSON.stringify({ ...config, connection }, null, 2)}\n`);
  }
  jsonOut({ ok: true, alias, connection, previous, restartNeeded: previous !== connection });
}

function passwordStoredKind(ref) {
  if (!ref) return 'none';
  return ref.startsWith('keychain:') ? 'keychain' : 'plaintext-fallback';
}

// Open the masked dialog; exit 2 on cancel, 5 when no dialog can open.
function askPassword(alias, username) {
  let pw;
  try {
    pw = promptPassword({
      title: `sc4sap — ${alias}`,
      message: `SAP password for ${username || '(user)'} on profile ${alias}`,
    });
  } catch (e) {
    die(5, `${e.message}. Run \`node scripts/sap-profile-cli.mjs set-password ${alias}\` from a desktop terminal.`);
  }
  if (!pw) die(2, 'password entry cancelled');
  return pw;
}

/**
 * Opens the one masked window that asks the SAP user and then the password (lib/password-prompt.mjs
 * promptCredentials); exits 2 on cancel ("password entry cancelled", the text callers test), 5 when no window opens.
 * @param {string} alias profile alias, shown in the window title
 * @param {string} defaultUser user name Enter alone keeps ('' = the user must type one)
 * @returns {{username: string, password: string}} username upper-cased and checked against SAP_USER_PATTERN
 */
function askCredentials(alias, defaultUser) {
  let r;
  try {
    r = promptCredentials({ title: `sc4sap — ${alias}`, message: `SAP logon for profile ${alias}`, defaultUser });
  } catch (e) {
    die(5, `${e.message}. Run \`node scripts/sap-profile-cli.mjs set-password ${alias} --ask-user\` from a desktop terminal.`);
  }
  if (!r) die(2, 'password entry cancelled');
  return r;
}

/**
 * `set-password <alias> [--ask-user]` — stores a new password in the OS store and points SAP_PASSWORD at it.
 * --ask-user: the same window asks the SAP user first (Enter keeps the current one) and SAP_USERNAME is written too.
 * @param {string|undefined} alias profile alias
 * @param {boolean} askUser whether the window asks the user name as well
 * @returns {Promise<void>} prints `{ok, alias, username, passwordStored, passwordStore}`; exits non-zero on error
 */
async function cmdSetPassword(alias, askUser = false) {
  if (!alias) die(1, 'set-password: alias required');
  const envPath = join(profilesDir(), alias, 'sap.env');
  if (!existsSync(envPath)) die(3, `profile not found: ${alias}`);
  const env = parseDotenv(readFileSync(envPath, 'utf8'));
  let username = env.SAP_USERNAME || '';
  let password;
  if (askUser) ({ username, password } = askCredentials(alias, username));
  else password = askPassword(alias, username);
  const service = KEYCHAIN_SERVICE_DEFAULT;
  const account = `${alias}/${username}`;
  // A refused write (Windows / macOS) exits here, sap.env unchanged.
  const { ref: passwordRef, store: passwordStore } = savePassword('set-password', service, account, password);
  writeFileSync(envPath, formatDotenv({ ...env, ...(askUser ? { SAP_USERNAME: username } : {}), SAP_PASSWORD: passwordRef }));
  jsonOut({ ok: true, alias, username, passwordStored: passwordStoredKind(passwordRef), passwordStore });
}

// L3 PreToolUse hook profile only — `MCP_BLOCKLIST_PROFILE` in sap.env (L4,
// MCP server guard) is a separate setting managed by sap-option and does not
// accept `custom`, so it is left untouched here. `off` here disables only the
// hook; set MCP_BLOCKLIST_PROFILE=off via sap-option to drop the L4 guard too.
async function cmdSetBlocklist(cwd, value, aliasArg) {
  const BLOCKLIST_VALID = ['strict', 'standard', 'minimal', 'custom', 'off'];
  const blocklistProfile = String(value || '').trim().toLowerCase();
  if (!BLOCKLIST_VALID.includes(blocklistProfile)) {
    die(1, `set-blocklist: value must be one of: ${BLOCKLIST_VALID.join(' | ')}`);
  }
  const alias = aliasArg || readActiveAlias(cwd);
  if (!alias) die(1, 'set-blocklist: no alias given and no active profile in cwd');
  const configPath = join(profilesDir(), alias, 'config.json');
  if (!existsSync(configPath)) die(3, `profile config not found: ${configPath}`);
  let config;
  try {
    config = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (e) {
    die(2, `set-blocklist: cannot parse ${configPath}: ${e.message}`);
  }
  const previous = config.blocklistProfile ?? null;
  config.blocklistProfile = blocklistProfile;
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  jsonOut({ ok: true, alias, blocklistProfile, previous, configPath });
}

async function cmdRemove(cwd, alias) {
  if (!alias) die(1, 'remove: alias required');
  const src = join(profilesDir(), alias);
  if (!existsSync(src)) die(3, `profile not found: ${alias}`);
  if (readActiveAlias(cwd) === alias) die(4, `cannot remove active profile: switch first`);
  const ts = new Date().toISOString().replace(/[:]/g, '-').replace(/\..*/, '');
  const dest = join(trashDir(), `${alias}-${ts}`);
  mkdirSync(trashDir(), { recursive: true });
  renameSync(src, dest);
  jsonOut({ ok: true, archivedTo: dest });
}

async function cmdPurge(all) {
  const dir = trashDir();
  if (!existsSync(dir)) {
    jsonOut({ ok: true, purged: [] });
    return;
  }
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  const purged = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const ageMs = now - statSync(p).mtimeMs;
    if (all || ageMs > sevenDaysMs) {
      rmSync(p, { recursive: true, force: true });
      purged.push(name);
    }
  }
  jsonOut({ ok: true, purged });
}

async function cmdMigrate(cwd) {
  const payload = await readStdinJson();
  const alias = String(payload.alias || '').trim();
  const tier = normalizeTier(payload.tier);
  if (!alias) die(2, 'migrate: alias required');
  if (!tier) die(2, 'migrate: tier required');
  const f = legacyFiles(cwd);
  if (!existsSync(f.env)) die(3, `legacy sap.env not found at ${f.env}`);
  const targetDir = join(profilesDir(), alias);
  if (existsSync(targetDir)) die(4, `profile already exists: ${alias}`);

  const legacyEnv = parseDotenv(readFileSync(f.env, 'utf8'));
  const username = legacyEnv.SAP_USERNAME || '';
  const password = legacyEnv.SAP_PASSWORD || '';
  // Stored before anything moves: a refused write (Windows / macOS) keeps the legacy file untouched.
  let passwordRef = '';
  let passwordStore = 'none';
  if (password) {
    ({ ref: passwordRef, store: passwordStore } = savePassword(
      'migrate',
      KEYCHAIN_SERVICE_DEFAULT,
      `${alias}/${username}`,
      password,
    ));
  }

  const newEnv = { ...legacyEnv, SAP_PASSWORD: passwordRef, SAP_TIER: tier };
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(targetDir, 'sap.env'), formatDotenv(newEnv));
  if (existsSync(f.config)) {
    cpSync(f.config, join(targetDir, 'config.json'));
  }

  // Archive legacy to sibling .legacy files (keep config.json in place for any
  // project-local references; migration does not delete the project artifact).
  renameSync(f.env, `${f.env}.legacy`);

  mkdirSync(dirname(f.pointer), { recursive: true });
  writeFileSync(f.pointer, `${alias}\n`);

  jsonOut({
    ok: true,
    alias,
    tier,
    profileDir: targetDir,
    archived: `${f.env}.legacy`,
    passwordStored: passwordStoredKind(passwordRef),
    passwordStore,
  });
}

async function cmdDetectLegacy(cwd) {
  const f = legacyFiles(cwd);
  const legacyExists = existsSync(f.env);
  const pointerExists = existsSync(f.pointer);
  const profilesExist = existsSync(profilesDir()) && listProfiles().length > 0;
  const needsMigration = legacyExists && !pointerExists && !profilesExist;
  jsonOut({
    legacyEnv: legacyExists ? f.env : null,
    activePointer: pointerExists ? f.pointer : null,
    profilesDir: profilesExist ? profilesDir() : null,
    needsMigration,
    multiProfileSince: MULTI_PROFILE_SINCE,
  });
}

function validateProfile(p, otherProfiles) {
  const errors = [];
  const warnings = [];

  if (!['DEV', 'QA', 'PRD'].includes(p.tier)) {
    errors.push(`invalid tier "${p.tier}" (expected DEV | QA | PRD)`);
  }
  if (p.connection === 'offline') {
    // No system behind it: connection fields are not used, so only identity matters.
    for (const [key, label] of [['version', 'SAP_VERSION'], ['abapRelease', 'ABAP_RELEASE'], ['industry', 'SAP_INDUSTRY']]) {
      if (!p[key]) errors.push(`missing ${label} (offline profiles answer from the profile identity)`);
    }
    return { alias: p.alias, tier: p.tier, connection: p.connection, errors, warnings };
  }
  if (!/^https?:\/\/[^ ]+[^/]$/.test(p.host || '')) {
    if (!p.host) errors.push('missing SAP_URL');
    else if (/\/$/.test(p.host)) errors.push(`SAP_URL must not end with /: ${p.host}`);
    else errors.push(`SAP_URL must start with http(s)://: ${p.host}`);
  }
  if (p.client && !/^\d{3}$/.test(p.client)) {
    errors.push(`SAP_CLIENT must be 3 digits: ${p.client}`);
  }
  if (!p.username) warnings.push('SAP_USERNAME is empty');

  // Tier-vs-host sanity: PRD/QA profile with obvious dev/sbx/test host is suspicious.
  // Extract host from URL so we do not depend on scheme/port decoration.
  let hostOnly = (p.host || '').toLowerCase();
  try {
    hostOnly = new URL(p.host).hostname;
  } catch { /* leave as-is when URL is already invalid; upstream error will flag it */ }
  const hostRe = (words) => new RegExp(`(^|[.\\-])(${words})([.\\-]|$)`);
  if (p.tier === 'PRD' && hostRe('dev|sbx|sandbox|qas?|test').test(hostOnly)) {
    warnings.push(
      `tier=PRD but host looks non-prod: "${p.host}". Double-check the URL; production-safe enforcement depends on this field.`,
    );
  }
  if (p.tier === 'QA' && hostRe('prd|prod').test(hostOnly)) {
    warnings.push(
      `tier=QA but host looks like production: "${p.host}". If this is PRD, re-create the profile with tier=PRD.`,
    );
  }

  // Duplicate (host, client) detection. Compare on the full SAP_URL string
  // (not parsed hostname) so that port / path differences still count as
  // different logical systems.
  const rawHost = (p.host || '').toLowerCase();
  const dupes = otherProfiles.filter(
    (o) =>
      o.alias !== p.alias &&
      o.connection !== 'offline' &&
      (o.host || '').toLowerCase() === rawHost &&
      String(o.client || '') === String(p.client || ''),
  );
  if (dupes.length > 0) {
    warnings.push(
      `duplicate (host, client) with: ${dupes.map((d) => d.alias).join(', ')}. The same SAP system is registered under more than one alias.`,
    );
  }

  // Password storage hint.
  if (p.passwordRef && !p.passwordRef.startsWith('keychain:')) {
    warnings.push(
      'SAP_PASSWORD is plaintext in sap.env — consider re-running `sap-option edit` to move it into the OS keychain.',
    );
  }

  return { alias: p.alias, tier: p.tier, connection: p.connection, errors, warnings };
}

async function cmdValidate(requestedAlias) {
  const aliases = requestedAlias ? [requestedAlias] : listProfiles();
  const all = listProfiles().map((a) => readProfile(a)).filter(Boolean);
  const results = [];
  for (const alias of aliases) {
    const p = readProfile(alias);
    if (!p) {
      results.push({ alias, errors: [`profile not found: ${alias}`], warnings: [] });
      continue;
    }
    results.push(validateProfile(p, all));
  }
  const errorCount = results.reduce((n, r) => n + r.errors.length, 0);
  const warningCount = results.reduce((n, r) => n + r.warnings.length, 0);
  jsonOut({ ok: errorCount === 0, errorCount, warningCount, results });
}

async function cmdKeychainSet() {
  const { service, account, password } = await readStdinJson();
  if (!service || !account || !password) die(2, 'keychain-set: service, account, password required');
  try {
    keychainWrite(service, account, String(password));
  } catch (e) {
    const hint = storeFailureHint();
    die(5, `keychain-set failed: ${e.message}${hint ? ` — ${hint}` : ''}`);
  }
  jsonOut({ ok: true });
}
async function cmdKeychainDelete() {
  const { service, account } = await readStdinJson();
  if (!service || !account) die(2, 'keychain-delete: service, account required');
  try {
    const removed = keychainDelete(service, account);
    jsonOut({ ok: true, removed });
  } catch (e) {
    die(5, `keychain-delete failed: ${e.message}`);
  }
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  // SC4SAP_WORKSPACE_DIR set → read/write this client's pointer there, not in the shared cwd (user request 2026-12-08).
  const wsOverride = (process.env.SC4SAP_WORKSPACE_DIR || '').trim();
  const cwd = wsOverride ? resolve(wsOverride) : process.cwd();
  try {
    switch (cmd) {
      case 'list': return await cmdList(cwd);
      case 'show': return await cmdShow(cwd, rest[0]);
      case 'switch': return await cmdSwitch(cwd, rest[0]);
      case 'add': return await cmdAdd();
      case 'set-blocklist': return await cmdSetBlocklist(cwd, rest[0], rest[1]);
      case 'set-connection': return await cmdSetConnection(cwd, rest[0], rest[1]);
      case 'remove': return await cmdRemove(cwd, rest[0]);
      case 'purge': return await cmdPurge(rest.includes('--all'));
      case 'migrate': return await cmdMigrate(cwd);
      case 'detect-legacy': return await cmdDetectLegacy(cwd);
      case 'set-password': return await cmdSetPassword(rest[0], rest.includes('--ask-user'));
      case 'keychain-set': return await cmdKeychainSet();
      case 'keychain-delete': return await cmdKeychainDelete();
      case 'validate': return await cmdValidate(rest[0]);
      case 'version':
        jsonOut({ cli: CLI_VERSION, multiProfileSince: MULTI_PROFILE_SINCE });
        return;
      default:
        die(1, `unknown subcommand: ${cmd || '(none)'}`);
    }
  } catch (e) {
    die(9, `error: ${e?.stack || e?.message || String(e)}`);
  }
}

main();
