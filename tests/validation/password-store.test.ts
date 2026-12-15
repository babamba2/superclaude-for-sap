import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { macDialogArgs, parseWindowsResult, readMacDialogResult } from '../../scripts/lib/password-prompt.mjs';
import { PasswordStoreError, storeSapPassword } from '../../scripts/lib/password-store.mjs';

// Every CLI run here goes through the fake platform / keyring / window of the preload,
// with a temp SC4SAP_HOME_DIR — never the real OS store or a real profile.
const ROOT = join(__dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'sap-profile-cli.mjs');
const PRELOAD = pathToFileURL(join(ROOT, 'tests', 'fixtures', 'password-store-preload.mjs')).href;

const MESSAGES = {
  win32: 'Windows Credential Manager is not available (it may be blocked by company policy) — ask your IT team',
  darwin: 'Could not save to the macOS Keychain — allow keychain access when macOS asks, and unlock the login keychain if it is locked',
};
const STORE_IDS = { win32: 'windows-credential-manager', darwin: 'macos-keychain' };
const identity = { tier: 'DEV', host: 'https://dev.example:44300', client: '100', username: 'U', version: 'S4', abapRelease: '816', industry: 'other' };

let home: string;
const temps: string[] = [];

type Fake = { platform: string; keyring: 'ok' | 'fail' | 'missing'; prompt?: string; user?: string; cwd?: string };
const run = (args: string[], fake: Fake, stdin?: unknown) =>
  spawnSync(process.execPath, ['--import', PRELOAD, CLI, ...args], {
    cwd: fake.cwd ?? home,
    input: stdin === undefined ? '' : JSON.stringify(stdin),
    env: {
      ...process.env,
      SC4SAP_HOME_DIR: home,
      SC4SAP_WORKSPACE_DIR: '',
      SC4SAP_FAKE_PLATFORM: fake.platform,
      SC4SAP_FAKE_KEYRING: fake.keyring,
      SC4SAP_FAKE_PROMPT: fake.prompt ?? '',
      ...(fake.user === undefined ? {} : { SC4SAP_FAKE_USER: fake.user }),
    },
    encoding: 'utf8',
  });
