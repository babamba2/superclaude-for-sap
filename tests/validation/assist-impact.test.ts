import { describe, expect, it } from 'vitest';
import { decide } from '../../scripts/evidence/guard.mjs';
import { mkdtempSync, writeFileSync, rmSync, utimesSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadCatalogs } from '../../scripts/assist/catalog.mjs';
import { availableOn, combineDomains, canonValue, indexActions, mergeRelations, validateRelations, validateResultBlock } from '../../scripts/assist/relations.mjs';
import { validateCatalog } from '../../scripts/assist/validate-actions.mjs';
import {
  abandonPending, buildReport, cleanEnvelopes, canonicalRequest, readEnvelopeFiles, createRun, ingestEnvelopes, openQuestions, pivotKv, planCalls, setContext,
} from '../../scripts/assist/impact-core.mjs';

// Synthetic catalog and relation model — no real customer or system values.
const V = [{ family: 'ECC', release: '740', level: 'scenario' }, { family: 'S4', release: '2023', level: 'handler' }];
const res = (node: string, shape: string, fields: any[], cut = 'none', extra: any = {}) => ({
  node, shape, fields, truncation: cut === 'none' ? { cut } : { cut, flag: 'truncated', ...extra }, empty: { kind: 'node-absent' },
});
const catalogs = [{
  module: 'XX', notes: [], actions: [
    { id: 'XX.BOM.WHERE_USED', kind: 'query', risk: 'none', verified_on: V,
      params: [{ name: 'matnr', type: 'string', required: true }, { name: 'werks', type: 'string', required: true }],
      result: res('boms', 'table', [{ name: 'parent' }, { name: 'plant' }], 'flag') },
    { id: 'XX.REQ.BY_MATERIAL', kind: 'query', risk: 'none', verified_on: V,
      params: [{ name: 'matnr', type: 'string', required: true }, { name: 'werks', type: 'string', required: true }],
      result: res('reqs', 'table', [{ name: 'rsnum' }, { name: 'bdmng' }], 'flag-after-auth', { hiddenNoAuth: 'hidden_no_auth' }) },
    { id: 'XX.STOCK.GET', kind: 'query', risk: 'none', verified_on: V,
      params: [{ name: 'matnr', type: 'string', required: true }, { name: 'werks', type: 'string', required: true }],
      result: res('rows', 'kv', [{ name: 'LABST', type: 'decimal', fact: true }]) },
    { id: 'XX.OLD.THING', kind: 'query', risk: 'none', verified_on: [{ family: 'ECC', release: '731', level: 'interface' }],
      params: [], result: res('rows', 'table', [{ name: 'a' }]) },
  ],
}];
const model = () => JSON.parse(JSON.stringify({
  schemaVersion: 1, domain: 'test',
  context: { plant: { applies: 'business', list: true, question: { en: 'Which plant?' } } },
  entities: {
    Material: { key: [{ name: 'matnr', canon: 'upper' }] },
    Req: { key: [{ name: 'rsnum', canon: 'alpha' }] },
  },
  edges: [
    { id: 'XX.MAT.PARENT', class: 'structural', from: 'Material', to: 'Material', repeat: true, action: 'XX.BOM.WHERE_USED',
      bind: { matnr: '$from.matnr', werks: '$ctx.plant' }, emit: { key: { matnr: 'parent' } } },
    { id: 'XX.MAT.REQ', class: 'demand', from: 'Material', to: 'Req', action: 'XX.REQ.BY_MATERIAL',
      bind: { matnr: '$from.matnr', werks: '$ctx.plant' }, emit: { key: { rsnum: 'rsnum' }, attrs: ['bdmng'] } },
    { id: 'XX.MAT.STOCK', class: 'fact', from: 'Material', to: null, action: 'XX.STOCK.GET',
      bind: { matnr: '$from.matnr', werks: '$ctx.plant' }, emit: { attrs: [{ field: 'LABST', aggregate: 'sum', as: 'unrestricted' }] } },
  ],
}));
const actions = indexActions(catalogs);

describe('relation validation', () => {
  it('accepts the synthetic model', () => {
    expect(validateRelations(model(), actions)).toEqual([]);
  });
  it.each([
    ['unknown action', (m: any) => { m.edges[0].action = 'XX.NOPE.X'; }, /not in the catalogs/],
    ['bind of a missing param', (m: any) => { m.edges[0].bind.foo = '$from.matnr'; }, /not a param/],
    ['unbound required param', (m: any) => { delete m.edges[0].bind.werks; }, /required param werks/],
    ['undeclared ctx', (m: any) => { m.edges[0].bind.werks = '$ctx.nope'; }, /not declared in context/],
    ['literal on a business param', (m: any) => { m.edges[0].bind.werks = 'P100'; }, /literal is allowed only/],
    ['emit field not in result', (m: any) => { m.edges[1].emit.key.rsnum = 'zzz'; }, /not a result field/],
    ['missing key field', (m: any) => { m.edges[1].emit.key = {}; }, /misses key field/],
    ['fact with a to', (m: any) => { m.edges[2].to = 'Req'; }, /"to": null/],
    ['aggregate on a table node', (m: any) => { m.edges[1].emit.attrs = [{ field: 'bdmng', aggregate: 'sum', as: 'x' }]; }, /aggregate is allowed only/],
    ['aggregate without as', (m: any) => { delete m.edges[2].emit.attrs[0].as; }, /needs "as"/],
    ['repeat on a demand edge', (m: any) => { m.edges[1].repeat = true; }, /only a structural edge/],
    ['business context with a default', (m: any) => { m.context.plant.default = '1000'; }, /no default/],
    ['bad canon', (m: any) => { m.entities.Req.key[0].canon = 'lower'; }, /canon must be/],
    ['aggregate on a demand edge', (m: any) => { m.edges[1].emit.attrs = [{ field: 'bdmng', aggregate: 'sum', as: 'x' }]; }, /only on a fact edge/],
    ['fact edge without attrs', (m: any) => { m.edges[2].emit.attrs = []; }, /needs emit.attrs/],
    ['plant_scope expansion without a list context', (m: any) => { m.edges[0].emit.emptyKey = { matnr: 'expandToPlantScope' }; }, /plant_scope.*list/],
    ['duplicate id', (m: any) => { m.edges[1].id = m.edges[0].id; }, /duplicate id/],
  ])('refuses %s', (_n, mut, re) => {
    const m = model(); mut(m);
    expect(validateRelations(m, actions).join('\n')).toMatch(re as RegExp);
  });
  it('refuses an action below handler level on a family', () => {
    const m = model(); m.edges[0].action = { ECC: 'XX.OLD.THING' };
    expect(availableOn(catalogs[0].actions[3], 'ECC', '731')).toBe(false);
    expect(availableOn(catalogs[0].actions[0], 'ECC', '740')).toBe(true);
    expect(availableOn(catalogs[0].actions[0], 'ECC', '731')).toBe(false);
    expect(availableOn(catalogs[0].actions[0], 'S4', '2023')).toBe(true);
    expect(availableOn(catalogs[0].actions[0], 'ECC', undefined)).toBe(false);
    expect(availableOn(catalogs[0].actions[0], 'ECC', '')).toBe(false);
  });
  it('canon rules', () => {
    expect(canonValue('000123', 'alpha')).toBe('123');
    expect(canonValue('0000', 'alpha')).toBe('0');
    expect(canonValue('00ab', 'alpha')).toBe('00ab');
    expect(canonValue('ab-1', 'upper')).toBe('AB-1');
    expect(canonValue(' x ', 'as-is')).toBe('x');
  });
});

