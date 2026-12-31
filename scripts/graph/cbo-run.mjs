#!/usr/bin/env node
// sc4sap:stock-cbo — runs over several packages: which packages, which module each, what is still to do.
// Offline: writes read plans for scripts/lib/sap-batch.mjs and reads its result files; never calls SAP itself.
// Spec for the caller: skills/stock-cbo/multi-package.md.
//
//   node cbo-run.mjs resolve  --scope "ALL | ZSD% | ZSD_MAIN, ZMM_CORE" [--new]
//        repeat with sap-batch until phase = "ready": package search (a truncated answer is split into narrower
//        prefixes), then one GetPackage per customer package (application component, software component)
//   node cbo-run.mjs plan     [--modules SD,MM] [--assign "ZA=SD, ZB%=MM, ZC=skip" | --assign suggested]
//                             [--only "…"] [--drop "…"] [--flagship "ZPROG=ZPKG, …"] [--skip-undecided] [--refresh] [--reset]
//        packages + modules + fresh inventories → <cbo>/_run/run.json (state "planned"); may be repeated, options add up
//   node cbo-run.mjs start    after the user's yes: state "running"
//   node cbo-run.mjs next     the package to stock now and its folder (a package a stopped run left open comes first)
//   node cbo-run.mjs mark     --package P --status done|empty|failed [--reason "…"]
//   node cbo-run.mjs status   the run as it stands (also: is there an unfinished one)
//   node cbo-run.mjs overview <cbo>/index.md over every inventory
//
// `%` = `*` (for command lines that refuse `*`). A namespace package is ABC~X in every option (Git Bash rewrites
// /ABC/X to a Windows path); `next` prints that form as `arg`. <cbo> = the active profile's artifact base + /cbo
// (common/multi-profile-artifact-resolution.md), or --base <dir>. Every command prints one JSON line;
// ok:false = exit 1. State is in <cbo>/_run/, so a stopped run goes on in any later session.

import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteFileSync, ensureDirSync } from '../lib/atomic-write.mjs';
import { cliNames, packageFolder, packageOfFolder } from '../lib/cbo-folder.mjs';
import { resolveArtifactBase } from '../lib/profile-resolve.mjs';
import { packagePatterns } from '../relmap/relmap-find.mjs';
import { isCustomName } from './ddic-edges.mjs';

const DAY = 86_400_000;
export const FRESH_DAYS = 7; // same limit as the walk reuse of stocker-fanout.md
export const SEARCH_MAX = 1000;
const SPLIT_CHARS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_'];
// COMMON = packages every module uses (common/common-packages.md). Last: its usage counts come from the other packages' graphs
export const MODULES = ['SD', 'MM', 'PP', 'PM', 'QM', 'WM', 'TM', 'TR', 'FI', 'CO', 'HCM', 'BW', 'PS', 'Ariba', 'COMMON'];

// Application component → module; the longest prefix wins. Components that serve several modules
// (CA, BC, LO, LE, IM, RE, CS, EC, …) are left out on purpose: those packages are asked, not guessed.
const COMPONENTS = {
  SD: 'SD', 'LE-SHP': 'SD', MM: 'MM', PP: 'PP', PM: 'PM', QM: 'QM', PS: 'PS',
  WM: 'WM', 'LE-WM': 'WM', 'SCM-EWM': 'WM', TM: 'TM', 'SCM-TM': 'TM', 'LE-TRA': 'TM',
  FI: 'FI', 'FIN-FSCM-CR': 'FI', 'FIN-FSCM-COL': 'FI', 'FIN-FSCM-DM': 'FI', 'FIN-FSCM-BD': 'FI',
  TR: 'TR', 'FIN-FSCM-TRM': 'TR', 'FIN-FSCM-CLM': 'TR', 'FIN-FSCM-BNK': 'TR', 'FIN-FSCM-IHC': 'TR',
  CO: 'CO', 'EC-PCA': 'CO', BW: 'BW',
  HCM: 'HCM', HR: 'HCM', PA: 'HCM', PY: 'HCM', PT: 'HCM', PB: 'HCM', PE: 'HCM', ARIBA: 'Ariba', 'BNS-ARI': 'Ariba',
};

/** "SD-SLS-GF" → "SD"; null when the component belongs to no single module */
export function moduleOfComponent(component) {
  const parts = String(component || '').trim().toUpperCase().split('-').filter(Boolean);
  for (let n = parts.length; n > 0; n--) {
    const m = COMPONENTS[parts.slice(0, n).join('-')];
    if (m) return m;
  }
  return null;
}

