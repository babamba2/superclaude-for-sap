import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { describeGraph, findGraphs, packagePatterns, packagesOf } from '../../scripts/relmap/relmap-find.mjs';
import { buildToFile, snippetReader } from '../../scripts/relmap/build-relation-map.mjs';

const ROOT = join(__dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'relmap', 'build-relation-map.mjs');
const NOW = Date.parse('2026-11-16T00:00:00Z');

const ev = (unit: string, line: number) => [{ unit, line, text: 'SELECT * FROM zt_head' }];
const graphOf = (pkg: string, extra: Record<string, unknown> = {}) => ({
  package: pkg, module: 'SD', system: 'DEV', sapVersion: 'ECC', builtAt: '2026-11-10T00:00:00Z', coverage: { parsed: 1 },
  nodes: [
    { id: 'TABL:ZT_HEAD', type: 'TABL', name: 'ZT_HEAD', scope: 'member' },
    { id: 'PROG:ZT_REPORT', type: 'PROG', name: 'ZT_REPORT', scope: 'member' },
    { id: 'DTEL:ZT_NO', type: 'DTEL', name: 'ZT_NO', scope: 'member' },
  ],
  edges: [
    { from: 'PROG:ZT_REPORT', to: 'TABL:ZT_HEAD', kind: 'reads', evidence: ev('ZT_REPORT', 12), count: 1 },
    { from: 'TABL:ZT_HEAD', to: 'DTEL:ZT_NO', kind: 'types', evidence: [{ unit: 'DD03L', line: 0, text: 'ZT_HEAD-NO' }], count: 1 },
    { from: 'TABL:ZT_HEAD', to: 'TABL:ZT_HEAD', kind: 'checks', evidence: [{ unit: 'DD08L', line: 0, text: 'x' }], count: 1 },
  ],
  ...extra,
});

