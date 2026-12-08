// Engine core of the assist impact graph: plan the next SAP calls, ingest the envelope files the MCP server
// wrote (RunBusinessQuery output "file"), build the report. No SAP call, no row through the model.
//
// Flow (the main thread does the SAP part):
//   createRun → [ plan → run the calls with RunBusinessQuery output "file" + runTag → ingest ]* → buildReport
//
// Rules (impact-graph design + STEP0 contract):
//   - every node of entity E gets every edge whose `from` is E (a demand node is terminal; an edge from E to E
//     without `repeat` applies only to nodes that edge did not reach itself)
//   - evidence = envelope files only: pinned name, pinned folder, runTag + alias + canonical request must match
//   - labels: a node reached only through structural edges is "possible"; through a demand edge "demand_linked";
//     the start node has none; nothing here says "short" or "delayed"
//   - an answer that is not ok, or has no result object, is "not checked", never "none found"
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { atomicWriteFileSync } from '../lib/atomic-write.mjs';
import { availableOn, canonValue, edgeActions, indexActions } from './relations.mjs';

export const BIZ_FILE = /^biz-\d{17}-[a-f0-9]{8}\.json$/;
export const RUN_TAG = /^[A-Za-z0-9_-]{1,32}$/;
const CTX_VALUE = /^[A-Za-z0-9_.,;:+-]{1,64}$/;
export const DEFAULT_LIMITS = { depth: 6, nodes: 200, calls: 40, fanout: 10, maxRows: 50 };

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const up = (s) => String(s).toUpperCase();

/** One request in the form both sides compare: action upper case, params a key-sorted map of strings. */
export function canonicalRequest(req) {
  const p = {};
  for (const k of Object.keys(req?.params ?? {}).sort()) {
    const v = req.params[k];
    if (v === undefined || v === null) continue;
    p[k] = Array.isArray(v) ? v.map(String) : String(v);
  }
  return JSON.stringify({ a: up(req?.action ?? ''), p, c: req?.precheck === true });
}

/** true when `dir` is <…>/.sc4sap/work/<alias>/mcp-output/biz (symlinks resolved); the alias is returned. */
export function bizDirAlias(dir) {
  let p = resolve(String(dir || ''));
  try { p = realpathSync(p); } catch { /* judged as given */ }
  const m = p.match(/[\\/]\.sc4sap[\\/]work[\\/]([^\\/]+)[\\/]mcp-output[\\/]biz$/);
  return m ? m[1] : null;
}

export function defaultBizDir(cwd, alias) {
  return join(cwd, '.sc4sap', 'work', alias, 'mcp-output', 'biz');
}

// ── run state ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Start a run. `model` is the merged relation model, `catalogs` as loadCatalogs() returns them.
 * start = { entity, key: { <keyField>: <value as typed> } } — the start key is user input ("start key as typed").
 */
export function createRun({ model, catalogs, family, release, alias, runTag, start, target, limits, now = new Date() }) {
  if (!RUN_TAG.test(String(runTag ?? ''))) throw new Error('runTag must match [A-Za-z0-9_-], 1-32 characters');
  if (!['ECC', 'S4'].includes(family)) throw new Error('family must be ECC or S4');
  if (family === 'ECC' && !/^\d{3}$/.test(String(release ?? ''))) throw new Error('release is required on ECC (740 or 731): the two are judged separately');
  if (!alias || /[\\/]/.test(alias)) throw new Error('alias is required');
  const ent = model.entities?.[start?.entity];
  if (!ent) throw new Error(`start entity ${start?.entity} is not in the relation model`);
  const startKey = {};
  for (const k of ent.key) {
    const v = start.key?.[k.name];
    if (v === undefined || String(v).trim() === '') throw new Error(`start key field ${k.name} is required`);
    startKey[k.name] = k.canon === 'upper' ? String(v).trim().toUpperCase() : String(v).trim();
  }
  if (target && !model.entities?.[target]) throw new Error(`target entity ${target} is not in the relation model`);
  const actions = indexActions(catalogs);
  const edges = [];
  const notChecked = [];
  for (const e of model.edges ?? []) {
    if (e.from !== start.entity && !reachableFrom(model, start.entity).has(e.from)) continue;
    if (e.disabled === true) { notChecked.push({ edge: e.id, reason: 'disabled in profile' }); continue; }
    const id = edgeActions(e)[family];
    const hit = id ? actions.get(id) : null;
    if (!hit) { notChecked.push({ edge: e.id, reason: `no action for ${family}` }); continue; }
    if (!availableOn(hit.action, family, release)) {
      notChecked.push({ edge: e.id, reason: `not verified on ${family}${release ? ' ' + release : ''}` });
      continue;
    }
    edges.push({ ...e, actionId: id, result: hit.action.result, params: hit.action.params ?? [] });
  }
  const startNode = { id: nodeId(start.entity, ent, startKey), entity: start.entity, key: startKey, depth: 0, start: true, via: [], attrs: {}, facts: {}, label: null, terminal: false };
  return {
    schema: 1, runTag, alias, family, release: release ?? null, startedAt: now.toISOString(),
    // limits can only be lowered, never raised above the defaults
    limits: Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([k, d]) => [k, Number.isInteger(limits?.[k]) && limits[k] >= 1 ? Math.min(limits[k], d) : d])),
    start: { entity: start.entity, key: startKey, asTyped: true },
    target: target ?? null,
    ctx: {}, edges, notChecked, entities: model.entities, context: model.context ?? {},
    nodes: { [startNode.id]: startNode }, order: [startNode.id],
    calls: [], outcomes: [], consumed: [], rejected: [], evidence: [], system: null, client: null,
  };
}