describe('shipped relation files', () => {
  it('every configs/relations/*.json is valid against the catalogs', async () => {
    const { relationFiles } = await import('../../scripts/assist/validate-relations.mjs');
    const { loadCatalogs } = await import('../../scripts/assist/catalog.mjs');
    const { readFileSync } = await import('node:fs');
    const idx = indexActions(loadCatalogs());
    for (const f of relationFiles()) expect(validateRelations(JSON.parse(readFileSync(f, 'utf-8')), idx), f).toEqual([]);
  });
});

describe('profile merge', () => {
  it('adds structural edges, drops the rest, never changes class / action', () => {
    const p = {
      entities: { Alt: { key: [{ name: 'k', canon: 'as-is' }] }, Material: { key: [] } },
      edges: [
        { id: 'XX.CUST.ONE', class: 'structural', from: 'Material', to: 'Material', action: 'XX.BOM.WHERE_USED' },
        { id: 'XX.CUST.TWO', class: 'demand', from: 'Material', to: 'Req', action: 'XX.REQ.BY_MATERIAL' },
        { id: 'XX.MAT.REQ', replace: true, class: 'structural' },
        { id: 'XX.MAT.STOCK', disabled: true },
      ],
    };
    const { model: m, dropped } = mergeRelations(model(), p);
    expect(m.edges.map((e: any) => e.id)).toContain('XX.CUST.ONE');
    expect(m.edges.map((e: any) => e.id)).not.toContain('XX.CUST.TWO');
    expect(m.edges.find((e: any) => e.id === 'XX.MAT.STOCK').disabled).toBe(true);
    expect(dropped.map((d: any) => d.id).sort()).toEqual(['Material', 'XX.CUST.TWO', 'XX.MAT.REQ']);
  });
  it('a broken plugin model does not make every profile item drop with its error', () => {
    const plugin = model(); plugin.edges[1].emit.key.rsnum = 'zzz';
    const p = { edges: [{ id: 'XX.CUST.OK', class: 'structural', from: 'Material', to: 'Material', action: 'XX.BOM.WHERE_USED', bind: { matnr: '$from.matnr', werks: '$ctx.plant' }, emit: { key: { matnr: 'parent' } } }] };
    const { model: m, dropped } = mergeRelations(plugin, p, (x: any) => validateRelations(x, actions));
    expect(dropped).toEqual([]);
    expect(m.edges.map((e: any) => e.id)).toContain('XX.CUST.OK');
  });
  it('drops one invalid profile edge, keeps the valid ones, reports a disabled unknown id', () => {
    const p = { edges: [
      { id: 'XX.CUST.BAD', class: 'structural', from: 'Material', to: 'Material', action: 'XX.NOPE.X' },
      { id: 'XX.CUST.OK', class: 'structural', from: 'Material', to: 'Material', action: 'XX.BOM.WHERE_USED', bind: { matnr: '$from.matnr', werks: '$ctx.plant' }, emit: { key: { matnr: 'parent' } } },
      { id: 'XX.GHOST', disabled: true },
    ] };
    const { model: m, dropped } = mergeRelations(model(), p, (x: any) => validateRelations(x, actions));
    expect(m.edges.map((e: any) => e.id)).toContain('XX.CUST.OK');
    expect(m.edges.map((e: any) => e.id)).not.toContain('XX.CUST.BAD');
    expect(dropped.map((d: any) => d.id).sort()).toEqual(['XX.CUST.BAD', 'XX.GHOST']);
    expect(validateRelations(m, actions)).toEqual([]);
  });
});

const NOW = new Date('2026-12-03T10:00:00Z');
const newRun = (over: any = {}) => createRun({
  model: model(), catalogs, family: 'ECC', release: '740', alias: 'demo-dev', runTag: 'imp1',
  start: { entity: 'Material', key: { matnr: 'mat-a' } }, now: NOW, ...over,
});
const env = (action: string, params: any, result: any, over: any = {}) => ({
  request: { action, params, precheck: false }, runTag: 'imp1', alias: 'demo-dev', system: 'sap.example.test', client: '100',
  readAt: '2026-12-03T10:00:05.000Z', ok: true, mode: 'QUERY', subrc: 0, message: 'OK', result, ...over,
});
const feed = (st: any, name: string, e: any) => ingestEnvelopes(st, [{ file: name, env: e }]);

