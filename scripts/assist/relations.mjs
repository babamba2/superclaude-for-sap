// Relation files for the assist impact graph: load, merge the profile layer, validate.
//
//   configs/relations/<domain>.json              plugin (public) — standard entities and edges
//   ~/.sc4sap/profiles/<alias>/relations.json    user / project — customer edges (never in the public repo)
//
// An edge is one read-only catalog query action between two entities. The scenario is data, not code.
// Rules: the notes of the impact-graph design (relation schema 1, STEP0 result contract).
//
// Pure functions: no SAP call, no file write. `validateRelations(model, actions)` returns a list of error
// strings; `mergeRelations(plugin, profile)` returns { model, errors, dropped }.

export const CANONS = ['alpha', 'upper', 'as-is'];
export const CLASSES = ['structural', 'demand', 'fact'];
export const LEVELS = ['interface', 'handler', 'unit-test', 'scenario'];
export const CUTS = ['flag', 'flag-after-auth', 'silent-cap', 'none'];
export const EMPTY_KINDS = ['node-absent', 'marker', 'error'];
export const SHAPES = ['table', 'kv'];
export const FAMILIES = ['ECC', 'S4'];
// params an edge never binds (list / encoded params of the write and precheck paths)
export const FORBIDDEN_BINDS = ['fields', 'exists', 'lines', 'cbo'];
export const EMPTY_KEY_RULES = ['expandToPlantScope'];

const EDGE_ID = /^[A-Z][A-Z0-9]*(\.[A-Z][A-Z0-9_]*)+$/;
const IDENT = /^[a-z][a-z0-9_]*$/;
const CTX_NAME = /^[a-z][a-z0-9_]*$/;
const ACTION_ID = /^[A-Z][A-Z0-9]*(\.[A-Z][A-Z0-9_]*)+$/;

/** Canonical form of one key value (comparison and de-duplication only; never sent to SAP). */
export function canonValue(value, canon) {
  if (value === undefined || value === null) return '';
  const s = String(value).trim();
  if (canon === 'alpha') return /^\d+$/.test(s) ? (s.replace(/^0+/, '') || '0') : s;
  if (canon === 'upper') return s.toUpperCase();
  return s;
}

/** Index of the catalog actions: id → { module, action } (catalogs as loadCatalogs() returns them). */
export function indexActions(catalogs) {
  const idx = new Map();
  for (const c of catalogs) for (const a of c.actions ?? []) idx.set(a.id, { module: c.module, action: a });
  return idx;
}