function reachableFrom(model, entity) {
  const seen = new Set([entity]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of model.edges ?? []) if (seen.has(e.from) && e.to && !seen.has(e.to)) { seen.add(e.to); grew = true; }
  }
  return seen;
}

export function nodeId(entity, entDef, key) {
  return `${entity}|${entDef.key.map((k) => canonValue(key[k.name], k.canon)).join('|')}`;
}

export function saveState(file, state) { atomicWriteFileSync(file, JSON.stringify(state, null, 1)); }
export function loadState(file) {
  const s = JSON.parse(readFileSync(file, 'utf-8'));
  if (s?.schema !== 1) throw new Error('not an impact run state');
  return s;
}

/** Record one context answer. Names must be declared in the relation file; values are plain tokens (no shell characters). */
export function setContext(state, name, value) {
  const c = state.context?.[name];
  if (!c) throw new Error(`context ${name} is not declared`);
  if (!CTX_VALUE.test(String(value))) throw new Error(`context ${name}: value must be 1-64 plain characters [A-Za-z0-9_.,;:+-]`);
  const parts = String(value).split(',');
  if (c.list !== true && parts.length > 1) throw new Error(`context ${name}: one value only (a list is not allowed here)`);
  if (parts.some((x) => x === '')) throw new Error(`context ${name}: empty entry in the value`);
  if (c.enum === true && !parts.every((x) => c.options.includes(x))) throw new Error(`context ${name}: value must be one of ${c.options.join(' / ')}`);
  state.ctx[name] = String(value);
}

const ctxNames = (edge) => Object.values(edge.bind ?? {}).map((v) => String(v).match(/^\$ctx\.([a-z][a-z0-9_]*)$/)?.[1]).filter(Boolean);

/** Business context questions still open for the edges this run can use. */
export function openQuestions(state) {
  const out = new Map();
  for (const e of state.edges) {
    for (const n of ctxNames(e)) {
      const c = state.context[n];
      if (c?.applies === 'business' && !(n in state.ctx) && !out.has(n)) out.set(n, { name: n, question: c.question, options: c.options ?? null });
    }
  }
  return [...out.values()];
}

// ── planning ────────────────────────────────────────────────────────────────────────────────────────

function usefulEntities(state) {
  if (!state.target) return null;
  const useful = new Set([state.target]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of state.edges) if (e.to && useful.has(e.to) && !useful.has(e.from)) { useful.add(e.from); grew = true; }
  }
  return useful;
}

function ctxValue(state, name) {
  const c = state.context[name];
  if (name in state.ctx) return state.ctx[name];
  if (c?.applies === 'technical' && c.default !== undefined) return String(c.default);
  return undefined;
}

