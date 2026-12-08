#!/usr/bin/env node
// Impact graph for /sc4sap:assist — plans read-only business-action calls from a relation file, ingests the
// envelope files the MCP server wrote, prints the report. Never calls SAP; no row passes through the model.
//
//   node scripts/assist/impact.mjs start  --alias <A> --family ECC|S4 [--release 740] --run <TAG> --domain <D[,D2,...]>
//                                         --entity <E> --key name=value [--key …] [--target <E>]
//   node scripts/assist/impact.mjs ctx    --alias <A> --run <TAG> name=value [name=value …]
//   node scripts/assist/impact.mjs plan   --alias <A> --run <TAG>      → { ask } | { calls } (RunBusinessQuery args)
//   node scripts/assist/impact.mjs ingest --alias <A> --run <TAG>      → scans .sc4sap/work/<A>/mcp-output/biz/
//   node scripts/assist/impact.mjs abandon --alias <A> --run <TAG>     → pending calls become "not checked: no answer"
//   node scripts/assist/impact.mjs report --alias <A> --run <TAG>
//   node scripts/assist/impact.mjs clean  --alias <A> [--days 7]
//
// Paths are never taken from the command line: state = <cwd>/.sc4sap/work/<alias>/impact/<run>.json,
// evidence folder = <cwd>/.sc4sap/work/<alias>/mcp-output/biz. Values are plain tokens (checked). Exit 2 = refused.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalogs } from './catalog.mjs';
import { combineDomains, mergeRelations, validateRelations, indexActions } from './relations.mjs';
import {
  RUN_TAG, abandonPending, bizDirAlias, buildReport, cleanEnvelopes, createRun, defaultBizDir, ingestEnvelopes, loadState,
  planCalls, readEnvelopeFiles, saveState, setContext,
} from './impact-core.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOKEN = /^[A-Za-z0-9_.\/-]{1,40}$/;
const ALIAS = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,39}$/; // no leading dot: never . or ..
const DOMAIN = /^[a-z][a-z0-9_-]{0,30}$/;

const out = (o) => console.log(JSON.stringify(o, null, 1));
const refuse = (m) => { console.error(m); return 2; };

function parseArgs(argv) {
  const o = { _: [], key: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const name = a.slice(2);
    const v = argv[++i];
    if (v === undefined) throw new Error(`--${name} needs a value`);
    if (name === 'key') o.key.push(v); else o[name] = v;
  }
  return o;
}

const statePath = (cwd, alias, run) => join(cwd, '.sc4sap', 'work', alias, 'impact', `${run}.json`);

function checkIds(o) {
  if (!ALIAS.test(o.alias ?? '')) throw new Error('--alias is required (plain characters)');
  if (o.run !== undefined && !RUN_TAG.test(o.run)) throw new Error('--run must match [A-Za-z0-9_-], 1-32 characters');
}

function loadModel(domainArg, alias, actions) {
  const names = String(domainArg ?? '').split(',');
  if (names.length === 0 || names.length > 6 || new Set(names).size !== names.length || !names.every((d) => DOMAIN.test(d)))
    throw new Error('--domain is required (one to six lower case names of configs/relations files, comma separated)');
  const models = names.map((d) => {
    const f = join(ROOT, 'configs', 'relations', `${d}.json`);
    if (!existsSync(f)) throw new Error(`no relation file for domain ${d}`);
    return JSON.parse(readFileSync(f, 'utf-8'));
  });
  const { model: plugin, errors } = combineDomains(models);
  if (errors.length) throw new Error(`domains do not combine:\n${errors.join('\n')}`);
  const pf = join(homedir(), '.sc4sap', 'profiles', alias, 'relations.json');
  const profile = existsSync(pf) ? JSON.parse(readFileSync(pf, 'utf-8')) : null;
  const merged = mergeRelations(plugin, profile, (m) => validateRelations(m, actions));
  if (merged.errors.length) throw new Error(`profile relation file refused:\n${merged.errors.join('\n')}`);
  return merged;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  let o;
  try { o = parseArgs(rest); checkIds(o); } catch (e) { return refuse(e.message); }
  const cwd = process.cwd();
  try {
    if (cmd === 'start') {
      if (!o.run) return refuse('--run is required');
      const catalogs = loadCatalogs();
      const { model, dropped } = loadModel(o.domain, o.alias, indexActions(catalogs));
      const errs = validateRelations(model, indexActions(catalogs));
      if (errs.length) return refuse(`relation model invalid:\n${errs.join('\n')}`);
      const key = {};
      for (const kv of o.key) {
        const m = kv.match(/^([a-z][a-z0-9_]*)=(.+)$/);
        if (!m || !TOKEN.test(m[2])) return refuse(`--key must read name=value with a plain value (got ${kv})`);
        key[m[1]] = m[2];
      }
      const state = createRun({ model, catalogs, family: o.family, release: o.release, alias: o.alias, runTag: o.run, start: { entity: o.entity, key }, target: o.target });
      mkdirSync(dirname(statePath(cwd, o.alias, o.run)), { recursive: true });
      saveState(statePath(cwd, o.alias, o.run), state);
      out({ started: o.run, dropped, notChecked: state.notChecked, edges: state.edges.map((e) => e.id) });
      return 0;
    }
    if (!o.run && cmd !== 'clean') return refuse('--run is required');
    if (cmd === 'clean') {
      const dir = defaultBizDir(cwd, o.alias);
      const days = o.days === undefined ? 7 : Number(o.days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) return refuse('--days must be an integer 1-3650');
      if (existsSync(dir) && bizDirAlias(dir) !== o.alias) return refuse('evidence folder does not belong to the alias');
      out({ removed: cleanEnvelopes(dir, days) });
      return 0;
    }
    const file = statePath(cwd, o.alias, o.run);
    const state = loadState(file);
    if (cmd === 'ctx') {
      for (const kv of o._) {
        const m = kv.match(/^([a-z][a-z0-9_]*)=(.+)$/);
        if (!m) return refuse(`context must read name=value (got ${kv})`);
        setContext(state, m[1], m[2]);
      }
      saveState(file, state);
      out({ ctx: state.ctx });
    } else if (cmd === 'plan') {
      const plan = planCalls(state);
      saveState(file, state);
      out(plan);
    } else if (cmd === 'ingest') {
      const dir = defaultBizDir(cwd, state.alias);
      if (existsSync(dir) && bizDirAlias(dir) !== state.alias) return refuse('evidence folder does not belong to the run\'s alias');
      const r = ingestEnvelopes(state, readEnvelopeFiles(dir));
      saveState(file, state);
      out({ accepted: r.accepted.length, rejected: r.rejected, pending: state.calls.filter((c) => c.status === 'pending').length });
    } else if (cmd === 'abandon') {
      const n = abandonPending(state);
      saveState(file, state);
      out({ abandoned: n });
    } else if (cmd === 'report') {
      out(buildReport(state));
    } else return refuse('commands: start | ctx | plan | ingest | abandon | report | clean');
    return 0;
  } catch (e) {
    return refuse(e.message);
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/assist/impact.mjs')) process.exit(main(process.argv.slice(2)));
