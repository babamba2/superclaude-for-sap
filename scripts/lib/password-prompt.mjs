/**
 * Masked password prompt for sap-profile-cli.
 *
 * Opens a window outside the Claude Code chat so the password is typed there
 * and never enters the conversation transcript:
 *   - Windows: a new PowerShell console window (Read-Host -AsSecureString)
 *   - macOS:   osascript `display dialog ... with hidden answer` (title and
 *              message as argv, so no AppleScript escaping is involved)
 *   - Linux:   zenity --password, then kdialog --password
 *
 * Windows hand-off: the visible console cannot write to our stdout pipe, so it
 * saves the SecureString with ConvertFrom-SecureString (DPAPI, current user)
 * to a temp file. The hidden launcher decrypts it, deletes the file and
 * returns the secret over its stdout pipe. No plaintext is written to disk.
 * Title / message are passed through environment variables, never spliced
 * into script text.
 *
 * promptPassword() returns the password string, or null when the user
 * cancels. It throws PasswordPromptUnavailableError when no window can open
 * (headless session, no GUI tool installed).
 *
 * promptCredentials() asks the SAP user name and then the password in the
 * same window (Windows: one console; macOS / Linux: a plain dialog, then the
 * hidden one) and returns { username, password }, or null on cancel. The user
 * name is not secret: on Windows it goes through its own hand-off file next to
 * the DPAPI one and is deleted with it.
 */

import { spawnSync } from 'node:child_process';

const TIMEOUT_MS = 5 * 60 * 1000;

// SAP logon user: up to 12 characters, no blanks / quotes / '=' / backtick (the dotenv line must stay one value).
export const SAP_USER_PATTERN = /^[^\s'"=`]{1,12}$/;

export class PasswordPromptUnavailableError extends Error {
  constructor(detail) {
    super(`password prompt unavailable: ${detail}`);
    this.code = 'ERR_PASSWORD_PROMPT_UNAVAILABLE';
  }
}

// Runs in the visible PowerShell window. With SC4SAP_PW_ASK_USER=1 it first
// asks the SAP user (shown as typed, checked against SC4SAP_PW_USER_PATTERN,
// Enter alone keeps SC4SAP_PW_USER_DEFAULT) and writes it to "<file>.user"
// before the password file, so a closed window leaves neither.
const WINDOWS_CONSOLE_SCRIPT = `
$Host.UI.RawUI.WindowTitle = $env:SC4SAP_PW_TITLE
Write-Host ''
Write-Host $env:SC4SAP_PW_MESSAGE -ForegroundColor Cyan
$askUser = $env:SC4SAP_PW_ASK_USER -eq '1'
if ($askUser) {
  Write-Host 'Type your SAP user, then the password (the password stays hidden). Press Enter after each. Close this window to cancel.'
} else {
  Write-Host 'Input is hidden. Press Enter when done. Close this window to cancel.'
}
Write-Host ''
$user = ''
if ($askUser) {
  $def = $env:SC4SAP_PW_USER_DEFAULT
  while ($true) {
    $label = if ($def) { 'SAP user [' + $def + ']' } else { 'SAP user' }
    $user = ([string](Read-Host $label)).Trim()
    if (-not $user -and $def) { $user = $def }
    if ($user -match $env:SC4SAP_PW_USER_PATTERN) { break }
    Write-Host 'Up to 12 characters, no spaces or quotes.' -ForegroundColor Yellow
  }
}
$secure = Read-Host 'Password' -AsSecureString
if ($secure.Length -gt 0) {
  if ($askUser) {
    [IO.File]::WriteAllText($env:SC4SAP_PW_FILE + '.user', $user.ToUpperInvariant(), (New-Object Text.UTF8Encoding($false)))
  }
  ConvertFrom-SecureString $secure | Set-Content -LiteralPath $env:SC4SAP_PW_FILE -Encoding ASCII
}
`;

// Runs hidden: opens the console window, waits, decrypts the hand-off file.
// Output protocol: "OK:<base64 of UTF-8 password>" (with SC4SAP_PW_ASK_USER=1:
// "OK:<base64 password>:<base64 user>") or "CANCEL".
const WINDOWS_LAUNCHER_SCRIPT = `
$ErrorActionPreference = 'Stop'
$env:SC4SAP_PW_FILE = Join-Path ([IO.Path]::GetTempPath()) ('sc4sap-pw-' + [guid]::NewGuid().ToString('N') + '.txt')
$userFile = $env:SC4SAP_PW_FILE + '.user'
try {
  Start-Process -FilePath 'powershell.exe' -WindowStyle Normal -Wait -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $env:SC4SAP_PW_CONSOLE)
  $askUser = $env:SC4SAP_PW_ASK_USER -eq '1'
  if ((Test-Path -LiteralPath $env:SC4SAP_PW_FILE) -and (-not $askUser -or (Test-Path -LiteralPath $userFile))) {
    $secure = Get-Content -LiteralPath $env:SC4SAP_PW_FILE | ConvertTo-SecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
      $out = 'OK:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($plain))
      if ($askUser) {
        $u = [IO.File]::ReadAllText($userFile, [Text.Encoding]::UTF8).Trim()
        $out = $out + ':' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($u))
      }
      [Console]::Out.Write($out)
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
  } else {
    [Console]::Out.Write('CANCEL')
  }
} finally {
  Remove-Item -LiteralPath $env:SC4SAP_PW_FILE -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $userFile -Force -ErrorAction SilentlyContinue
}
`;

/**
 * Decodes the Windows launcher's "OK:..." line.
 * @param {string} out launcher stdout, starting with "OK:"
 * @param {boolean} askUser whether the window asked the user name too
 * @returns {string|{username: string, password: string}|null} the password, or both; null = an empty entry (cancel)
 */
export function parseWindowsResult(out, askUser) {
  const [pw64, user64] = out.slice(3).split(':');
  const password = Buffer.from(pw64 || '', 'base64').toString('utf8');
  if (!askUser) return password;
  const username = Buffer.from(user64 || '', 'base64').toString('utf8').trim();
  return password && username ? { username, password } : null;
}

function encodePs(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function run(cmd, args, env) {
  return spawnSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
    timeout: TIMEOUT_MS,
    windowsHide: true,
  });
}

