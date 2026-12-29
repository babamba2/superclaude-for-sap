import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error — plain .mjs script, no type declarations
import { parseArgs, parts, runSteps } from '../../scripts/graph/graph-step.mjs';
// @ts-expect-error — plain .mjs script, no type declarations
import { buildPackageGraph, listOrphanIncludes } from '../../scripts/graph/build-package-graph.mjs';
// @ts-expect-error — plain .mjs script, no type declarations
import { membersByType } from '../../scripts/graph/ddic-queries.mjs';
// @ts-expect-error — plain .mjs script, no type declarations
import { sourceCalls, usageCalls } from '../../scripts/graph/fetch-plan.mjs';
// @ts-expect-error — plain .mjs script, no type declarations
import { importUsage, measuredUsage, rfcUsage } from '../../scripts/graph/import-usage.mjs';
// @ts-expect-error — plain .mjs script, no type declarations
import { loadGraph, usage } from '../../scripts/graph/graph-query.mjs';
// @ts-expect-error — plain .mjs script, no type declarations
import { refuseDataRead } from '../../scripts/lib/sap-batch.mjs';
// @ts-expect-error — plain .mjs script, no type declarations
import { allowedFile, shape } from '../../scripts/lib/json-peek.mjs';
// @ts-expect-error — plain .mjs module without type declarations
import { decide } from '../../scripts/evidence/guard.mjs';

const ROOT = resolve(__dirname, '..', '..');
const slash = (p: string) => p.replace(/\\/g, '/');
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

let base: string; // a project
let work: string; // <project>/.sc4sap/work/DEV1
let dir: string;
let fake: string;
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'graph-step-'));
  work = join(base, '.sc4sap', 'work', 'DEV1');
  dir = join(work, 'cbo', 'SD', 'ZGT');
  mkdirSync(dir, { recursive: true });
  // stands in for sap-batch.mjs: same options and output lines, answers from the arguments, no SAP
  fake = join(base, 'fake-batch.mjs');
  writeFileSync(fake, `
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i < 0 ? null : process.argv[i + 1]; };
const mcp = ${JSON.stringify(join(work, 'mcp-output'))};
const put = (d, f, t) => { mkdirSync(join(mcp, d), { recursive: true }); writeFileSync(join(mcp, d, f), t); };
const all = JSON.parse(readFileSync(arg('plan'), 'utf8')).calls;
let n = 0;
for (const c of all.slice(Number(arg('from')) - 1, Number(arg('to')))) {
  const a = c.args; let answer = '{}';
  if (process.env.FAKE_DEAD) { console.error('sap-batch: no bridge'); process.exit(1); }
  if (process.env.FAKE_FAIL && c.id === process.env.FAKE_FAIL) { console.log(c.id + '\\tERROR\\tno answer'); continue; }
  if (c.tool === 'GetProgFullCode') put('src/' + a.name.toLowerCase() + '.prog', a.name.toLowerCase() + '.prog.abap', 'REPORT ' + a.name + '.\\nSELECT SINGLE * FROM vbak INTO @DATA(ls).\\nUPDATE zgt_tab SET flag = abap_true WHERE id = 1.\\n');
  if (c.tool === 'GetInclude') put('src', a.include_name.toLowerCase() + '.incl.abap', 'DELETE FROM zgt_tab WHERE id = 2.\\n');
  if (c.tool === 'GetTransaction') answer = JSON.stringify({ transactions: a.transaction_names.map((t) => ({ tcode: t, program: 'ZGT_X' })) });
  if (c.tool === 'GetTcodeUsage') answer = JSON.stringify({ success: true, usage_known: true, months: 12, coverage: 9, result: Object.fromEntries(a.tcodes.map((t) => [t, t === 'ZGT1'])) });
  if (c.tool === 'GetJobUsage') answer = JSON.stringify({ success: true, months: 12, complete: true, oldest: '20260101', result: Object.fromEntries(a.programs.map((t) => [t, false])) });
  if (c.tool === 'GetSqlQuery') {
    const t = a.sql_query.match(/FROM (\\w+)/)[1];
    const rows = t === 'DD03L' && /VBAK/.test(a.sql_query) ? [{ TABNAME: 'VBAK', FIELDNAME: '.APPEND', POSITION: '0100', PRECFIELD: 'ZAVBAK' }] : [];
    put('sql', t.toLowerCase() + '-' + process.pid + '-' + n++ + '.json', JSON.stringify({ sql_query: a.sql_query, row_number: a.row_number, rows }));
  }
  if (arg('out')) { mkdirSync(arg('out'), { recursive: true }); writeFileSync(join(arg('out'), c.id + '.json'), answer); }
  console.log(c.id + '\\tOK\\tx');
}
`);
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const WALK = { package: 'ZGT', module: 'SD', objects: [
  { name: 'ZGT_X', type: 'PROG/P' }, { name: 'ZGT_EXIT', type: 'INCL' }, { name: 'ZGT_TAB', type: 'TABL/DT' },
  { name: 'ZGT1', type: 'TRAN' }, { name: 'ZGT2', type: 'TRAN' },
] };
const run = async (o: Record<string, unknown> = {}, env: Record<string, string> = {}) => {
  const lines: string[] = [];
  Object.assign(process.env, env);
  try {
    return { summary: await runSteps({ dir, parallel: 3, ...o }, { batch: fake, print: (l: string) => lines.push(l) }), lines };
  } finally { for (const k of Object.keys(env)) delete process.env[k]; }
};

