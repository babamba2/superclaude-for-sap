#!/usr/bin/env node
// sc4sap:graph — the member list of a package (walk.json) and its TCode mapping, from SAP's own listing.
// No model reads, filters or retypes the list. Usage (stock-cbo Step A and G2):
//
//   node fetch-plan.mjs --package <PACKAGE> --out "<DIR>/fetch-walk.json"
//   node ../lib/sap-batch.mjs --plan "<DIR>/fetch-walk.json" --out "<DIR>/listing"
//   node build-walk.mjs --dir "<DIR>" --package <PACKAGE> --module <MODULE> [--key-programs A,B] [--subpackages]
//        → <DIR>/walk.json; prints WALKED objects=<n> batches=<b> path=<walk.json> + one line on what was left out
//
//   node fetch-plan.mjs --tcodes "<DIR>/walk.json" --out "<DIR>/fetch-tcodes.json"   (then sap-batch as above)
//   node build-walk.mjs --dir "<DIR>" --tcodes
//        → <DIR>/tcodes.json ({ transactions: [...] } of all parts); prints TCODES mapped=<n> of <m>
//
// One rule set for every package: every object of the package itself is a member, whatever its type (includes as
// PROG/I); objects of subpackages are members only with --subpackages, and are counted in the output otherwise.
// Objects SAP generated for a proxy (structures, table types, classes …) are members marked generated: "proxy":
// nobody reuses them directly, so scouts skip them and the inventory never ranks them.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cliNames } from '../lib/cbo-folder.mjs';

export const BUILDER = 'build-walk@2';
export const LISTING = 'package.json'; // sap-batch writes <id>.json; fetch-plan --package uses the id "package"
const BATCH = 20;
const MAX_BATCHES = 16;
// types a scout has something to say about (stocker-fanout Step C); the others would only give "-" lines
const SCOUTED = new Set(['TABL', 'STRU', 'TTYP', 'DTEL', 'DOMA', 'VIEW', 'CLAS', 'INTF', 'FUGR', 'PROG', 'DDLS', 'BDEF', 'SRVD', 'SRVB']);

const up = (s) => String(s ?? '').trim().toUpperCase();
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));

/** ADT type → the type name the graph scripts use. PROG/I stays apart from programs, TABL/DS is a structure. */
export function memberType(adtType) {
  const t = up(adtType);
  if (t === 'PROG/I') return t;
  if (t === 'TABL/DS') return 'STRU';
  return t.split('/')[0];
}

/** the text SAP gives what it generates for an ABAP proxy: "Proxy Structure (generated)", "Proxy Table Type (generated)" … */
export const isGeneratedProxy = (description) => /^\s*proxy\b.*\(generated\)\s*$/i.test(String(description ?? ''));

/** rows of a GetPackageContents result: the array itself, or wrapped as an MCP content block / CLI result */
export function listingRows(data) {
  let d = data;
  for (let i = 0; i < 4; i++) {
    if (Array.isArray(d)) {
      if (d.length === 1 && typeof d[0]?.text === 'string') { d = JSON.parse(d[0].text); continue; }
      return d;
    }
    d = d?.result ?? d?.objects ?? d?.content;
  }
  throw new Error('the listing is not a GetPackageContents result (no object list in it)');
}

/** listing → { walk, left } ; left = objects of subpackages that are not members: { PACKAGE: count } */
export function buildWalk(rows, { pkg, module, keyPrograms = [], subpackages = false }) {
  const own = up(pkg);
  const seen = new Set();
  const objects = [];
  const left = {};
  for (const r of rows) {
    if (r.isPackage || up(r.adtType).startsWith('DEVC')) continue;
    const name = up(r.name);
    const type = memberType(r.adtType);
    if (!name || !type) throw new Error(`a listing row has no name or type: ${JSON.stringify(r).slice(0, 120)}`);
    const of = up(r.packageName) || own;
    if (of !== own && !subpackages) { left[of] = (left[of] || 0) + 1; continue; }
    if (seen.has(`${type}:${name}`)) continue;
    seen.add(`${type}:${name}`);
    objects.push({ name, type, ...(of === own ? {} : { package: of }), ...(isGeneratedProxy(r.description) ? { generated: 'proxy' } : {}) });
  }
  objects.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const scouted = objects.filter((o) => SCOUTED.has(o.type) && !o.generated).map((o) => `${o.name}:${o.type}`);
  const size = Math.max(BATCH, Math.ceil(scouted.length / MAX_BATCHES));
  const batches = [];
  for (let i = 0; i < scouted.length; i += size) batches.push(scouted.slice(i, i + size));
  return { walk: { package: own, module: up(module), key_programs: keyPrograms.map(up).filter(Boolean), builder: BUILDER, objects, batches }, left };
}