/** module named in a package name (ZSD_MAIN, Z_MM_CORE, ZFI01) — a suggestion for the question, never a decision */
export function suggestModule(name) {
  const bare = String(name).toUpperCase().replace(/^\/[^/]+\//, '').replace(/^[ZY]_?/, '');
  const tokens = bare.split('_').map((t) => t.replace(/\d+$/, ''));
  const alias = { HR: 'HCM', EWM: 'WM', ARIBA: 'Ariba', COMM: 'COMMON', CMN: 'COMMON' };
  for (const t of tokens) {
    const m = alias[t] || MODULES.find((x) => x.toUpperCase() === t);
    if (m) return m;
  }
  return null;
}

export const moduleCode = (s) => MODULES.find((m) => m.toUpperCase() === String(s || '').trim().toUpperCase()) || null;
const words = (s) => String(s || '').split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const writeJson = (p, v) => { ensureDirSync(join(p, '..')); atomicWriteFileSync(p, `${JSON.stringify(v, null, 1)}\n`); };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const ls = (p) => { try { return readdirSync(p); } catch { return []; } };
const count = (list, key) => list.reduce((o, x) => { const k = key(x); o[k] = (o[k] || 0) + 1; return o; }, {});
const matcher = (text) => { const p = packagePatterns(text); return (name) => p.some((x) => x.re.test(name)); };
const fail = (error, more = {}) => ({ ok: false, error, ...more });

// ── state files: missing = null; there but unreadable = damaged, never the same as missing ──────────────────────

class Damaged extends Error {}
const allNamed = (l, key) => Array.isArray(l) && l.every((x) => x && typeof x[key] === 'string');
const STATUS = ['pending', 'running', 'fresh', 'done', 'empty', 'failed'];
const runOk = (r) => ['planned', 'running', 'finished'].includes(r?.state) && allNamed(r.packages, 'name')
  && r.packages.every((x) => STATUS.includes(x.status) && (r.state === 'planned' || moduleCode(x.module)))
  && [r.excluded, r.incomplete, r.flagship, r.modules].every(Array.isArray);
const listOk = (s) => typeof s?.scope?.text === 'string' && Array.isArray(s.scope.named) && !!s.rounds && allNamed(s.calls, 'id') && allNamed(s.calls, 'q')
  && (s.packages === undefined || allNamed(s.packages, 'name'));

function readRun(p) {
  if (!existsSync(p.run)) return null;
  const run = readJson(p.run);
  if (!runOk(run)) throw new Damaged(`the run file is damaged: ${p.run} — it was left as it is. Restore it, or start over with \`resolve --scope … --new\`: the file is set aside and packages stocked in the last ${FRESH_DAYS} days are reused`);
  return run;
}
/** the package list is only a copy of SAP answers: damaged = search again */
const readList = (p) => { const st = readJson(p.resolve); return listOk(st) ? st : null; };

const paths = (base) => ({
  dir: join(base, '_run'), run: join(base, '_run', 'run.json'), resolve: join(base, '_run', 'resolve.json'),
  plan: join(base, '_run', 'reads.json'), out: join(base, '_run', 'reads'), overview: join(base, 'index.md'),
});

// ── scope ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "ALL, ZSD*, ZMM_CORE" → { text, patterns, named, refused } (customer names only) */
export function parseScope(text) {
  const patterns = [], named = [], refused = [];
  for (const raw of words(text)) {
    const t = raw.toUpperCase().replace(/%/g, '*');
    if (t === 'ALL' || t === '*') { patterns.push('Z*', 'Y*'); continue; }
    if (!/^[A-Z0-9_/$*]+$/.test(t) || !(isCustomName(t) || (t.startsWith('$') && !t.includes('*')))) refused.push(raw);
    else (t.includes('*') ? patterns : named).push(t);
  }
  const p = [...new Set(patterns)], n = [...new Set(named)];
  return { text: [...p, ...n].join(', '), patterns: p, named: n, refused };
}

/** a truncated search → narrower ones that together cover it: first `*` empty, or starting with each character */
export function splitQuery(q) {
  return [q.replace('*', ''), ...SPLIT_CHARS.map((c) => q.replace('*', `${c}*`))].filter((x) => x !== q);
}

/** a search answer that may have lost rows: flagged, at the limit, or a round hundred (a server-side cap) */
export function isCut(answer, max = SEARCH_MAX) {
  const n = answer?.results?.length || 0;
  return !!answer?.truncated || n >= max || (n >= 100 && n % 100 === 0);
}

/** GetPackage answer → { component, software, superPackage } */
export function packageInfo(answer) {
  const xml = String(answer?.package_data || '');
  const attr = (tag) => (xml.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*?\\s(?:\\w+:)?name="([^"]*)"`)) || [])[1]?.trim().toUpperCase() || '';
  return { component: attr('applicationComponent'), software: attr('softwareComponent'), superPackage: attr('superPackage') };
}