const tmp = mkdtempSync(join(tmpdir(), 'relmap-find-'));
const put = (rel: string, g: unknown) => { mkdirSync(join(tmp, rel), { recursive: true }); writeFileSync(join(tmp, rel, 'graph.json'), JSON.stringify(g)); };
// plugin layout + web kb layout side by side
put('cbo/SD/ZTEST_SD', graphOf('ZTEST_SD'));
put('cbo/SD/ZTEST_SD-sample', graphOf('ZTEST_SD', { coverage: { parsed: 0 } }));
put('cbo/SD/ZTEST_SD.used', graphOf('ZTEST_SD'));
put('cbo/SD/ZTEST_SD/_prev-20261001', graphOf('ZTEST_SD'));
put('cbo/SD/_USED', graphOf('_USED', { packages: ['ZTEST_SD', 'ZTEST_SD2', '$TMP'] }));
put('kb/cbo/MM/ZMM_A+ZMM_B', graphOf('ZMM_A+ZMM_B'));
put('kb/cbo/MM/ZMM_OLD', graphOf('ZMM_OLD', { builtAt: '2026-09-01T00:00:00Z' }));
put('kb/cbo/FI/ZDUP', graphOf('ZDUP', { module: 'FI' }));
put('kb/cbo/CO/ZDUP', graphOf('ZDUP', { module: 'CO' }));

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('relmap find: namespace packages', () => {
  const base = join(tmp, 'ns', 'cbo');
  put('ns/cbo/SD/ABC~X', graphOf('/ABC/X'));
  put('ns/cbo/SD/ABC~X.used', graphOf('/ABC/X'));
  put('ns/cbo/SD/ABC/X', graphOf('/ABC/X')); // nested, before the folder rule
  put('ns/cbo/SD/ABC~Y', graphOf('')); // no name inside: taken from the folder
  put('ns/cbo/SD/ABC/OLD', graphOf('/ABC/OLD'));
  it('finds them in the folder ABC~X, prefers it over the nested one, still reads the nested one', () => {
    const r: any = findGraphs({ bases: [base], packages: '/ABC/*', now: NOW });
    expect(r.ambiguous).toEqual([]);
    expect(r.dirs.map((d: string) => d.slice(base.length + 1).replace(/\\/g, '/')).sort()).toEqual(['SD/ABC/OLD', 'SD/ABC~X', 'SD/ABC~X.used', 'SD/ABC~Y']);
    expect(r.graphs.every((g: any) => !g.moduleWide)).toBe(true);
  });
  it('takes ABC~X on the command line; a rewritten path is refused with the right form', () => {
    const find = (p: string) => spawnSync(process.execPath, [CLI, 'find', '--base', base, '--packages', p], { encoding: 'utf8' });
    expect(JSON.parse(find('ABC~X, ABC~OL%').stdout).graphs.map((g: any) => g.package).sort()).toEqual(['/ABC/OLD', '/ABC/X', '/ABC/X', '/ABC/X']);
    const bad = find('C:/Program Files/Git/ABC/X');
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/--packages.*ABC~X/s);
  });
  it('a graph over several namespace packages stays one file name', () => {
    put('ns2/PQ', graphOf('/ABC/P+/ABC/Q.used'));
    const r = spawnSync(process.execPath, [CLI, '--dir', join(tmp, 'ns2', 'PQ'), '--lang', 'en'], { encoding: 'utf8' });
    expect(JSON.parse(r.stdout).page.replace(/\\/g, '/')).toMatch(/ns2\/PQ\/ABC~P\+ABC~Q\.used-relation-map-en\.html$/i);
  });
  it('the other graph commands take the same form', () => {
    const run = (file: string, ...a: string[]) => spawnSync(process.execPath, [join(ROOT, 'scripts', file), ...a], { encoding: 'utf8' });
    const g = graphOf('/ABC/X');
    g.nodes.push({ id: 'TABL:/ABC/T', type: 'TABL', name: '/ABC/T', scope: 'member' });
    put('ns3/cbo/SD/ABC~X', g);
    const b = join(tmp, 'ns3', 'cbo');
    expect(run('graph/cbo-lookup.mjs', '--base', b, 'object', 'ABC~T').stdout).toContain('TABL:/ABC/T');
    expect(run('graph/cbo-lookup.mjs', '--base', b, 'object', 'C:/Program Files/Git/ABC/T').stderr).toContain('ABC~T');
    expect(run('graph/graph-query.mjs', join(b, 'SD', 'ABC~X', 'graph.json'), 'callers', 'TABL:ABC~T').stdout).toContain('/ABC/T');
    expect(run('graph/graph-query.mjs', join(b, 'SD', 'ABC~X', 'graph.json'), 'callers', 'C:/Program Files/Git/ABC/T').stderr).toContain('ABC~T');
    writeFileSync(join(tmp, 'all.json'), JSON.stringify([{ name: '/ABC/TC', packageName: '/ABC/X' }]));
    writeFileSync(join(tmp, 'used.txt'), '/ABC/TC');
    const scope = (p: string) => run('process/usage-scope.mjs', '--all', join(tmp, 'all.json'), '--used', join(tmp, 'used.txt'), '--packages', p, '--module', 'SD', '--out-dir', join(tmp, 'us'));
    expect(scope('ABC~X').status).toBe(0);
    expect(JSON.parse(readFileSync(join(tmp, 'us', 'walk.json'), 'utf8')).packages).toEqual(['/ABC/X']);
    expect(scope('C:/Program Files/Git/ABC/X').stderr).toContain('ABC~X');
  });
  it('names the page after the folder', () => {
    const run = (...dirs: string[]) => {
      const r = spawnSync(process.execPath, [CLI, ...dirs.flatMap((d) => ['--dir', join(base, 'SD', d)]), '--lang', 'en'], { encoding: 'utf8' });
      return JSON.parse(r.stdout).page.replace(/\\/g, '/');
    };
    expect(run('ABC~X')).toMatch(/SD\/ABC~X\/ABC~X-relation-map-en\.html$/);
    expect(run('ABC~X', 'ABC/OLD')).toMatch(/SD\/_relmap\/ABC~X\+ABC~OLD-relation-map-en\.html$/);
  });
});

