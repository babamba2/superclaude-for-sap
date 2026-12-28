#!/usr/bin/env node
// sc4sap:graph — common packages: customer packages whose objects every module uses (cbo/COMMON/<PACKAGE>/).
// Offline, no LLM, no SAP call. Rule for callers: common/common-packages.md.
//
//   node cbo-common.mjs usage --dir <AB>/cbo/COMMON/<PACKAGE> [--system <alias>,<SID>]
//        → <dir>/external-usage.json: who outside the package uses its objects, counted over every other stocked graph;
//          prints EXTERNAL objects=<n> graphs=<g> path=<file>
//   node cbo-common.mjs list --base <AB>/cbo [--type DTEL,STRU] [--max 200]
//        → one line per reusable object of all common inventories, most used first
//
// Counted inside its own package only, an object of a common package looks unused: its users sit in other packages.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageOfFolder } from '../lib/cbo-folder.mjs';
import { openGraphs } from './cbo-lookup.mjs';

export const COMMON = 'COMMON';
const LIST_MAX = 200;
const up = (s) => String(s ?? '').trim().toUpperCase();
const readJson = (p) => { try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) : null; } catch { return null; } };
// tables, structures, table types, views and data elements share one name space in SAP, and a source line
// (TYPE ZNAME) does not tell which of them it means: the graph may hold a structure as DTEL
const DDIC = new Set(['TABL', 'STRU', 'TTYP', 'VIEW', 'DTEL']);
const keyOf = (id) => {
  const i = String(id).indexOf(':');
  const type = up(String(id).slice(0, i)), name = up(String(id).slice(i + 1));
  return `${DDIC.has(type) ? 'DDIC' : type}:${name}`;
};

/** users of the package's objects in the other stocked graphs: { graphs, objects: { "TYPE:NAME": { refs, packages, modules } } } */
export function externalUsage(dir, { system = '', now = Date.now() } = {}) {
  const own = resolve(dir), walk = readJson(join(own, 'walk.json')), ownGraph = readJson(join(own, 'graph.json'));
  const pkg = up(walk?.package) || packageOfFolder(basename(own));
  // the graph adds what the package list has no row for: the function modules of a group
  const members = new Map();
  for (const o of walk?.objects || []) if (o?.name && o?.type) members.set(keyOf(`${o.type}:${o.name}`), `${up(o.type)}:${up(o.name)}`);
  const groupOf = new Map();
  for (const n of ownGraph?.nodes || []) {
    if (!n?.id || n.scope !== 'member') continue;
    const k = keyOf(n.id);
    if (!members.has(k)) members.set(k, up(n.id));
    if (n.type === 'FUNC' && n.parent) groupOf.set(k, keyOf(n.parent));
  }
  if (!members.size) throw new Error(`no walk.json or graph.json with objects in ${own}`);

  const users = new Map(); // member key → { from: ids of the users, packages, modules }
  let graphs = 0;
  for (const g of openGraphs([dirname(dirname(own))], { system, now })) {
    if (resolve(g.meta.dir) === own || g.meta.otherSystem || up(g.meta.package) === pkg) continue;
    graphs++;
    for (const e of g.raw.edges) {
      const k = keyOf(e.to);
      if (!members.has(k) || members.has(keyOf(e.from))) continue;
      for (const m of [k, groupOf.get(k)]) {
        if (!m || !members.has(m)) continue;
        if (!users.has(m)) users.set(m, { from: new Set(), packages: new Set(), modules: new Set() });
        const u = users.get(m);
        u.from.add(up(e.from)); // a set: the same user sits in the package graph and in the used-TCode graph
        u.packages.add(g.meta.package);
        u.modules.add(up(g.meta.module));
      }
    }
  }
  const objects = Object.fromEntries([...users]
    .map(([k, u]) => [members.get(k), { refs: u.from.size, packages: [...u.packages].sort(), modules: [...u.modules].sort() }])
    .sort((a, b) => b[1].refs - a[1].refs || (a[0] < b[0] ? -1 : 1)));
  return { package: pkg, builtAt: new Date(now).toISOString(), graphs, objects };
}