describe('graph-step — Step G of one package in one call', () => {
  it('runs every step, the include typed INCL and the customer appends included', async () => {
    writeFileSync(join(dir, 'walk.json'), JSON.stringify(WALK));
    const { summary, lines } = await run();
    expect(summary.failed).toBe(0);
    expect(lines.slice(0, 3)).toEqual(['↳ sources: 1 read', '↳ includes: 1 read', '↳ tcodes: 1 read']);
    expect(json(join(dir, 'fetch-incl.json')).calls[0].args.include_name).toBe('ZGT_EXIT');
    expect(json(join(dir, 'tcodes.json')).transactions).toHaveLength(2);
    expect(summary.graph).toMatchObject({ sourcesMissing: 0, orphanIncludes: { read: 1, missing: 0 } });
    // round 1 of the appends was read back, round 2 asks for the append structure
    expect(json(join(dir, 'ddic-appends.json')).some((r: { rows?: number }) => r.rows === 1)).toBe(true);
    expect(JSON.stringify(json(join(dir, 'ddic-append-fields-plan.json')))).toContain('ZAVBAK');
    expect(lines.filter((l) => l.startsWith('↳ build'))).toHaveLength(2);
  });

  it('usage-local fills usage.json; a failed part leaves its side out', async () => {
    const { lines } = await run({ steps: ['usage-local'], system: 'DV1' });
    expect(lines).toEqual(['↳ usage tcodes: 1 read', '↳ usage jobs: 1 read']);
    expect(json(join(dir, 'usage.json'))).toMatchObject({ system: 'DV1', tcodes: { coverage: 9, result: { ZGT1: true, ZGT2: false } }, jobs: { complete: true, result: { ZGT_X: false } } });
    // the TCode side of the run before must not stay under today's date
    const r = await run({ steps: ['usage-local'] }, { FAKE_FAIL: 'usage-tcodes-1' });
    expect(r.summary.failed).toBe(1);
    expect(r.lines.join('\n')).toContain('↳ usage tcodes: 1 read, 1 failed — not used');
    expect(json(join(dir, 'usage.json')).tcodes).toBeUndefined();
    expect(json(join(dir, 'usage.json')).jobs.measuredAt).toMatch(/^\d{4}-/);
  });

  it('usage of another system: the names in files, the answers back, no part may be missing', async () => {
    const { summary } = await run({ steps: ['usage-names'] });
    expect(json(summary.names[0])).toEqual(['ZGT1', 'ZGT2']);
    const o = { dir, destination: 'DEST1', system: 'PR1', coverage: 12, today: '2026-12-28' };
    expect(() => rfcUsage(o)).toThrow(/used-1\.txt is missing/);
    writeFileSync(join(dir, 'used-1.txt'), 'zgt2\n');
    const side = rfcUsage(o);
    expect(side).toMatchObject({ result: { ZGT1: false, ZGT2: true }, source: { system: 'PR1', destination: 'DEST1', kind: 'rfc' } });
    const c = usage(loadGraph(join(dir, 'graph.json')), { tcodes: side }).caveats.join('\n');
    expect(c).toContain('TCode usage measured on PR1 (read there over RFC destination DEST1, 2026-12-28)');
    expect(c).not.toContain('user-submitted');
    // a new run forgets the old answers
    await run({ steps: ['usage-names'] });
    expect(existsSync(join(dir, 'used-1.txt'))).toBe(false);
  });

  it('--resume keeps the sources of the stopped run only, not those of an older inventory', async () => {
    const source = join(work, 'mcp-output', 'src', 'zgt_x.prog', 'zgt_x.prog.abap');
    await run({ steps: ['sources'] });
    expect((await run({ steps: ['sources'], resume: true })).lines).toEqual(['↳ sources: 0 reads']);
    const old = new Date(Date.now() - 90 * 864e5);
    utimesSync(source, old, old);
    expect((await run({ steps: ['sources'], resume: true })).lines).toEqual(['↳ sources: 1 read']);
    // stand-alone includes of an older inventory are read again too
    const incl = join(work, 'mcp-output', 'src', 'zgt_exit.incl.abap');
    expect((await run({ steps: ['includes'] })).lines).toEqual([expect.stringMatching(/^↳ includes: [01] read/)]);
    expect((await run({ steps: ['includes'] })).lines).toEqual(['↳ includes: 0 reads']);
    utimesSync(incl, old, old);
    expect((await run({ steps: ['includes'] })).lines).toEqual(['↳ includes: 1 read']);
    rmSync(join(dir, 'step-g.json'));
    expect((await run({ steps: ['sources'], resume: true })).lines).toEqual(['↳ sources: 1 read']);
  });

  it('results of an earlier run do not pass for new ones', async () => {
    await run({ steps: ['tcodes'] }, { FAKE_FAIL: 'tcodes-1' });
    expect(existsSync(join(dir, 'tcodes.json'))).toBe(false);
    const d = join(work, 'cbo', 'SD', 'ZGT2');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'walk.json'), JSON.stringify({ package: 'ZGT2', objects: [] }));
    for (const f of ['ddic-reads.json', 'ddic-appends.json', 'ddic-append-fields.json', 'tcodes.json']) writeFileSync(join(d, f), '[]');
    const { lines } = await run({ dir: d });
    expect(lines.filter((l) => l.startsWith('↳ build'))).toHaveLength(2); // again without the old append fields
    expect(existsSync(join(d, 'step-g.json'))).toBe(false); // finished: a later --resume starts anew
    for (const f of ['ddic-reads.json', 'ddic-appends.json', 'ddic-append-fields.json', 'tcodes.json']) expect(existsSync(join(d, f)), f).toBe(false);
  });

  it('the old layout .sc4sap/cbo reads the output folder of the bridge there', async () => {
    const p = mkdtempSync(join(base, 'old-'));
    const d = join(p, '.sc4sap', 'cbo', 'SD', 'ZGT');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'walk.json'), JSON.stringify({ package: 'ZGT', objects: [{ name: 'ZGT_X', type: 'PROG/P' }] }));
    mkdirSync(join(p, '.sc4sap', 'work', 'mcp-output', 'src', 'zgt_x.prog'), { recursive: true });
    writeFileSync(join(p, '.sc4sap', 'work', 'mcp-output', 'src', 'zgt_x.prog', 'zgt_x.prog.abap'), 'REPORT zgt_x.\n');
    expect((await run({ dir: d, steps: ['build'] })).summary.graph.sourcesMissing).toBe(0);
  });

  it('stops when no reader starts, and refuses unknown options and steps', async () => {
    await expect(run({ steps: ['sources'] }, { FAKE_DEAD: '1' })).rejects.toThrow(/batch reads unavailable: sap-batch: no bridge/);
    expect(() => parseArgs(['--dir', 'x', '--step', 'delete'])).toThrow(/--step delete/);
    expect(() => parseArgs(['--dir', 'x', '--batch', 'y'])).toThrow(/unknown option/);
    expect(parts(7, 3)).toEqual([[1, 3], [4, 6], [7, 7]]);
    expect(parts(2, 6)).toEqual([[1, 1], [2, 2]]);
  });
});