const profileDir = (alias: string) => join(home, 'profiles', alias);
const envOf = (alias: string) => readFileSync(join(profileDir(alias), 'sap.env'), 'utf8');
const newProject = (legacyEnv: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'sc4sap-pwproj-'));
  temps.push(dir);
  mkdirSync(join(dir, '.sc4sap'), { recursive: true });
  writeFileSync(join(dir, '.sc4sap', 'sap.env'), legacyEnv);
  return dir;
};

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'sc4sap-pwhome-'));
});
afterAll(() => {
  rmSync(home, { recursive: true, force: true });
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

describe.each(['win32', 'darwin'] as const)('password store on %s — never plaintext', (platform) => {
  const tag = platform === 'win32' ? 'W' : 'M';

  it.each(['fail', 'missing'] as const)('add refuses with exit 5 and creates no profile (keyring %s)', (keyring) => {
    const alias = `${tag}-ADD-${keyring}`;
    const r = run(['add'], { platform, keyring }, { alias, password: 'Secret1!', ...identity });
    expect(r.status, r.stderr).toBe(5);
    expect(r.stderr).toContain(MESSAGES[platform]);
    expect(r.stderr).toContain('Nothing was saved');
    expect(r.stderr).not.toContain('Secret1!');
    expect(r.stdout).toBe('');
    expect(existsSync(profileDir(alias))).toBe(false);
  });

  it('add with the window (passwordPrompt) refuses the same way', () => {
    const alias = `${tag}-ADD-PROMPT`;
    const r = run(['add'], { platform, keyring: 'fail', prompt: 'Secret2!' }, { alias, passwordPrompt: true, ...identity });
    expect(r.status, r.stderr).toBe(5);
    expect(existsSync(profileDir(alias))).toBe(false);
  });

  it('add stores in the OS store and reports passwordStore', () => {
    const alias = `${tag}-OK`;
    const r = run(['add'], { platform, keyring: 'ok' }, { alias, password: 'Secret3!', ...identity });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, passwordStored: 'keychain', passwordStore: STORE_IDS[platform] });
    expect(envOf(alias)).toMatch(new RegExp(`^SAP_PASSWORD=keychain:sc4sap/${alias}/U$`, 'm'));
    expect(envOf(alias)).not.toContain('Secret3!');
  });

  it('set-password refuses with exit 5 and leaves sap.env as it was', () => {
    const alias = `${tag}-OK`;
    const before = envOf(alias);
    const r = run(['set-password', alias], { platform, keyring: 'fail', prompt: 'NewSecret!' });
    expect(r.status, r.stderr).toBe(5);
    expect(r.stderr).toContain(MESSAGES[platform]);
    expect(envOf(alias)).toBe(before);
  });

  it('set-password stores in the OS store and reports passwordStore', () => {
    const r = run(['set-password', `${tag}-OK`], { platform, keyring: 'ok', prompt: 'NewSecret!' });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, passwordStored: 'keychain', passwordStore: STORE_IDS[platform] });
  });

  it('migrate refuses with exit 5 and keeps the old file untouched', () => {
    const legacy = 'SAP_URL=https://dev.example:44300\nSAP_USERNAME=U\nSAP_PASSWORD=Legacy1!\n';
    const cwd = newProject(legacy);
    const alias = `${tag}-MIG`;
    const r = run(['migrate'], { platform, keyring: 'fail', cwd }, { alias, tier: 'DEV' });
    expect(r.status, r.stderr).toBe(5);
    expect(r.stderr).toContain(MESSAGES[platform]);
    expect(readFileSync(join(cwd, '.sc4sap', 'sap.env'), 'utf8')).toBe(legacy);
    expect(existsSync(join(cwd, '.sc4sap', 'sap.env.legacy'))).toBe(false);
    expect(existsSync(join(cwd, '.sc4sap', 'active-profile.txt'))).toBe(false);
    expect(existsSync(profileDir(alias))).toBe(false);
  });

  it('migrate stores in the OS store and reports passwordStore', () => {
    const cwd = newProject('SAP_URL=https://dev.example:44300\nSAP_USERNAME=U\nSAP_PASSWORD=Legacy2!\n');
    const alias = `${tag}-MIG-OK`;
    const r = run(['migrate'], { platform, keyring: 'ok', cwd }, { alias, tier: 'DEV' });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ passwordStored: 'keychain', passwordStore: STORE_IDS[platform] });
    expect(envOf(alias)).not.toContain('Legacy2!');
  });

  it('keychain-set names the store in its error', () => {
    const r = run(['keychain-set'], { platform, keyring: 'fail' }, { service: 's', account: 'a', password: 'p' });
    expect(r.status).toBe(5);
    expect(r.stderr).toContain(MESSAGES[platform]);
  });
});