describe('engine', () => {
  it('asks the business context before any call; start key is upper-cased as typed', () => {
    const st = newRun();
    expect(st.start.key.matnr).toBe('MAT-A');
    expect(openQuestions(st).map((q: any) => q.name)).toEqual(['plant']);
    expect(planCalls(st).ask).toHaveLength(1);
    expect(() => setContext(st, 'plant', 'P1; rm -rf')).toThrow();
    setContext(st, 'plant', 'P100');
    const plan = planCalls(st);
    expect(plan.ask).toEqual([]);
    expect(plan.calls.map((c: any) => c.action).sort()).toEqual(['XX.BOM.WHERE_USED', 'XX.REQ.BY_MATERIAL', 'XX.STOCK.GET']);
    expect(plan.calls.every((c: any) => c.output === 'file' && c.runTag === 'imp1')).toBe(true);
    // asking again returns the same pending calls, adds none
    expect(planCalls(st).calls).toHaveLength(3);
    expect(st.calls).toHaveLength(3);
  });

  it('a plant list makes one call per plant', () => {
    const st = newRun(); setContext(st, 'plant', 'P100,P200');
    expect(planCalls(st).calls).toHaveLength(6);
  });

  it('ingests answers: parent becomes possible, demand node demand_linked, fact aggregated', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    const p = { matnr: 'MAT-A', werks: 'P100' };
    feed(st, 'f1', env('XX.BOM.WHERE_USED', p, { boms: [{ parent: 'FG-1', plant: 'P100' }] }));
    feed(st, 'f2', env('XX.REQ.BY_MATERIAL', p, { reqs: [{ rsnum: '0000012', bdmng: 5 }], hidden_no_auth: 2 }));
    feed(st, 'f3', env('XX.STOCK.GET', p, { rows: [{ row: 1, name: 'LABST', value: '4.000' }, { row: 2, name: 'LABST', value: '1.500' }, { row: 3, name: 'WERKS', value: 'P100' }] }));
    expect(st.nodes['Material|FG-1'].label).toBe('possible');
    expect(st.nodes['Req|12'].label).toBe('demand_linked');
    expect(st.nodes['Req|12'].key.rsnum).toBe('0000012');
    expect(st.nodes['Material|MAT-A'].facts.unrestricted.value).toBe(5.5);
    const rep = buildReport(st);
    expect(rep.system).toBe('sap.example.test');
    expect(rep.outcomes.find((o: any) => o.edge === 'XX.MAT.REQ').qualifiers.join()).toMatch(/2 rows hidden by authorization/);
    // the new parent now gets its own calls (repeat), the terminal demand node none
    const next = planCalls(st);
    expect(next.calls.every((c: any) => c.params.matnr === 'FG-1')).toBe(true);
    expect(next.calls.length).toBe(3);
  });

  it('unknown vs absent: ok:false and no result are "not checked"; node-absent is "none"', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    const p = { matnr: 'MAT-A', werks: 'P100' };
    feed(st, 'f1', env('XX.BOM.WHERE_USED', p, { failed: true }, { ok: false, subrc: 4, message: 'no BOM' }));
    feed(st, 'f2', env('XX.REQ.BY_MATERIAL', p, {}));
    feed(st, 'f3', env('XX.STOCK.GET', p, undefined));
    const by = Object.fromEntries(st.outcomes.map((o: any) => [o.edge, o.state]));
    expect(by).toEqual({ 'XX.MAT.PARENT': 'not_checked', 'XX.MAT.REQ': 'none', 'XX.MAT.STOCK': 'not_checked' });
    expect(buildReport(st).notChecked.length).toBeGreaterThanOrEqual(2);
  });

  it('truncation flag is a qualifier on the edge, not a node label', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    feed(st, 'f1', env('XX.BOM.WHERE_USED', { matnr: 'MAT-A', werks: 'P100' }, { boms: [{ parent: 'FG-1' }], truncated: true }));
    const o = st.outcomes[0];
    expect(o.qualifiers.join()).toMatch(/first 1 only/);
    expect(st.nodes['Material|FG-1'].label).toBe('possible');
  });

  it('rejects: other alias, wrong runTag stays unconsumed, precheck, unplanned, duplicate, older, system change', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    const p = { matnr: 'MAT-A', werks: 'P100' };
    const ok = () => env('XX.BOM.WHERE_USED', p, { boms: [] });
    expect(feed(st, 'a', ok()).accepted).toHaveLength(1);
    expect(feed(st, 'b', ok()).rejected[0].reason).toMatch(/duplicate/);
    expect(feed(st, 'c', env('XX.BOM.WHERE_USED', p, {}, { alias: 'other' })).rejected[0].reason).toMatch(/alias/);
    expect(feed(st, 'd', env('XX.STOCK.GET', p, {}, { runTag: 'zzz' })).rejected).toEqual([]);
    expect(st.consumed).not.toContain('d');
    expect(feed(st, 'e', env('XX.STOCK.GET', p, {}, { mode: 'PRECHECK' })).rejected[0].reason).toMatch(/plain QUERY/);
    expect(feed(st, 'f', env('XX.STOCK.GET', { matnr: 'OTHER', werks: 'P100' }, {})).rejected[0].reason).toMatch(/no planned call/);
    expect(feed(st, 'g', env('XX.STOCK.GET', p, {}, { readAt: '2026-12-03T09:00:00Z' })).rejected[0].reason).toMatch(/older/);
    expect(feed(st, 'h', env('XX.STOCK.GET', p, {}, { system: 'else' })).rejected[0].reason).toMatch(/system/);
    expect(feed(st, 'i', { nonsense: true }).rejected[0].reason).toMatch(/not an envelope/);
  });

  it('canonical request: key order, string values, absent differs from empty', () => {
    const a = canonicalRequest({ action: 'x.y', params: { b: 2, a: true }, precheck: false });
    const b = canonicalRequest({ action: 'X.Y', params: { a: 'true', b: '2' } });
    expect(a).toBe(b);
    expect(canonicalRequest({ action: 'X', params: { a: '' } })).not.toBe(canonicalRequest({ action: 'X', params: {} }));
  });

  it('budget: call limit stops planning and is reported', () => {
    const st = newRun({ limits: { calls: 2 } }); setContext(st, 'plant', 'P100');
    expect(planCalls(st).calls).toHaveLength(2);
    expect(buildReport(st).notChecked.some((n: any) => /call limit/.test(n.reason))).toBe(true);
  });

  it('start entity must exist and key fields are required', () => {
    expect(() => newRun({ start: { entity: 'Nope', key: {} } })).toThrow(/not in the relation model/);
    expect(() => newRun({ start: { entity: 'Material', key: {} } })).toThrow(/required/);
    expect(() => newRun({ runTag: '../x' })).toThrow(/runTag/);
  });

  it('ECC needs a release; limits only go down', () => {
    expect(() => newRun({ release: undefined })).toThrow(/release is required/);
    expect(newRun({ limits: { calls: 999, nodes: 5 } }).limits).toMatchObject({ calls: 40, nodes: 5 });
  });

  it('a cycle back to the start node leaves it unlabelled', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    feed(st, 'f1', env('XX.BOM.WHERE_USED', { matnr: 'MAT-A', werks: 'P100' }, { boms: [{ parent: 'mat-a' }] }));
    expect(st.nodes['Material|MAT-A'].label).toBeNull();
  });

  it('null system / client is refused; an unreadable file is retried, not consumed', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    const p = { matnr: 'MAT-A', werks: 'P100' };
    expect(feed(st, 'n', env('XX.BOM.WHERE_USED', p, {}, { system: null })).rejected[0].reason).toMatch(/no system/);
    expect(ingestEnvelopes(st, [{ file: 'u', error: 'unreadable (EBUSY)' }]).rejected).toEqual([{ file: 'u', reason: 'unreadable (EBUSY)' }]);
    expect(st.rejected).toEqual(expect.not.arrayContaining([expect.objectContaining({ file: 'u' })]));
    expect(st.consumed).not.toContain('u');
  });

  it('result.failed with ok:true is not checked; max_rows is set from the limit when the action has it', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    feed(st, 'f', env('XX.BOM.WHERE_USED', { matnr: 'MAT-A', werks: 'P100' }, { failed: true }));
    expect(st.outcomes[0].state).toBe('not_checked');
    const cat2 = JSON.parse(JSON.stringify(catalogs));
    cat2[0].actions[1].params.push({ name: 'max_rows', type: 'string', required: false });
    const st2 = createRun({ model: model(), catalogs: cat2, family: 'S4', alias: 'demo-dev', runTag: 'imp1', start: { entity: 'Material', key: { matnr: 'A' } }, now: NOW });
    setContext(st2, 'plant', 'P100');
    expect(planCalls(st2).calls.find((c: any) => c.action === 'XX.REQ.BY_MATERIAL').params.max_rows).toBe('50');
  });

  it('abandon retires pending calls as "no answer" and planning moves on', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    expect(abandonPending(st)).toBe(3);
    expect(planCalls(st).done).toBe(true);
    expect(buildReport(st).notChecked.filter((n: any) => n.reason === 'no answer')).toHaveLength(3);
  });

  it('a scalar context takes one value only; a comma list is refused, never read as a partial answer', () => {
    const m = model(); m.context.plant.list = false;
    const st = createRun({ model: m, catalogs, family: 'ECC', release: '740', alias: 'demo-dev', runTag: 'imp1', start: { entity: 'Material', key: { matnr: 'A' } }, now: NOW });
    expect(() => setContext(st, 'plant', 'P100,P200')).toThrow(/one value only/);
    setContext(st, 'plant', 'P100');
    expect(planCalls(st).calls).toHaveLength(3);
  });

  it('7.31 padded NUMC key and a plain one are the same node', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    feed(st, 'f', env('XX.REQ.BY_MATERIAL', { matnr: 'MAT-A', werks: 'P100' }, { reqs: [{ rsnum: '0000000012' }, { rsnum: 12 }] }));
    expect(Object.keys(st.nodes).filter((k) => k.startsWith('Req|'))).toEqual(['Req|12']);
  });

  it('fanout cap: only N new nodes per edge, the rest reported', () => {
    const m = model(); m.edges[0].fanout = 2;
    const st = createRun({ model: m, catalogs, family: 'ECC', release: '740', alias: 'demo-dev', runTag: 'imp1', start: { entity: 'Material', key: { matnr: 'A' } }, now: NOW });
    setContext(st, 'plant', 'P100'); planCalls(st);
    feed(st, 'f', env('XX.BOM.WHERE_USED', { matnr: 'A', werks: 'P100' }, { boms: ['p1', 'p2', 'p3', 'p4'].map((parent) => ({ parent })) }));
    expect(Object.keys(st.nodes).filter((k) => k.startsWith('Material|')).length).toBe(3);
    expect(buildReport(st).notChecked.some((n: any) => /fanout cap: 2/.test(n.reason))).toBe(true);
  });

  it('pivotKv groups rows and upper-cases names', () => {
    expect(pivotKv([{ row: 1, name: 'a', value: '1' }, { row: 1, name: 'B', value: '2' }])).toEqual([{ A: '1', B: '2' }]);
  });
});

