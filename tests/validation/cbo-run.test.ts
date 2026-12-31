// stock-cbo over several packages: package list, module per package, run state, overview (scripts/graph/cbo-run.mjs).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { graphFiles } from '../../scripts/relmap/relmap-find.mjs';
import {
  inventories, isCut, main, moduleOfComponent, packageInfo, parseScope, splitQuery, suggestModule,
} from '../../scripts/graph/cbo-run.mjs';

const SCRIPT = join(__dirname, '..', '..', 'scripts', 'graph', 'cbo-run.mjs');
const root = mkdtempSync(join(tmpdir(), 'cbo-run-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Pkg = { component?: string; software?: string; superPackage?: string };
type Json = Record<string, any>;
let base = '';
let n = 0;
beforeEach(() => { base = join(root, `t${++n}`, 'cbo'); mkdirSync(base, { recursive: true }); });

const cmd = (...argv: string[]): Json => main([...argv, '--base', base]);
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const xml = (name: string, p: Pkg) => `<?xml version="1.0"?><pak:package adtcore:name="${name}"><pak:attributes pak:packageType="development"/>`
  + `<pak:superPackage adtcore:type="DEVC/K" adtcore:name="${p.superPackage || ''}"/><pak:applicationComponent pak:name="${p.component || ''}" pak:isVisible="true"/>`
  + `<pak:transport><pak:softwareComponent pak:name="${p.software || 'HOME'}"/></pak:transport></pak:package>`;

/** stands in for sap-batch: answers the plan from a made-up system; `down` = calls that fail (no file) */
function batch(step: Json, sys: Record<string, Pkg>, { max = 1000, down = (_: string) => false, limit = Infinity } = {}) {
  let done = 0;
  for (const c of read(step.plan).calls) {
    const q = c.args.object_name ?? c.args.package_name;
    if (down(q) || done++ >= limit) continue;
    let text = '';
    if (c.tool === 'SearchObject') {
      const re = new RegExp(`^${q.replace(/[$]/g, '\\$&').replace(/\*/g, '.*')}$`);
      const all = Object.keys(sys).filter((k) => re.test(k)).sort();
      const results = all.slice(0, max).map((name) => ({ name, type: 'DEVC/K', description: `text ${name}` }));
      // no hit: the MCP server answers with nothing, sc4sap-cli with []
      text = results.length ? JSON.stringify({ results, ...(all.length >= max ? { truncated: true } : {}) }) : done % 2 ? '[]' : '';
    } else if (sys[q]) text = JSON.stringify({ success: true, package_name: q, package_data: xml(q, sys[q]) });
    writeFileSync(join(step.out, `${c.id}.json`), text);
  }
}
function resolveAll(scope: string, sys: Record<string, Pkg>, opt = {}) {
  let step = cmd('resolve', '--scope', scope);
  for (let i = 0; i < 20 && step.ok && step.phase !== 'ready'; i++) { batch(step, sys, opt); step = cmd('resolve', '--scope', scope); }
  return step;
}
function stock(module: string, name: string, { days = 0, objects = [] as Json[], walk = objects.length } = {}) {
  const dir = join(base, module, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'walk.json'), JSON.stringify({ package: name, module, objects: Array.from({ length: walk }, (_, i) => ({ name: `Z${i}`, type: 'TABL' })) }));
  writeFileSync(join(dir, 'inventory.json'), JSON.stringify({ package: name, module, scanned_at: new Date(Date.now() - days * 86_400_000).toISOString(), objects }));
  writeFileSync(join(dir, 'index.md'), '# x\n');
  return dir;
}
const pkgs = () => Object.fromEntries((read(join(base, '_run', 'run.json')).packages as Json[]).map((p) => [p.name, p]));

const SYS: Record<string, Pkg> = {
  ZSD_MAIN: { component: 'SD-SLS' }, ZSD_SUB: { superPackage: 'ZSD_MAIN' }, ZMM_CORE: { component: 'MM-PUR' }, YOLD: {}, ZHR_X: {},
  ZLOCAL: { software: 'LOCAL' }, SAPPKG: { component: 'SD' },
};

describe('cbo-run: pure rules', () => {
  it('maps application components by the longest prefix and leaves shared ones open', () => {
    expect(['SD-SLS-GF', 'LE-WM-TFM', 'LE-SHP', 'LE-TRA', 'FIN-FSCM-TRM-TM', 'FIN-FSCM-CR', 'EC-PCA', 'PY-KR', 'SCM-EWM'].map(moduleOfComponent))
      .toEqual(['SD', 'WM', 'SD', 'TM', 'TR', 'FI', 'CO', 'HCM', 'WM']);
    expect(['', 'CA', 'BC-ABA', 'LO-MD', 'LE', 'SDX', undefined].map((c) => moduleOfComponent(c as string))).toEqual([null, null, null, null, null, null, null]);
  });
  it('suggests a module from the name only when it stands alone in it', () => {
    expect(['ZSD_MAIN', 'Z_MM_CORE', 'ZFI01', '/ABC/PP_X', 'ZHR_X', 'ZCOMMON', 'ZCOMM1', 'ZPSD'].map(suggestModule)).toEqual(['SD', 'MM', 'FI', 'PP', 'HCM', 'COMMON', 'COMMON', null]);
  });
  it('reads the scope: ALL, prefixes, names, `%`; refuses SAP packages', () => {
    expect(parseScope('all')).toMatchObject({ patterns: ['Z*', 'Y*'], named: [], refused: [] });
    expect(parseScope('zsd%, ZMM_CORE $TMP /ABC/*')).toMatchObject({ patterns: ['ZSD*', '/ABC/*'], named: ['ZMM_CORE', '$TMP'] });
    expect(parseScope('VA, S*, /SAPAPO/X, $*').refused).toEqual(['VA', 'S*', '/SAPAPO/X', '$*']);
  });
  it('splits a cut search without a gap and recognises a cut answer', () => {
    const parts = splitQuery('ZSD*');
    expect(parts).toContain('ZSD');
    expect(parts).toContain('ZSD_*');
    expect(parts).toHaveLength(38);
    const rows = (k: number) => ({ results: Array.from({ length: k }, () => ({})) });
    expect([isCut(rows(1000)), isCut(rows(500)), isCut({ results: [{}], truncated: true }), isCut(rows(57)), isCut(null)]).toEqual([true, true, true, false, false]);
  });
  it('reads component, software component and parent from the package XML', () => {
    expect(packageInfo({ package_data: xml('ZA', { component: 'SD', software: 'LOCAL', superPackage: 'ZP' }) })).toEqual({ component: 'SD', software: 'LOCAL', superPackage: 'ZP' });
    expect(packageInfo({ package_data: '<pak:package><pak:superPackage/><pak:applicationComponent/></pak:package>' })).toEqual({ component: '', software: '', superPackage: '' });
    expect(packageInfo(null)).toEqual({ component: '', software: '', superPackage: '' });
  });
});

describe('cbo-run: resolve', () => {
  it('finds every package although each search answer is cut', () => {
    const sys = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`ZSD_P${String(i).padStart(2, '0')}`, { component: 'SD' }]));
    const step = resolveAll('ALL', { ...sys, ZSD: {}, YA: {} }, { max: 8 });
    expect(step).toMatchObject({ ok: true, phase: 'ready', packages: 62, incomplete: [], missing: [] });
  });
  it('goes on after a time limit, and reports searches that never answer instead of dropping them', () => {
    expect(resolveAll('ZSD*, ZMM_CORE, YOLD', SYS, { limit: 1 })).toMatchObject({ phase: 'ready', packages: 4, incomplete: [], withoutFacts: 0 });
    const down = resolveAll('ZSD*, YOLD', SYS, { down: (q: string) => q === 'ZSD*' });
    expect(down).toMatchObject({ phase: 'ready', packages: 1, incomplete: ['ZSD*'] });
    expect(cmd('plan').incomplete).toEqual(['ZSD*']);
  });
  it('names packages that do not exist and refuses a scope of SAP packages', () => {
    expect(resolveAll('ZSD_MAIN, ZNOPE', SYS)).toMatchObject({ packages: 1, missing: ['ZNOPE'] });
    expect(cmd('resolve', '--scope', 'SAPPKG')).toMatchObject({ ok: false, refused: ['SAPPKG'] });
  });
  it('plan refuses an unfinished package list', () => {
    cmd('resolve', '--scope', 'ALL');
    expect(cmd('plan').ok).toBe(false);
  });
});