describe('password store on linux — plaintext fallback kept', () => {
  it('add falls back to plaintext with a warning', () => {
    const r = run(['add'], { platform: 'linux', keyring: 'fail' }, { alias: 'L-FALLBACK', password: 'Lin1!', ...identity });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain('WARNING: keychain unavailable');
    expect(JSON.parse(r.stdout)).toMatchObject({ passwordStored: 'plaintext-fallback', passwordStore: 'plaintext' });
    expect(envOf('L-FALLBACK')).toMatch(/^SAP_PASSWORD=Lin1!$/m);
  });

  it('set-password and migrate fall back too', () => {
    const s = run(['set-password', 'L-FALLBACK'], { platform: 'linux', keyring: 'missing', prompt: 'Lin2!' });
    expect(s.status, s.stderr).toBe(0);
    expect(JSON.parse(s.stdout).passwordStore).toBe('plaintext');
    const cwd = newProject('SAP_URL=https://dev.example:44300\nSAP_USERNAME=U\nSAP_PASSWORD=Lin3!\n');
    const m = run(['migrate'], { platform: 'linux', keyring: 'fail', cwd }, { alias: 'L-MIG', tier: 'DEV' });
    expect(m.status, m.stderr).toBe(0);
    expect(JSON.parse(m.stdout).passwordStored).toBe('plaintext-fallback');
    expect(existsSync(join(cwd, '.sc4sap', 'sap.env.legacy'))).toBe(true);
  });

  it('a working Secret Service is reported as such', () => {
    const r = run(['add'], { platform: 'linux', keyring: 'ok' }, { alias: 'L-OK', password: 'Lin4!', ...identity });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout).passwordStore).toBe('secret-service');
  });

  it('a profile without a password reports passwordStore none', () => {
    const r = run(['add'], { platform: 'win32', keyring: 'fail' }, { alias: 'NO-PW', ...identity });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ passwordStored: 'none', passwordStore: 'none' });
  });

  it('a cancelled window ends set-password with exit 2', () => {
    const r = run(['set-password', 'L-OK'], { platform: 'darwin', keyring: 'ok', prompt: '' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('password entry cancelled');
  });
});

describe('SAP user and password in one window', () => {
  const { username: _u, ...noUser } = identity;

  it('add with usernamePrompt takes the user from the window and reports it', () => {
    const r = run(['add'], { platform: 'win32', keyring: 'ok', prompt: 'Both1!', user: 'hong01' }, { alias: 'W-ASK', usernamePrompt: true, ...noUser });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, username: 'HONG01', passwordStored: 'keychain' });
    expect(r.stdout).not.toContain('Both1!');
    expect(envOf('W-ASK')).toMatch(/^SAP_USERNAME=HONG01$/m);
    expect(envOf('W-ASK')).toMatch(/^SAP_PASSWORD=keychain:sc4sap\/W-ASK\/HONG01$/m);
    expect(envOf('W-ASK')).not.toContain('Both1!');
  });

  it('a closed window or an unusable user name creates nothing', () => {
    const closed = run(['add'], { platform: 'win32', keyring: 'ok', prompt: '' }, { alias: 'W-ASK-X', usernamePrompt: true, ...noUser });
    expect(closed.status).toBe(2);
    expect(closed.stderr).toContain('password entry cancelled');
    const bad = run(['add'], { platform: 'win32', keyring: 'ok', prompt: 'p', user: 'two words' }, { alias: 'W-ASK-Y', usernamePrompt: true, ...noUser });
    expect(bad.status).toBe(2);
    expect(existsSync(profileDir('W-ASK-X'))).toBe(false);
    expect(existsSync(profileDir('W-ASK-Y'))).toBe(false);
  });

  it('usernamePrompt refuses a username or password sent along', () => {
    const r = run(['add'], { platform: 'win32', keyring: 'ok', prompt: 'p' }, { alias: 'W-ASK-Z', usernamePrompt: true, ...identity });
    expect(r.status).toBe(2);
    expect(existsSync(profileDir('W-ASK-Z'))).toBe(false);
  });

  it('set-password --ask-user changes user and password together; Enter keeps the user', () => {
    const r = run(['set-password', 'W-ASK', '--ask-user'], { platform: 'win32', keyring: 'ok', prompt: 'New1!', user: 'kim02' });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, username: 'KIM02' });
    expect(envOf('W-ASK')).toMatch(/^SAP_USERNAME=KIM02$/m);
    expect(envOf('W-ASK')).toMatch(/^SAP_PASSWORD=keychain:sc4sap\/W-ASK\/KIM02$/m);
    const keep = run(['set-password', 'W-ASK', '--ask-user'], { platform: 'win32', keyring: 'ok', prompt: 'New2!' });
    expect(JSON.parse(keep.stdout).username).toBe('KIM02');
  });

  it('a refused store leaves sap.env as it was', () => {
    const before = envOf('W-ASK');
    const r = run(['set-password', 'W-ASK', '--ask-user'], { platform: 'win32', keyring: 'fail', prompt: 'p', user: 'lee03' });
    expect(r.status).toBe(5);
    expect(envOf('W-ASK')).toBe(before);
  });

  it('the Windows hand-off line decodes the password and the user', () => {
    const b = (s: string) => Buffer.from(s, 'utf8').toString('base64');
    expect(parseWindowsResult(`OK:${b('pä:ss')}`, false)).toBe('pä:ss');
    expect(parseWindowsResult(`OK:${b('pä:ss')}:${b('HONG01')}`, true)).toEqual({ username: 'HONG01', password: 'pä:ss' });
    expect(parseWindowsResult(`OK:${b('pw')}:`, true)).toBeNull();
  });

  it('the macOS user step is a visible dialog with the default answer as argv', () => {
    const args = macDialogArgs('t', 'm', { visible: true, answer: 'HONG01' });
    expect(args.slice(-3)).toEqual(['t', 'm', 'HONG01']);
    expect(args.join(' ')).not.toContain('hidden answer');
  });
});