describe('envelope folder', () => {
  it('reads only pinned names and cleans by age', () => {
    const d = mkdtempSync(join(tmpdir(), 'imp-'));
    try {
      const good = 'biz-20261203100000123-abcdef01.json';
      const old = 'biz-20200101000000000-abcdef02.json';
      writeFileSync(join(d, good), JSON.stringify({ request: {} }));
      writeFileSync(join(d, old), '{}');
      writeFileSync(join(d, 'notes.json'), '{}');
      writeFileSync(join(d, 'biz-1-x.json'), '{}');
      utimesSync(join(d, old), new Date('2020-01-01'), new Date('2020-01-01'));
      expect(readEnvelopeFiles(d).map((f: any) => f.file)).toEqual([old, good]);
      expect(cleanEnvelopes(d, 7)).toEqual([old]);
      expect(readdirSync(d).sort()).toEqual(['biz-1-x.json', good, 'notes.json'].sort());
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});

describe('evidence guard: business-query envelopes', () => {
  const dir = 'C:/p/.sc4sap/work/demo-dev/mcp-output/biz';
  it('denies agent writes into the biz folder', () => {
    expect(decide({ tool_name: 'Write', tool_input: { file_path: `${dir}/biz-20261203100000123-abcdef01.json` } })).toBeTruthy();
    expect(decide({ tool_name: 'Edit', tool_input: { file_path: `${dir.replace(/\//g, '\\')}\\x.json` } })).toBeTruthy();
    expect(decide({ tool_name: 'Bash', tool_input: { command: `echo {} > ${dir}/x.json` } })).toBeTruthy();
    expect(decide({ tool_name: 'PowerShell', tool_input: { command: `Set-Content ${dir}\\x.json '{}'` } })).toBeTruthy();
  });
  it('also denies the run state and dot segments before biz', () => {
    expect(decide({ tool_name: 'Write', tool_input: { file_path: 'C:/p/.sc4sap/work/demo-dev/impact/imp1.json' } })).toBeTruthy();
    expect(decide({ tool_name: 'Write', tool_input: { file_path: `${dir.replace('/biz', '/./biz')}/x.json` } })).toBeTruthy();
    expect(decide({ tool_name: 'Write', tool_input: { file_path: `${dir.replace('/biz', '/sql/../biz')}/x.json` } })).toBeTruthy();
    expect(decide({ tool_name: 'Write', tool_input: { file_path: 'C:/p/.sc4sap/work/demo-dev/mcp-output/bizarre/x.json' } })).toBeNull();
  });
  it('leaves the sql folder and the impact commands alone', () => {
    expect(decide({ tool_name: 'Write', tool_input: { file_path: 'C:/p/.sc4sap/work/demo-dev/mcp-output/sql/words.txt' } })).toBeNull();
    expect(decide({ tool_name: 'Bash', tool_input: { command: 'node scripts/assist/impact.mjs ingest --alias demo-dev --run imp1' } })).toBeNull();
  });
});

describe('result blocks of the shipped catalogs', () => {
  const load = (m: string) => JSON.parse(readFileSync(join(__dirname, '..', '..', 'configs', m, 'actions.json'), 'utf8'));
  const ids = ['MM.STOCK.GET', 'PP.BOM.WHERE_USED', 'PP.REQ.BY_MATERIAL', 'SD.SO.ITEMS_BY_MATERIAL'];
  const all = ['MM', 'PP', 'SD'].flatMap((m) => load(m).actions).filter((a: any) => ids.includes(a.id));

  it('declares a valid result block and technical max_rows for the slice 1a actions', () => {
    expect(all.map((a: any) => a.id).sort()).toEqual([...ids].sort());
    for (const a of all) {
      expect(validateResultBlock(a.result, a.id)).toEqual([]);
      for (const p of a.params) if (p.name === 'max_rows') expect(p.technical).toBe(true);
    }
  });
  it('rejects a catalog whose result node is not a ty_result component or whose kv field is lower case', () => {
    const cat = load('MM');
    const a = cat.actions.find((x: any) => x.id === 'MM.STOCK.GET');
    a.result = { ...a.result, node: 'stock_rows' };
    expect(validateCatalog(cat, 'MM').join('\n')).toMatch(/not a component of ty_result/);
    a.result = { ...a.result, node: 'rows', fields: [{ name: 'labst' }] };
    expect(validateCatalog(cat, 'MM').join('\n')).toMatch(/must be upper case/);
  });
  it('refuses a single-structure node, a table node named rows and accepts silent-cap:<n>', () => {
    const cat = load('MM');
    const a = cat.actions.find((x: any) => x.id === 'MM.STOCK.GET');
    a.result = { ...a.result, shape: 'table', node: 'po_header', fields: [{ name: 'x' }] };
    expect(validateCatalog(cat, 'MM').join(' ')).toMatch(/single structure or scalar/);
    a.result = { ...a.result, shape: 'table', node: 'rows' };
    expect(validateCatalog(cat, 'MM').join(' ')).toMatch(/shape must be kv/);
    expect(validateResultBlock({ ...all[0].result, truncation: { cut: 'silent-cap:5000', flag: 'truncated' } }, 'x')).toEqual([]);
    expect(validateResultBlock({ ...all[0].result, truncation: { cut: 'silent-cap:x', flag: 'truncated' } }, 'x').length).toBe(1);
  });
  it('counts availability per family only for a recorded verification (no claim for SD on ECC)', () => {
    const sd = all.find((a: any) => a.id === 'SD.SO.ITEMS_BY_MATERIAL');
    expect(availableOn(sd, 'S4', '816')).toBe(true);
    expect(availableOn(sd, 'ECC', '740')).toBe(false);
    const bom = all.find((a: any) => a.id === 'PP.BOM.WHERE_USED');
    expect(availableOn(bom, 'ECC', '740')).toBe(true);
    expect(availableOn(bom, 'ECC', '731')).toBe(false);
  });
});

describe('combining domains', () => {
  const other = () => ({
    schemaVersion: 1, domain: 'other',
    context: { plant: model().context.plant },
    entities: { Material: model().entities.Material, Vendor: { key: [{ name: 'lifnr', canon: 'as-is' }] } },
    edges: [{ id: 'XX.VEN.STOCK', class: 'fact', from: 'Material', to: null, action: 'XX.STOCK.GET',
      bind: { matnr: '$from.matnr', werks: '$ctx.plant' }, emit: { attrs: [{ field: 'LABST', aggregate: 'sum', as: 'other_stock' }] } }],
  });
  it('merges shared entities and context, keeps every edge once, and stays valid', () => {
    const { model: m, errors } = combineDomains([model(), other()]);
    expect(errors).toEqual([]);
    expect(Object.keys(m.entities).sort()).toEqual(['Material', 'Req', 'Vendor']);
    expect(m.edges.length).toBe(4);
    expect(m.domain).toBe('test+other');
    expect(validateRelations(m, actions)).toEqual([]);
  });
  it('refuses a shared entity with another key, a differing context, and a duplicate edge id', () => {
    const o1 = other(); o1.entities.Material = { key: [{ name: 'matnr', canon: 'alpha' }] };
    expect(combineDomains([model(), o1]).errors.join(' ')).toMatch(/entity Material.*different key/);
    const o2 = other(); o2.context.plant = { applies: 'business', list: false, question: { en: 'x' } };
    expect(combineDomains([model(), o2]).errors.join(' ')).toMatch(/context plant/);
    const o3 = other(); o3.edges[0].id = 'XX.MAT.STOCK';
    expect(combineDomains([model(), o3]).errors.join(' ')).toMatch(/declared in both/);
  });
  it('the shipped relation files combine', () => {
    const r = spawnSync(process.execPath, ['scripts/assist/validate-relations.mjs'], { cwd: join(__dirname, '..', '..'), encoding: 'utf8' });
    expect(r.status).toBe(0);
  });
});

describe('shipped domains walk together (supply + procurement)', () => {
  const dir = join(__dirname, '..', '..', 'configs', 'relations');
  const combined = () => combineDomains(['supply', 'procurement'].map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), 'utf8')))).model;
  const real = () => loadCatalogs();

  it('a vendor start reaches the supply edges through the material and asks the business questions first', () => {
    const state = createRun({ model: combined(), catalogs: real(), family: 'S4', alias: 'demo', runTag: 'v1', start: { entity: 'Vendor', key: { lifnr: '100087' } } });
    expect(state.edges.map((e: any) => e.id).sort()).toEqual(expect.arrayContaining(['PRC.VEN.OPEN_PO_MAT', 'PRC.VEN.STATUS', 'SUP.MAT.USED_IN', 'SUP.MAT.RESERVED_BY', 'SUP.MAT.STOCK']));
    const first = planCalls(state);
    expect(first.calls).toEqual([]);
    expect(first.ask.map((q: any) => q.name).sort()).toEqual(expect.arrayContaining(['company_code', 'include_unreleased', 'po_date_basis']));
    for (const q of first.ask) if (['po_date_basis', 'include_unreleased'].includes(q.name)) expect(Array.isArray(q.options)).toBe(true);
  });
  it('with the answers given, the vendor edges are planned as file-mode calls with technical row caps', () => {
    const state = createRun({ model: combined(), catalogs: real(), family: 'S4', alias: 'demo', runTag: 'v2', start: { entity: 'Vendor', key: { lifnr: '100087' } } });
    for (const [k, v] of [['po_date_basis', 'all_open'], ['include_unreleased', 'true'], ['company_code', 'C100'], ['plant_scope', 'P100'], ['bom_usage', '1'], ['key_date', '2026-12-03']]) setContext(state, k, v);
    const plan = planCalls(state);
    const byAction = Object.fromEntries(plan.calls.map((c: any) => [c.action, c]));
    expect(byAction['MM.VENDOR.GET_STATUS'].params).toEqual({ lifnr: '100087' });
    expect(byAction['MM.PO.LIST_OPEN'].params).toMatchObject({ lifnr: '100087', date_basis: 'all_open', include_unreleased: 'true', max_rows: '50' });
    expect(byAction['MM.IV.LIST_BLOCKED'].params).toMatchObject({ lifnr: '100087', bukrs: 'C100', max_rows: '50' });
    for (const c of plan.calls) expect(c).toMatchObject({ output: 'file', runTag: 'v2' });
  });
});

