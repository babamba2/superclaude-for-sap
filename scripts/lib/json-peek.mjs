#!/usr/bin/env node
// The shape of large result files of a CBO inventory, without reading them whole: keys, sizes, counts per type,
// the first entries. For agents that must know how walk.json / graph.json / usage-result.json look.
//
//   node json-peek.mjs <file.json> [<file.json> …] [--first n]
//
// Only .json files inside a project's `.sc4sap/work/<alias>/cbo` or `.sc4sap/cbo` folder; anything else is refused.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CBO = /\/\.sc4sap\/(?:work\/[^/]+\/)?cbo\/.+\.json$/i;
const within = (p, d) => { const r = relative(d, p); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

/** the resolved path, or an error: links are followed first, the sc4sap home is never read */
export function allowedFile(p, homes = [resolve(homedir(), '.sc4sap'), process.env.SC4SAP_HOME_DIR].filter(Boolean)) {
  const full = realpathSync(resolve(p));
  if (!CBO.test(full.replace(/\\/g, '/')) || homes.some((h) => within(full, real(h)))) throw new Error(`${p}: only .json files of a cbo result folder`);
  return full;
}

const short = (v, n = 300) => { const s = JSON.stringify(v) ?? 'null'; return s.length > n ? `${s.slice(0, n)}…` : s; };

/** lines describing a parsed JSON value */
export function shape(j, first = 2) {
  if (Array.isArray(j)) return [`array ${j.length}`, ...j.slice(0, first).map((x) => `  ${short(x)}`)];
  if (!j || typeof j !== 'object') return [short(j)];
  const out = [];
  for (const [k, v] of Object.entries(j)) {
    if (Array.isArray(v)) {
      out.push(`${k}: array ${v.length}`);
      for (const by of ['type', 'kind', 'status']) {
        const c = {};
        for (const x of v) if (typeof x?.[by] === 'string') c[x[by]] = (c[x[by]] || 0) + 1;
        const e = Object.entries(c);
        if (e.length && e.length <= 40) out.push(`  by ${by}: ${e.map(([n, m]) => `${n} ${m}`).join(', ')}`);
      }
      for (const x of v.slice(0, first)) out.push(`  ${short(x)}`);
    } else if (v && typeof v === 'object') {
      const e = Object.entries(v);
      out.push(`${k}: object ${e.length} keys`);
      for (const [n, x] of e.slice(0, first)) out.push(`  ${n}: ${short(x)}`);
    } else out.push(`${k}: ${short(v)}`);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--first');
  const first = at < 0 ? 2 : Math.max(0, Math.min(10, Math.trunc(Number(args.splice(at, 2)[1])) || 0));
  if (!args.length) {
    process.stderr.write('usage: json-peek.mjs <file.json> [<file.json> …] [--first n]\n');
    process.exitCode = 1;
  }
  for (const f of args) {
    try {
      const p = allowedFile(f);
      process.stdout.write(`== ${f} (${Math.ceil(statSync(p).size / 1024)} KB)\n${shape(JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')), first).join('\n')}\n`);
    } catch (e) {
      process.stderr.write(`json-peek: ${e.message}\n`);
      process.exitCode = 1;
    }
  }
}