/**
 * The answer of one call, or null when there is none or it cannot be read (the call is then made again).
 * No hit = an empty file (MCP), `[]` (sc4sap-cli) or empty `results`; error text, cut JSON or any other shape is no answer.
 */
function readAnswer(p, c) {
  const file = join(p.out, `${c.id}.json`);
  if (!existsSync(file)) return null;
  const j = readJson(file);
  if (c.kind === 'package') return !j?.isError && /<(?:\w+:)?package\b/.test(String(j?.package_data || '')) ? j : null;
  if (Array.isArray(j?.results) && !j.isError) return j;
  const none = Array.isArray(j) ? j.length === 0 : readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim() === '';
  return none ? { results: [] } : null;
}
const answered = (p, c) => !!readAnswer(p, c);

export function resolveStep(base, { scope, fresh = false, now = Date.now() }) {
  const p = paths(base);
  let run = null;
  try { run = readRun(p); } catch (e) {
    if (!fresh || !(e instanceof Damaged)) throw e;
    renameSync(p.run, join(p.dir, `run-damaged-${new Date(now).toISOString().replace(/\D/g, '').slice(0, 14)}.json`));
  }
  if (!fresh && run?.state === 'running') return fail('an unfinished run exists — go on with `next`, or start over with --new', { run: summary(run) });
  let st = readList(p);
  const want = parseScope(scope || st?.scope?.text || '');
  if (!want.patterns.length && !want.named.length) return fail('no customer package in the scope', { refused: want.refused });
  // a draft nobody confirmed: its filters and answers belong to that request, not to this one
  if (run?.state === 'planned') { rmSync(p.run); run = null; }
  if (fresh || !st || st.used || st.scope.text !== want.text || now - Date.parse(st.createdAt) > DAY) {
    if (run) renameSync(p.run, join(p.dir, `run-${String(run.createdAt).replace(/\D/g, '').slice(0, 14)}.json`));
    rmSync(p.out, { recursive: true, force: true });
    st = { createdAt: new Date(now).toISOString(), scope: want, calls: [], rounds: {} };
    for (const q of [...want.patterns, ...want.named]) st.calls.push({ id: `q${st.calls.length + 1}`, kind: 'search', q });
  }

  // 1) split every truncated search, once
  for (const c of [...st.calls]) {
    if (c.kind !== 'search' || c.split || !c.q.includes('*') || !isCut(readAnswer(p, c))) continue;
    c.split = true;
    const have = new Set(st.calls.map((x) => x.q));
    for (const q of splitQuery(c.q)) if (!have.has(q)) st.calls.push({ id: `q${st.calls.length + 1}`, kind: 'search', q });
  }
  const open = (kind) => st.calls.filter((c) => c.kind === kind && !c.givenUp && !answered(p, c));
  const progress = (kind, limit) => {
    // a round without one new answer counts as stalled; a round cut short by a time limit does not
    const got = st.calls.filter((c) => c.kind === kind && answered(p, c)).length;
    const last = st.rounds[kind]; // counted per kind: the search check runs again before every GetPackage round
    const stalled = last && last.got === got ? last.stalled + 1 : 0;
    if (stalled >= limit) for (const c of open(kind)) c.givenUp = true;
    if (open(kind).length) st.rounds[kind] = { got, stalled }; else delete st.rounds[kind];
  };

  // 2) searches still to run (given up after two rounds without any new answer → reported as incomplete)
  progress('search', 2);
  let todo = open('search'), phase = 'search';
  if (!todo.length) {
    // 3) one GetPackage per customer package found (optional facts: one retry round is enough)
    const inScope = matcher(want.text);
    const found = new Map();
    for (const c of st.calls) if (c.kind === 'search') {
      for (const r of readAnswer(p, c)?.results || []) {
        const name = String(r?.name || '').trim().toUpperCase();
        if (/^DEVC\b/i.test(r?.type || 'DEVC') && inScope(name) && (isCustomName(name) || want.named.includes(name))) found.set(name, r.description || found.get(name) || '');
      }
    }
    st.packages = [...found].map(([name, description]) => ({ name, description })).sort((a, b) => (a.name < b.name ? -1 : 1));
    const have = new Set(st.calls.filter((c) => c.kind === 'package').map((c) => c.q));
    for (const x of st.packages) if (!have.has(x.name)) st.calls.push({ id: `p${st.calls.length + 1}`, kind: 'package', q: x.name });
    progress('package', 1);
    todo = open('package'); phase = todo.length ? 'packages' : 'ready';
  }
  writeJson(p.resolve, st);
  const incomplete = st.calls.filter((c) => c.kind === 'search' && c.givenUp).map((c) => c.q);
  if (phase === 'ready') {
    return {
      ok: true, phase, packages: st.packages.length, incomplete, refused: want.refused,
      missing: want.named.filter((n) => !st.packages.some((x) => x.name === n)),
      withoutFacts: st.calls.filter((c) => c.kind === 'package' && c.givenUp).length,
    };
  }
  ensureDirSync(p.out);
  writeJson(p.plan, {
    calls: todo.map((c) => (c.kind === 'search'
      ? { id: c.id, tool: 'SearchObject', args: { object_name: c.q, object_type: 'DEVC', maxResults: SEARCH_MAX } }
      : { id: c.id, tool: 'GetPackage', args: { package_name: c.q } })),
  });
  return { ok: true, phase, calls: todo.length, plan: p.plan, out: p.out };
}

