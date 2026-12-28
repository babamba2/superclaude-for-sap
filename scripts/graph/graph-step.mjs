#!/usr/bin/env node
// sc4sap:graph — stock-cbo Step G for one package in one call: the plan, read, collect and build scripts in order.
//
//   node graph-step.mjs --dir <inventory dir> [--sap-version ECC|S4] [--lang <SAP language>] [--system <SID>]
//                       [--step sources,includes,tcodes,ddic,build,appends] [--resume] [--parallel n] [--mcp-output <dir>]
//   node graph-step.mjs --dir <inventory dir> --step usage-local     TCode and job statistics of the connected system
//                                             (jobs-local: the jobs only, when the TCodes come from another system)
//   node graph-step.mjs --dir <inventory dir> --step usage-names     the TCode lists for reading another system (graph-usage.md G4u)
//
// Without --step: sources, includes, tcodes, ddic, build, appends (build runs again when appends were read).
// --resume       after a stopped run: member sources read since that run began are not read again
// --parallel     readers at the same time, each its own connection (default 3, at most 6)
// --mcp-output   where the MCP server writes its files; default <artifact base>/mcp-output, three levels above <dir>
//                (.sc4sap/work/mcp-output for the old layout .sc4sap/cbo/<module>/<package>)
//
// SAP is only read through scripts/lib/sap-batch.mjs, with every refusal of that runner. Read lines go to
// <dir>/step-g.log; this script prints one line per step and one JSON line at the end. A failed read never stops the
// run (fewer edges); a reader that did not start does: exit 1.

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BATCH = join(HERE, '..', 'lib', 'sap-batch.mjs');
export const DEFAULT_STEPS = ['sources', 'includes', 'tcodes', 'ddic', 'build', 'appends'];
const STEPS = new Set([...DEFAULT_STEPS, 'usage-local', 'jobs-local', 'usage-names']);
/** TCodes per GetTcodeUsage call made by the model (same limit as module-to-process) */
export const NAMES_PER_CALL = 320;

/** 1-based [from, to] parts of a plan for n readers */
export function parts(calls, n) {
  const size = Math.ceil(calls / Math.max(1, Math.min(n, calls)));
  const out = [];
  for (let from = 1; from <= calls; from += size) out.push([from, Math.min(calls, from + size - 1)]);
  return out;
}

const node = (script, args) => new Promise((done) => {
  const p = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  p.stdout.setEncoding('utf8');
  p.stderr.setEncoding('utf8');
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('error', (e) => done({ code: 1, out, err: e.message }));
  p.on('close', (code) => done({ code, out, err: err.trim() }));
});