describe('storeSapPassword (injected platform + keyring)', () => {
  const failing = class {
    setPassword() {
      throw new Error('denied');
    }
  };
  const ok = class {
    setPassword() {}
  };
  const base = { service: 'sc4sap', account: 'A/U', password: 'pw', command: 'add' };

  it('throws PasswordStoreError on win32 / darwin and never returns the plaintext', () => {
    for (const platform of ['win32', 'darwin']) {
      expect(() => storeSapPassword({ ...base, platform, Entry: failing })).toThrow(PasswordStoreError);
      expect(() => storeSapPassword({ ...base, platform, Entry: null })).toThrow(MESSAGES[platform as 'win32' | 'darwin']);
    }
  });

  it('falls back with a warning on linux', () => {
    const warnings: string[] = [];
    const r = storeSapPassword({ ...base, platform: 'linux', Entry: failing, warn: (m: string) => warnings.push(m) });
    expect(r).toEqual({ ref: 'pw', store: 'plaintext' });
    expect(warnings[0]).toContain('plaintext');
  });

  it('returns the keychain reference and store id on success', () => {
    expect(storeSapPassword({ ...base, platform: 'darwin', Entry: ok })).toEqual({ ref: 'keychain:sc4sap/A/U', store: 'macos-keychain' });
    expect(storeSapPassword({ ...base, platform: 'win32', Entry: ok }).store).toBe('windows-credential-manager');
  });
});

describe('macOS password window (osascript)', () => {
  it('passes title and message as argv, untouched by AppleScript quoting', () => {
    const title = 'sc4sap — 개발 "DEV" \\ profile';
    const message = 'SAP password for 홍길동 on "KR-DEV" (it\'s \\n not a newline)';
    const args = macDialogArgs(title, message);
    expect(args.slice(-2)).toEqual([title, message]);
    const script = args.filter((_, i) => args[i - 1] === '-e').join('\n');
    expect(script).not.toContain(title);
    expect(script).not.toContain('system attribute');
    expect(script).toContain('on run argv');
    expect(script).toContain('with hidden answer');
  });

  it('cancel (-128) is null, a password is returned, other failures throw', () => {
    expect(readMacDialogResult({ status: 1, stdout: '', stderr: 'execution error: User canceled. (-128)' })).toBeNull();
    expect(readMacDialogResult({ status: 0, stdout: 'pässwörd "x"\n', stderr: '' })).toBe('pässwörd "x"');
    expect(readMacDialogResult({ status: 0, stdout: '\n', stderr: '' })).toBeNull();
    expect(() => readMacDialogResult({ status: 1, stdout: '', stderr: 'syntax error (-2741)' })).toThrow('osascript exited 1');
    expect(() => readMacDialogResult({ error: new Error('spawn osascript ENOENT') })).toThrow('password prompt unavailable');
  });
});
