import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
// @ts-expect-error — plain .mjs module without type declarations
import { NO_DETOUR, decide, dropEscapedQuotes } from '../../scripts/evidence/guard.mjs';

const ROOT = resolve(__dirname, '..', '..');
const slash = (p: string) => p.replace(/\\/g, '/');
const HOME = slash(homedir());
const PLUGIN = slash(ROOT);
// the standalone app's workspace (a sibling of the home) and an ordinary project folder
const APP = `${HOME}/.sc4sap-app/workspace`;
const PROJECT = process.platform === 'win32' ? 'C:/Work/my-project' : '/work/my-project';
const run = (command: string, cwd = PROJECT, tool_name = 'Bash') => decide({ tool_name, tool_input: { command }, cwd });
const W = '.sc4sap/work/DEV1';
const RUN = `${W}/program/ZP/test/20260101-101010`;

describe('evidence guard — result folders of a project', () => {
  const pass = [
    `ls ${W}/cbo/SD/ZSD`,
    `cat ${W}/mcp-output/src/zp.prog/*.abap | head -50`,
    `cd "${APP}/${W}/program/ZP" && ls -la && wc -c *`,
    `cd ${W}/mcp-output/src; grep -n "FORM read" *.abap 2>/dev/null | head`,
    `D="${APP}/${W}/cbo/SD/ZSD"; ls "$D"; cat "$D/walk.json" | head -c 300`,
    `diff -r ${W}/a ${W}/b`,
    `find ${W}/cbo -name "*.json"`,
    `sed -n '10,20p' ${W}/mcp-output/src/zp.abap`,
    `cp ${W}/mcp-output/src/zp.prog/*.abap /tmp/copies`,
    `mkdir -p ${W}/notes && cp /tmp/a.html ${W}/notes/b.html`,
    `cd "${PLUGIN}" && R="${APP}/${W}/x"; node scripts/program-test/pt.mjs abap-rows --run "$R" --table ZT 2>&1 | head -120`,
    `cd "${APP}" && node "${PLUGIN}/scripts/graph/build-walk.mjs" --dir "${W}/cbo/SD/ZSD" --package ZSD --module SD`,
  ];
  for (const c of pass) it(`passes: ${c.slice(0, 90)}`, () => { expect(run(c)).toBeNull(); expect(run(c, APP)).toBeNull(); });

  it('a plain look at the user folder still passes', () => {
    for (const c of ['ls -la ~', 'ls -lart ~/', 'diff ~/a.txt b.txt', 'ls -R src']) expect(run(c), c).toBeNull();
  });

  it('passes the PowerShell forms', () => {
    expect(run(`Get-ChildItem ${W.replace(/\//g, '\\')}\\cbo -Recurse`, PROJECT, 'PowerShell')).toBeNull();
    expect(run(`cd "${W}/cbo"; Get-Content *.json 2>$null`, PROJECT, 'PowerShell')).toBeNull();
  });

  const refused: [string, string?][] = [
    // the home, its profiles and keys — alone or next to a work folder
    ['cd ~/.sc4sap && ls'], ['ls -R ~/.sc4sap'], ['cat ~/.sc4sap/profiles/*/sap.env'],
    [`cat ${W}/*.json; cat ~/.sc4sap/profiles/*/sap.env`],
    [`cd ${W}/cbo && cat ~/.sc4sap/*`],
    ['cat ~/.sc4sap/work/*'], ['cd ~/.sc4sap/work && cat *'],
    ['cat .sc4sap/work/*', HOME], ['cd .sc4sap/program && ls', HOME],
    [`cat "${HOME}/.sc4sap/work/DEV1/../../profiles/DEV1/sap.env" *`],
    [`cat ${W}/../../../.sc4sap/x/*`], [`cd ${W} && cd ../.. && cat *`],
    [`P="${HOME}/.sc4sap/work"; cat "$P"/*`],
    // legacy project files next to the work folders keep the old rules
    ['cat .sc4sap/*'], ['cat .sc4sap/w*/x'], ['cd .sc4sap && cat *'], [`cat .sc4sap/{work,profiles}/*`],
    // evidence: named directly, through cd, or by copying a file in
    [`cat ${RUN}/rows/*.json`], [`cd ${RUN} && cat rows/a.json`], [`cd ${W}/program/ZP/test && cat 20260101-101010/state.json`],
    [`cp /tmp/x/*.json ${RUN}`], [`cd ${RUN} && cp /tmp/state.json .`],
    [`cd ${W} && cp /tmp/biz.json mcp-output/biz/`], [`cp /tmp/x/* .sc4sap/program/ZP/`],
    [`cd .sc4sap/program && cp /tmp/receipt.json ZP`], [`cp -r /tmp/tree/* ${W}`], [`cp -t ${W} /tmp/x/*`],
    // anything that writes, runs something else or cannot be followed
    [`cd ${W} && echo x > program/ZP/receipt.json`], [`cd ${W}/cbo && echo "{}" > walk.json`],
    [`cd ${W}/cbo && node -e "1"`], [`node -e "require('fs').readFileSync('${W}/x')"`], [`python -c "open('${W}/x')"`],
    [`cd ${W} && node build.mjs`], [`cd ${W} && node /tmp/scripts/graph/build-walk.mjs --dir .`],
    [`cd ${W} && for f in *; do cat $f; done`], [`cd ${W} && cat $(ls)`], [`cd ${W} && cat \`ls\``],
    [`cd ${W} && cat $UNKNOWN/x`], [`cd ${W} && ls & cat x`], [`cd ${W} && xargs cat`], [`cd ${W} && tee x`],
    [`find ${W}/* -exec cat {} +`], [`find ${W}/* -delete`], [`find -L ${W}/*`], [`cd ${W} && sort -o program/x a`],
    [`cd ${W} && uniq a b`], [`cd ${W} && sed -i s/a/b/ x`], [`cd ${W} && sed -n 'w out' x`], [`cd ${W} && rg --pre sh x`],
    [`cd ${W} && ln -s ~/.sc4sap x`], [`cd ${W} && rm -rf *`], [`FOO=1 cat ${W}/*`],
    // variables the shell reads itself, other spellings of a drive, a script run from inside a result folder
    [`CDPATH=/c/Work/p/.sc4sap/program; cd ZP && cp /tmp/r.json receipt.json`], [`CDPATH=${HOME}; cd .sc4sap/work && cat *`], [`PATH=/tmp/x; ls ${W}/*`],
    [`cat ${W}/*.json | node "${PLUGIN}/scripts/evidence/record.mjs"`], ['diff -r ~ x'], ['ls -R ~'], ['ls -lR ~/'],
    ['ls /proc/cygdrive/c/Users/u/.sc4sap/work/*'], ["ls '//localhost/c$/Users/u/.sc4sap/work/'*"],
    [`cd .sc4sap/program && node "${PLUGIN}/scripts/lib/sap-batch.mjs" --plan p.json --out ZP`], [`cd ${W} || cd ${W}/a; cat *`], [`cat <<EOF ${W}/*\nEOF`],
  ];
  for (const [c, cwd] of refused) it(`refuses: ${c.slice(0, 90)}`, () => { expect(run(c, cwd)).toBeTruthy(); });

  it('refuses PowerShell detours', () => {
    for (const c of [`cd ${W}; cat $x/*`, `Copy-Item C:/x/* ${W} -Recurse`, `cd ${W}; & ./x.ps1`, `cd ${W}; Get-Content (ls)`,
      'cd .sc4sap/program/ZP; echo \'\u2019; Set-Content receipt.json x #\'', `cd ${W}; ls --% "x`,
      "cd .sc4sap/program/ZP; echo 'a'#'\nSet-Content receipt.json y #'", `cd ${W}; echo x\rnode x.mjs`, `cat FileSystem::${W}/*`, `sls 'x'${W}/*`, `Get-Content \u2013Path:${W}/*`, `cat x,${HOME}/.sc4sap/work/A/*`,
      'Get-ChildItem -Path:~/.sc4sap/work -Recurse', 'cd .sc4sap/program; cp a.json,receipt.json ZP']) expect(run(c, PROJECT, 'PowerShell'), c).toBeTruthy();
  });

  it('the default home stays protected when SC4SAP_HOME_DIR points elsewhere', () => {
    const old = process.env.SC4SAP_HOME_DIR;
    process.env.SC4SAP_HOME_DIR = join(tmpdir(), 'other-sc4sap-home');
    try {
      for (const c of ['cat ~/.sc4sap/work/*', 'cd ~/.sc4sap/program/ZP && ls', `cat "${HOME}/.sc4sap/cbo/"*`]) expect(run(c), c).toBeTruthy();
    } finally {
      if (old === undefined) delete process.env.SC4SAP_HOME_DIR; else process.env.SC4SAP_HOME_DIR = old;
    }
  });

  it('refuses a project .sc4sap folder that is a link to the home', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gw-'));
    const old = process.env.SC4SAP_HOME_DIR;
    try {
      const home = join(dir, 'home', '.sc4sap');
      mkdirSync(join(home, 'work'), { recursive: true });
      mkdirSync(join(dir, 'p'));
      process.env.SC4SAP_HOME_DIR = home;
      symlinkSync(home, join(dir, 'p', '.sc4sap'), 'junction');
      expect(run('cat .sc4sap/work/*', join(dir, 'p'))).toBeTruthy();
    } finally {
      if (old === undefined) delete process.env.SC4SAP_HOME_DIR; else process.env.SC4SAP_HOME_DIR = old;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('names the form that passes when result files are refused', () => {
    expect(run(`cd ${W} && for f in *; do cat $f; done`)).toContain('Read / Glob / Grep');
  });
});

describe('evidence guard — PowerShell lists of result files', () => {
  const SRC = `${PROJECT}/${W}/cli-output/src`;
  const [A, B] = [`${SRC}/zp.prog/zp.prog.abap`, `${SRC}/zp_top.incl.abap`];
  // some hosts name every shell "Bash", also when it is PowerShell
  const both = (c: string, cwd = PROJECT) => [run(c, cwd, 'PowerShell'), run(c, cwd, 'Bash')];

  it('passes a quoted list when every item is a result file', () => {
    for (const c of [
      String.raw`Select-String -Path '${A}','${B}' -Pattern '\b(FROM|JOIN|UPDATE|INSERT|MODIFY|DELETE|TABLES)\b'`,
      String.raw`Select-String -Path '${A}', "${B}" -Pattern '^\s*[A-Z]+.*FROM' | Select-Object -First 20`,
      `Select-String -Path '${A}' , '${B}' -Pattern 'FROM','JOIN'`,
      `Get-Content '${A.replace(/\//g, '\\')}','${B.replace(/\//g, '\\')}' -Raw`,
      `Get-Content -LiteralPath '${W}/a.txt','${W}/b.txt' -ErrorAction SilentlyContinue`,
    ]) expect(both(c), c).toEqual([null, null]);
    // the list may go on after a line break; aliases are read as cmdlets only in PowerShell
    for (const c of [`Select-String -Path '${A}',\n  '${B}' -Pattern 'x.*'`, `sls 'x.*' '${A}','${B}'`, `gc '${A}','${B}' -Raw`]) expect(run(c, PROJECT, 'PowerShell'), c).toBeNull();
  });

  it('refuses a list with one item that is no result file', () => {
    for (const bad of [
      '~/.sc4sap/config.json', `${HOME}/.sc4sap/work/DEV1/x`, '~/.sc4sap/profiles/DEV1/sap.env', `${HOME}/.sc4sap/profiles/DEV1`, 'profiles/DEV1/mask.key',
      '~', '~/', HOME, `${HOME}/.sc4sap`, `${W}/../../../.sc4sap/x`, `${W}/../x`, `${RUN}/state.json`, '.sc4sap/evidence/x.jsonl', '.sc4sap/config.json', '~/.sc4*/prof*/*/sap.env',
    ]) {
      for (const list of [`'${A}','${bad}'`, `'${bad}','${A}'`, `'${A}', "${bad}", '${B}'`]) {
        for (const c of [`Select-String -Path ${list} -Pattern 'x'`, `Get-Content ${list} -Raw`]) for (const r of both(c)) expect(r, c).toBeTruthy();
      }
    }
    expect(run(`Get-Content '${A}','~/.sc4sap/config.json'`, PROJECT, 'PowerShell')).toContain('the list item "~/.sc4sap/config.json"');
  });

  it('refuses a list it cannot follow, and one given to another program', () => {
    for (const list of [`${A},${B}`, `'${A}',${B}`, `${A},'${B}'`, `'${A}',,'${B}'`, `'${A}','${B}',`, `'${A}','${B}'x`, `x'${A}','${B}'`, `'${A}',$x`, `'${A}',"$x"`, `@('${A}','${B}')`, `'${A}','${B}`]) {
      for (const r of both(`Select-String -Path ${list} -Pattern 'x'`)) expect(r, list).toBeTruthy();
    }
    for (const c of [`cp 'C:/x/receipt.json','C:/x/b' ${W}/* `, `node '${PLUGIN}/scripts/graph/build-walk.mjs','x' ${W}/*`, `cd '${W}/a','${W}/b'; gc *`, `find '${W}/a','-delete' -name *`]) expect(run(c, PROJECT, 'PowerShell'), c).toBeTruthy();
  });
});

describe('evidence guard — which options count as recursive', () => {
  const FILE = '~/.sc4sap/config.json';
  const A = `${W}/a.abap`;
  it('a read parameter of a cmdlet is not recursive', () => {
    for (const c of [`Select-String -Path ${FILE} -Pattern alias`, `Get-Content ${FILE} -Raw`, `Get-Content -LiteralPath '${FILE}' | Select-Object -First 5`]) {
      for (const tool of ['Bash', 'PowerShell']) expect(run(c, PROJECT, tool), c).toBeNull();
    }
  });
  it('recursive forms stay refused, short, bundled or spelled out', () => {
    for (const o of ['-r', '-R', '-rec', '-Rec', '-recurse', '-Recurse', '-Recurse:$true', '-r:$true', '\u2013Recurse']) {
      for (const c of [`Get-ChildItem ~/.sc4sap ${o}`, `gci ${o} ~/.sc4sap/x`, `Get-Content ${FILE} -Raw ${o}`]) for (const tool of ['Bash', 'PowerShell']) expect(run(c, PROJECT, tool), c).toBeTruthy();
    }
    // from the user folder, which holds the home
    for (const c of ['gci ~ -rec:$true', 'gci ~ \u2013Recurse', 'ls ~ -recurse', 'ls ~ -rec', `ls '~','${A}' -recurse`]) expect(run(c, PROJECT, 'PowerShell'), c).toBeTruthy();
    expect(run('ls -1R ~')).toBeTruthy();
    // `-Raw` and `-raw` are bundles with r for grep
    for (const o of ['-r', '-rn', '-nr', '-Rn', '-raw', '-Raw', '-r1', '--recursive', '--recurs', '--dereference-recursive', '-d recurse', '--directories=recurse']) expect(run(`grep ${o} x ~/.sc4sap/x`), o).toBeTruthy();
    for (const c of ['ls -lR ~/.sc4sap/x', 'ls -1R ~/.sc4sap/x', 'cat a | grep -Raw x ~/.sc4sap/x', "Select-String 'x' a; grep -Raw x ~/.sc4sap/x", 'x=-Raw; grep $x y ~/.sc4sap/x']) expect(run(c), c).toBeTruthy();
  });
  it('the refusal names what matched', () => {
    expect(run('grep -rn x ~/.sc4sap/x')).toContain('the option -rn counts as recursive');
    expect(run('cat ~/.sc4sap/x*')).toMatch(/wildcard/);
    expect(run('zip a.zip .sc4sap/x')).toContain('"zip" takes a whole folder');
    const unread = run(`Select-String -Path ${W}/a.txt,${W}/b.txt -Pattern x`, PROJECT, 'PowerShell');
    expect(unread).toContain('could be a recursive one');
    expect(unread).toContain('every path in quotes');
    expect(unread).not.toContain('no wildcard');
  });
});

describe('evidence guard — time', () => {
  it('long commands are judged well inside the hook limit of 5 seconds', () => {
    for (const filler of [' a/b'.repeat(2500), ' a/b'.repeat(900), ` '{"x":"${'y/z '.repeat(7000)}"}'`]) {
      const t = Date.now();
      expect(run(`cd ${W}; cd a; cd b; cd c; echo${filler}; cat ~/.sc4sap/profiles/*/sap.env`)).toBeTruthy();
      expect(Date.now() - t).toBeLessThan(2000);
    }
  });
});

describe('evidence guard — a failing check refuses, and says not to go around it', () => {
  const hook = (input: string) => JSON.parse(spawnSync(process.execPath, [join(ROOT, 'scripts/evidence/guard.mjs')], { input, encoding: 'utf8' }).stdout);
  it('a character class that is no valid pattern does not crash the check', () => {
    expect(run(String.raw`grep -P '[\x{AC00}-\x{D7AF}\x{3040}-\x{30FF}]' notes.md`)).toBeNull();
    expect(run(String.raw`cat ~/.sc4sap/profiles/[\x{AC00}-\x{D7AF}]*/mas?.key`)).toBeTruthy();
  });
  it('unreadable input is refused', () => {
    expect(hook('{not json').hookSpecificOutput.permissionDecision).toBe('deny');
  });
  it('every refusal carries the no-detour sentence; an allowed call stays silent', () => {
    const r = hook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cat ~/.sc4sap/profiles/*/sap.env' }, cwd: PROJECT }));
    expect(r.hookSpecificOutput.permissionDecisionReason).toContain(NO_DETOUR);
    expect(hook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: PROJECT })).hookSpecificOutput).toBeUndefined();
  });
  it("an escaped quote in a quoted SQL text is not the root folder", () => {
    expect(run(String.raw`node "${PLUGIN}/x.cjs" call GetSqlQuery --args '{"sql_query":"SELECT NAME FROM TRDIR WHERE NAME LIKE '\''Z%0280%'\''"}'`)).toBeNull();
    // a comment, heredoc or line break changes what a quote means: such a text stays as it is
    for (const c of ["# it's\ncat 'C:\\Users\\u\\'.sc4*/prof*/*/sap.env #'", "cat <<E 'a'\\''b'", "echo $'a\\'b'"]) expect(dropEscapedQuotes(c)).toBe(c);
    expect(run(`# it's\ncat '${homedir()}\\'.sc4*/prof*/*/sap.env #'`)).toBeTruthy();
    // a backslash inside single quotes is a real one
    expect(dropEscapedQuotes(String.raw`cat C:'\''Users'`)).toBe(String.raw`cat C:'\''Users'`);
  });
});

describe('commands written in the skill, agent and rule documents', () => {
  const mds: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name.endsWith('.md')) mds.push(f);
    }
  };
  for (const d of ['skills', 'agents', 'common']) if (existsSync(join(ROOT, d))) walk(join(ROOT, d));
  const PROGRAMS = '(?:node|python3?|cp|mv|mkdir|cat|ls|cd|find|grep|sed|jq|rm)';
  const commandsOf = (text: string) => {
    const t = text.replace(/\r\n/g, '\n');
    const out = new Set<string>();
    for (const m of t.matchAll(/```(?:bash|sh|shell|powershell|console)?\n([\s\S]*?)```/g)) {
      for (const l of m[1].replace(/\\\n\s*/g, ' ').split('\n')) if (new RegExp(`^\\s*(?:\\$ )?${PROGRAMS}\\s`).test(l)) out.add(l.trim().replace(/^\$ /, '').replace(/\s+#.*$/, ''));
    }
    for (const m of t.replace(/```[\s\S]*?```/g, '').matchAll(new RegExp(`\`(${PROGRAMS}\\s[^\`\\n]{4,})\``, 'g'))) out.add(m[1]);
    return out;
  };
  /** placeholders filled as an agent would: plugin path, project, a result folder; [optional parts] written out */
  const fill = (c: string, cwd: string) => c
    .replace(/<PLUGIN_ROOT>|\$\{?CLAUDE_PLUGIN_ROOT\}?|<plugin[^>]*>/gi, PLUGIN)
    .replace(/<PROJECT>|<project[^>]*>|<cwd>/gi, cwd)
    .replace(/<cd-dir>/g, cwd)
    .replace(/<(?:DIR|UDIR|SCOPE_DIR|AB|run|RUN|out|OUT|dir|folder|path|abs[^>]*)>/g, `${cwd}/${W}/cbo/SD/ZSD`)
    .replace(/<alias>/gi, 'DEV1')
    .replace(/<[A-Za-z][^<>\n]{0,60}>/g, 'X1')
    .replace(/\[(--?[^[\]]*)\]/g, '$1');

  it('all pass the guard, in a project and in the app workspace', () => {
    expect(mds.length).toBeGreaterThan(100);
    const bad: string[] = [];
    let n = 0;
    for (const f of mds) {
      for (const c of commandsOf(readFileSync(f, 'utf8'))) {
        n++;
        for (const cwd of [PROJECT, APP]) {
          const r = decide({ tool_name: 'Bash', tool_input: { command: fill(c, cwd) }, cwd });
          if (r) { bad.push(`${slash(relative(ROOT, f))}: ${c} => ${r}`); break; }
        }
      }
    }
    expect(n).toBeGreaterThan(100);
    expect(bad).toEqual([]);
  });
});