// ── inventories on disk ──────────────────────────────────────────────────────────────────────────────────────────

const stamp = (value, file, now) => {
  const t = Date.parse(value || '');
  if (Number.isFinite(t) && t <= now) return t;
  try { return statSync(file).mtimeMs; } catch { return NaN; }
};
const FREQUENT = (n) => (n < 30 ? 2 : n <= 150 ? 3 : 5); // package-size thresholds of agents/sap-stocker.md

/** one entry per package and module; the folder of the rule wins over an older nested one (<MODULE>/ABC/X) */
export function inventories(base, now = Date.now()) {
  const all = packageFolders(base, now);
  const ruled = (x) => basename(x.dir).toUpperCase() === packageFolder(x.package);
  return all.filter((x) => ruled(x) || !all.some((y) => ruled(y) && y.package === x.package && y.module === x.module));
}

/** every package folder under <cbo>/<MODULE>/ (used-TCode graphs and `_` folders are not inventories) */
function packageFolders(base, now) {
  const out = [];
  for (const mod of ls(base)) {
    const module = moduleCode(mod);
    if (!module || !isDir(join(base, mod))) continue;
    const skip = (f, dir) => f.startsWith('_') || f.startsWith('.') || /\.used$/i.test(f) || !isDir(dir);
    const dirs = [];
    for (const f of ls(join(base, mod))) {
      const dir = join(base, mod, f);
      if (skip(f, dir)) continue;
      dirs.push([dir, packageOfFolder(f)]);
      // written before the folder rule: /ABC/X as <MODULE>/ABC/X
      if (!existsSync(join(dir, 'inventory.json')) && !existsSync(join(dir, 'walk.json'))) {
        for (const g of ls(dir)) if (!skip(g, join(dir, g))) dirs.push([join(dir, g), `/${f}/${g}`]);
      }
    }
    for (const [dir, folderPackage] of dirs) {
      const invFile = join(dir, 'inventory.json'), walkFile = join(dir, 'walk.json');
      const inv = readJson(invFile), walk = readJson(walkFile);
      if (!inv && !walk) continue;
      const objects = Array.isArray(inv?.objects) ? inv.objects : [];
      const size = Array.isArray(walk?.objects) ? walk.objects.length : objects.length;
      const pinned = objects.filter((o) => o?.used_by_key_programs?.length);
      const at = inv ? stamp(inv.scanned_at, invFile, now) : stamp('', walkFile, now);
      out.push({
        package: String(inv?.package || walk?.package || folderPackage).trim().toUpperCase(), module, dir, stocked: !!inv, at,
        objects: size, pinned: pinned.length,
        frequent: objects.filter((o) => !o?.used_by_key_programs?.length && Number(o?.ref_count) >= FREQUENT(size)).length,
        hasIndex: existsSync(join(dir, 'index.md')),
      });
    }
  }
  return out.sort((a, b) => MODULES.indexOf(a.module) - MODULES.indexOf(b.module) || (a.package < b.package ? -1 : 1));
}

