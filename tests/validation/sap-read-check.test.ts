// SAP table reads that fail are refused before the call, with the call to make instead
// (scripts/lib/sap-read-check.mjs, scripts/hooks/sap-read-check.mjs). No SAP, no real profile: profiles, project and the
// temp folder with the lookup notes are throwaway folders. The statements are also compared with the server's own parser
// in the CLI edition of the plugin, whose copy of this test does that.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without types
import { isLegacySystem, legacySqlProblem } from '../../scripts/lib/sap-read-check.mjs';
// @ts-expect-error plain .mjs without types
import { readRefusal } from '../../scripts/hooks/sap-read-check.mjs';

const ROOT = resolve(__dirname, '..', '..');
const NAMESPACES = ['mcp__plugin_sc4sap_sap__', 'mcp__mcp-abap-adt__'];
const JOIN = 'SELECT a~vbeln, b~posnr FROM vbak AS a INNER JOIN vbap AS b ON a~vbeln = b~vbeln';
const ENV = ['SC4SAP_HOME_DIR', 'SC4SAP_WORKSPACE_DIR', 'TMP', 'TEMP', 'TMPDIR'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let base = '';
let old = '';
let fresh = '';
let unknown = '';

/** A project folder pointing at a fake profile of the given ABAP release. */
function project(alias: string, env: string): string {
  const p = join(base, 'home', 'profiles', alias);
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, 'sap.env'), env);
  const dir = join(base, alias);
  mkdirSync(join(dir, '.sc4sap'), { recursive: true });
  mkdirSync(join(dir, 'sub'), { recursive: true });
  writeFileSync(join(dir, '.sc4sap', 'active-profile.txt'), `${alias}\n`);
  return dir;
}

/** The hook payload of one tool call. */
const payload = (tool: string, args: unknown, cwd: string, ns = NAMESPACES[0]) => ({ tool_name: ns + tool, tool_input: args, cwd });
const refusal = (tool: string, args: unknown, cwd = old, ns?: string): string => readRefusal(payload(tool, args, cwd, ns));

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'sap-read-'));
  mkdirSync(join(base, 'tmp'));
  delete process.env.SC4SAP_WORKSPACE_DIR;
  process.env.SC4SAP_HOME_DIR = join(base, 'home');
  for (const k of ['TMP', 'TEMP', 'TMPDIR']) process.env[k] = join(base, 'tmp');
  old = project('OLD', 'SAP_VERSION=ECC\nABAP_RELEASE=740\n');
  fresh = project('NEW', 'SAP_VERSION=S4HANA\nABAP_RELEASE=757\n');
  unknown = project('UNK', 'SAP_VERSION=S4HANA\nABAP_RELEASE=\nSAP_CLIENT=100\n');
});

afterAll(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(base, { recursive: true, force: true });
});

const BAD: [string, RegExp][] = [
  ["SELECT FUNCNAME PNAME INCLUDE FROM TFDIR WHERE FUNCNAME LIKE 'Z%'", /Send: SELECT FUNCNAME, PNAME, INCLUDE FROM TFDIR WHERE FUNCNAME LIKE 'Z%'/],
  ['SELECT funcname, pname include FROM tfdir', /Send: SELECT funcname, pname, include FROM tfdir/],
  [JOIN, /JOIN does not work/],
  ['SELECT bukrs, COUNT(*) FROM bkpf GROUP BY bukrs', /GROUP BY does not work/],
  ['SELECT a FROM t1 UNION SELECT a FROM t2', /UNION does not work/],
  ['SELECT MAX( erdat ) FROM vbak', /aggregates do not work/],
  ["SELECT vbeln FROM vbak WHERE kunnr IN ( SELECT kunnr FROM kna1 WHERE land1 = 'KR' )", /sub-query does not work/],
  ["SELECT bukrs FROM t001 CLIENT SPECIFIED WHERE mandt = '200'", /"client": "200"/],
  ['SELECT bukrs AS code FROM t001', /alias \(AS\) does not work/],
  ["SELECT CASE WHEN a = 'X' THEN 1 ELSE 0 END FROM t001", /Expressions do not work/],
];
const GOOD = [
  "SELECT funcname, pname FROM tfdir WHERE funcname LIKE 'Z%'",
  'SELECT * FROM t001',
  'SELECT COUNT(*) FROM tfdir',
  "SELECT COUNT( * ) AS n FROM tfdir WHERE pname = 'SAPLX';",
  "SELECT a~bukrs, a~butxt FROM t001 AS a WHERE a~land1 = 'KR' ORDER BY a~bukrs",
  "SELECT name\n  FROM trdir\n  WHERE name IN ('ZJOIN', 'GROUP BY', 'SELECT')",
  'SELECT mandt FROM t000 UP TO 1 ROWS',
  'SELECT obj_name FROM /ABC/TAB',
];