describe('cbo-run: plan', () => {
  it('takes the module from the component, the parent, and asks the rest once; leaves local packages out', () => {
    resolveAll('ALL', SYS);
    const r = cmd('plan');
    expect(pkgs()).toMatchObject({ ZSD_MAIN: { module: 'SD', moduleSource: 'component SD-SLS' }, ZSD_SUB: { module: 'SD' }, ZMM_CORE: { module: 'MM' }, YOLD: { module: null } });
    expect(r.undecided.map((x: Json) => [x.name, x.suggested])).toEqual([['YOLD', null], ['ZHR_X', 'HCM']]);
    expect(r.excluded).toEqual({ 'local package': 1 });
    expect(r.toRun).toBe(3);
    expect(cmd('start')).toMatchObject({ ok: false, undecided: ['YOLD', 'ZHR_X'] });
    cmd('plan', '--assign', 'YOLD=skip');
    expect(cmd('plan', '--assign', 'suggested')).toMatchObject({ undecided: [], toRun: 4 }); // answers add up
    expect(cmd('plan', '--reset').undecided).toHaveLength(2);
  });
  it('a Module line filters found packages and applies to named ones', () => {
    resolveAll('ALL', SYS);
    const r = cmd('plan', '--modules', 'mm');
    expect(r.excluded).toEqual({ 'module SD': 2, 'local package': 1 });
    expect(r.byModule.MM.names).toEqual(['ZMM_CORE']);
    expect(cmd('plan', '--modules', 'XX').ok).toBe(false);
    resolveAll('ZSD_MAIN, YOLD', SYS);
    cmd('plan', '--modules', 'SD');
    expect(pkgs()).toMatchObject({ ZSD_MAIN: { module: 'SD' }, YOLD: { module: 'SD', moduleSource: 'Module line' } });
    expect(cmd('plan', '--modules', 'MM,FI').undecided.map((x: Json) => x.name)).toEqual(['YOLD', 'ZSD_MAIN']);
  });
  it('keeps the folder a package already has, whatever its component says; two folders are asked', () => {
    stock('CO', 'ZMM_CORE', { days: 30 });
    resolveAll('ZMM*', SYS);
    cmd('plan');
    expect(pkgs().ZMM_CORE).toMatchObject({ module: 'CO', moduleSource: 'existing inventory', status: 'pending' });
    stock('SD', 'ZMM_CORE');
    expect(cmd('plan').undecided).toMatchObject([{ name: 'ZMM_CORE', suggested: 'MM' }]);
    expect(cmd('plan', '--assign', 'ZMM%=MM').notes[0]).toMatch(/also stocked under/);
  });
  it('reuses inventories of at most 7 days unless a refresh is asked', () => {
    stock('SD', 'ZSD_MAIN', { days: 6 });
    stock('MM', 'ZMM_CORE', { days: 8 });
    resolveAll('ZSD_MAIN, ZMM_CORE', SYS);
    expect(cmd('plan')).toMatchObject({ fresh: 1, toRun: 1, byModule: { SD: { fresh: 1, toRun: 0 }, MM: { fresh: 0, toRun: 1 } } });
    expect(cmd('plan', '--refresh')).toMatchObject({ toRun: 2 });
  });
  it('narrows with --only / --drop and says so', () => {
    resolveAll('ALL', SYS);
    expect(cmd('plan', '--only', 'ZSD%', '--drop', 'ZSD_SUB').excluded).toEqual({ 'not selected': 4, dropped: 1 });
  });
});