describe('usage parts and members typed INCL', () => {
  it('the weakest answer counts, an unknown one is an error', () => {
    expect(measuredUsage([{ months: 12, coverage: 12, result: { A: true } }, { months: 12, coverage: 7, result: { B: false } }])).toEqual({ months: 12, coverage: 7, result: { A: true, B: false } });
    expect(measuredUsage([{ months: 12, complete: true, oldest: '1', result: {} }, { months: 12, complete: false, oldest: '2', result: {} }], 'jobs').complete).toBe(false);
    expect(() => measuredUsage([{ success: false, message: 'no authorization', result: {} }])).toThrow(/no authorization/);
    expect(() => measuredUsage([])).toThrow();
  });
  it('a TCode with another character keeps its answer', () => {
    const d = mkdtempSync(join(base, 'names-'));
    writeFileSync(join(d, 'usage-names-1.txt'), '["ZGT-01","ZGT-02"]');
    writeFileSync(join(d, 'used-1.txt'), '["ZGT-01"]');
    expect(rfcUsage({ dir: d, destination: 'D', system: 'P', coverage: 12 }).result).toEqual({ 'ZGT-01': true, 'ZGT-02': false });
    expect(importUsage({ walk: { objects: [{ name: 'ZGT-01', type: 'TRAN' }] }, text: 'zgt-01\t12', system: 'P' }).side.result).toEqual({ 'ZGT-01': true });
  });
  it('usage plans stay on the connected system', () => {
    const w = { objects: [...Array(301)].map((_, i) => ({ name: `ZT${i}`, type: 'TRAN' })) };
    const calls = usageCalls(w);
    expect(calls).toHaveLength(2);
    for (const c of calls) { expect(c.args.destination).toBe('LOCAL'); expect(refuseDataRead(c)).toBeNull(); }
  });
  it('INCL is an include for the source plan, the orphan list and the short texts', () => {
    expect(sourceCalls(WALK).map((c: { id: string }) => c.id)).toEqual(['ZGT_X']);
    expect(membersByType(WALK).get('PROG')).toContain('ZGT_EXIT');
    const d = mkdtempSync(join(base, 'incl-'));
    writeFileSync(join(d, 'walk.json'), JSON.stringify(WALK));
    const src = join(d, 'src');
    mkdirSync(src);
    expect(listOrphanIncludes({ dir: d, src }).orphans).toContain('ZGT_EXIT');
    expect(buildPackageGraph({ dir: d, src }).sourcesMissing).toEqual(['PROG:ZGT_X']);
  });
});