function promptWindows(env) {
  const r = run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(WINDOWS_LAUNCHER_SCRIPT)],
    { ...env, SC4SAP_PW_CONSOLE: encodePs(WINDOWS_CONSOLE_SCRIPT) },
  );
  if (r.error) throw new PasswordPromptUnavailableError(r.error.message);
  const out = String(r.stdout || '').trim();
  if (out === 'CANCEL') return null;
  if (out.startsWith('OK:')) return parseWindowsResult(out, env.SC4SAP_PW_ASK_USER === '1');
  throw new PasswordPromptUnavailableError(
    `powershell exited ${r.status}: ${String(r.stderr || '').trim().split('\n')[0] || 'no output'}`,
  );
}

/**
 * osascript arguments for the macOS dialog. Title and message are passed as
 * argv items (`on run argv`), never spliced into the script, so quotes,
 * backslashes and non-ASCII text (em dash, Korean) need no AppleScript
 * escaping; osascript decodes argv as UTF-8 (`system attribute` does not).
 */
export function macDialogArgs(title, message, { visible = false, answer = '' } = {}) {
  // visible = the SAP user step: shown as typed, prefilled with `answer` (argv item 3, no escaping either)
  const dialog = visible
    ? 'display dialog (item 2 of argv) with title (item 1 of argv) default answer (item 3 of argv) with icon note'
    : 'display dialog (item 2 of argv) with title (item 1 of argv) default answer "" with hidden answer with icon note';
  return [
    '-e', 'on run argv',
    '-e', 'activate',
    '-e', `text returned of (${dialog})`,
    '-e', 'end run',
    String(title),
    String(message),
    ...(visible ? [String(answer)] : []),
  ];
}

/** Maps an osascript result to the password, null (cancelled) or an error. */
export function readMacDialogResult(r) {
  if (r.error) throw new PasswordPromptUnavailableError(r.error.message);
  // -128 = user pressed Cancel ("User canceled. (-128)").
  if (r.status !== 0) {
    if (/-128/.test(r.stderr || '')) return null;
    throw new PasswordPromptUnavailableError(
      `osascript exited ${r.status}: ${String(r.stderr || '').trim().split('\n')[0] || 'no output'}`,
    );
  }
  const pw = String(r.stdout || '').replace(/\r?\n$/, '');
  return pw || null;
}

function promptMac(env) {
  return readMacDialogResult(run('osascript', macDialogArgs(env.SC4SAP_PW_TITLE, env.SC4SAP_PW_MESSAGE), {}));
}

function promptLinux(env) {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    throw new PasswordPromptUnavailableError('no graphical display (DISPLAY / WAYLAND_DISPLAY unset)');
  }
  const tools = [
    ['zenity', ['--password', `--title=${env.SC4SAP_PW_TITLE}`]],
    ['kdialog', ['--title', env.SC4SAP_PW_TITLE, '--password', env.SC4SAP_PW_MESSAGE]],
  ];
  for (const [cmd, args] of tools) {
    const r = run(cmd, args, env);
    if (r.error) continue; // not installed
    if (r.status !== 0) return null; // cancelled
    const pw = String(r.stdout || '').replace(/\r?\n$/, '');
    return pw || null;
  }
  throw new PasswordPromptUnavailableError('neither zenity nor kdialog is installed');
}