// ── plan ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "ZA=SD, ZB%=MM, ZC=skip" → [{ test, value }] */
function assignments(text) {
  const out = [], bad = [];
  for (const pair of words(text)) {
    const [name, value] = pair.split('=');
    const v = /^skip$/i.test(value || '') ? 'skip' : moduleCode(value);
    if (!name || !v) bad.push(pair); else out.push({ name, test: matcher(name), value: v });
  }
  return { out, bad };
}

export function planRun(base, opts = {}, now = Date.now()) {
  const p = paths(base), st = readList(p), old = readRun(p);
  if (old?.state === 'running') return fail('an unfinished run exists — go on with `next`', { run: summary(old) });
  if (!st?.packages || st.calls.some((c) => !c.givenUp && !answered(p, c))) return fail('package list not complete — run `resolve` until phase = "ready"');
  // options of earlier plan calls stay (answers to the one question, narrowing at the gate); --reset forgets them
  const o = !opts.reset && old?.state === 'planned' ? { ...old.options } : {};
  const join2 = (a, b) => [a, b].filter(Boolean).join(', ');
  if (opts.modules) o.modules = opts.modules;
  if (opts.assign && !/^suggested$/i.test(opts.assign)) o.assign = join2(opts.assign, o.assign); // the latest answer wins
  if (/^suggested$/i.test(opts.assign || '')) o.suggested = true;
  if (opts.only) o.only = opts.only;
  if (opts.drop) o.drop = join2(o.drop, opts.drop);
  if (opts.flagship) o.flagship = opts.flagship;
  if (opts.skipUndecided) o.skipUndecided = true;
  if (opts.refresh) o.refresh = true;

  const allowed = words(o.modules).map((m) => [m, moduleCode(m)]);
  const badModules = allowed.filter(([, m]) => !m).map(([m]) => m);
  if (badModules.length) return fail(`unknown module: ${badModules.join(', ')} — one of ${MODULES.join(' / ')}`);
  const modules = [...new Set(allowed.map(([, m]) => m))];
  const asg = assignments(o.assign);
  if (asg.bad.length) return fail(`--assign not understood: ${asg.bad.join(', ')} — PACKAGE=MODULE or PACKAGE=skip`);

  const facts = new Map(st.calls.filter((c) => c.kind === 'package').map((c) => [c.q, packageInfo(readAnswer(p, c))]));
  const stocked = inventories(base, now);
  const componentModule = (name, seen = new Set()) => {
    const f = facts.get(name);
    if (!f || seen.has(name)) return null;
    seen.add(name);
    const own = moduleOfComponent(f.component);
    if (own || f.component) return own ? { module: own, source: `component ${f.component}` } : null;
    const up = f.superPackage && componentModule(f.superPackage, seen); // no component of its own → the parent package's
    return up ? { module: up.module, source: `${up.source} of ${f.superPackage}` } : null;
  };

  // a pattern that hits nothing is a typing error the user should hear about
  const patterns = [...asg.out.map((a) => ['--assign', a.name]), ...words(o.only).map((x) => ['--only', x]), ...words(o.drop).map((x) => ['--drop', x])];
  const matchedNothing = [...new Set(patterns.filter(([, x]) => !st.packages.some((k) => matcher(x)(k.name))).map(([k, x]) => `${k} ${packageFolder(x)}`))];

  const packages = [], excluded = [];
  for (const { name, description } of st.packages) {
    const named = st.scope.named.includes(name);
    const f = facts.get(name) || {};
    const out = (reason) => excluded.push({ name, reason });
    if (o.only && !matcher(o.only)(name)) { out('not selected'); continue; }
    if (o.drop && matcher(o.drop)(name)) { out('dropped'); continue; }
    if (!named && f.software === 'LOCAL') { out('local package'); continue; }
    const folders = [...new Set(stocked.filter((x) => x.package === name).map((x) => x.module))];
    const comp = componentModule(name);
    const answer = asg.out.find((a) => a.test(name))?.value;
    if (answer === 'skip') { out('skipped by the user'); continue; }
    let module = null, moduleSource = '';
    if (answer) [module, moduleSource] = [answer, 'user'];
    else if (named && modules.length === 1) [module, moduleSource] = [modules[0], 'Module line'];
    // an existing folder comes before the component: a second folder under another module would split the package
    else if (folders.length === 1) [module, moduleSource] = [folders[0], 'existing inventory'];
    else if (!folders.length && comp) ({ module, source: moduleSource } = comp);
    let suggested = module || comp?.module || folders[0] || suggestModule(name);
    if (!answer && module && modules.length && !modules.includes(module)) {
      if (!named) { out(`module ${module}`); continue; }
      module = null;
    }
    if (!module && o.suggested && suggested && (!modules.length || modules.includes(suggested))) [module, moduleSource] = [suggested, 'suggestion accepted'];
    if (!module && o.skipUndecided) { out('module not decided'); continue; }
    const inv = module && stocked.find((x) => x.package === name && x.module === module);
    const fresh = !!inv?.stocked && inv.hasIndex && now - inv.at <= FRESH_DAYS * DAY;
    const elsewhere = module ? folders.filter((m) => m !== module) : [];
    packages.push({
      name, description, component: f.component || '', module, ...(module ? { moduleSource } : { suggested }),
      status: fresh && !o.refresh ? 'fresh' : 'pending', ...(fresh ? { stockedAt: new Date(inv.at).toISOString() } : {}),
      ...(elsewhere.length ? { note: `also stocked under ${elsewhere.join(', ')}` } : {}),
    });
  }
  packages.sort((a, b) => MODULES.indexOf(a.module) - MODULES.indexOf(b.module) || (a.name < b.name ? -1 : 1));
  const flagship = [], badFlagship = [];
  for (const pair of words(o.flagship).map((x) => x.toUpperCase())) {
    const [program, pkg] = pair.split('=');
    if (pkg && packages.some((x) => x.name === pkg)) flagship.push({ program, package: pkg }); else badFlagship.push(pair);
  }
  const run = {
    version: 1, createdAt: new Date(now).toISOString(), state: 'planned', scope: st.scope.text, modules, options: o, flagship,
    incomplete: st.calls.filter((c) => c.kind === 'search' && c.givenUp).map((c) => c.q), packages, excluded,
  };
  writeJson(p.run, run);
  return { ok: true, ...gate(run), ...(badFlagship.length ? { flagshipNotInRun: badFlagship } : {}), ...(matchedNothing.length ? { matchedNothing } : {}), run: p.run };
}