/** the reusable objects of every common inventory, most used first */
export function commonObjects(base, { types = [] } = {}) {
  const root = join(resolve(base), COMMON);
  let folders = [];
  try {
    folders = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !/^[_.]|\.used$/i.test(d.name)).map((d) => d.name);
  } catch { /* no common package stocked */ }
  const packages = [], broken = [], objects = [];
  for (const f of folders) {
    const file = join(root, f, 'inventory.json');
    if (!existsSync(file)) continue;
    const inv = readJson(file);
    if (!Array.isArray(inv?.objects)) { broken.push(packageOfFolder(f)); continue; }
    const pkg = up(inv.package) || packageOfFolder(f);
    packages.push(pkg);
    for (const o of inv.objects) {
      if (!o?.name || o.usage === 'unused' || !(o.purpose || o.reuse_hint)) continue;
      if (types.length && !types.includes(up(o.type))) continue;
      objects.push({ name: up(o.name), type: up(o.type), package: pkg, role: o.role || '', purpose: o.purpose || '', hint: o.reuse_hint || '', refs: Number(o.ref_count) || 0 });
    }
  }
  objects.sort((a, b) => b.refs - a.refs || (a.name < b.name ? -1 : 1));
  return { packages, broken, objects };
}

const flat = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 300);
export function listText({ packages, broken, objects }, max = LIST_MAX) {
  const out = [];
  if (broken.length) out.push(`NOT READABLE: ${broken.join(', ')} — stock again`);
  if (!packages.length) return [...out, 'COMMON none — no common package is stocked'].join('\n');
  out.push(`COMMON packages=${packages.join(',')} objects=${objects.length}`);
  for (const o of objects.slice(0, max)) {
    out.push(`- ${o.name} · ${o.type} · ${o.package}${o.role ? ` · ${flat(o.role)}` : ''} · ${flat(o.purpose) || '-'}${o.hint ? ` → ${flat(o.hint)}` : ''}${o.refs ? ` (${o.refs} uses)` : ''}`);
  }
  if (objects.length > max) out.push(`… ${objects.length - max} more — narrow with --type or raise --max`);
  return out.join('\n');
}

export function main(argv) {
  const [command, ...rest] = argv, a = {};
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i].replace(/^--/, '');
    if (!rest[i].startsWith('--') || !['dir', 'base', 'system', 'type', 'max'].includes(k) || rest[i + 1] === undefined) throw new Error(`unknown or incomplete option ${rest[i]}`);
    a[k] = rest[i + 1];
  }
  if (command === 'usage' && a.dir) {
    const res = externalUsage(a.dir, { system: a.system });
    const file = join(resolve(a.dir), 'external-usage.json');
    writeFileSync(file, `${JSON.stringify(res, null, 1)}\n`);
    const none = res.graphs ? '' : '\nNo other package of this system is stocked yet — run the common package again after the module packages.';
    return `EXTERNAL objects=${Object.keys(res.objects).length} graphs=${res.graphs} path=${file}${none}`;
  }
  if (command === 'list' && a.base) {
    const max = a.max === undefined ? LIST_MAX : Number(a.max);
    if (!Number.isInteger(max) || max < 1) throw new Error('--max takes a whole number from 1');
    return listText(commonObjects(a.base, { types: String(a.type || '').split(/[,\s]+/).map(up).filter(Boolean) }), max);
  }
  throw new Error('usage: cbo-common.mjs usage --dir <DIR> [--system S] | list --base <AB>/cbo [--type T,…] [--max N]');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(main(process.argv.slice(2))); } catch (e) { console.error(`cbo-common: ${e.message}`); process.exitCode = 1; }
}