/** Action ids an edge uses, per family: { ECC: id, S4: id }. */
export function edgeActions(edge) {
  if (typeof edge.action === 'string') return { ECC: edge.action, S4: edge.action };
  return { ...(edge.action ?? {}) };
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const keyNames = (entity) => (entity?.key ?? []).map((k) => k.name);
const fieldNames = (result) => (result?.fields ?? []).map((f) => String(f.name));
const sameName = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();

/** Errors of one `result` block (configs/<M>/actions.json, per query action). */
export function validateResultBlock(result, label = 'result') {
  const errs = [];
  if (!isObj(result)) return [`${label}: missing`];
  if (typeof result.node !== 'string' || !result.node) errs.push(`${label}: node is required`);
  if (!SHAPES.includes(result.shape)) errs.push(`${label}: shape must be one of ${SHAPES.join(' / ')} (v1)`);
  if (!Array.isArray(result.fields) || result.fields.length === 0) errs.push(`${label}: fields must be a non-empty list`);
  for (const f of result.fields ?? []) {
    if (!isObj(f) || typeof f.name !== 'string' || !f.name) errs.push(`${label}: every field needs a name`);
    if (f?.entity !== undefined && !/^[A-Za-z][A-Za-z0-9]*\.[a-z][a-z0-9_]*$/.test(String(f.entity)))
      errs.push(`${label}: field ${f.name}: entity must read <Entity>.<keyField>`);
  }
  const t = result.truncation;
  const cutOk = isObj(t) && (CUTS.includes(t.cut) || /^silent-cap:[1-9]\d*$/.test(String(t.cut)));
  if (!cutOk) errs.push(`${label}: truncation.cut must be one of ${CUTS.join(' / ')} or silent-cap:<n>`);
  else if (t.cut !== 'none' && typeof t.flag !== 'string') errs.push(`${label}: truncation.flag is required unless cut is none`);
  if (!isObj(result.empty) || !EMPTY_KINDS.includes(result.empty.kind)) errs.push(`${label}: empty.kind must be one of ${EMPTY_KINDS.join(' / ')}`);
  return errs;
}

function validateContext(context) {
  const errs = [];
  if (context === undefined) return errs;
  if (!isObj(context)) return ['context must be an object'];
  for (const [name, c] of Object.entries(context)) {
    if (!CTX_NAME.test(name)) errs.push(`context.${name}: name must be lower snake case`);
    if (!isObj(c)) { errs.push(`context.${name}: must be an object`); continue; }
    if (c.list !== undefined && typeof c.list !== 'boolean') errs.push(`context.${name}: list must be true or false`);
    if (c.enum !== undefined && c.enum !== true) errs.push(`context.${name}: enum must be true when present`);
    if (c.enum === true && !(Array.isArray(c.options) && c.options.length && c.options.every((o) => typeof o === 'string' && o))) errs.push(`context.${name}: enum needs a non-empty options list of strings`);
    if (!['business', 'technical'].includes(c.applies)) errs.push(`context.${name}: applies must be business or technical`);
    if (c.applies === 'business') {
      if (!isObj(c.question) || typeof c.question.en !== 'string' || !c.question.en) errs.push(`context.${name}: a business entry needs question.en`);
      if ('default' in c) errs.push(`context.${name}: a business entry has no default (business meaning is never defaulted)`);
    }
  }
  return errs;
}

function validateEntities(entities) {
  const errs = [];
  if (!isObj(entities) || Object.keys(entities).length === 0) return ['entities must be a non-empty object'];
  for (const [name, e] of Object.entries(entities)) {
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) errs.push(`entity ${name}: name must be CamelCase`);
    if (!Array.isArray(e?.key) || e.key.length === 0) { errs.push(`entity ${name}: key must be a non-empty list`); continue; }
    const seen = new Set();
    for (const k of e.key) {
      if (!isObj(k) || !IDENT.test(String(k.name ?? ''))) errs.push(`entity ${name}: key field names are lower snake case objects { name, canon }`);
      else if (seen.has(k.name)) errs.push(`entity ${name}: duplicate key field ${k.name}`);
      else seen.add(k.name);
      if (!CANONS.includes(k?.canon)) errs.push(`entity ${name}: key ${k?.name}: canon must be one of ${CANONS.join(' / ')}`);
    }
  }
  return errs;
}

/**
 * Errors of one relation model against the action catalogs (`actions` = indexActions(...)).
 * Every edge is checked on every family it names an action for.
 */