describe('sap-batch: another system is never read unasked', () => {
  it('refuses a destination, and usage without one', () => {
    const t = (args: Record<string, unknown>, tool = 'GetTcodeUsage') => refuseDataRead({ tool, args });
    expect(t({ tcodes: ['A'], destination: 'DEST1' })).toMatch(/another system/);
    expect(t({ tcodes: ['A'] })).toMatch(/another system/);
    expect(t({ tcodes: ['A'], destination: null })).toMatch(/another system/);
    expect(t({ tcodes: ['A'], destination: 'local' })).toBeNull();
    expect(t({ tcodes: ['A'], destination: '' })).toBeNull();
    expect(t({ destination: 'DEST1' }, 'GetSomething')).toMatch(/another system/);
    expect(t({ destination: 'LOCAL' }, 'GetRemoteJobLog')).toMatch(/another system/); // a destination name there
    expect(t({ programs: ['A'] }, 'GetJobUsage')).toBeNull();
  });
});

describe('json-peek', () => {
  const peek = join(ROOT, 'scripts', 'lib', 'json-peek.mjs');
  it('prints the shape of an inventory file', () => {
    const r = spawnSync(process.execPath, [peek, join(dir, 'walk.json'), '--first', '1'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('objects: array 5');
    expect(r.stdout).toContain('by type: PROG/P 1, INCL 1, TABL/DT 1, TRAN 2');
    expect(shape([1, 2, 3], 1)).toEqual(['array 3', '  1']);
  });
  it('reads nothing outside a cbo result folder', () => {
    const other = join(work, 'mcp-output', 'x.json');
    mkdirSync(join(work, 'mcp-output'), { recursive: true });
    writeFileSync(other, '{"a":"secret"}');
    writeFileSync(join(dir, 'note.txt'), 'x');
    for (const p of [other, join(dir, 'note.txt'), join(dir, '..', '..', '..', 'mcp-output', 'x.json'), join(base, 'fake-batch.mjs')]) {
      const r = spawnSync(process.execPath, [peek, p], { encoding: 'utf8' });
      expect(r.status, p).toBe(1);
      expect(r.stdout, p).toBe('');
    }
    // a home that itself looks like a project folder stays closed
    expect(() => allowedFile(join(dir, 'walk.json'), [join(base, '.sc4sap')])).toThrow(/only .json files/);
  });
});

describe('the documented commands pass the evidence guard', () => {
  const app = `${slash(homedir())}/.sc4sap-app/workspace`;
  const fill = (s: string) => s.replaceAll('<PLUGIN_ROOT>', slash(ROOT)).replaceAll('<DIR>', `${app}/.sc4sap/work/DEV1/cbo/SD/ZSD`)
    .replaceAll('<SRC>', `${app}/.sc4sap/work/DEV1/mcp-output/src`).replaceAll('<SQLDIR>', `${app}/.sc4sap/work/DEV1/mcp-output/sql`)
    .replace(/<SAPV>/g, 'ECC').replace(/<SAP_LANGUAGE>/g, 'E').replace(/<[^<>|]*>/g, 'X1').replace(/\[--kind jobs\]/, '--kind jobs');
  const doc = readFileSync(join(ROOT, 'skills', 'stock-cbo', 'graph-usage.md'), 'utf8');
  const blocks = [...doc.matchAll(/```bash\r?\n([\s\S]*?)```/g)].map((m) => fill(m[1].trim()));
  const d = `${app}/.sc4sap/work/DEV1/cbo/SD/ZSD`;
  const extra = [
    `node "${slash(ROOT)}/scripts/graph/graph-step.mjs" --dir "${d}" --step usage-names`,
    `node "${slash(ROOT)}/scripts/graph/graph-step.mjs" --dir "${d}" --resume`,
    `node "${slash(ROOT)}/scripts/graph/import-usage.mjs" --dir "${d}" --rfc DEST1 --system PR1 --coverage 12`,
    `node "${slash(ROOT)}/scripts/lib/json-peek.mjs" "${d}/walk.json" "${d}/graph.json" --first 3`,
  ];
  it('finds the command blocks', () => expect(blocks.length).toBeGreaterThan(7));
  for (const c of [...blocks, ...extra]) it(c.split('\n')[0].replace(slash(ROOT), '').slice(0, 110), () => {
    expect(decide({ tool_name: 'Bash', tool_input: { command: c }, cwd: app })).toBeNull();
  });
});