describe('relmap find', () => {
  it('package patterns with * prefixes', () => {
    const p = packagePatterns('zmm*, ZSD_CBO');
    expect(p.map((x) => x.text)).toEqual(['ZMM*', 'ZSD_CBO']);
    expect(p[0].re.test('ZMM_A')).toBe(true);
    expect(p[1].re.test('ZSD_CBOX')).toBe(false);
  });

  it('% is the same prefix wildcard as * (web command lines refuse *)', () => {
    const [p] = packagePatterns('ZMM%');
    expect(p.re.test('ZMM_A')).toBe(true);
    expect(p.re.test('XZMM_A')).toBe(false);
    const r: any = findGraphs({ bases: [join(tmp, 'kb')], packages: 'ZMM%', now: NOW });
    expect(r.dirs).toHaveLength(2);
    expect(r.missing).toEqual([]);
    const cli = spawnSync(process.execPath, [CLI, 'find', '--base', join(tmp, 'kb'), '--packages', 'ZMM%,ZNONE%'], { encoding: 'utf8' });
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout).missing).toEqual(['ZNONE%']);
  });

  it('package names: graph first, then the folder (_USED_<PKG>, A+B); $TMP and _USED dropped', () => {
    expect(packagesOf(join(tmp, 'x'), { package: '_USED', packages: ['ZA', '$TMP'] })).toEqual(['ZA']);
    expect(packagesOf(join(tmp, '_USED_ZTEST_MM'), { package: '_USED' })).toEqual(['ZTEST_MM']);
    expect(packagesOf(join(tmp, 'ZA+ZB'), {})).toEqual(['ZA', 'ZB']);
  });

  it('scope, notes and module-wide flag per graph', () => {
    const used = describeGraph(join(tmp, 'cbo/SD/ZTEST_SD.used/graph.json'), NOW)!;
    expect(used.scope).toBe('used');
    expect(used.moduleWide).toBe(false);
    const wide = describeGraph(join(tmp, 'cbo/SD/_USED/graph.json'), NOW)!;
    expect(wide).toMatchObject({ scope: 'used', moduleWide: true, packages: ['ZTEST_SD', 'ZTEST_SD2'] });
    const plus = describeGraph(join(tmp, 'kb/cbo/MM/ZMM_A+ZMM_B/graph.json'), NOW)!;
    expect(plus).toMatchObject({ scope: 'used', moduleWide: false, packages: ['ZMM_A', 'ZMM_B'] });
    const old = describeGraph(join(tmp, 'kb/cbo/MM/ZMM_OLD/graph.json'), NOW)!;
    expect(old.notes.join(' ')).toMatch(/older than 30 days/);
    expect(old.notes.join(' ')).toMatch(/no fields\.json/);
    expect(describeGraph(join(tmp, 'cbo/SD/ZTEST_SD-sample/graph.json'), NOW)!.notes[0]).toMatch(/DDIC relations only/);
  });

  it('picks one folder per package and scope over several bases; _prev-* skipped', () => {
    const r: any = findGraphs({ bases: [join(tmp, 'cbo'), join(tmp, 'kb', 'cbo')], packages: 'ZTEST_SD, ZMM*, ZNONE*', now: NOW });
    expect(r.ok).toBe(true);
    expect(r.graphs.some((g: any) => g.dir.includes('_prev'))).toBe(false);
    const rel = r.dirs.map((d: string) => d.slice(tmp.length + 1).replace(/\\/g, '/'));
    expect(rel).toEqual(['cbo/SD/ZTEST_SD', 'cbo/SD/ZTEST_SD.used', 'kb/cbo/MM/ZMM_A+ZMM_B', 'kb/cbo/MM/ZMM_OLD']);
    expect(r.missing).toEqual(['ZNONE*']);
    expect(r.ambiguous).toEqual([]);
  });

  it('a module-wide used graph serves only a package without a graph of its own', () => {
    const r: any = findGraphs({ bases: [join(tmp, 'cbo')], packages: 'ZTEST_SD2', now: NOW });
    expect(r.dirs).toHaveLength(1);
    expect(r.dirs[0].endsWith('_USED')).toBe(true);
    const own: any = findGraphs({ bases: [join(tmp, 'cbo')], packages: 'ZTEST_SD', now: NOW });
    expect(own.dirs.some((d: string) => d.endsWith('_USED'))).toBe(false);
  });

  it('the same package in two modules is ambiguous and stays out of dirs', () => {
    const r: any = findGraphs({ bases: [join(tmp, 'kb')], packages: 'ZDUP', now: NOW });
    expect(r.dirs).toEqual([]);
    expect(r.ambiguous).toHaveLength(1);
    expect(r.ambiguous[0]).toMatchObject({ package: 'ZDUP', scope: 'package' });
    expect(r.ambiguous[0].modules.sort()).toEqual(['CO', 'FI']);
  });

  it('CLI: find prints one JSON line; bad args → ok:false, exit 1', () => {
    const ok = spawnSync(process.execPath, [CLI, 'find', '--base', join(tmp, 'kb'), '--packages', 'ZMM*'], { encoding: 'utf8' });
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout).dirs).toHaveLength(2);
    const bad = spawnSync(process.execPath, [CLI, 'find', '--base', join(tmp, 'kb')], { encoding: 'utf8' });
    expect(bad.status).toBe(1);
    expect(JSON.parse(bad.stdout).ok).toBe(false);
  });
});