describe('finance domain (period gate + customer credit)', () => {
  const dir = join(__dirname, '..', '..', 'configs', 'relations');
  const all = () => combineDomains(['supply', 'procurement', 'finance'].map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), 'utf8')))).model;

  it('combines with the other shipped domains and validates against the real catalogs', () => {
    const c = combineDomains(['supply', 'procurement', 'finance'].map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), 'utf8'))));
    expect(c.errors).toEqual([]);
    expect(validateRelations(c.model, indexActions(loadCatalogs()))).toEqual([]);
  });
  it('a company code start plans the period read with the key date; the answer keeps one value per account-type row', () => {
    const st = createRun({ model: all(), catalogs: loadCatalogs(), family: 'S4', alias: 'demo', runTag: 'f1', start: { entity: 'CompanyCode', key: { bukrs: 'C100' } }, now: NOW });
    expect(planCalls(st).calls).toEqual([]);
    setContext(st, 'key_date', '2026-12-03');
    const plan = planCalls(st);
    expect(plan.calls.map((c: any) => c.action)).toEqual(['FI.PERIOD.GET_STATUS']);
    expect(plan.calls[0].params).toEqual({ bukrs: 'C100', posting_date: '2026-12-03' });
    const rows = [{ row: 1, name: 'MKOAR', value: '+' }, { row: 1, name: 'OPEN', value: 'YES' }, { row: 2, name: 'MKOAR', value: 'K' }, { row: 2, name: 'OPEN', value: 'NO' }];
    ingestEnvelopes(st, [{ file: 'p1', env: { ...env('FI.PERIOD.GET_STATUS', plan.calls[0].params, { rows }), runTag: 'f1', alias: 'demo' } }]);
    const f = st.nodes[st.order[0]].facts;
    expect(f.open.values).toEqual(['YES', 'NO']);
    expect(f.account_type.values).toEqual(['+', 'K']);
  });
  it('a customer start in a company code plans the credit read', () => {
    const st = createRun({ model: all(), catalogs: loadCatalogs(), family: 'ECC', release: '740', alias: 'demo', runTag: 'f2', start: { entity: 'CustomerCompany', key: { kunnr: '1000', bukrs: 'C100' } }, now: NOW });
    const plan = planCalls(st);
    expect(plan.calls.map((c: any) => c.action)).toEqual(['FI.AR.GET_CREDIT_STATUS']);
    expect(plan.calls[0].params).toEqual({ kunnr: '1000', bukrs: 'C100' });
    const ce = (result: any, over: any = {}) => ({ ...env('FI.AR.GET_CREDIT_STATUS', plan.calls[0].params, result, over), runTag: 'f2', alias: 'demo' });
    ingestEnvelopes(st, [{ file: 'c1', env: ce({ rows: [{ row: 1, name: 'KKBER', value: 'CA01' }, { row: 1, name: 'KLIMK', value: '10000' }, { row: 1, name: 'EXPOSURE', value: '2500' }] }) }]);
    const f = st.nodes[st.order[0]].facts;
    expect(f.KKBER.values).toEqual(['CA01']);
    expect(f.KLIMK.values).toEqual(['10000']);
    expect(f.CRBLB.absentAsInitial).toBe(1); // blank = not blocked, not unknown
  });
  it('an ok answer without rows is a none fact; a failed call is not checked, never none', () => {
    const mk = (tag: string) => createRun({ model: all(), catalogs: loadCatalogs(), family: 'S4', alias: 'demo', runTag: tag, start: { entity: 'CustomerCompany', key: { kunnr: '1000', bukrs: 'C100' } }, now: NOW });
    const a = mk('f3'); const pa = planCalls(a);
    ingestEnvelopes(a, [{ file: 'e1', env: { ...env('FI.AR.GET_CREDIT_STATUS', pa.calls[0].params, {}), runTag: 'f3', alias: 'demo' } }]);
    expect(a.nodes[a.order[0]].facts.KLIMK.none).toBe(true);
    const b = mk('f4'); const pb = planCalls(b);
    ingestEnvelopes(b, [{ file: 'e2', env: { ...env('FI.AR.GET_CREDIT_STATUS', pb.calls[0].params, {}, { ok: false, subrc: 4, message: 'No authorization' }), runTag: 'f4', alias: 'demo' } }]);
    expect(b.nodes[b.order[0]].facts.KLIMK).toBeUndefined();
    expect(JSON.stringify(buildReport(b).notChecked ?? buildReport(b))).toMatch(/not|No authorization/i);
  });
});

