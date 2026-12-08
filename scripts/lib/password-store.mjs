/**
 * OS password store for sap-profile-cli (add / set-password / migrate / keychain-set).
 *
 * The SAP password goes to the OS store through the bundled @napi-rs/keyring
 * (runtime-deps/keyring):
 *   - Windows: Windows Credential Manager
 *   - macOS:   macOS Keychain (login keychain)
 *   - Linux:   Secret Service (GNOME Keyring / KWallet)
 *
 * On Windows and macOS a password is never stored as plaintext: a failed store
 * write throws PasswordStoreError and the caller writes nothing. Other
 * platforms keep the plaintext fallback in sap.env with a warning, so existing
 * Linux installs (headless servers without Secret Service) keep working.
 *
 * Tests replace the platform, the keyring Entry class and the password window
 * through globalThis.__sc4sapTestHooks, set by a `node --import` preload of the
 * test suite (tests/fixtures/password-store-preload.mjs). No environment
 * variable switches this.
 */

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// @napi-rs/keyring lives in runtime-deps/keyring/ (committed to the repo so
// git-clone installs work without npm install). Anchor createRequire there so
// Node resolves it from runtime-deps/keyring/node_modules/ rather than the
// plugin-root node_modules/ (which is empty for end users).
const KEYRING_REQUIRE = createRequire(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'runtime-deps', 'keyring', 'package.json'),
);

// Platforms where the OS store is mandatory (user decision 2026-12-08).
const STRICT_STORES = {
  win32: {
    id: 'windows-credential-manager',
    failure: 'Windows Credential Manager is not available (it may be blocked by company policy) — ask your IT team',
  },
  darwin: {
    id: 'macos-keychain',
    failure:
      'Could not save to the macOS Keychain — allow keychain access when macOS asks, and unlock the login keychain if it is locked',
  },
};

export class PasswordStoreError extends Error {
  constructor(message, cause) {
    super(message);
    this.code = 'ERR_PASSWORD_STORE';
    this.cause = cause;
  }
}

/** Test hooks installed by the test preload, or null. */
export function testHooks() {
  return globalThis.__sc4sapTestHooks || null;
}

export function currentPlatform() {
  return testHooks()?.platform || process.platform;
}

/** The keyring Entry class, or null when the native binding cannot load. */
export function loadKeyringEntry() {
  const hooks = testHooks();
  if (hooks && 'Entry' in hooks) return hooks.Entry;
  try {
    return KEYRING_REQUIRE('@napi-rs/keyring').Entry;
  } catch {
    return null;
  }
}

/** `passwordStore` value reported in the CLI's success JSON. */
export function passwordStoreId(platform = currentPlatform()) {
  if (STRICT_STORES[platform]) return STRICT_STORES[platform].id;
  return platform === 'linux' ? 'secret-service' : 'os-keyring';
}

/** Next-step text for a failed store write on Windows / macOS; '' elsewhere. */
export function storeFailureHint(platform = currentPlatform()) {
  return STRICT_STORES[platform]?.failure || '';
}

export function keychainWrite(service, account, password, Entry = loadKeyringEntry()) {
  if (!Entry) throw new Error('@napi-rs/keyring not available on this platform');
  new Entry(service, account).setPassword(password);
}

export function keychainDelete(service, account, Entry = loadKeyringEntry()) {
  if (!Entry) throw new Error('@napi-rs/keyring not available on this platform');
  return new Entry(service, account).deletePassword();
}

/**
 * Stores a SAP password in the OS store.
 * @param {object} o
 * @param {string} o.service keychain service (default profile service: `sc4sap`)
 * @param {string} o.account keychain account (`<alias>/<username>`)
 * @param {string} o.password the secret
 * @param {string} o.command CLI subcommand, for the message prefix
 * @param {string} [o.platform] injected platform (default: process / test hook)
 * @param {Function|null} [o.Entry] injected keyring Entry class
 * @param {(msg: string) => void} [o.warn] warning sink for the plaintext fallback
 * @returns {{ref: string, store: string}} ref = SAP_PASSWORD value (`keychain:…`, or the
 *   plaintext on non-strict platforms after a failure); store = passwordStoreId or `plaintext`
 * @throws {PasswordStoreError} on Windows / macOS when the store write fails — nothing is stored
 */
export function storeSapPassword({
  service,
  account,
  password,
  command,
  platform = currentPlatform(),
  Entry = loadKeyringEntry(),
  warn = (msg) => process.stderr.write(msg),
}) {
  try {
    keychainWrite(service, account, password, Entry);
    return { ref: `keychain:${service}/${account}`, store: passwordStoreId(platform) };
  } catch (e) {
    const detail = e?.message || String(e);
    const hint = storeFailureHint(platform);
    if (hint) {
      throw new PasswordStoreError(`[${command}] ${hint}. Nothing was saved. (${detail})`, e);
    }
    warn(`[${command}] WARNING: keychain unavailable (${detail}); storing password as plaintext in the profile env.\n`);
    return { ref: String(password), store: 'plaintext' };
  }
}