/** All parameter sets for one edge on one node: comma-separated context answers (plant list) make one call each. */
function paramSets(state, edge, node) {
  let sets = [{}];
  for (const [pname, spec] of Object.entries(edge.bind ?? {})) {
    let values;
    const m = String(spec).match(/^\$(from|ctx)\.([a-z][a-z0-9_]*)$/);
    if (m && m[1] === 'from') {
      const v = node.key[m[2]];
      values = v === undefined || v === '' ? null : [String(v)];
    } else if (m) {
      const v = ctxValue(state, m[2]);
      // only a context entry declared "list": true is split into one call per value
      values = v === undefined ? null : (state.context[m[2]]?.list === true ? String(v).split(',').filter(Boolean) : [String(v)]);
    } else values = [String(spec)];
    if (!values || values.length === 0) return null;
    sets = sets.flatMap((s) => values.map((v) => ({ ...s, [pname]: v })));
  }
  // technical defaults the edge does not bind (max_rows) are the action's own default; none is invented here
  // the row cap is a technical default the engine sets when the action has the param and the edge does not bind it
  if (edge.params.some((p) => p.name === 'max_rows') && !('max_rows' in (edge.bind ?? {}))) sets = sets.map((s) => ({ ...s, max_rows: String(state.limits.maxRows) }));
  return sets;
}

const callKey = (edgeId, nodeIdValue, params) => `${edgeId}|${nodeIdValue}|${canonicalRequest({ action: '', params })}`;

/**
 * Next step. Returns { ask: [...] } while business context is open, else { calls: [...] } (the pending calls,
 * new ones added up to `maxCalls` and the budget), and `done` when nothing is pending and nothing is left to plan.
 */
export function planCalls(state, { maxCalls = 8 } = {}) {
  const ask = openQuestions(state);
  if (ask.length) return { ask, calls: [], done: false };
  const pending = state.calls.filter((c) => c.status === 'pending');
  const useful = usefulEntities(state);
  const planned = new Set(state.calls.map((c) => c.key));
  const fresh = [];
  const budgetLeft = () => state.limits.calls - state.calls.length;
  let budgetHit = false;
  if (pending.length === 0) {
    outer: for (const id of state.order) {
      const node = state.nodes[id];
      if (node.terminal) continue;
      for (const edge of state.edges) {
        if (edge.from !== node.entity) continue;
        if (edge.from === edge.to && edge.repeat !== true && node.via.some((v) => v.edge === edge.id)) continue;
        if (useful && !((edge.to && useful.has(edge.to)) || (edge.class === 'fact' && (node.entity === state.target || node.start)))) continue;
        if (edge.class !== 'fact' && node.depth >= state.limits.depth) { budgetHit = true; continue; }
        const sets = paramSets(state, edge, node);
        if (!sets) continue;
        for (const params of sets) {
          const key = callKey(edge.id, id, params);
          if (planned.has(key)) continue;
          if (budgetLeft() <= 0) { budgetHit = true; break outer; }
          if (fresh.length >= maxCalls) break outer;
          const call = { callId: `c${state.calls.length + 1}`, key, edge: edge.id, node: id, action: edge.actionId, params, status: 'pending' };
          state.calls.push(call);
          planned.add(key);
          fresh.push(call);
        }
      }
    }
  }
  const calls = [...pending, ...fresh].map((c) => ({ callId: c.callId, action: c.action, params: c.params, output: 'file', runTag: state.runTag }));
  return { ask: [], calls, done: calls.length === 0, budgetHit };
}

// ── ingest ──────────────────────────────────────────────────────────────────────────────────────────

/** Retire every pending call (no file came: transport failure, user stopped): it becomes "not checked: no answer". */
export function abandonPending(state) {
  let n = 0;
  for (const c of state.calls) {
    if (c.status !== 'pending') continue;
    c.status = 'abandoned'; n += 1;
    state.outcomes.push({ call: c.callId, edge: c.edge, node: c.node, state: 'not_checked', reason: 'no answer', rows: 0, qualifiers: [], dropped: { emptyKey: 0, fanout: 0, nodes: 0, notNumeric: 0 } });
  }
  return n;
}