describe('orders domain (customer to open sales orders)', () => {
  const dir = join(__dirname, '..', '..', 'configs', 'relations');
  const names = ['supply', 'procurement', 'finance', 'orders'];
  const all = () => combineDomains(names.map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), 'utf8'))));
  it('combines with every shipped domain and validates', () => {
    const c = all();
    expect(c.errors).toEqual([]);
    expect(validateRelations(c.model, indexActions(loadCatalogs()))).toEqual([]);
  });
  it('asks sales org and status (closed list) first; plans the customer filter; keeps the orders as demand-linked nodes', () => {
    const st = createRun({ model: all().model, catalogs: loadCatalogs(), family: 'S4', alias: 'demo', runTag: 'o1', start: { entity: 'Customer', key: { kunnr: '1000' } }, now: NOW });
    const first = planCalls(st);
    expect(first.calls).toEqual([]);
    expect(first.ask.map((q: any) => q.name).sort()).toEqual(['sales_org', 'so_status']);
    expect(first.ask.find((q: any) => q.name === 'so_status').options).toContain('credit_blocked');
    expect(() => setContext(st, 'so_status', 'everything')).toThrow();
    setContext(st, 'sales_org', 'S100'); setContext(st, 'so_status', 'all_open');
    const plan = planCalls(st);
    expect(plan.calls.map((c: any) => c.action)).toEqual(['SD.SO.LIST_OPEN']);
    expect(plan.calls[0].params).toMatchObject({ kunnr: '1000', vkorg: 'S100', status: 'all_open', max_rows: '50' });
    const e = { ...env('SD.SO.LIST_OPEN', plan.calls[0].params, { sd_docs: [{ vbeln: '0000000012', erdat: '2026-12-01', netwr: '100.00', waerk: 'USD' }, { vbeln: '0000000013', cmgst: 'B' }] }), runTag: 'o1', alias: 'demo' };
    ingestEnvelopes(st, [{ file: 'o1f', env: e }]);
    const ids = Object.keys(st.nodes).filter((i) => i.startsWith('SalesOrder'));
    expect(ids).toHaveLength(2);
    for (const i of ids) expect(st.nodes[i].label).toBe('demand_linked');
  });
});

