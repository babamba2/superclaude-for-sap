/**
 * Evidence guard helper — plain work on a project's result folders.
 *
 * A project keeps its skill results in `<project>/.sc4sap/work|program|cbo/…`. That folder shares its name with
 * the sc4sap home (`~/.sc4sap`: profiles, keys), so the guard's home checks also refused `ls`, `cat *.abap` or a
 * plugin script on result files. `neutralWorkPaths` gives the guard the command with those paths renamed, so they
 * no longer read as the home. It does so only when the WHOLE command is understood:
 *
 *   - every part (split at ; && || | and line breaks) is a listed read program, `cd`, `mkdir`, a plain copy, a
 *     variable with a fixed text, or `node` with a script of this plugin;
 *   - every `.sc4sap` in it is a project's work / program / cbo folder: not the sc4sap home, not a link to it;
 *   - no `..`, no output redirection (except to the null device), no command substitution, no unknown variable;
 *   - no path — also taken relative to each `cd` — is one of the evidence files the guard protects.
 *
 * Long commands (over MAX_CHARS / MAX_WORDS) are not looked at: the hook has seconds, and a hook that runs out of
 * time refuses nothing.
 *
 * Anything else comes back unchanged and meets the checks as before. Nothing is allowed here: every check of the
 * guard still runs on the renamed text. No I/O except resolving links.
 */

import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