/** The envelope files of a run folder: pinned name, regular file, inside the folder. */
export function readEnvelopeFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  const realDir = realpathSync(dir);
  for (const name of readdirSync(dir).sort()) {
    if (!BIZ_FILE.test(name)) continue;
    const f = join(dir, name);
    try {
      if (!lstatSync(f).isFile()) { out.push({ file: name, error: 'not a regular file' }); continue; }
      if (realpathSync(f) !== join(realDir, name)) { out.push({ file: name, error: 'path leaves the folder' }); continue; }
      out.push({ file: name, env: JSON.parse(readFileSync(f, 'utf-8')) });
    } catch (e) { out.push({ file: name, error: `unreadable (${e.message})` }); }
  }
  return out;
}

const fieldGet = (row, name) => {
  if (row === null || row === undefined) return undefined;
  if (name in row) return row[name];
  const hit = Object.keys(row).find((k) => up(k) === up(name));
  return hit === undefined ? undefined : row[hit];
};
const isEmptyVal = (v) => v === undefined || v === null || v === '';

/** kv rows ({ row, name, value }) → one object per `row`; names upper case. */
export function pivotKv(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!isObj(r)) continue;
    const k = String(r.row);
    if (!by.has(k)) by.set(k, {});
    by.get(k)[up(r.name)] = r.value;
  }
  return [...by.values()];
}

const num = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  const neg = s.endsWith('-');
  const body = neg ? s.slice(0, -1) : s;
  if (!/^\d+(\.\d+)?$/.test(body)) return NaN;
  const n = Number(body);
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
};

function qualifiers(rb, result, rowCount) {
  const out = [];
  const t = rb.truncation ?? {};
  const hidden = t.hiddenNoAuth ? Number(result[t.hiddenNoAuth]) : 0;
  if (hidden > 0) out.push(`partly not checked: ${hidden} rows hidden by authorization`);
  if (t.cut === 'flag' && result[t.flag] === true) out.push(`first ${rowCount} only`);
  if ((t.cut === 'flag-after-auth' || String(t.cut).startsWith('silent-cap'))) out.push('may be cut');
  return out;
}

function applyStructuralOrDemand(state, edge, call, rows, outcome) {
  const toDef = state.entities[edge.to];
  const parent = state.nodes[call.node];
  const emitKey = edge.emit?.key ?? {};
  const attrSpecs = (edge.emit?.attrs ?? []).map((a) => (typeof a === 'string' ? { field: a, as: a } : { field: a.field, as: a.as ?? a.field }));
  let created = 0;
  for (const row of rows) {
    const raw = {};
    let empties = [];
    for (const k of toDef.key) {
      const v = fieldGet(row, emitKey[k.name]);
      if (isEmptyVal(v)) empties.push(k.name); else raw[k.name] = String(v);
    }
    let keys = [raw];
    if (empties.length) {
      const rules = edge.emit?.emptyKey ?? {};
      if (empties.every((k) => rules[k] === 'expandToPlantScope')) {
        const plants = String(state.ctx.plant_scope ?? '').split(',').filter(Boolean);
        keys = plants.map((p) => ({ ...raw, ...Object.fromEntries(empties.map((k) => [k, p])), _group: true }));
        if (!plants.length) { outcome.dropped.emptyKey += 1; continue; }
      } else { outcome.dropped.emptyKey += 1; continue; }
    }
    for (const key of keys) {
      const group = key._group === true; delete key._group;
      const id = nodeId(edge.to, toDef, key);
      let node = state.nodes[id];
      if (!node) {
        if (created >= (edge.fanout ?? state.limits.fanout)) { outcome.dropped.fanout += 1; continue; }
        if (Object.keys(state.nodes).length >= state.limits.nodes) { outcome.dropped.nodes += 1; continue; }
        node = { id, entity: edge.to, key, depth: parent.depth + 1, via: [], attrs: {}, facts: {}, label: null, terminal: edge.class === 'demand', group };
        state.nodes[id] = node;
        state.order.push(id);
        created += 1;
      }
      node.via.push({ edge: edge.id, from: parent.id, class: edge.class, call: call.callId });
      if (node.start) { /* the start node carries no label, also when a cycle reaches it again */ }
      else if (edge.class === 'demand') { node.label = 'demand_linked'; node.terminal = true; }
      else if (node.label !== 'demand_linked') node.label = 'possible';
      // attrs show the FIRST line the edge returned for the node; `lines` counts every line, so the answer can say "one of n"
      node.lines = node.lines ?? {};
      node.lines[edge.id] = (node.lines[edge.id] ?? 0) + 1;
      for (const a of attrSpecs) {
        const v = fieldGet(row, a.field);
        if (!isEmptyVal(v) && !(a.as in node.attrs && node.attrs[a.as].edge === edge.id)) node.attrs[a.as] = { value: v, edge: edge.id, call: call.callId };
      }
    }
  }
  outcome.created = created;
}