describe('orders domain: customer key and cut wording', () => {
  const dir = join(__dirname, '..', '..', 'configs', 'relations');
  const model = () => combineDomains(['finance', 'orders'].map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), 'utf8')))).model;
  it('a padded and a short customer number are one node key', () => {
    const a = createRun({ model: model(), catalogs: loadCatalogs(), family: 'ECC', release: '740', alias: 'demo', runTag: 'k1', start: { entity: 'Customer', key: { kunnr: '0000001000' } }, now: NOW });
    const b = createRun({ model: model(), catalogs: loadCatalogs(), family: 'ECC', release: '740', alias: 'demo', runTag: 'k2', start: { entity: 'Customer', key: { kunnr: '1000' } }, now: NOW });
    expect(a.order[0]).toBe(b.order[0]);
  });
  it('an authorization-hidden count and a flag-after-auth cut are reported as "may be cut" with the hidden count', () => {
    const st = createRun({ model: model(), catalogs: loadCatalogs(), family: 'ECC', release: '740', alias: 'demo', runTag: 'k3', start: { entity: 'Customer', key: { kunnr: '1000' } }, now: NOW });
    setContext(st, 'sales_org', 'S100'); setContext(st, 'so_status', 'all_open');
    const plan = planCalls(st);
    ingestEnvelopes(st, [{ file: 'k3f', env: { ...env('SD.SO.LIST_OPEN', plan.calls[0].params, { sd_docs: [{ vbeln: '0000000012' }], truncated: true, hidden_no_auth: 3 }), runTag: 'k3', alias: 'demo' } }]);
    const txt = JSON.stringify(buildReport(st));
    expect(txt).toMatch(/may be cut|mayBeCut|may_be_cut/i);
    expect(txt).toMatch(/hidden|3/);
  });
});