export function validateRelations(model, actions) {
  const errs = [];
  if (!isObj(model)) return ['relation file must be a JSON object'];
  if (model.schemaVersion !== 1) errs.push('schemaVersion must be 1');
  if (typeof model.domain !== 'string' || !model.domain) errs.push('domain is required');
  errs.push(...validateContext(model.context));
  errs.push(...validateEntities(model.entities));
  const entities = isObj(model.entities) ? model.entities : {};
  const context = isObj(model.context) ? model.context : {};
  if ((model.edges ?? []).some((e) => Object.values(e?.emit?.emptyKey ?? {}).includes('expandToPlantScope')) && context.plant_scope?.list !== true)
    errs.push('expandToPlantScope needs a context entry plant_scope with "list": true');
  const ids = new Set();

  for (const edge of Array.isArray(model.edges) ? model.edges : []) {
    const at = `edge ${edge?.id ?? '?'}`;
    const err = (m) => errs.push(`${at}: ${m}`);
    if (!EDGE_ID.test(String(edge?.id ?? ''))) { err('id must look like DOMAIN.PART.NAME (upper snake)'); continue; }
    if (ids.has(edge.id)) err('duplicate id');
    ids.add(edge.id);
    if (!CLASSES.includes(edge.class)) { err(`class must be one of ${CLASSES.join(' / ')}`); continue; }
    const from = entities[edge.from];
    if (!from) err(`from entity ${edge.from} is not declared`);
    const to = edge.to === null ? null : entities[edge.to];
    if (edge.class === 'fact') {
      if (edge.to !== null) err('a fact edge has "to": null (its values attach to the from node)');
      if (edge.emit?.key !== undefined) err('a fact edge has no emit.key');
    } else if (!to) err(`to entity ${edge.to} is not declared`);
    if (edge.class === 'fact' && !(Array.isArray(edge.emit?.attrs) && edge.emit.attrs.length)) err('a fact edge needs emit.attrs');
    if (edge.repeat !== undefined && edge.class !== 'structural') err('only a structural edge may repeat');
    if (edge.fanout !== undefined && !(Number.isInteger(edge.fanout) && edge.fanout >= 1 && edge.fanout <= 50)) err('fanout must be an integer 1-50');

    const perFamily = edgeActions(edge);
    const families = Object.keys(perFamily);
    if (families.length === 0) { err('action is required'); continue; }
    for (const fam of families) {
      if (!FAMILIES.includes(fam)) { err(`action map key ${fam} is not ECC or S4`); continue; }
      const id = perFamily[fam];
      if (!ACTION_ID.test(String(id))) { err(`${fam}: action id ${id} is malformed`); continue; }
      const hit = actions.get(id);
      if (!hit) { err(`${fam}: action ${id} is not in the catalogs (or is web-only / chat:false)`); continue; }
      const a = hit.action;
      if (a.kind !== 'query' || a.risk !== 'none') err(`${fam}: action ${id} must be kind query, risk none`);
      const params = new Map((a.params ?? []).map((p) => [p.name, p]));
      // bind
      const bind = edge.bind ?? {};
      for (const [pname, val] of Object.entries(bind)) {
        const p = params.get(pname);
        if (!p) { err(`${fam}: bind ${pname} is not a param of ${id}`); continue; }
        if (FORBIDDEN_BINDS.includes(pname)) err(`${fam}: bind ${pname} is refused (encoded / list param)`);
        else if (p.type === 'array' || /\[\]$/.test(String(p.type ?? ''))) err(`${fam}: bind ${pname}: list params are not bound in v1`);
        const v = String(val);
        let m;
        if ((m = v.match(/^\$from\.([a-z][a-z0-9_]*)$/))) {
          if (from && !keyNames(from).includes(m[1])) err(`${fam}: bind ${pname}: ${m[1]} is not a key field of ${edge.from}`);
        } else if ((m = v.match(/^\$ctx\.([a-z][a-z0-9_]*)$/))) {
          const c = context[m[1]];
          if (!c) err(`${fam}: bind ${pname}: $ctx.${m[1]} is not declared in context`);
          else if (p.technical === true && c.applies !== 'technical') err(`${fam}: bind ${pname}: param is technical in the catalog, context ${m[1]} says business`);
          else if (p.technical !== true && c.applies === 'technical') err(`${fam}: bind ${pname}: context ${m[1]} claims technical but the catalog does not flag the param`);
        } else if (p.technical !== true) err(`${fam}: bind ${pname}: a literal is allowed only for a param the catalog marks technical`);
        else if (pname === 'max_rows' && !(/^\d+$/.test(v) && +v >= 1 && +v <= 50)) err(`${fam}: bind max_rows: a literal must be an integer 1-50`);
      }
      for (const p of params.values()) {
        if (p.name in bind || p.technical === true) continue;
        if (p.required === true) err(`${fam}: required param ${p.name} of ${id} is not bound`);
        else if (/default/i.test(String(p.description ?? ''))) err(`${fam}: optional param ${p.name} of ${id} has a default with business meaning (description) — bind it to a $ctx entry`);
      }
      // result / emit
      const rb = a.result;
      const rbErrs = validateResultBlock(rb, `${fam}: ${id} result`);
      if (rbErrs.length) { errs.push(...rbErrs.map((m) => `${at}: ${m}`)); continue; }
      const fields = new Map((rb.fields ?? []).map((f) => [String(f.name).toUpperCase(), f]));
      const fieldOf = (n) => fields.get(String(n).toUpperCase());
      if (edge.class !== 'fact' && to) {
        const emitKey = edge.emit?.key;
        if (!isObj(emitKey)) err('emit.key is required');
        else {
          for (const k of keyNames(to)) {
            if (!(k in emitKey)) { err(`${fam}: emit.key misses key field ${k} of ${edge.to}`); continue; }
            const f = fieldOf(emitKey[k]);
            if (!f) err(`${fam}: emit.key ${k} → ${emitKey[k]} is not a result field of ${id}`);
            else if (f.personal === true) err(`${fam}: emit.key ${k} → ${emitKey[k]} is a personal field`);
          }
          for (const k of Object.keys(emitKey)) if (!keyNames(to).includes(k)) err(`emit.key ${k} is not a key field of ${edge.to}`);
        }
      }
      for (const [k, rule] of Object.entries(edge.emit?.emptyKey ?? {})) {
        if (!EMPTY_KEY_RULES.includes(rule)) err(`emit.emptyKey ${k}: rule ${rule} is unknown`);
        if (to && !keyNames(to).includes(k)) err(`emit.emptyKey ${k} is not a key field of ${edge.to}`);
      }
      for (const attr of edge.emit?.attrs ?? []) {
        const spec = typeof attr === 'string' ? { field: attr } : attr;
        if (!isObj(spec) || typeof spec.field !== 'string') { err('attrs entries are field names or { field, aggregate, as }'); continue; }
        const f = fieldOf(spec.field);
        if (!f) { err(`${fam}: attr ${spec.field} is not a result field of ${id}`); continue; }
        if (f.personal === true) err(`${fam}: attr ${spec.field} is a personal field`);
        if (edge.class === 'fact' && f.fact !== true) err(`${fam}: attr ${spec.field} must be declared fact:true in the result block`);
        if (spec.aggregate !== undefined) {
          if (edge.class !== 'fact') err('aggregate is allowed only on a fact edge');
          if (spec.aggregate !== 'sum') err(`aggregate ${spec.aggregate} is unknown (sum only)`);
          if (f.fact !== true || !['decimal', 'integer'].includes(f.type) || rb.shape !== 'kv')
            err(`${fam}: aggregate is allowed only on a fact:true numeric field of a kv node (${spec.field})`);
          if (typeof spec.as !== 'string' || !IDENT.test(spec.as)) err(`aggregate on ${spec.field} needs "as": a lower snake case name`);
        }
      }
    }
  }
  return errs;
}