function applyFact(state, edge, call, rows, rb, outcome) {
  const node = state.nodes[call.node];
  for (const a of edge.emit?.attrs ?? []) {
    const spec = typeof a === 'string' ? { field: a, as: a } : { field: a.field, as: a.as ?? a.field, aggregate: a.aggregate };
    if (rows.length === 0) { node.facts[spec.as] = { none: true, edge: edge.id, call: call.callId }; continue; }
    if (spec.aggregate === 'sum') {
      let sum = 0, absent = 0;
      for (const r of rows) {
        const v = fieldGet(r, spec.field);
        if (isEmptyVal(v)) { absent += 1; continue; }
        const n = num(v);
        if (Number.isNaN(n)) { absent += 1; outcome.dropped.notNumeric += 1; continue; }
        sum += n;
      }
      node.facts[spec.as] = { value: sum, aggregate: 'sum', groups: rows.length, absentAsInitial: absent, edge: edge.id, call: call.callId };
    } else {
      node.facts[spec.as] = { values: rows.map((r) => fieldGet(r, spec.field) ?? null), absentAsInitial: rows.filter((r) => isEmptyVal(fieldGet(r, spec.field))).length, edge: edge.id, call: call.callId };
    }
  }
}

/**
 * Take the envelopes found in the folder. `files` = readEnvelopeFiles(dir) (injected for tests).
 * Returns { accepted, rejected } for this call; state is updated in place.
 */
export function ingestEnvelopes(state, files) {
  const accepted = [];
  const rejected = [];
  const reject = (file, reason) => { rejected.push({ file, reason }); state.rejected.push({ file, reason }); };
  for (const { file, env, error } of files) {
    if (state.consumed.includes(file)) continue;
    // a file still being written (or another run's) is read again at the next ingest, not consumed
    if (error) { if (/^unreadable/.test(error)) { rejected.push({ file, reason: error }); continue; } reject(file, error); state.consumed.push(file); continue; }
    if (!isObj(env) || !isObj(env.request)) { reject(file, 'not an envelope'); state.consumed.push(file); continue; }
    if (env.runTag !== state.runTag) continue; // another run's file: not ours, not consumed
    if (typeof env.readAt !== 'string' || !(Date.parse(env.readAt) >= Date.parse(state.startedAt))) { reject(file, 'older than the run'); state.consumed.push(file); continue; }
    if (env.alias !== state.alias) { reject(file, `alias ${env.alias} differs from the run's proven profile`); state.consumed.push(file); continue; }
    if (!env.system || !env.client) { reject(file, 'envelope names no system / client (the connection URL has no scheme?)'); state.consumed.push(file); continue; }
    if (env.mode !== 'QUERY' || env.request.precheck !== false) { reject(file, 'not a plain QUERY'); state.consumed.push(file); continue; }
    if (state.system !== null && (env.system !== state.system || env.client !== state.client)) { reject(file, 'system / client differs within the run'); state.consumed.push(file); continue; }
    const want = canonicalRequest(env.request);
    const call = state.calls.find((c) => c.status === 'pending' && canonicalRequest({ action: c.action, params: c.params, precheck: false }) === want);
    if (!call) {
      const dup = state.calls.some((c) => c.status === 'done' && canonicalRequest({ action: c.action, params: c.params, precheck: false }) === want);
      reject(file, dup ? 'duplicate of an answered call' : 'matches no planned call');
      state.consumed.push(file);
      continue;
    }
    state.consumed.push(file);
    if (state.system === null) { state.system = env.system ?? null; state.client = env.client ?? null; }
    resolveCall(state, call, env, file);
    accepted.push({ file, callId: call.callId });
  }
  return { accepted, rejected };
}

