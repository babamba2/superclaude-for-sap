#!/usr/bin/env node
// sc4sap:graph — batch plans for stock-cbo Step G1 / G1b / G3a, run by scripts/lib/sap-batch.mjs on the
// main thread instead of sap-checker fan-out (no names or SQL pass through the model).
//
//   node fetch-plan.mjs --package <PACKAGE>         --out <plan.json>   Step A: the package's object listing (then build-walk.mjs)
//                                                      (/ABC/X is written ABC~X: Git Bash rewrites a leading slash)
//   node fetch-plan.mjs --tcodes <walk.json>        --out <plan.json>   G2: GetTransaction per 100 TRAN members (then build-walk.mjs --tcodes)
//   node fetch-plan.mjs --sources <walk.json> [--skip-present <SRC>] --out <plan.json>   G1: GetProgFullCode per PROG / FUGR member
//   node fetch-plan.mjs --orphans <orphans.json>       --out <plan.json>   G1b: GetInclude per orphan include
//   node fetch-plan.mjs --ddic <ddic-plan.json> [--from n --to m] --out <plan.json>   G3a: the DD statements
//   node fetch-plan.mjs --usage <walk.json> --kind tcodes|jobs [--months 12] --out <plan.json>   G4: usage on the connected system
//
// --package, --tcodes and --usage results go to <plan folder>/listing (sap-batch --out); older parts there are removed first,
// so a failed read never passes off an earlier listing as the new one.
// Every other call reads with output "file"; sap-batch prints one line per call (OK + folder / ERROR + message).
// <orphans.json> is the stdout of `build-package-graph.mjs --orphans` ({ orphans: [names], alreadyRead }).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cliNames } from '../lib/cbo-folder.mjs';

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));

/** Step A: the listing of the package and its subpackages (build-walk decides what is a member) */
export function packageCalls(name) {
  return [{ id: 'package', tool: 'GetPackageContents', args: { package_name: String(name).trim().toUpperCase(), include_subpackages: true, include_descriptions: true } }]; // the texts tell generated proxy objects apart
}

/** G2: GetTransaction in parts of 100 TRAN members */
export function tcodeCalls(walk, size = 100) {
  const names = [...new Set((walk.objects || []).filter((o) => String(o.type).toUpperCase() === 'TRAN').map((o) => String(o.name).toUpperCase()))];
  const calls = [];
  for (let i = 0; i < names.length; i += size) calls.push({ id: `tcodes-${calls.length + 1}`, tool: 'GetTransaction', args: { transaction_names: names.slice(i, i + size) } });
  return calls;
}

/** G4: usage of the TRAN / PROG members on the connected system, in parts */
export function usageCalls(walk, kind = 'tcodes', months = 12, size = 300) {
  const type = kind === 'jobs' ? /^PROG(?:\/P)?$/ : /^TRAN$/;
  const names = [...new Set((walk.objects || []).filter((o) => type.test(String(o.type).toUpperCase())).map((o) => String(o.name).toUpperCase()))].sort();
  const calls = [];
  for (let i = 0; i < names.length; i += size) {
    const part = names.slice(i, i + size), id = `usage-${kind}-${calls.length + 1}`;
    calls.push(kind === 'jobs' ? { id, tool: 'GetJobUsage', args: { programs: part, months } } : { id, tool: 'GetTcodeUsage', args: { tcodes: part, months, destination: 'LOCAL' } });
  }
  return calls;
}

/** the member folder is there; with a time, only when it was written since then (a file in it, not the folder's own date) */
function isPresent(folder, newerThan) {
  if (!existsSync(folder)) return false;
  return !newerThan || readdirSync(folder).some((f) => statSync(join(folder, f)).mtimeMs >= newerThan);
}