/**
 * Merge the profile layer over the plugin model. Fail-closed per item: a profile item that breaks a rule is
 * dropped and reported, never applied.
 *   - add edges: structural only, new ids
 *   - { id, disabled: true } switches a plugin edge off (the answer says so)
 *   - { id, replace: true, … } may not change action / class / from / to
 *   - entities: new names only; context: new names only
 */
export function mergeRelations(plugin, profile, check = null) {
  const model = JSON.parse(JSON.stringify(plugin));
  const dropped = [];
  const errors = [];
  if (!profile) return { model, dropped, errors };
  const known = new Set(check ? check(model) : []);
  const fresh = () => (check ? check(model).filter((e) => !known.has(e)) : []);
  if (!isObj(profile)) return { model, dropped, errors: ['profile relation file must be a JSON object'] };
  model.entities = model.entities ?? {};
  model.context = model.context ?? {};
  for (const [name, e] of Object.entries(profile.entities ?? {})) {
    if (name in model.entities) dropped.push({ kind: 'entity', id: name, reason: 'entity already defined by the plugin' });
    else {
      model.entities[name] = e;
      const bad = fresh();
      if (bad.length) { delete model.entities[name]; dropped.push({ kind: 'entity', id: name, reason: bad[0] }); }
    }
  }
  for (const [name, c] of Object.entries(profile.context ?? {})) {
    if (name in model.context) dropped.push({ kind: 'context', id: name, reason: 'context entry already defined by the plugin' });
    else {
      model.context[name] = c;
      const bad = fresh();
      if (bad.length) { delete model.context[name]; dropped.push({ kind: 'context', id: name, reason: bad[0] }); }
    }
  }
  const byId = new Map((model.edges ?? []).map((e) => [e.id, e]));
  for (const e of profile.edges ?? []) {
    const id = e?.id;
    const old = byId.get(id);
    if (e?.disabled === true) {
      if (old) old.disabled = true; else dropped.push({ kind: 'edge', id, reason: 'disabled of an edge that does not exist' });
      continue;
    }
    if (e?.replace === true) {
      if (!old) { dropped.push({ kind: 'edge', id, reason: 'replace of an edge that does not exist' }); continue; }
      const moved = ['action', 'class', 'from', 'to'].filter((f) => JSON.stringify(e[f] ?? old[f]) !== JSON.stringify(old[f]));
      if (moved.length) { dropped.push({ kind: 'edge', id, reason: `replace may not change ${moved.join(' / ')} (add a new id instead)` }); continue; }
      const { replace, ...rest } = e;
      const before = JSON.parse(JSON.stringify(old));
      Object.assign(old, rest);
      const bad = fresh();
      if (bad.length) { for (const k of Object.keys(old)) delete old[k]; Object.assign(old, before); dropped.push({ kind: 'edge', id, reason: bad[0] }); }
      continue;
    }
    if (old) { dropped.push({ kind: 'edge', id, reason: 'id already exists (use replace or disabled)' }); continue; }
    if (e?.class !== 'structural') { dropped.push({ kind: 'edge', id, reason: 'a profile edge is structural only (demand / fact come from the plugin)' }); continue; }
    (model.edges ??= []).push(e);
    const bad = fresh();
    if (bad.length) { model.edges.pop(); dropped.push({ kind: 'edge', id, reason: bad[0] }); continue; }
    byId.set(id, e);
  }
  return { model, dropped, errors };
}

