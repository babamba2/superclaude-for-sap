import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error — plain .mjs module without type declarations
import { buildWalk, isGeneratedProxy, listingRows, memberType, mergeTcodes } from '../../scripts/graph/build-walk.mjs';

const GRAPH = resolve(__dirname, '..', '..', 'scripts', 'graph');
const node = (script: string, ...args: string[]) => spawnSync(process.execPath, [join(GRAPH, script), ...args], { encoding: 'utf8' });
const row = (name: string, adtType: string, packageName = 'ZSD_MAIN') => ({ name, adtType, packageName, isPackage: adtType === 'DEVC/K' });
const LIST = [
  row('ZSD_MAIN', 'DEVC/K'), row('ZSD_SUB', 'DEVC/K', 'ZSD_MAIN'),
  row('ZSDR1', 'PROG/P'), row('ZSDR1TOP', 'PROG/I'), row('ZSDT1', 'TABL/DT'), row('ZSDS1', 'TABL/DS'), row('ZSDE1', 'DTEL/DE'),
  row('ZSD_FG', 'FUGR/F'), row('ZSD1', 'TRAN/T'), row('ZSDH1', 'SHLP/DH'), row('ZSD_MSG', 'MSAG/N'), row('ZSD_PX', 'SPRX/3D'),
  row('zsdt1', 'TABL/DT'), row('ZSUBR1', 'PROG/P', 'ZSD_SUB'), row('ZSUBR2', 'PROG/P', 'ZSD_SUB'),
];