/** the form to pass on when the name itself does not survive a command line */
const argOf = (name) => (packageFolder(name) === name ? {} : { arg: packageFolder(name) });

/** what the user sees before the walk */
function gate(run) {
  const byModule = {};
  for (const x of run.packages) {
    const m = byModule[x.module || 'undecided'] ||= { packages: 0, fresh: 0, toRun: 0, names: [] };
    m.packages++; m[x.status === 'fresh' ? 'fresh' : 'toRun']++;
    if (x.status !== 'fresh') m.names.push(x.name);
  }
  return {
    scope: run.scope, modules: run.modules, byModule,
    toRun: run.packages.filter((x) => x.status === 'pending' && x.module).length,
    fresh: run.packages.filter((x) => x.status === 'fresh').length,
    undecided: run.packages.filter((x) => !x.module).map(({ name, description, component, suggested }) => ({ name, ...argOf(name), description, component, suggested: suggested || null })),
    excluded: count(run.excluded, (x) => x.reason), notes: run.packages.filter((x) => x.note).map((x) => `${x.name}: ${x.note}`),
    incomplete: run.incomplete,
  };
}

// ── the run ──────────────────────────────────────────────────────────────────────────────────────────────────────

function summary(run) {
  const of = (s) => run.packages.filter((x) => x.status === s);
  return {
    state: run.state, scope: run.scope, createdAt: run.createdAt, total: run.packages.length, counts: count(run.packages, (x) => x.status),
    left: of('pending').length + of('running').length, failed: of('failed').map(({ name, module, reason }) => ({ name, module, reason })),
    empty: of('empty').map((x) => x.name), incomplete: run.incomplete,
  };
}

export function startRun(base, now = Date.now()) {
  const p = paths(base), run = readRun(p);
  if (run?.state !== 'planned') return fail(run ? `the run is ${run.state}, not planned` : 'no plan — run `plan` first');
  const undecided = run.packages.filter((x) => !x.module).map((x) => x.name);
  if (undecided.length) return fail('packages without a module — `plan --assign …` or `plan --skip-undecided`', { undecided });
  run.startedAt = new Date(now).toISOString();
  run.state = run.packages.some((x) => x.status === 'pending') ? 'running' : 'finished';
  writeJson(p.run, run);
  const st = readList(p); // the package list is used up: the next scope searches again
  if (st) writeJson(p.resolve, { ...st, used: true });
  if (run.state === 'finished') overview(base, now);
  return { ok: true, ...summary(run) };
}