export async function runSteps(o, { batch = BATCH, print = (l) => process.stdout.write(`${l}\n`) } = {}) {
  const dir = resolve(o.dir);
  if (!existsSync(join(dir, 'walk.json'))) throw new Error(`walk.json not found in ${dir}`);
  const ab = resolve(dir, '..', '..', '..');
  const mcp = resolve(o.mcpOutput || (basename(ab).toLowerCase() === '.sc4sap' ? join(ab, 'work', 'mcp-output') : join(ab, 'mcp-output')));
  const src = join(mcp, 'src');
  const sapv = o.sapVersion || 'ECC';
  const log = join(dir, 'step-g.log');
  writeFileSync(log, '');
  const file = (n) => join(dir, n);
  const summary = { dir, failed: 0 };
  // a result of an earlier run must not pass for one of this run
  const forget = (...names) => { for (const n of names) rmSync(file(n), { force: true }); };
  const forgetUsage = (kind) => {
    if (!existsSync(file('usage.json'))) return;
    const { [kind]: old, ...rest } = JSON.parse(readFileSync(file('usage.json'), 'utf8'));
    if (!old) return;
    if (rest.tcodes || rest.jobs) writeFileSync(file('usage.json'), `${JSON.stringify(rest, null, 1)}\n`);
    else forget('usage.json', 'usage-result.json', 'usage.md');
  };

  const script = async (name, args) => {
    const r = await node(join(HERE, name), args);
    if (r.code !== 0) throw new Error(`${name}: ${r.err || 'failed'}`);
    return r.out;
  };
  const plan = async (args) => JSON.parse(await script('fetch-plan.mjs', args)).calls;
  /** runs a plan, returns how many calls failed */
  const read = async (planFile, calls, extra = []) => {
    if (!calls) return 0;
    const rs = await Promise.all(parts(calls, o.parallel || 3).map(([from, to]) => node(batch, ['--plan', planFile, '--from', String(from), '--to', String(to), ...extra])));
    for (const r of rs) appendFileSync(log, r.out);
    const dead = rs.find((r) => r.code !== 0);
    if (dead) throw new Error(`batch reads unavailable: ${dead.err.split('\n').pop()}`);
    const lines = rs.flatMap((r) => r.out.split('\n'));
    const bad = lines.filter((l) => /\t(?:ERROR|REFUSED)\t/.test(l));
    for (const l of bad.slice(0, 3)) print(`   ${l.replace(/\t/g, ' ')}`);
    // a call without any line counts as failed too
    const failed = calls - lines.filter((l) => /\tOK\t/.test(l)).length;
    summary.failed += failed;
    return failed;
  };
  const line = (step, calls, bad, more = '') => print(`↳ ${step}: ${calls} read${calls === 1 ? '' : 's'}${bad ? `, ${bad} failed` : ''}${more}`);
  const build = async () => {
    const r = JSON.parse(await script('build-package-graph.mjs', ['--dir', dir, '--src', src, '--sap-version', sapv, ...(o.system ? ['--system', o.system] : [])]));
    appendFileSync(log, `${JSON.stringify(r)}\n`); // the lists of names stay in the log
    summary.graph = { ...r, sourcesMissing: r.sourcesMissing.length };
    if (r.orphanIncludes) summary.graph.orphanIncludes = { read: r.orphanIncludes.read, missing: r.orphanIncludes.missing.length };
    print(`↳ build: ${r.nodes} nodes · ${r.edges} edges · sources missing ${r.sourcesMissing.length}`);
  };
  const ddicReads = async (planName, fetchName, outName) => {
    const calls = await plan(['--ddic', file(planName), '--out', file(fetchName)]);
    const bad = await read(file(fetchName), calls);
    await script('collect-ddic-reads.mjs', ['--dir', dir, '--sql-dir', join(mcp, 'sql'), '--plan', planName, '--out', outName]);
    return [calls, bad];
  };
  const queries = async (planName, only) =>
    JSON.parse(await script('ddic-queries.mjs', ['--dir', dir, '--sap-version', sapv, ...(o.lang ? ['--lang', o.lang] : []), ...(only ? ['--only', only] : []), '--out', file(planName)])).statements;

  const localUsage = async (kinds) => {
    for (const kind of kinds) {
      const name = `fetch-usage-${kind}.json`;
      const calls = await plan(['--usage', file('walk.json'), '--kind', kind, '--out', file(name)]);
      const bad = await read(file(name), calls, ['--out', file('listing')]);
      // members of a part that failed would look unused: that side is left out as a whole
      let more = bad ? ' — not used' : '';
      if (bad || !calls) forgetUsage(kind);
      if (calls && !bad) {
        try {
          await script('import-usage.mjs', ['--dir', dir, '--measured', file('listing'), '--kind', kind, ...(o.system ? ['--system', o.system] : [])]);
        } catch (e) { more = ` — not used: ${e.message}`; summary.failed++; forgetUsage(kind); }
      }
      line(`usage ${kind}`, calls, bad, more);
    }
  };

  // when the run began: sources written before it are those of an older inventory, whoever asks for --resume
  const mark = file('step-g.json');
  const began = () => (existsSync(mark) ? Number(JSON.parse(readFileSync(mark, 'utf8')).began) || 0 : 0);

  const run = {
    sources: async () => {
      const since = o.resume ? began() : 0;
      if (!since) writeFileSync(mark, `${JSON.stringify({ began: Date.now() })}\n`);
      const calls = await plan(['--sources', file('walk.json'), ...(since ? ['--skip-present', src, '--newer-than', String(since)] : []), '--out', file('fetch-src.json')]);
      const bad = await read(file('fetch-src.json'), calls);
      line('sources', calls, bad, bad ? ' — a source of an earlier run stays in use where there is one' : '');
    },
    includes: async () => {
      writeFileSync(file('orphans.json'), await script('build-package-graph.mjs', ['--dir', dir, '--src', src, '--orphans', '--newer-than', String(began())]));
      const calls = await plan(['--orphans', file('orphans.json'), '--out', file('fetch-incl.json')]);
      line('includes', calls, await read(file('fetch-incl.json'), calls));
    },
    tcodes: async () => {
      const calls = await plan(['--tcodes', file('walk.json'), '--out', file('fetch-tcodes.json')]);
      const bad = await read(file('fetch-tcodes.json'), calls, ['--out', file('listing')]);
      if (calls > bad) await script('build-walk.mjs', ['--dir', dir, '--tcodes']);
      else forget('tcodes.json');
      line('tcodes', calls, bad);
    },
    ddic: async () => {
      if (!(await queries('ddic-plan.json'))) { forget('ddic-reads.json'); return line('ddic', 0, 0); }
      line('ddic', ...(await ddicReads('ddic-plan.json', 'fetch-dd.json', 'ddic-reads.json')));
    },
    build,
    appends: async () => {
      if (!existsSync(file('graph.json'))) return print('↳ appends: skipped, no graph.json');
      if (!(await queries('ddic-append-plan.json', 'appends'))) {
        const old = existsSync(file('ddic-appends.json')) || existsSync(file('ddic-append-fields.json'));
        forget('ddic-appends.json', 'ddic-append-fields.json');
        line('appends', 0, 0);
        return old ? build() : undefined; // the build before still had them
      }
      const a = await ddicReads('ddic-append-plan.json', 'fetch-append.json', 'ddic-appends.json');
      const more = await queries('ddic-append-fields-plan.json', 'append-fields');
      const b = more ? await ddicReads('ddic-append-fields-plan.json', 'fetch-append-fields.json', 'ddic-append-fields.json') : [0, 0];
      line('appends', a[0] + b[0], a[1] + b[1]);
      if (!more) forget('ddic-append-fields.json');
      await build(); // fields.json without or with the append fields of this run
    },
    'usage-local': () => localUsage(['tcodes', 'jobs']),
    'jobs-local': () => localUsage(['jobs']),
    'usage-names': async () => {
      for (const f of readdirSync(dir)) if (/^(?:usage-names|used)-\d+\.txt$/.test(f)) rmSync(join(dir, f));
      forgetUsage('tcodes'); // the answers to these names replace it
      const objects = JSON.parse(readFileSync(file('walk.json'), 'utf8')).objects || [];
      const names = [...new Set(objects.filter((x) => String(x.type).toUpperCase() === 'TRAN').map((x) => String(x.name).toUpperCase()))].sort();
      summary.names = [];
      for (let i = 0; i < names.length; i += NAMES_PER_CALL) {
        const f = file(`usage-names-${summary.names.length + 1}.txt`);
        writeFileSync(f, `${JSON.stringify(names.slice(i, i + NAMES_PER_CALL))}\n`);
        summary.names.push(f);
      }
      print(`↳ usage names: ${names.length} TCodes in ${summary.names.length} file(s)`);
    },
  };
  for (const s of o.steps?.length ? o.steps : DEFAULT_STEPS) await run[s]();
  if (!o.steps?.length) forget('step-g.json'); // finished: a later --resume starts anew
  return summary;
}

export function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--dir') a.dir = argv[++i];
    else if (k === '--mcp-output') a.mcpOutput = argv[++i];
    else if (k === '--sap-version') a.sapVersion = /^S/i.test(String(argv[++i])) ? 'S4' : 'ECC';
    else if (k === '--lang') a.lang = argv[++i];
    else if (k === '--system') a.system = argv[++i];
    else if (k === '--step') a.steps = String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--resume') a.resume = true;
    else if (k === '--parallel') a.parallel = Math.max(1, Math.min(6, Math.trunc(Number(argv[++i])) || 3));
    else throw new Error(`unknown option ${k}`);
  }
  if (!a.dir) throw new Error('usage: graph-step.mjs --dir <inventory dir> [--sap-version ECC|S4] [--lang L] [--system SID] [--step …] [--resume] [--parallel n] [--mcp-output <dir>]');
  for (const s of a.steps || []) if (!STEPS.has(s)) throw new Error(`--step ${s}: one of ${[...STEPS].join(', ')}`);
  return a;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${JSON.stringify(await runSteps(parseArgs(process.argv.slice(2))))}\n`);
  } catch (e) {
    process.stderr.write(`graph-step: ${e.message}\n`);
    process.exitCode = 1;
  }
}