describe('cbo-run: run, resume, overview', () => {
  const startTwo = () => {
    resolveAll('ZSD_MAIN, ZMM_CORE, ZSD_SUB', SYS);
    cmd('plan', '--flagship', 'zsdr_a=ZSD_MAIN, ZX=ZNOPE');
    expect(cmd('next').ok).toBe(false); // not confirmed yet
    return cmd('start');
  };
  it('walks package by package, records failures and goes on', () => {
    expect(startTwo()).toMatchObject({ ok: true, state: 'running', left: 3 });
    expect(cmd('next')).toMatchObject({ package: 'ZSD_MAIN', module: 'SD', position: '1/3', keyPrograms: ['ZSDR_A'], resumed: false });
    expect(cmd('mark', '--package', 'ZSD_MAIN', '--status', 'done').ok).toBe(false); // no inventory on disk
    expect(cmd('mark', '--package', 'ZSD_MAIN', '--status', 'failed').ok).toBe(false); // no reason
    expect(cmd('mark', '--package', 'ZSD_MAIN', '--status', 'failed', '--reason', 'BLOCKED: a | b')).toMatchObject({ ok: true, left: 2 });
    expect(cmd('next')).toMatchObject({ package: 'ZSD_SUB', keyPrograms: [] });
    cmd('mark', '--package', 'ZSD_SUB', '--status', 'empty');
    expect(cmd('next')).toMatchObject({ package: 'ZMM_CORE', position: '3/3' });
    stock('MM', 'ZMM_CORE', { walk: 30, objects: [{ ref_count: 9, used_by_key_programs: ['ZP'] }, { ref_count: 3 }, { ref_count: 2 }] });
    expect(cmd('mark', '--package', 'zmm_core', '--status', 'done')).toMatchObject({ objects: 30, pinned: 1, frequent: 1, left: 0 });
    expect(cmd('next')).toMatchObject({ finished: true, state: 'finished', counts: { failed: 1, empty: 1, done: 1 }, failed: [{ name: 'ZSD_MAIN' }] });
    const md = readFileSync(join(base, 'index.md'), 'utf8');
    expect(md).toContain('| MM | 1 | 30 | 1 | 1 |');
    expect(md).toContain('[ZMM_CORE](MM/ZMM_CORE/index.md)');
    expect(md).toContain('| ZSD_MAIN | SD | BLOCKED: a \\| b |');
    expect(md).toContain('| ZSD_SUB | SD | no objects |');
  });
  it('resumes a stopped run: the open package first, or done when its inventory was already written', () => {
    startTwo();
    cmd('next');
    expect(cmd('resolve', '--scope', 'ALL')).toMatchObject({ ok: false, run: { state: 'running', left: 3 } });
    expect(cmd('plan').ok).toBe(false);
    expect(cmd('next')).toMatchObject({ package: 'ZSD_MAIN', resumed: true });
    stock('SD', 'ZSD_MAIN', { objects: [{ ref_count: 1 }] });
    expect(cmd('next')).toMatchObject({ package: 'ZSD_SUB', resumed: false });
    expect(cmd('status').run.counts).toMatchObject({ done: 1, running: 1, pending: 1 });
    expect(cmd('resolve', '--scope', 'ALL', '--new')).toMatchObject({ ok: true, phase: 'search', calls: 2 });
    expect(readdirSync(join(base, '_run')).filter((f) => /^run-\d+\.json$/.test(f))).toHaveLength(1);
  });
  it('an inventory older than the run is no proof that the package was stocked', () => {
    const dir = stock('SD', 'ZSD_MAIN', { days: 20 });
    const old = new Date(Date.now() - 20 * 86_400_000);
    for (const f of ['inventory.json', 'index.md']) utimesSync(join(dir, f), old, old);
    startTwo();
    expect(cmd('next').package).toBe('ZSD_MAIN');
    expect(cmd('mark', '--package', 'ZSD_MAIN', '--status', 'done').ok).toBe(false);
  });
  it('a file stamped a kernel tick before the start still counts, one stamped a second before does not', () => {
    startTwo(); cmd('next');
    const dir = stock('SD', 'ZSD_MAIN', { objects: [{}] });
    const started = Date.parse(pkgs().ZSD_MAIN.startedAt);
    const stamp = (ms: number) => { for (const f of ['inventory.json', 'index.md']) utimesSync(join(dir, f), new Date(ms), new Date(ms)); };
    stamp(started - 1000);
    expect(cmd('mark', '--package', 'ZSD_MAIN', '--status', 'done').ok).toBe(false);
    stamp(started - 10);
    expect(cmd('mark', '--package', 'ZSD_MAIN', '--status', 'done').ok).toBe(true);
  });
  it('a second run after a finished one plans only what failed', () => {
    startTwo();
    for (const name of ['ZSD_MAIN', 'ZSD_SUB', 'ZMM_CORE']) {
      expect(cmd('next').package).toBe(name);
      if (name === 'ZSD_SUB') cmd('mark', '--package', name, '--status', 'failed', '--reason', 'timeout');
      else { stock(name === 'ZMM_CORE' ? 'MM' : 'SD', name, { objects: [{}] }); cmd('mark', '--package', name, '--status', 'done'); }
    }
    expect(cmd('next').finished).toBe(true);
    resolveAll('ZSD_MAIN, ZMM_CORE, ZSD_SUB', SYS);
    expect(cmd('plan')).toMatchObject({ fresh: 2, toRun: 1 });
    expect(pkgs().ZSD_SUB.status).toBe('pending');
  });
  it('counts inventories only: used-TCode graphs, `_` folders and the run files stay out, and no graph search picks them up', () => {
    stock('SD', 'ZSD_MAIN', { objects: [{}] });
    stock('SD', 'ZSD_MAIN.used'); stock('SD', '_USED'); stock('misc', 'ZX');
    mkdirSync(join(base, 'MM', 'ZWALK'), { recursive: true });
    writeFileSync(join(base, 'MM', 'ZWALK', 'walk.json'), JSON.stringify({ package: 'ZWALK', objects: [{}, {}] }));
    expect(cmd('overview')).toMatchObject({ inventories: 2, byModule: { SD: 1, MM: 1 } });
    expect(inventories(base).map((x: Json) => x.package)).toEqual(['ZSD_MAIN', 'ZWALK']);
    expect(readFileSync(join(base, 'index.md'), 'utf8')).toContain('walked only');
    writeFileSync(join(base, 'SD', 'ZSD_MAIN', 'graph.json'), '{}');
    expect(graphFiles(base)).toEqual([join(base, 'SD', 'ZSD_MAIN', 'graph.json')]);
  });
});