describe('GetSqlQuery below BASIS 7.50', () => {
  it.each(BAD)('refuses %s', (sql, says) => expect(legacySqlProblem(sql)).toMatch(says));
  it.each(GOOD)('lets %s run', (sql) => expect(legacySqlProblem(sql)).toBe(''));

  it('judges only a system whose profile names a release below 7.50', () => {
    expect([old, join(old, 'sub'), fresh, unknown, base].map((d) => isLegacySystem(d))).toEqual([true, true, false, false, false]);
    for (const ns of NAMESPACES) expect(refusal('GetSqlQuery', { sql_query: JOIN }, old, ns)).toMatch(/SAP was not called.*JOIN does not work/s);
    expect(refusal('GetSqlQuery', { sql_query: JOIN }, fresh)).toBe('');
    expect(refusal('GetSqlQuery', { sql_query: JOIN }, unknown)).toBe('');
  });
});

describe('GetTableContents', () => {
  it('has no condition: names the GetSqlQuery call to send', () => {
    expect(refusal('GetTableContents', { table_name: 'T001', fields: ['BUKRS', 'BUTXT'], where: "LAND1 = 'KR'" }, fresh)).toContain('"SELECT BUKRS, BUTXT FROM T001 WHERE LAND1 = \'KR\'"');
    expect(refusal('GetTableContents', { table_name: 'T001', max_rows: 5 })).toBe('');
  });
});

describe('GetRemoteTableContents', () => {
  const remote = (args: object) => refusal('GetRemoteTableContents', { destination: 'QASCLNT200', ...args });

  it('refuses the first read of a table not looked up there, once', () => {
    expect(remote({ table_name: 'ZTAB01', fields: ['VBELN'] })).toMatch(/ZTAB01 has not been looked up on QASCLNT200.*TABNAME = 'ZTAB01' AND AS4LOCAL = 'A'/s);
    expect(remote({ table_name: 'ZTAB01', fields: ['VBELN'] })).toBe('');
  });

  it('knows a table after its DD03L lookup, at that destination only, for 4 hours', () => {
    expect(remote({ table_name: 'DD03L', fields: ['FIELDNAME', 'LENG'], where: "TABNAME = 'BKPF' AND AS4LOCAL = 'A'" })).toBe('');
    expect(remote({ table_name: 'bkpf', fields: ['BELNR'] })).toBe('');
    expect(remote({ destination: 'PRDCLNT100', table_name: 'BKPF', fields: ['BELNR'] })).toMatch(/not been looked up on PRDCLNT100/);
    const notes = join(base, 'tmp', 'sc4sap-app-remote-tables');
    expect(readdirSync(notes).every((f) => /^[0-9a-f]{32}$/.test(f))).toBe(true); // no table or system name on disk
    const past = new Date(Date.now() - 5 * 3600_000); // over the 4 hours a lookup counts
    for (const f of readdirSync(notes)) utimesSync(join(notes, f), past, past);
    expect(remote({ table_name: 'BKPF', fields: ['BELNR'] })).toMatch(/not been looked up/);
  });

  it('refuses a read without fields every time, but not a count', () => {
    for (let i = 0; i < 2; i++) expect(remote({ table_name: 'BKPF' })).toMatch(/"fields" of BKPF are missing/);
    remote({ table_name: 'LFA1', count_only: true });
    expect(remote({ table_name: 'LFA1', count_only: true })).toBe('');
  });

  it('leaves masked reads of a test run and calls without a destination alone', () => {
    expect(remote({ table_name: 'VBAK', fields: ['VBELN'], mask: { salt: 'x' } })).toBe('');
    expect(remote({ destination: '', table_name: 'VBAP' })).toBe('');
  });
});

describe('the hook as a process', () => {
  const run = (input: string, env = {}) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts/hooks/sap-read-check.mjs')], { input, encoding: 'utf8', env: { ...process.env, ...env } });
    expect(r.status).toBe(0);
    return JSON.parse(r.stdout).hookSpecificOutput;
  };

  it('is registered for the three table reads of both server names', () => {
    const groups = JSON.parse(readFileSync(join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks.PreToolUse;
    const group = groups.find((g: any) => g.hooks.some((h: any) => h.command.endsWith('/scripts/hooks/sap-read-check.mjs')));
    for (const ns of NAMESPACES) for (const tool of ['GetTableContents', 'GetSqlQuery', 'GetRemoteTableContents']) expect(ns + tool).toMatch(new RegExp(`^(?:${group.matcher})$`));
  });

  it('denies a failing read with the reason and gives no decision on the rest', () => {
    const bad = JSON.stringify(payload('GetSqlQuery', { sql_query: JOIN }, old));
    expect(run(bad)).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('JOIN does not work') });
    expect(run(bad, { DISABLE_SC4SAP: '1' })).toBeUndefined();
    expect(run(JSON.stringify(payload('GetSqlQuery', { sql_query: 'SELECT bukrs FROM t001' }, old)))).toBeUndefined();
    expect(run('not json')).toBeUndefined();
    for (const p of [null, {}, { tool_name: 'Read' }, payload('GetSqlQuery', null, old), payload('GetProgram', { where: 'x' }, old)]) expect(readRefusal(p)).toBe('');
  });
});