const WORK_NAME = /\.sc4sap(?=[\\/]+(?:work|program|cbo)(?:[\\/\s"';|&)]|$))/gi;
const MAX_CHARS = 4000;
const MAX_WORDS = 200;
const MAX_BASES = 4;
// a variable the shell or a program reads itself changes what the other words mean
const SHELL_VAR = /^(?:CDPATH|PATH|HOME|PWD|OLDPWD|IFS|ENV|BASH_ENV|BASHOPTS|SHELLOPTS|GLOBIGNORE|PATHEXT|TMP|TEMP|TMPDIR|LD_\w*|NODE_\w*|\w*_OPTIONS|\w*_OPTS)$/i;
const slash = (p) => String(p).replace(/\\/g, '/');
const native = (p) => (process.platform === 'win32' ? p.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:') : p);

// programs that only read, by name; a check returns false for the options that write or run something
const noOption = (re) => (args) => !args.some((a) => re.test(a.text));
const always = () => true;
const READERS = {
  ls: always, cat: always, head: always, tail: always, wc: always, grep: always, egrep: always, fgrep: always,
  diff: always, cmp: always, cut: always, tr: always, stat: always, du: always, pwd: always, echo: always, jq: always,
  true: always, basename: always,
  rg: noOption(/^--(?:pre|hostname-bin)/),
  sort: noOption(/^-(?:-|[a-zA-Z]*[oT])/),
  uniq: (args) => args.every((a) => a.text.startsWith('-')), // a second name is an output file
  find: noOption(/^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls|L|H|follow|files0-from)$/),
  sed: (args) => args.length >= 2 && args[0].text === '-n' && /^\d+(?:,(?:\d+|\$))?p$/.test(args[1].text) && !args.slice(2).some((a) => a.text.startsWith('-')),
  'get-childitem': always, gci: always, dir: always, 'get-content': always, gc: always, type: always,
  'select-string': always, sls: always, 'measure-object': always, 'select-object': always, 'sort-object': always,
};
const CD = new Set(['cd', 'pushd', 'set-location', 'sl', 'chdir']);
const COPY = new Set(['cp', 'copy-item', 'cpi', 'copy']);
// folders whose files the evidence hook, pt.mjs or the MCP server write: never a copy target
const GUARDED_DIR = /(?:^|\/)(?:program\/[^/]+\/test|mcp-output|impact|evidence|program-test)(?:\/|$)/i;

/**
 * Splits a command into parts of words. null = syntax this does not follow.
 * word: { text, glob (an unquoted wildcard), quoted }
 */
export function parseCommand(command, tool = 'Bash') {
  const ps = tool === 'PowerShell';
  const s = String(command).replace(/\r\n/g, '\n');
  // PowerShell also ends texts at typographic quotes and splits at other blanks; --% stops its parsing
  if (ps && /[\u2013-\u2015\u2018-\u201E\u00A0\u0085\u2028\u2029]|--%|::/.test(s)) return null;
  if (/[\r\f\v]/.test(s)) return null;
  const wordEnds = (i) => !ps || i >= s.length || /[\s;|&]/.test(s[i]); // PowerShell: a text directly followed by more
  const parts = [];
  const vars = new Map();
  let words = [];
  let w = null;
  const open = () => (w ??= { text: '', glob: false, quoted: false });
  const endWord = () => { if (w) words.push(w); w = null; };
  const endPart = () => {
    endWord();
    if (!words.length) return true;
    const set = !ps && words.length === 1 && !words[0].glob && words[0].text.match(/^([A-Za-z_]\w*)=(.*)$/s);
    if (set && words[0].assign && SHELL_VAR.test(set[1])) return false;
    if (set && words[0].assign) vars.set(set[1], set[2]);
    else if (words.some((x) => x.assign && words[0] === x)) return false; // NAME=value <command>
    else parts.push(words);
    if (set && words[0].assign) parts.push([{ text: '', glob: false, quoted: true, value: set[2] }]);
    words = [];
    return true;
  };
  const variable = (i) => {
    const m = s.slice(i).match(/^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/);
    if (ps || !m || !vars.has(m[1] ?? m[2])) return null;
    return { value: vars.get(m[1] ?? m[2]), length: m[0].length };
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0 || !wordEnds(end + 1)) return null;
      open().text += s.slice(i + 1, end);
      w.quoted = true;
      i = end;
    } else if (c === '"') {
      open().quoted = true;
      for (i++; s[i] !== '"'; i++) {
        if (i >= s.length || s[i] === '`') return null;
        if (s[i] === '$') {
          const v = variable(i);
          if (!v) return null;
          w.text += v.value;
          i += v.length - 1;
        } else if (!ps && s[i] === '\\' && /[$`"\\\n]/.test(s[i + 1] || '')) {
          if (s[i + 1] === '\n') return null;
          w.text += s[++i];
        } else w.text += s[i];
      }
      if (!wordEnds(i + 1)) return null;
    } else if (c === '\\' && !ps) {
      // only an escaped quote ('\'' inside a single-quoted text) is followed
      if (!/['"]/.test(s[i + 1] || '')) return null;
      open().text += s[++i];
      w.quoted = true;
    } else if (c === '$') {
      const v = variable(i);
      if (!v || /[\s*?[\]]/.test(v.value)) return null;
      open().text += v.value;
      i += v.length - 1;
    } else if (/^\d?>/.test(s.slice(i)) && (c === '>' || !w)) {
      const m = s.slice(i).match(ps ? /^\d?>\s*\$null(?=[\s;|)]|$)/i : /^\d?>(?:&[12](?=[\s;|]|$)|\s*\/dev\/null(?=[\s;|&]|$))/);
      if (!m) return null;
      endWord();
      i += m[0].length - 1;
    } else if (c === ' ' || c === '\t') endWord();
    else if (c === '\n' || c === ';' || c === '|') {
      if (!endPart()) return null;
      if (c === '|' && s[i + 1] === '|') i++;
      else if (c === '|' && s[i + 1] === '&') return null;
    } else if (c === '&') {
      if (s[i + 1] !== '&' || !endPart()) return null;
      i++;
    } else if (/[`(){}<>!^]/.test(c) || (c === '#' && !w) || (ps && /[@,]/.test(c))) return null;
    else {
      open();
      if (/[*?[\]]/.test(c)) w.glob = true;
      if (c === '=' && !w.quoted && !words.length && /^[A-Za-z_]\w*$/.test(w.text)) w.assign = true;
      w.text += c;
    }
  }
  return endPart() ? parts : null;
}

/** the deepest existing folder of `p` with links resolved, plus the rest */
function realOf(p) {
  for (let cur = p; ; cur = dirname(cur)) {
    try { return resolve(realpathSync(cur), p.slice(cur.length).replace(/^[\\/]+/, '')); } catch { /* not there yet */ }
    if (dirname(cur) === cur) return p;
  }
}

/**
 * The command with the `.sc4sap` of its project work folders renamed, or the command unchanged.
 * @param {string} command
 * @param {{cwd?: string, tool?: string, home: string, isProtected: (s: string) => boolean, pluginRoot: string, within: (child: string, parent: string) => boolean}} o
 */
export function neutralWorkPaths(command, o) {
  const raw = String(command);
  WORK_NAME.lastIndex = 0;
  if (raw.length > MAX_CHARS || !WORK_NAME.test(raw)) return command;
  const parts = parseCommand(raw, o.tool);
  if (!parts || parts.reduce((n, p) => n + p.length, 0) > MAX_WORDS) return command;
  // `cd a || cd b`: which folder the rest runs in is open
  if (raw.includes('||') && parts.some((p) => CD.has(p[0].text.toLowerCase()))) return command;
  const bases = [slash(native(o.cwd || process.cwd()))];
  const abs = (p, base) => slash(resolve(native(base), native(p.replace(/^~(?=\/|$)/, () => slash(homedir())))));
  // the default home counts even when SC4SAP_HOME_DIR points elsewhere: it may still hold profiles
  const homes = [o.home, resolve(homedir(), '.sc4sap')];
  const realHomes = homes.map(realOf);
  const known = new Map();
  const inHome = (p) => {
    if (!known.has(p)) { const real = realOf(p); known.set(p, homes.some((h) => o.within(p, h)) || realHomes.some((h) => o.within(real, h))); }
    return known.get(p);
  };
  const fixed = (p) => { const i = p.search(/[*?[]/); return i < 0 ? p : p.slice(0, p.lastIndexOf('/', i) + 1); };

  /** a word (or a piece of one) is no path into the home, no evidence file, and any `.sc4sap` is a work folder */
  const safePiece = (text) => {
    const p = slash(text);
    if (/(?:^|[/=\s])\.\.(?:\/|\s|$)/.test(p)) return false;
    if (/^~[^/]/.test(p)) return false;
    if (/^(?:[\w-]+=)?\/\/|(?:^|=)\/(?:proc|cygdrive|dev\/fd)(?:\/|$)/i.test(p)) return false; // other spellings of a drive
    if (o.tool === 'PowerShell' && /^-\w+:/.test(p)) return false; // -Path:<value>
    if (/\.sc4sap(?=[/\s"';]|$)/i.test(p)) {
      const root = p.match(/^(.*?)\.sc4sap\/(?:work|program|cbo)(?=\/|$)/i);
      if (!root || (root[1] && !root[1].endsWith('/')) || /[*?[]/.test(root[0])) return false;
      if (/\.sc4sap(?=\/|$)/i.test(p.slice(root[0].length))) return false;
    }
    return bases.every((b) => {
      const full = abs(p, b);
      if (o.isProtected(p) || o.isProtected(full)) return false;
      return !inHome(abs(fixed(p) || '.', b));
    });
  };
  const piecesOf = (text) => (/^\s*[[{]/.test(text) ? text.split('"') : /^[\w-]+=/.test(text) ? [text, text.slice(text.indexOf('=') + 1)] : [text]);
  const safeWord = (word) => piecesOf(word.value ?? word.text).every(safePiece);

  let last = bases[0];
  for (const words of parts) {
    if (words[0].value !== undefined) { if (!safeWord(words[0])) return command; continue; }
    const name = words[0].text.toLowerCase().replace(/\.exe$/, '');
    const args = words.slice(1);
    if (words[0].glob || !args.every(safeWord)) return command;
    if (CD.has(name)) {
      if (args.length !== 1 || args[0].glob || args[0].text.startsWith('-') ) return command;
      for (const b of bases.map((x) => abs(args[0].text, x))) if (!bases.includes(b)) bases.push(b);
      last = abs(args[0].text, last);
      if (bases.length > MAX_BASES) return command;
      if (bases.some(inHome)) return command;
    } else if (COPY.has(name)) {
      const names = args.filter((a) => !a.text.startsWith('-'));
      if (args.some((a) => a.text.startsWith('-') && !/^-(?:[nfpvu]+|Force)$/.test(a.text)) || names.length < 2) return command;
      const to = names.pop();
      if (to.glob) return command;
      for (const b of bases) {
        const target = abs(to.text, b);
        if (GUARDED_DIR.test(target)) return command;
        for (const from of names) {
          // a wildcard could bring a file with a protected name into a result folder
          if (from.glob && /\/\.sc4sap(?:\/|$)/i.test(target)) return command;
          if (o.isProtected(`${target}/${slash(from.text).split('/').pop()}`)) return command;
        }
      }
    } else if (name === 'mkdir') {
      if (args.some((a) => a.glob || (a.text.startsWith('-') && a.text !== '-p'))) return command;
    } else if (name === 'node') {
      const script = args[0];
      if (!script || args.some((a) => a.glob || /[*?]/.test(a.text))) return command;
      // from inside a result folder a relative --out could name an evidence file the script itself completes
      if (bases.slice(1).some((b) => /\/\.sc4sap(?:\/|$)/i.test(b))) return command;
      const p = abs(script.text, last);
      const own = /\.[cm]?js$/i.test(p) && (o.within(p, `${o.pluginRoot}/scripts`) || p.toLowerCase() === slash(`${o.pluginRoot}/bin/sc4sap-cli.cjs`).toLowerCase());
      if (!own || /\/record\.mjs$/i.test(p)) return command; // record.mjs writes the ledger from its input
    } else if (!Object.hasOwn(READERS, name) || !READERS[name](args)) return command;
  }
  return raw.replace(WORK_NAME, 'sc4sap_project');
}