describe('cbo-run: a cancelled draft, namespaces, unreadable files', () => {
  it('a new request does not inherit the filters and answers of a draft nobody started, but reuses its package list', () => {
    resolveAll('ALL', SYS);
    cmd('plan', '--modules', 'SD', '--drop', 'ZSD_SUB', '--assign', 'YOLD=skip');
    expect(cmd('resolve', '--scope', 'ALL')).toMatchObject({ phase: 'ready' }); // no search again
    expect(cmd('status').run).toBeNull();
    const r = cmd('plan');
    expect(r).toMatchObject({ modules: [], toRun: 3, excluded: { 'local package': 1 } });
    expect(r.undecided.map((x: Json) => x.name)).toEqual(['YOLD', 'ZHR_X']);
  });
  it('stocks a namespace package in one folder, ABC~X, and lists it', () => {
    resolveAll('/ABC/*', { '/ABC/X': { component: 'SD' }, '/ABC/Y': { component: 'SD' } });
    cmd('plan'); cmd('start');
    const nx = cmd('next');
    expect(nx).toMatchObject({ package: '/ABC/X', folder: join(base, 'SD', 'ABC~X') });
    stock('SD', 'ABC~X', { objects: [{}] });
    writeFileSync(join(base, 'SD', 'ABC~X', 'inventory.json'), JSON.stringify({ objects: [{}] })); // package name from the folder
    rmSync(join(base, 'SD', 'ABC~X', 'walk.json'));
    expect(cmd('mark', '--package', '/ABC/X', '--status', 'done')).toMatchObject({ ok: true, objects: 1 });
    expect(readFileSync(join(base, 'index.md'), 'utf8')).toContain('[/ABC/X](SD/ABC~X/index.md)');
  });
  it('still reads a namespace package written as nested folders; the folder of the rule wins', () => {
    const old = (n: string) => { // helper writes <module>/<name>; the package name inside is the real one
      stock('SD', n);
      for (const f of ['walk.json', 'inventory.json']) writeFileSync(join(base, 'SD', n, f), JSON.stringify({ package: '/ABC/X', objects: [] }));
    };
    old('ABC/X');
    expect(inventories(base)).toMatchObject([{ package: '/ABC/X', module: 'SD', stocked: true }]);
    old('ABC~X');
    expect(inventories(base).map((x: Json) => x.dir)).toEqual([join(base, 'SD', 'ABC~X')]);
  });
  it.each(['{"results":[{"name":"ZA"', 'Search failed: timeout', '{"message":"x"}', '{"isError":true,"results":[]}', 'null', '["x"]'])('an unreadable search answer is asked again and reported, not taken as no hits: %s', (text) => {
    let step = cmd('resolve', '--scope', 'ZSD*, YOLD');
    for (let i = 0; i < 6 && step.phase !== 'ready'; i++) {
      batch(step, SYS);
      for (const c of read(step.plan).calls) if (c.args.object_name === 'ZSD*') writeFileSync(join(step.out, `${c.id}.json`), text);
      if (i === 0) expect(cmd('resolve', '--scope', 'ZSD*, YOLD')).toMatchObject({ phase: 'search', calls: 1 });
      step = cmd('resolve', '--scope', 'ZSD*, YOLD');
    }
    expect(step).toMatchObject({ phase: 'ready', packages: 1, incomplete: ['ZSD*'] });
  });
  it.each(['', '[]', '{"results":[]}'])('an empty answer means no hits: %j', (text) => {
    const step = cmd('resolve', '--scope', 'ZQ*');
    writeFileSync(join(step.out, 'q1.json'), text);
    expect(cmd('resolve', '--scope', 'ZQ*')).toMatchObject({ phase: 'ready', packages: 0, incomplete: [] });
  });
  it.each(['{"package_data":"<pak', '{"package_data":""}', 'Error 500', '[]', ''])('an unreadable GetPackage answer counts as missing facts: %j', (text) => {
    let step = cmd('resolve', '--scope', 'ZSD_MAIN');
    for (let i = 0; i < 6 && step.phase !== 'ready'; i++) {
      batch(step, SYS);
      if (step.phase === 'packages') for (const c of read(step.plan).calls) writeFileSync(join(step.out, `${c.id}.json`), text);
      step = cmd('resolve', '--scope', 'ZSD_MAIN');
    }
    expect(step).toMatchObject({ phase: 'ready', packages: 1, withoutFacts: 1 });
  });
  it('gives up on GetPackage calls that never answer (no package facts on this release)', () => {
    const step = resolveAll('ZSD*, YOLD', SYS, { down: (q: string) => ['ZSD_MAIN', 'ZSD_SUB', 'YOLD'].includes(q) && existsSync(join(base, '_run', 'reads', 'q2.json')) });
    expect(step).toMatchObject({ phase: 'ready', packages: 3, withoutFacts: 3, incomplete: [] });
  });
  it.each(['{}', '{"scope":', '{"scope":{"text":"Z*, Y*"},"calls":[null]}'])('a damaged package list is searched again: %s', (text) => {
    resolveAll('ALL', SYS);
    writeFileSync(join(base, '_run', 'resolve.json'), text);
    expect(cmd('plan')).toMatchObject({ ok: false });
    expect(cmd('resolve', '--scope', 'ALL')).toMatchObject({ ok: true, phase: 'search', calls: 2 });
  });
  it.each(['{"state":', '{}', '{"state":"running"}', ''])('a damaged run file is named, kept, and set aside only on --new: %j', (text) => {
    resolveAll('ALL', SYS);
    cmd('plan', '--skip-undecided'); cmd('start');
    const file = join(base, '_run', 'run.json');
    writeFileSync(file, text);
    for (const argv of [['status'], ['next'], ['plan'], ['start'], ['mark', '--package', 'ZSD_MAIN', '--status', 'empty'], ['resolve', '--scope', 'ALL']]) {
      expect(cmd(...argv)).toMatchObject({ ok: false, error: expect.stringMatching(/damaged.*--new/s) });
    }
    expect(cmd('overview')).toMatchObject({ ok: true, warning: expect.stringContaining('damaged') });
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(cmd('resolve', '--scope', 'ALL', '--new')).toMatchObject({ ok: true, phase: 'search' });
    expect(readdirSync(join(base, '_run')).filter((f) => f.startsWith('run-damaged-'))).toHaveLength(1);
  });
  it('empty and failed packages are both tried again by the same request', () => {
    resolveAll('ZSD_MAIN, ZSD_SUB', SYS);
    cmd('plan'); cmd('start');
    cmd('next'); cmd('mark', '--package', 'ZSD_MAIN', '--status', 'empty');
    cmd('next'); cmd('mark', '--package', 'ZSD_SUB', '--status', 'failed', '--reason', 'x');
    cmd('next');
    resolveAll('ZSD_MAIN, ZSD_SUB', SYS);
    expect(cmd('plan').toRun).toBe(2);
    const doc = readFileSync(join(__dirname, '..', '..', 'skills', 'stock-cbo', 'multi-package.md'), 'utf8');
    expect(doc).toContain('retries the failed and the empty ones');
  });
});