describe('build-walk — one rule set for every package', () => {
  it('keeps every object of the package, whatever its type, and counts subpackage objects', () => {
    const { walk, left } = buildWalk(LIST, { pkg: 'zsd_main', module: 'sd', keyPrograms: ['zsdr1'] });
    expect(walk).toMatchObject({ package: 'ZSD_MAIN', module: 'SD', key_programs: ['ZSDR1'], builder: 'build-walk@2' });
    expect(walk.objects.map((o: { name: string; type: string }) => `${o.name}:${o.type}`).sort()).toEqual([
      'ZSD1:TRAN', 'ZSDE1:DTEL', 'ZSDH1:SHLP', 'ZSDR1:PROG', 'ZSDR1TOP:PROG/I', 'ZSDS1:STRU', 'ZSDT1:TABL', 'ZSD_FG:FUGR', 'ZSD_MSG:MSAG', 'ZSD_PX:SPRX']);
    expect(left).toEqual({ ZSD_SUB: 2 });
  });
  it('takes subpackage objects only when asked, marked with their package', () => {
    const { walk, left } = buildWalk(LIST, { pkg: 'ZSD_MAIN', module: 'SD', subpackages: true });
    expect(walk.objects.filter((o: { package?: string }) => o.package === 'ZSD_SUB')).toHaveLength(2);
    expect(left).toEqual({});
  });
  it('marks what SAP generated for a proxy: a member, but not for scouts', () => {
    const px = (name: string, adtType: string, description: string) => ({ ...row(name, adtType), description });
    const { walk } = buildWalk([
      px('ZSDDT_ORDER', 'TABL/DS', 'Proxy Structure (generated)'), px('ZSDDT_ORDER_TAB', 'TTYP/DA', 'Proxy Table Type (generated)'),
      px('ZSDCO_ORDER', 'CLAS/OC', 'Proxy Class (generated)'), px('ZSD_PROXY', 'FUGR/F', 'Proxy Function Group'), px('ZSDT1', 'TABL/DT', 'Log of proxy calls (generated)'),
    ], { pkg: 'ZSD_MAIN', module: 'SD' });
    expect(walk.objects.filter((o: { generated?: string }) => o.generated === 'proxy').map((o: { name: string }) => o.name).sort()).toEqual(['ZSDCO_ORDER', 'ZSDDT_ORDER', 'ZSDDT_ORDER_TAB']);
    expect(walk.batches.flat().sort()).toEqual(['ZSDT1:TABL', 'ZSD_PROXY:FUGR']);
    expect(isGeneratedProxy(undefined)).toBe(false);
  });
  it('gives scouts only types they can read, in at most 16 batches', () => {
    expect(buildWalk(LIST, { pkg: 'ZSD_MAIN', module: 'SD' }).walk.batches.flat().some((b: string) => /TRAN|PROG\/I|MSAG/.test(b))).toBe(false);
    const big = Array.from({ length: 1000 }, (_, i) => row(`ZT${i}`, 'TABL/DT'));
    const { batches } = buildWalk(big, { pkg: 'ZSD_MAIN', module: 'SD' }).walk;
    expect(batches).toHaveLength(16);
    expect(batches.flat()).toHaveLength(1000);
  });
  it('reads the listing as sap-batch, the MCP result or the CLI wrote it, and refuses anything else', () => {
    expect(listingRows(LIST)).toHaveLength(LIST.length);
    expect(listingRows([{ type: 'text', text: JSON.stringify(LIST) }])).toHaveLength(LIST.length);
    expect(listingRows({ ok: true, result: LIST })).toHaveLength(LIST.length);
    expect(() => listingRows({ error: 'x' })).toThrow(/not a GetPackageContents/);
    expect(() => buildWalk([{ adtType: 'PROG/P' }], { pkg: 'Z', module: 'SD' })).toThrow(/no name or type/);
    expect(memberType('PROG/I')).toBe('PROG/I');
  });
  it('writes no list for a package without objects of its own', () => {
    const dir = mkdtempSync(join(tmpdir(), 'walk-'));
    try {
      mkdirSync(join(dir, 'listing'));
      writeFileSync(join(dir, 'walk.json'), '{}');
      writeFileSync(join(dir, 'listing', 'package.json'), JSON.stringify(LIST));
      expect(node('build-walk.mjs', '--dir', dir, '--package', 'ZTYPO', '--module', 'SD').stdout).toBe('WALKED objects=0 batches=0 path=-\nSUBPACKAGES not included: ZSD_MAIN=10 ZSD_SUB=2\n'.replace('ZSD_MAIN=10', 'ZSD_MAIN=11'));
      expect(existsSync(join(dir, 'walk.json'))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('takes namespace names in the ABC~X form and refuses a path the shell made of them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'walk-'));
    try {
      const plan = join(dir, 'p.json');
      node('fetch-plan.mjs', '--package', 'ABC~X', '--out', plan);
      expect(JSON.parse(readFileSync(plan, 'utf8')).calls[0].args.package_name).toBe('/ABC/X');
      expect(node('fetch-plan.mjs', '--package', 'C:/Program Files/Git/ABC/X', '--out', plan).stderr).toContain('ABC~X');
      mkdirSync(join(dir, 'listing'));
      writeFileSync(join(dir, 'listing', 'package.json'), JSON.stringify([row('/ABC/R1', 'PROG/P', '/ABC/X')]));
      expect(node('build-walk.mjs', '--dir', dir, '--package', 'ABC~X', '--module', 'SD', '--key-programs', 'ABC~R1').stdout).toContain('objects=1');
      expect(JSON.parse(readFileSync(join(dir, 'walk.json'), 'utf8'))).toMatchObject({ package: '/ABC/X', key_programs: ['/ABC/R1'] });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('merges the TCode parts', () => {
    expect(mergeTcodes([{ transactions: [{ tcode: 'ZA', found: false }] }]).transactions).toHaveLength(0);
    expect(mergeTcodes([{ transactions: [{ tcode: 'ZA' }] }, { tcode: 'ZB' }]).transactions).toHaveLength(2);
  });
});

describe('build-walk — the commands of stocker-fanout Step A and graph-usage G2', () => {
  it('plan → listing → walk.json → TCode plan → tcodes.json; an old listing never counts as the new one', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'walk-')), 'SD', 'ZSD_MAIN');
    try {
      expect(node('fetch-plan.mjs', '--package', 'zsd_main', '--out', join(dir, 'fetch-walk.json')).status).toBe(0);
      expect(JSON.parse(readFileSync(join(dir, 'fetch-walk.json'), 'utf8')).calls[0]).toMatchObject({ id: 'package', tool: 'GetPackageContents', args: { package_name: 'ZSD_MAIN', include_subpackages: true } });
      const build = () => node('build-walk.mjs', '--dir', dir, '--package', 'ZSD_MAIN', '--module', 'SD');
      expect(build().status).toBe(1);
      expect(build().stderr).toMatch(/no listing/);
      mkdirSync(join(dir, 'listing'));
      writeFileSync(join(dir, 'listing', 'package.json'), JSON.stringify(LIST));
      const r = build();
      expect(r.stdout).toMatch(/^WALKED objects=10 batches=1 path=.*walk\.json\nSUBPACKAGES not included: ZSD_SUB=2\n$/);
      expect(node('fetch-plan.mjs', '--tcodes', join(dir, 'walk.json'), '--out', join(dir, 'fetch-tcodes.json')).stdout).toContain('"calls":1');
      expect(existsSync(join(dir, 'listing', 'package.json'))).toBe(true);
      writeFileSync(join(dir, 'listing', 'tcodes-1.json'), JSON.stringify({ transactions: [{ tcode: 'ZSD1', program: 'ZSDR1' }] }));
      expect(node('build-walk.mjs', '--dir', dir, '--tcodes').stdout).toBe('TCODES mapped=1 of 1\n');
      node('fetch-plan.mjs', '--package', 'ZSD_MAIN', '--out', join(dir, 'fetch-walk.json'));
      expect(existsSync(join(dir, 'listing', 'package.json'))).toBe(false);
    } finally {
      rmSync(resolve(dir, '..', '..'), { recursive: true, force: true });
    }
  });
});