export function nextPackage(base, now = Date.now()) {
  const p = paths(base), run = readRun(p);
  if (!run) return fail('no run');
  if (run.state === 'planned') return fail('the run is not started — show the plan, get the user\'s yes, then `start`');
  // stopped between the inventory and `mark`: the finished package counts
  for (const x of run.packages) if (x.status === 'running') {
    const inv = finishedInventory(base, x, now);
    if (inv) finish(x, 'done', now, inv);
  }
  const cur = run.packages.find((x) => x.status === 'running') || run.packages.find((x) => x.status === 'pending');
  if (!cur) {
    run.state = 'finished';
    writeJson(p.run, run);
    overview(base, now);
    return { ok: true, finished: true, ...summary(run), overview: p.overview };
  }
  const resumed = cur.status === 'running';
  cur.status = 'running';
  if (!resumed) cur.startedAt = new Date(now).toISOString();
  writeJson(p.run, run);
  const todo = run.packages.filter((x) => x.status !== 'fresh');
  return {
    ok: true, finished: false, package: cur.name, arg: packageFolder(cur.name), module: cur.module, folder: join(base, cur.module, packageFolder(cur.name)), description: cur.description,
    keyPrograms: run.flagship.filter((f) => f.package === cur.name).map((f) => f.program), position: `${todo.indexOf(cur) + 1}/${todo.length}`, resumed,
  };
}

// Linux stamps a file with the time of the last kernel tick (up to 10 ms ago), so a file written right after the start
// can carry an earlier time than the start; two ticks of slack
const MTIME_SLACK_MS = 20;
// both files must be of this run: an old inventory under the same folder is no evidence
function finishedInventory(base, x, now) {
  const since = (Date.parse(x.startedAt || '') || 0) - MTIME_SLACK_MS;
  const written = (i, f) => { try { return statSync(join(i.dir, f)).mtimeMs; } catch { return 0; } };
  return packageFolders(base, now).find((i) => i.package === x.name && i.module === x.module && i.stocked && i.hasIndex
    && written(i, 'inventory.json') >= since && written(i, 'index.md') >= since) || null;
}
function finish(x, status, now, inv, reason) {
  x.status = status; x.finishedAt = new Date(now).toISOString();
  if (inv) x.objects = inv.objects;
  if (reason) x.reason = String(reason).replace(/\s+/g, ' ').slice(0, 300);
}

export function markPackage(base, { name, status, reason }, now = Date.now()) {
  const p = paths(base), run = readRun(p);
  const x = run?.packages.find((i) => i.name === String(name || '').toUpperCase());
  const open = run?.packages.find((i) => i.status === 'running');
  if (!x) return fail(`${name || '(no --package)'} is not in the run${open ? ` — the open package is ${packageFolder(open.name)}` : ''}`);
  if (x.status !== 'running') return fail(`${x.name} is ${x.status}, not running`);
  if (!['done', 'empty', 'failed'].includes(status)) return fail('--status done | empty | failed');
  if (status === 'failed' && !reason) return fail('--reason is required for a failed package');
  const inv = status === 'done' ? finishedInventory(base, x, now) : null;
  if (status === 'done' && !inv) return fail(`no new inventory.json + index.md for ${x.module}/${x.name} — finalize did not write them; mark it failed or finish it`);
  finish(x, status, now, inv, reason);
  writeJson(p.run, run);
  overview(base, now);
  return { ok: true, package: x.name, status, ...(inv ? { objects: inv.objects, pinned: inv.pinned, frequent: inv.frequent } : {}), left: summary(run).left };
}

// ── overview ─────────────────────────────────────────────────────────────────────────────────────────────────────

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const day = (t) => (Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '-');