/**
 * Combine several plugin domain models into one (a walk may leave one domain and enter another at a shared entity).
 * Fail-closed: a shared entity must have identical key fields, a shared context entry an identical definition, an
 * edge id may exist once. Returns { model, errors }; with errors the model must not be used.
 */
export function combineDomains(models) {
  const errors = [];
  const out = { schemaVersion: 1, domain: models.map((m) => m?.domain).join('+'), context: {}, entities: {}, edges: [] };
  const seenEdge = new Map();
  for (const m of models) {
    if (!isObj(m)) { errors.push('a domain file must be a JSON object'); continue; }
    if (m.schemaVersion !== 1) errors.push(`domain ${m.domain}: schemaVersion must be 1`);
    for (const [name, e] of Object.entries(m.entities ?? {})) {
      const old = out.entities[name];
      if (!old) out.entities[name] = e;
      else if (JSON.stringify(old.key) !== JSON.stringify(e.key)) errors.push(`entity ${name}: domain ${m.domain} declares a different key than an earlier domain`);
    }
    for (const [name, c] of Object.entries(m.context ?? {})) {
      const old = out.context[name];
      if (!old) out.context[name] = c;
      else if (JSON.stringify(old) !== JSON.stringify(c)) errors.push(`context ${name}: domain ${m.domain} defines it differently than an earlier domain`);
    }
    for (const e of m.edges ?? []) {
      if (seenEdge.has(e?.id)) errors.push(`edge ${e?.id}: declared in both ${seenEdge.get(e.id)} and ${m.domain}`);
      else { seenEdge.set(e?.id, m.domain); out.edges.push(e); }
    }
  }
  return { model: out, errors };
}

/** Availability of an action on one family + release: verified_on entry at level >= handler (strings do not count). */
export function levelRank(level) {
  return LEVELS.indexOf(String(level ?? '').toLowerCase());
}

const releaseKey = (r) => String(r ?? '').replace(/\D/g, '').slice(0, 3);

export function availableOn(action, family, release) {
  const want = releaseKey(release);
  return (action?.verified_on ?? []).some((e) => {
    if (!isObj(e) || e.family !== family) return false;
    if (levelRank(e.level) < levelRank('handler')) return false;
    // ECC releases (740 / 731) are judged separately; S/4 by family (its release strings are not comparable)
    if (family === 'ECC' && (!want || releaseKey(e.release) !== want)) return false;
    return true;
  });
}