describe('relmap build for a hosted run', () => {
  const src1 = join(tmp, 'src1'), src2 = join(tmp, 'src2');
  mkdirSync(src1, { recursive: true });
  mkdirSync(src2, { recursive: true });
  const body = Array.from({ length: 30 }, (_, i) => `* line ${i + 1}`).join('\n');
  writeFileSync(join(src2, 'ZT_REPORT.abap'), body);               // web kb: <UNIT>.abap, upper case
  writeFileSync(join(src2, 'zt_other.prog.abap'), body);           // MCP output: <name>.<kind>.abap
  writeFileSync(join(src1, 'zt_other.prog.abap'), 'first wins');

  it('snippet reader: several folders, upper-case <UNIT>.abap, first folder wins', () => {
    const read = snippetReader([src1, src2]);
    expect(read('ZT_REPORT', 12)).toMatchObject({ start: 2 });
    expect(read('ZT_OTHER', 1)!.text).toBe('first wins');
  });

  it('graph.json alone builds; --sid names the system; --out is honoured', () => {
    const out = join(tmp, 'run', 'relation-map-en.html');
    const r: any = buildToFile({ graphs: [graphOf('ZTEST_SD')], dirs: [join(tmp, 'kb/cbo/MM/ZMM_OLD')], out, lang: 'en', snippets: true, src: [src2], sid: 'QAS' });
    expect(r.page).toBe(out);
    expect(existsSync(out)).toBe(true);
    expect(r.snippets).toBeGreaterThan(0);
    expect(readFileSync(out, 'utf8')).toContain('QAS');
    expect(r.html).toBeUndefined();
  });

  it('--max-bytes: rebuilt without snippets (reason size); still too big → not written', () => {
    const base: any = { graphs: [graphOf('ZTEST_SD')], lang: 'en', snippets: true, src: [src2] };
    const full: any = buildToFile({ ...base, out: join(tmp, 'run', 'a.html') });
    const bare: any = buildToFile({ ...base, snippets: false, out: join(tmp, 'run', 'b.html') });
    expect(full.bytes).toBeGreaterThan(bare.bytes);
    const fit: any = buildToFile({ ...base, maxBytes: bare.bytes, out: join(tmp, 'run', 'c.html') });
    expect(fit).toMatchObject({ snippets: false, reason: 'size', bytes: bare.bytes });
    expect(existsSync(join(tmp, 'run', 'c.html'))).toBe(true);
    const big: any = buildToFile({ ...base, maxBytes: 100, out: join(tmp, 'run', 'd.html') });
    expect(big).toMatchObject({ tooBig: true, page: null });
    expect(existsSync(join(tmp, 'run', 'd.html'))).toBe(false);
  });

  it('CLI: exit 3 when the page is still over --max-bytes', () => {
    const r = spawnSync(process.execPath, [CLI, '--dir', join(tmp, 'kb/cbo/MM/ZMM_OLD'), '--lang', 'en', '--max-bytes', '100', '--sid', 'QAS', '--out', join(tmp, 'run', 'e.html')], { encoding: 'utf8' });
    expect(r.status).toBe(3);
    expect(JSON.parse(r.stdout).tooBig).toBe(true);
    expect(existsSync(join(tmp, 'run', 'e.html'))).toBe(false);
  });
});