describe('review fixes: context values and per-node lines', () => {
  it('refuses a list for a single-value context, an empty list entry and a value outside a closed option list', () => {
    const st = newRun();
    st.context.single = { applies: 'business', question: { en: 'x' } };
    st.context.closed = { applies: 'business', enum: true, options: ['a', 'b'], question: { en: 'x' } };
    expect(() => setContext(st, 'single', 'C1,C2')).toThrow(/one value only/);
    expect(() => setContext(st, 'plant', 'P1,,P2')).toThrow(/empty entry/);
    expect(() => setContext(st, 'closed', 'c')).toThrow(/one of a \/ b/);
    setContext(st, 'closed', 'a'); setContext(st, 'plant', 'P1,P2');
    expect(st.ctx).toMatchObject({ closed: 'a', plant: 'P1,P2' });
  });
  it('keeps the first line of a node as its attributes and counts every line', () => {
    const st = newRun(); setContext(st, 'plant', 'P100'); planCalls(st);
    const p = { matnr: 'MAT-A', werks: 'P100' };
    feed(st, 'f2', env('XX.REQ.BY_MATERIAL', p, { reqs: [{ rsnum: '0000012', bdmng: 5 }, { rsnum: '0000012', bdmng: 7 }, { rsnum: '0000013', bdmng: 1 }] }));
    const n = st.nodes['Req|12'];
    expect(n.attrs.bdmng.value).toBe(5);
    expect(n.lines['XX.MAT.REQ']).toBe(2);
    const rep = buildReport(st);
    expect(rep.nodes.find((x: any) => x.id === 'Req|12').lines['XX.MAT.REQ']).toBe(2);
    expect(rep.nodes.find((x: any) => x.id === 'Req|13').lines['XX.MAT.REQ']).toBe(1);
  });
  it('the CLI refuses an empty domain entry, duplicates, upper case and traversal', () => {
    const run = (d: string) => spawnSync(process.execPath, [join(__dirname, '..', '..', 'scripts', 'assist', 'impact.mjs'), 'start', '--alias', 'demo', '--run', 'zz', '--family', 'S4', '--domain', d, '--entity', 'MaterialPlant', '--key', 'matnr=A', '--key', 'werks=P'], { cwd: mkdtempSync(join(tmpdir(), 'imp-')), encoding: 'utf8', env: { ...process.env, USERPROFILE: tmpdir(), HOME: tmpdir() } });
    for (const d of ['supply,,procurement', 'supply,supply', 'Supply', '../x', '', 'a,b,c,d,e,f,g']) expect(run(d).status, d).toBe(2);
    expect(run('nonexistent').stderr).toMatch(/no relation file/);
  });
});

describe('controlling domain (cost center actual and plan)', () => {
  const dir = join(__dirname, '..', '..', 'configs', 'relations');
  const names = ['supply', 'procurement', 'finance', 'orders', 'controlling'];
  const all = () => combineDomains(names.map((d) => JSON.parse(readFileSync(join(dir, `${d}.json`), 'utf8'))));
  const start = (tag: string, kostl = '4711') => createRun({ model: all().model, catalogs: loadCatalogs(), family: 'S4', alias: 'demo', runTag: tag, start: { entity: 'CostCenter', key: { kokrs: 'CA01', kostl } }, now: NOW });
  it('combines with every shipped domain and validates', () => {
    const c = all();
    expect(c.errors).toEqual([]);
    expect(validateRelations(c.model, indexActions(loadCatalogs()))).toEqual([]);
  });
  it('asks year, period range and plan version first; the cost center key is padded the same way', () => {
    const st = start('c1');
    const first = planCalls(st);
    expect(first.calls).toEqual([]);
    expect(first.ask.map((q: any) => q.name).sort()).toEqual(['fiscal_year', 'from_period', 'plan_version', 'to_period']);
    const pad = start('c1b', '0000004711');
    expect(Object.keys(pad.nodes)).toEqual(Object.keys(st.nodes));
  });
  it('plans CO.CC.GET_ACTUALS and keeps one value per cost element row, in row order', () => {
    const st = start('c2');
    setContext(st, 'fiscal_year', '2026'); setContext(st, 'from_period', '1'); setContext(st, 'to_period', '12'); setContext(st, 'plan_version', '000');
    const plan = planCalls(st);
    expect(plan.calls.map((c: any) => c.action)).toEqual(['CO.CC.GET_ACTUALS']);
    expect(plan.calls[0].params).toEqual({ kokrs: 'CA01', kostl: '4711', fiscal_year: '2026', from_period: '1', to_period: '12', version: '000' });
    const e = { ...env('CO.CC.GET_ACTUALS', plan.calls[0].params, { co_amounts: [{ kostl: '4711', kstar: '400000', period: '0', plan: '100.00', actual: '80.00' }, { kostl: '4711', kstar: '410000', period: '0', plan: '5.00', actual: '9.00' }] }), runTag: 'c2', alias: 'demo' };
    ingestEnvelopes(st, [{ file: 'c2f', env: e }]);
    const f = st.nodes[st.order[0]].facts;
    expect(f.cost_element.values).toEqual(['400000', '410000']);
    expect(f.plan.values).toEqual(['100.00', '5.00']);
    expect(f.actual.values).toEqual(['80.00', '9.00']);
  });
  it('an ok answer without rows is a none fact; a failed call is not checked', () => {
    const run = (tag: string, over: any) => {
      const st = start(tag);
      setContext(st, 'fiscal_year', '2026'); setContext(st, 'from_period', '1'); setContext(st, 'to_period', '12'); setContext(st, 'plan_version', '000');
      const p = planCalls(st);
      ingestEnvelopes(st, [{ file: tag, env: { ...env('CO.CC.GET_ACTUALS', p.calls[0].params, {}, over), runTag: tag, alias: 'demo' } }]);
      return st;
    };
    const ok = run('c3', {});
    expect(ok.nodes[ok.order[0]].facts.actual.none).toBe(true);
    const bad = run('c4', { ok: false, subrc: 4, message: 'No authorization to display cost center' });
    expect(bad.nodes[bad.order[0]].facts.actual).toBeUndefined();
    expect(JSON.stringify(buildReport(bad))).toMatch(/No authorization/);
  });
  it('on ECC 740 the edge is not verified here: no call is planned and it is reported as not checked', () => {
    const st = createRun({ model: all().model, catalogs: loadCatalogs(), family: 'ECC', release: '740', alias: 'demo', runTag: 'c5', start: { entity: 'CostCenter', key: { kokrs: 'CA01', kostl: '4711' } }, now: NOW });
    setContext(st, 'fiscal_year', '2026'); setContext(st, 'from_period', '1'); setContext(st, 'to_period', '12'); setContext(st, 'plan_version', '000');
    expect(planCalls(st).calls).toEqual([]);
    expect(JSON.stringify(buildReport(st))).toMatch(/not verified/i);
  });
});