function resolveCall(state, call, env, file) {
  call.status = 'done';
  call.file = file;
  state.evidence.push({ call: call.callId, action: call.action, file, readAt: env.readAt, alias: env.alias, system: env.system ?? null, client: env.client ?? null });
  const edge = state.edges.find((e) => e.id === call.edge);
  const rb = edge.result;
  const outcome = { call: call.callId, edge: edge.id, node: call.node, state: 'ok', rows: 0, qualifiers: [], dropped: { emptyKey: 0, fanout: 0, nodes: 0, notNumeric: 0 }, file };
  state.outcomes.push(outcome);
  if (env.ok !== true || !isObj(env.result) || env.result.failed === true) {
    outcome.state = 'not_checked';
    outcome.reason = 'action error';
    outcome.message = typeof env.message === 'string' ? env.message : '';
    return;
  }
  const raw = env.result[rb.node];
  if (raw !== undefined && !Array.isArray(raw)) { outcome.state = 'not_checked'; outcome.reason = 'unexpected answer shape'; return; }
  const rows = raw === undefined ? [] : (rb.shape === 'kv' ? pivotKv(raw) : raw.filter(isObj));
  outcome.rows = rows.length;
  outcome.qualifiers = qualifiers(rb, env.result, rows.length);
  if (rows.length === 0) { outcome.state = 'none'; if (edge.class === 'fact') applyFact(state, edge, call, rows, rb, outcome); return; }
  if (edge.class === 'fact') applyFact(state, edge, call, rows, rb, outcome);
  else applyStructuralOrDemand(state, edge, call, rows, outcome);
}

// ── report ──────────────────────────────────────────────────────────────────────────────────────────

/** The run as plain data for the skill to render. Wording rules live in the skill; labels never say short / delayed. */
export function buildReport(state) {
  const notChecked = [...state.notChecked];
  for (const c of state.calls) if (c.status === 'pending') notChecked.push({ edge: c.edge, node: c.node, reason: 'no answer' });
  for (const o of state.outcomes) {
    if (o.state === 'not_checked') notChecked.push({ edge: o.edge, node: o.node, reason: o.reason, message: o.message });
    if (o.dropped.fanout) notChecked.push({ edge: o.edge, node: o.node, reason: `fanout cap: ${o.dropped.fanout} not followed` });
    if (o.dropped.nodes) notChecked.push({ edge: o.edge, node: o.node, reason: `node cap: ${o.dropped.nodes} not followed` });
    if (o.dropped.emptyKey) notChecked.push({ edge: o.edge, node: o.node, reason: `${o.dropped.emptyKey} rows without a key` });
  }
  if (state.calls.length >= state.limits.calls) notChecked.push({ reason: 'budget: call limit reached' });
  const expanded = new Set(state.calls.map((c) => c.node));
  for (const id of state.order) {
    const n = state.nodes[id];
    if (!n.terminal && !expanded.has(id) && state.edges.some((e) => e.from === n.entity)) notChecked.push({ node: id, reason: 'budget: not expanded' });
  }
  const times = state.evidence.map((e) => e.readAt).sort();
  return {
    runTag: state.runTag, alias: state.alias, system: state.system, client: state.client, systemSource: 'MCP connection',
    family: state.family, release: state.release,
    readFrom: times[0] ?? null, readTo: times[times.length - 1] ?? null,
    start: state.start, context: state.ctx,
    nodes: state.order.map((id) => {
      const n = state.nodes[id];
      return { id, entity: n.entity, key: n.key, depth: n.depth, label: n.label, start: n.start === true, group: n.group === true, via: n.via, attrs: n.attrs, lines: n.lines ?? {}, facts: n.facts };
    }),
    outcomes: state.outcomes,
    notChecked,
    budget: { calls: state.calls.length, callLimit: state.limits.calls, nodes: state.order.length, nodeLimit: state.limits.nodes, depth: state.limits.depth },
    evidence: state.evidence,
    rejectedFiles: state.rejected,
  };
}

/** Delete the run's old envelope files (retention). Returns the names removed. */
export function cleanEnvelopes(dir, days = 7, now = Date.now()) {
  const removed = [];
  if (!existsSync(dir)) return removed;
  for (const name of readdirSync(dir)) {
    if (!BIZ_FILE.test(name)) continue;
    const f = join(dir, name);
    try {
      if (!lstatSync(f).isFile()) continue;
      if (now - statSync(f).mtimeMs >= days * 86_400_000) { unlinkSync(f); removed.push(name); }
    } catch { /* leave it */ }
  }
  return removed;
}