/** the GetTransaction parts of sap-batch → one { transactions } list */
export function mergeTcodes(parts) {
  const by = new Map();
  for (const p of parts) {
    const d = p?.result ?? p;
    const list = Array.isArray(d) ? d : Array.isArray(d?.transactions) ? d.transactions : d?.tcode ? [d] : [];
    for (const t of list) if (t?.tcode && t.found !== false) by.set(up(t.tcode), t);
  }
  return { transactions: [...by.values()] };
}

function main(argv) {
  const a = { flags: new Set() };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (['--dir', '--package', '--module', '--key-programs'].includes(k)) a[k.slice(2)] = argv[++i];
    else if (['--subpackages', '--tcodes'].includes(k)) a.flags.add(k.slice(2));
    else throw new Error(`unknown argument ${k}`);
  }
  const usage = 'usage: build-walk.mjs --dir <DIR> (--package <PACKAGE> --module <MODULE> [--key-programs A,B] [--subpackages] | --tcodes)';
  if (!a.dir) throw new Error(usage);
  const listing = join(a.dir, 'listing');
  if (a.flags.has('tcodes')) {
    const files = existsSync(listing) ? readdirSync(listing).filter((f) => /^tcodes-\d+\.json$/.test(f)) : [];
    const wanted = new Set(readJson(join(a.dir, 'walk.json')).objects.filter((o) => o.type === 'TRAN').map((o) => up(o.name)));
    const merged = mergeTcodes(files.map((f) => readJson(join(listing, f))));
    writeFileSync(join(a.dir, 'tcodes.json'), `${JSON.stringify(merged, null, 1)}\n`);
    process.stdout.write(`TCODES mapped=${merged.transactions.filter((t) => wanted.has(up(t.tcode))).length} of ${wanted.size}\n`);
    return;
  }
  if (!a.package || !a.module) throw new Error(usage);
  const file = join(listing, LISTING);
  if (!existsSync(file)) throw new Error(`no listing in ${listing} — run the fetch-plan --package plan with sap-batch first (its ERROR line says why SAP gave none)`);
  const { walk, left } = buildWalk(listingRows(readJson(file)), {
    pkg: cliNames(a.package, '--package'), module: a.module, keyPrograms: cliNames(a['key-programs'] || '', '--key-programs').split(','), subpackages: a.flags.has('subpackages'),
  });
  const out = resolve(a.dir, 'walk.json');
  const subs = Object.entries(left);
  // nothing of its own (or a mistyped name): no file, so that no empty list is reused as a finished walk
  if (walk.objects.length) writeFileSync(out, `${JSON.stringify(walk, null, 1)}\n`);
  else rmSync(out, { force: true });
  process.stdout.write(`WALKED objects=${walk.objects.length} batches=${walk.batches.length} path=${walk.objects.length ? out : '-'}\n`);
  const proxies = walk.objects.filter((o) => o.generated).length;
  if (proxies) process.stdout.write(`GENERATED proxy objects: ${proxies} (not ranked)\n`);
  if (subs.length) process.stdout.write(`SUBPACKAGES not included: ${subs.map(([p, n]) => `${p}=${n}`).join(' ')}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    main(process.argv);
  } catch (e) {
    process.stderr.write(`build-walk: ${e.message}\n`);
    process.exit(1);
  }
}