export function overview(base, now = Date.now()) {
  const p = paths(base), list = inventories(base, now);
  let run = null, damaged = '';
  try { run = readRun(p); } catch (e) { if (!(e instanceof Damaged)) throw e; damaged = e.message; }
  const md = ['# CBO inventories — overview', '', `Written ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC by \`cbo-run.mjs\` — do not edit; every run rewrites it.`, '',
    '| Module | Packages | Objects | Pinned | Frequently used |', '|---|---:|---:|---:|---:|'];
  const sum = (l, k) => l.reduce((n, x) => n + x[k], 0);
  const mods = [...new Set(list.map((x) => x.module))];
  const line = (label, l) => `| ${label} | ${l.length} | ${sum(l, 'objects')} | ${sum(l, 'pinned')} | ${sum(l, 'frequent')} |`;
  for (const m of mods) md.push(line(m, list.filter((x) => x.module === m)));
  md.push(line('**Total**', list));
  for (const m of mods) {
    md.push('', `## ${m}`, '', '| Package | Objects | Pinned | Frequently used | Date | State |', '|---|---:|---:|---:|---|---|');
    for (const x of list.filter((i) => i.module === m)) {
      const rel = x.dir.slice(base.length + 1).replace(/\\/g, '/');
      const old = now - x.at > FRESH_DAYS * DAY ? ` (older than ${FRESH_DAYS} days)` : '';
      md.push(`| ${x.hasIndex ? `[${cell(x.package)}](${encodeURI(rel)}/index.md)` : cell(x.package)} | ${x.objects} | ${x.stocked ? x.pinned : '-'} | ${x.stocked ? x.frequent : '-'} | ${day(x.at)} | ${x.stocked ? `stocked${old}` : 'walked only — no inventory'} |`);
    }
  }
  if (run && run.state !== 'planned') {
    const bad = run.packages.filter((x) => x.status === 'failed' || x.status === 'empty');
    const s = summary(run);
    md.push('', '## Last run', '', `Scope \`${cell(run.scope)}\`${run.modules.length ? ` · modules ${run.modules.join(', ')}` : ''} · ${run.state} · ${Object.entries(s.counts).map(([k, n]) => `${k} ${n}`).join(' · ')}`);
    if (bad.length) md.push('', '| Not stocked | Module | Why |', '|---|---|---|', ...bad.map((x) => `| ${cell(x.name)} | ${x.module} | ${x.status === 'empty' ? 'no objects' : cell(x.reason)} |`));
    if (run.incomplete.length) md.push('', `Package search failed for ${run.incomplete.map((q) => `\`${cell(q)}\``).join(', ')} — packages there may be missing.`);
  }
  if (damaged) md.push('', '## Last run', '', 'Not readable — the run file is damaged.');
  ensureDirSync(base);
  atomicWriteFileSync(p.overview, `${md.join('\n')}\n`);
  return { ok: true, overview: p.overview, inventories: list.length, objects: sum(list, 'objects'), byModule: count(list, (x) => x.module), ...(damaged ? { warning: damaged } : {}) };
}

// ── command line ─────────────────────────────────────────────────────────────────────────────────────────────────

const FLAGS = new Set(['new', 'refresh', 'reset', 'skip-undecided']);
const VALUES = new Set(['base', 'scope', 'modules', 'assign', 'only', 'drop', 'flagship', 'package', 'status', 'reason']);
export function parseArgs(argv) {
  const a = { command: argv[0] };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (argv[i].startsWith('--') && FLAGS.has(k)) a[k] = true;
    else if (argv[i].startsWith('--') && VALUES.has(k) && argv[i + 1] !== undefined) a[k] = argv[++i];
    else throw new Error(`unknown or incomplete option ${argv[i]}`);
  }
  return a;
}

export function main(argv, now = Date.now()) {
  const a = parseArgs(argv);
  try {
    for (const k of ['scope', 'assign', 'only', 'drop', 'flagship', 'package']) if (a[k] !== undefined) a[k] = cliNames(a[k], `--${k}`);
  } catch (e) { return fail(e.message); }
  const base = a.base ? resolve(a.base) : join(resolveArtifactBase(process.cwd()), 'cbo');
  try { return dispatch(a, base, now); } catch (e) { if (e instanceof Damaged) return fail(e.message); throw e; }
}

function dispatch(a, base, now) {
  switch (a.command) {
    case 'resolve': return resolveStep(base, { scope: a.scope, fresh: a.new, now });
    case 'plan': return planRun(base, { ...a, skipUndecided: a['skip-undecided'] }, now);
    case 'start': return startRun(base, now);
    case 'next': return nextPackage(base, now);
    case 'mark': return markPackage(base, { name: a.package, status: a.status, reason: a.reason }, now);
    case 'overview': return overview(base, now);
    case 'status': { const run = readRun(paths(base)); return { ok: true, run: run ? summary(run) : null }; }
    default: return fail('usage: cbo-run.mjs resolve | plan | start | next | mark | status | overview (see the file header)');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let r;
  try { r = main(process.argv.slice(2)); } catch (e) { r = fail(e.message); }
  console.log(JSON.stringify(r));
  if (!r.ok) process.exitCode = 1;
}