// The user step is asked again after a wrong entry; after this many tries it counts as cancelled.
const USER_TRIES = 5;
const USER_HINT = 'Up to 12 characters, no spaces or quotes.';

/** macOS / Linux: the visible SAP user dialog, asked until the entry fits SAP_USER_PATTERN; null = cancelled. */
function askUserDialog(env) {
  let hint = '';
  for (let i = 0; i < USER_TRIES; i++) {
    const msg = `${hint}${env.SC4SAP_PW_MESSAGE}\nSAP user:`;
    let raw;
    if (process.platform === 'darwin') {
      raw = readMacDialogResult(run('osascript', macDialogArgs(env.SC4SAP_PW_TITLE, msg, { visible: true, answer: env.SC4SAP_PW_USER_DEFAULT }), {}));
    } else {
      raw = askUserLinux(env, msg);
    }
    if (raw === null) return null;
    const user = String(raw).trim().toUpperCase();
    if (SAP_USER_PATTERN.test(user)) return user;
    hint = `${USER_HINT}\n`;
  }
  return null;
}

function askUserLinux(env, msg) {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    throw new PasswordPromptUnavailableError('no graphical display (DISPLAY / WAYLAND_DISPLAY unset)');
  }
  const tools = [
    ['zenity', ['--entry', `--title=${env.SC4SAP_PW_TITLE}`, `--text=${msg}`, `--entry-text=${env.SC4SAP_PW_USER_DEFAULT}`]],
    ['kdialog', ['--title', env.SC4SAP_PW_TITLE, '--inputbox', msg, env.SC4SAP_PW_USER_DEFAULT]],
  ];
  for (const [cmd, args] of tools) {
    const r = run(cmd, args, env);
    if (r.error) continue; // not installed
    if (r.status !== 0) return null; // cancelled
    return String(r.stdout || '').replace(/\r?\n$/, '');
  }
  throw new PasswordPromptUnavailableError('neither zenity nor kdialog is installed');
}

/**
 * Asks the SAP user name and then the password in one window (Windows: one console; macOS / Linux: the user dialog,
 * then the hidden password dialog). The password never leaves this process except as the return value.
 * @param {{title?: string, message?: string, defaultUser?: string}} opts window title, the line above the fields, and
 *   the user name Enter alone keeps ('' = none, the user must type one)
 * @returns {{username: string, password: string}|null} username upper-cased and matching SAP_USER_PATTERN; null = cancelled
 * @throws {PasswordPromptUnavailableError} when no window can open
 */
export function promptCredentials({ title = 'sc4sap', message = 'SAP logon', defaultUser = '' } = {}) {
  const def = SAP_USER_PATTERN.test(String(defaultUser).trim()) ? String(defaultUser).trim().toUpperCase() : '';
  const hook = globalThis.__sc4sapTestHooks?.prompt;
  let r;
  if (hook) {
    r = hook({ title, message, askUser: true, defaultUser: def });
  } else {
    const env = { SC4SAP_PW_TITLE: title, SC4SAP_PW_MESSAGE: message, SC4SAP_PW_USER_DEFAULT: def };
    if (process.platform === 'win32') {
      r = promptWindows({ ...env, SC4SAP_PW_ASK_USER: '1', SC4SAP_PW_USER_PATTERN: SAP_USER_PATTERN.source });
    } else {
      const username = askUserDialog(env);
      if (!username) return null;
      const password = process.platform === 'darwin' ? promptMac(env) : promptLinux(env);
      r = password ? { username, password } : null;
    }
  }
  if (!r || typeof r !== 'object' || !r.password) return null;
  const username = String(r.username || '').trim().toUpperCase();
  // a name the window let through but the pattern refuses is treated as no answer, never written to sap.env
  return SAP_USER_PATTERN.test(username) ? { username, password: String(r.password) } : null;
}

export function promptPassword({ title = 'sc4sap', message = 'Enter SAP password' } = {}) {
  // Test suite only (tests/fixtures/password-store-preload.mjs): a fake window.
  const hook = globalThis.__sc4sapTestHooks?.prompt;
  if (hook) return hook({ title, message });
  const env = { SC4SAP_PW_TITLE: title, SC4SAP_PW_MESSAGE: message };
  if (process.platform === 'win32') return promptWindows(env);
  if (process.platform === 'darwin') return promptMac(env);
  return promptLinux(env);
}