/** G1: one GetProgFullCode per PROG (main programs, not PROG/I includes) and FUGR member */
export function sourceCalls(walk, skipPresent, newerThan = 0) {
  const calls = [];
  const seen = new Set();
  for (const o of walk.objects || []) {
    const full = String(o.type || '').toUpperCase();
    if (full === 'PROG/I') continue; // INCL, as other lists write it, is no PROG either
    const type = full.split('/')[0];
    if (type !== 'PROG' && type !== 'FUGR') continue;
    const name = String(o.name).toUpperCase();
    if (seen.has(`${type}:${name}`)) continue;
    // --skip-present <SRC>: the member folder is already there (cbo-relation-map, module-to-process reruns)
    if (skipPresent && isPresent(join(skipPresent, `${name.toLowerCase()}.${type.toLowerCase()}`), newerThan)) continue;
    seen.add(`${type}:${name}`);
    calls.push({ id: name, tool: 'GetProgFullCode', args: { name, type: type === 'PROG' ? 'PROG/P' : 'FUGR', output: 'file' }, pick: 'folder' });
  }
  return calls;
}

/** G1b: one GetInclude per orphan include */
export function orphanCalls(orphans) {
  const names = Array.isArray(orphans) ? orphans : orphans.orphans || [];
  return [...new Set(names.map((n) => String(n).toUpperCase()))].map((name) => ({
    id: name, tool: 'GetInclude', args: { include_name: name, output: 'file' }, pick: 'path',
  }));
}

/** G3a: the DD statements of ddic-plan.json, entries from–to (1-based, inclusive) */
export function ddicCalls(plan, from = 1, to = plan.length) {
  return plan.slice(from - 1, to).map((e) => ({
    id: e.id, tool: 'GetSqlQuery', args: { sql_query: e.sql, row_number: e.row_number, output: 'file' }, pick: 'rows',
  }));
}

function main(argv) {
  const a = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (['--sources', '--orphans', '--ddic', '--package', '--tcodes', '--out', '--from', '--to', '--skip-present', '--newer-than', '--usage', '--kind', '--months'].includes(k)) a[k.slice(2)] = argv[++i];
  }
  if (!a.out || [a.sources, a.orphans, a.ddic, a.package, a.tcodes, a.usage].filter(Boolean).length !== 1) {
    throw new Error('usage: fetch-plan.mjs (--package <PACKAGE> | --tcodes <walk.json> | --sources <walk.json> [--skip-present <SRC> [--newer-than <ms>]] | --orphans <orphans.json> | --ddic <ddic-plan.json> [--from n --to m] | --usage <walk.json> --kind tcodes|jobs [--months n]) --out <plan.json>');
  }
  let calls;
  if (a.package || a.tcodes || a.usage) {
    const kind = a.kind === 'jobs' ? 'jobs' : 'tcodes';
    calls = a.package ? packageCalls(cliNames(a.package, '--package')) : a.tcodes ? tcodeCalls(readJson(a.tcodes)) : usageCalls(readJson(a.usage), kind, Number(a.months) || 12);
    const folder = dirname(resolve(a.out));
    mkdirSync(folder, { recursive: true });
    const old = join(folder, 'listing');
    const mine = a.package ? /^package\.json$/ : a.tcodes ? /^tcodes-\d+\.json$/ : new RegExp(`^usage-${kind}-\\d+\\.json$`);
    if (existsSync(old)) for (const f of readdirSync(old).filter((x) => mine.test(x))) rmSync(join(old, f));
  } else if (a.sources) calls = sourceCalls(readJson(a.sources), a['skip-present'], Number(a['newer-than']) || 0);
  else if (a.orphans) calls = orphanCalls(readJson(a.orphans));
  else {
    const plan = readJson(a.ddic);
    calls = ddicCalls(plan, Number(a.from || 1), Number(a.to || plan.length));
  }
  writeFileSync(a.out, `${JSON.stringify({ calls }, null, 1)}\n`);
  process.stdout.write(`${JSON.stringify({ plan: a.out, calls: calls.length })}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    main(process.argv);
  } catch (e) {
    process.stderr.write(`fetch-plan: ${e.message}\n`);
    process.exit(1);
  }
}