describe('cbo-run: namespace packages on a command line', () => {
  const NS: Record<string, Pkg> = { '/ABC/X': {}, '/ABC/Y': { component: 'SD' }, ZSD_MAIN: { component: 'SD' } };
  it('takes the folder form ABC~X wherever a package is given, and prints it', () => {
    expect(resolveAll('ABC~%, ZSD_MAIN', NS)).toMatchObject({ phase: 'ready', packages: 3 });
    expect(cmd('plan').undecided).toMatchObject([{ name: '/ABC/X', arg: 'ABC~X' }]);
    expect(cmd('plan', '--assign', 'ZSD_MAIN=SD, abc~x=MM', '--flagship', 'ABC~PRG=ABC~X', '--drop', 'ABC~Y')).toMatchObject({ undecided: [], toRun: 2, excluded: { dropped: 1 } });
    cmd('plan', '--reset', '--only', 'ABC~*', '--assign', 'ABC~%=MM', '--flagship', 'ABC~PRG=ABC~X');
    cmd('start');
    expect(cmd('next')).toMatchObject({ package: '/ABC/X', arg: 'ABC~X', keyPrograms: ['/ABC/PRG'] });
    expect(cmd('mark', '--package', 'ZNOPE', '--status', 'empty').error).toContain('ABC~X');
    expect(cmd('mark', '--package', 'ABC~X', '--status', 'empty')).toMatchObject({ ok: true, package: '/ABC/X' });
    expect(cmd('next')).toMatchObject({ package: '/ABC/Y' });
    expect(cmd('mark', '--package', '/ABC/Y', '--status', 'empty').ok).toBe(true); // unchanged where the shell leaves it alone
  });
  it.each([
    ['resolve', '--scope', 'C:/Program Files/Git/ABC/%', 'ABC~%'], ['plan', '--assign', 'C:/Program Files/Git/ABC/X=SD', 'ABC~X'],
    ['plan', '--flagship', 'ZP=C:\\Program Files\\Git\\ABC\\X', 'ABC~X'], ['plan', '--only', 'C:/msys64/ABC/X, ZA', 'ABC~X'],
    ['plan', '--drop', 'C:/Program Files/Git/ABC/X', 'ABC~X'], ['mark', '--package', 'C:/Program Files/Git/ABC/X', 'ABC~X'],
  ])('%s %s: a name the shell turned into a path is named with the right form', (command, option, value, right) => {
    const r = cmd(command, option, value);
    expect(r.ok).toBe(false);
    expect(r.error).toContain(option);
    expect(r.error).toContain(right);
  });
  const bash = ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files (x86)/Git/bin/bash.exe'].find((f) => process.platform === 'win32' && existsSync(f));
  it.runIf(bash)('through a real Git Bash: the folder form arrives, /ABC/X is refused with the hint', () => {
    const { MSYS_NO_PATHCONV: _a, MSYS2_ARG_CONV_EXCL: _b, ...env } = process.env;
    const sh = (line: string): Json => JSON.parse(spawnSync(bash!, ['-c', `"$NODE_EXE" "$SCRIPT" ${line} --base "$BASE"`], { encoding: 'utf8', env: { ...env, NODE_EXE: process.execPath, SCRIPT, BASE: base } as NodeJS.ProcessEnv }).stdout);
    resolveAll('ABC~%', NS);
    expect(sh('resolve --scope "ABC~%"')).toMatchObject({ phase: 'ready', packages: 2 });
    expect(sh('resolve --scope "/ABC/%"').error).toContain('ABC~%');
    expect(sh('plan --assign "ABC~X=SD" --flagship "ZP=ABC~X"')).toMatchObject({ ok: true, toRun: 2 });
    expect(sh('plan --assign "/ABC/X=SD"').error).toContain('ABC~X');
    expect(sh('start').ok).toBe(true);
    expect(sh('next')).toMatchObject({ arg: 'ABC~X', keyPrograms: ['ZP'] });
    expect(sh('mark --package /ABC/X --status empty').error).toContain('ABC~X');
    expect(sh('mark --package ABC~X --status failed --reason "x"').ok).toBe(true);
  }, 60_000);
  it('reports patterns of --assign, --only and --drop that match no package', () => {
    resolveAll('ZSD_MAIN, YOLD', SYS);
    expect(cmd('plan', '--assign', 'ZSD=MM, YOLD=FI', '--drop', 'ZQ%').matchedNothing).toEqual(['--assign ZSD', '--drop ZQ%']);
    expect(cmd('plan', '--reset', '--only', 'ZSD%').matchedNothing).toBeUndefined();
  });
  it.each([undefined, 'bogus'])('a run file whose packages have no valid status is damaged: %s', (status) => {
    resolveAll('ZSD_MAIN', SYS);
    cmd('plan'); cmd('start');
    const file = join(base, '_run', 'run.json'), run = read(file);
    run.packages[0].status = status;
    writeFileSync(file, JSON.stringify(run));
    expect(cmd('next')).toMatchObject({ ok: false, error: expect.stringContaining('damaged') });
  });
});

describe('cbo-run: command line', () => {
  const run = (args: string[], ws: string) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ws, encoding: 'utf8', env: { ...process.env, SC4SAP_WORKSPACE_DIR: ws } });
  it('writes under the active profile, one JSON line, exit 1 on a refusal', () => {
    const ws = join(root, 'ws');
    mkdirSync(join(ws, '.sc4sap'), { recursive: true });
    writeFileSync(join(ws, '.sc4sap', 'active-profile.txt'), 'DEV1\n');
    expect(JSON.parse(run(['overview'], ws).stdout).ok).toBe(true);
    expect(existsSync(join(ws, '.sc4sap', 'work', 'DEV1', 'cbo', 'index.md'))).toBe(true);
    expect(existsSync(join(ws, '.sc4sap', 'cbo'))).toBe(false);
    const bad = run(['next'], ws);
    expect([bad.status, JSON.parse(bad.stdout).ok]).toEqual([1, false]);
    expect(JSON.parse(run(['plan', '--bogus'], ws).stdout).error).toMatch(/bogus/);
  });
});
