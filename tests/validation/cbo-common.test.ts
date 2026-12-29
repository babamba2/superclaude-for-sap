import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { commonObjects, externalUsage, listText, main } from '../../scripts/graph/cbo-common.mjs';
import { MODULES, moduleCode } from '../../scripts/graph/cbo-run.mjs';

const base = join(mkdtempSync(join(tmpdir(), 'cbo-common-')), 'cbo');
const put = (rel: string, data: unknown) => {
  mkdirSync(join(base, rel, '..'), { recursive: true });
  writeFileSync(join(base, rel), typeof data === 'string' ? data : JSON.stringify(data));
};
const n = (id: string, scope = 'member', parent?: string) => ({ id, type: id.split(':')[0], name: id.split(':')[1], scope, ...(parent ? { parent } : {}) });
const e = (from: string, to: string, kind = 'types') => ({ from, to, kind, count: 1, evidence: [] });
const graph = (pkg: string, module: string, edges: unknown[], system = 'DEV1', nodes = [n('PROG:ZX')]) => ({ package: pkg, module, system, builtAt: '2026-12-01T00:00:00Z', nodes, edges });
afterAll(() => rmSync(join(base, '..'), { recursive: true, force: true }));

const dir = join(base, 'COMMON', 'ZCOMMON');
put('COMMON/ZCOMMON/walk.json', { package: 'ZCOMMON', objects: [{ name: 'ZCS_AUDIT', type: 'STRU' }, { name: 'ZCFG_MSG', type: 'FUGR' }, { name: 'ZC_RUN', type: 'PROG' }, { name: 'ZCS_IDLE', type: 'STRU' }] });
put('COMMON/ZCOMMON/graph.json', graph('ZCOMMON', 'COMMON', [e('PROG:ZC_RUN', 'STRU:ZCS_AUDIT')], 'DEV1', [n('FUGR:ZCFG_MSG'), n('FUNC:ZC_MSG_SEND', 'member', 'FUGR:ZCFG_MSG')]));
// ZS1 names the structure as TYPE (→ DTEL) and as a structure; ZT_SO includes it; ZS1 calls the FM; a TCode has the program's name
put('SD/ZSD_MAIN/graph.json', graph('ZSD_MAIN', 'SD', [e('PROG:ZS1', 'DTEL:ZCS_AUDIT'), e('PROG:ZS1', 'STRU:ZCS_AUDIT'), e('TABL:ZT_SO', 'STRU:ZCS_AUDIT', 'include'), e('PROG:ZS1', 'FUNC:ZC_MSG_SEND', 'calls'), e('PROG:ZS1', 'TRAN:ZC_RUN', 'calls')]));
put('SD/ZSD_MAIN.used/graph.json', graph('ZSD_MAIN', 'SD', [e('PROG:ZS1', 'STRU:ZCS_AUDIT')])); // the same user once more
put('MM/ZMM_CORE/graph.json', graph('ZMM_CORE', 'MM', [e('PROG:ZM1', 'STRU:ZCS_AUDIT')]));
put('MM/ZMM_OLD/graph.json', graph('ZMM_OLD', 'MM', [e('PROG:ZOTHER', 'STRU:ZCS_AUDIT')], 'QAS'));

describe('common packages', () => {
  it('COMMON is a module of the inventory and comes last in a run', () => {
    expect(moduleCode('common')).toBe('COMMON');
    expect(MODULES.at(-1)).toBe('COMMON');
  });
  it('counts each user outside the package once, of this system only', () => {
    const r = externalUsage(dir, { system: 'DEV1' });
    expect(r.graphs).toBe(3);
    expect(r.objects['STRU:ZCS_AUDIT']).toEqual({ refs: 3, packages: ['ZMM_CORE', 'ZSD_MAIN'], modules: ['MM', 'SD'] });
    expect(Object.keys(r.objects)[0]).toBe('STRU:ZCS_AUDIT');
  });
  it('counts a function module for itself and its group; a TCode is not the program of the same name', () => {
    const { objects } = externalUsage(dir, { system: 'DEV1' });
    expect(objects['FUNC:ZC_MSG_SEND'].refs).toBe(1);
    expect(objects['FUGR:ZCFG_MSG'].refs).toBe(1);
    expect(objects['PROG:ZC_RUN']).toBeUndefined();
    expect(objects['STRU:ZCS_IDLE']).toBeUndefined();
  });
  it('writes the file and says when no other package is stocked', () => {
    expect(main(['usage', '--dir', dir, '--system', 'DEV1'])).toMatch(/^EXTERNAL objects=3 graphs=3 path=/);
    expect(JSON.parse(readFileSync(join(dir, 'external-usage.json'), 'utf8')).package).toBe('ZCOMMON');
    put('../alone/cbo/COMMON/ZC/walk.json', { package: 'ZC', objects: [{ name: 'ZA', type: 'STRU' }] });
    expect(main(['usage', '--dir', join(base, '..', 'alone', 'cbo', 'COMMON', 'ZC')])).toContain('No other package');
    expect(() => main(['usage', '--dir', join(base, 'COMMON', 'ZNOTHING')])).toThrow(/no walk\.json/);
  });
  it('lists the reusable objects of every common package, most used first', () => {
    expect(listText(commonObjects(join(base, 'nowhere')))).toBe('COMMON none — no common package is stocked');
    put('COMMON/ZCOMMON/inventory.json', { package: 'ZCOMMON', objects: [
      { name: 'ZCL_LOG', type: 'CLAS', ref_count: 4, purpose: 'log' }, { name: 'ZCS_AUDIT', type: 'STRU', ref_count: 9, role: 'util', purpose: 'created / changed\nfields', reuse_hint: 'include it' },
      { name: 'ZCS_IDLE', type: 'STRU', usage: 'unused', purpose: 'old' }, { name: 'ZC_NOTE', type: 'STRU' }] });
    put('COMMON/ABC~UTIL/inventory.json', { package: '/ABC/UTIL', objects: [{ name: '/ABC/DE', type: 'DTEL', ref_count: 6, purpose: 'key' }] });
    put('COMMON/ZBROKEN/inventory.json', '{');
    const text = main(['list', '--base', base]).split('\n');
    expect(text[0]).toBe('NOT READABLE: ZBROKEN — stock again');
    expect(text[1]).toMatch(/objects=3$/);
    expect(text.slice(2)).toEqual([
      '- ZCS_AUDIT · STRU · ZCOMMON · util · created / changed fields → include it (9 uses)',
      '- /ABC/DE · DTEL · /ABC/UTIL · key (6 uses)', '- ZCL_LOG · CLAS · ZCOMMON · log (4 uses)']);
    expect(main(['list', '--base', base, '--type', 'dtel,stru']).split('\n')).toHaveLength(4);
    expect(main(['list', '--base', base, '--max', '1'])).toContain('2 more');
    expect(() => main(['list', '--base', base, '--max', 'x'])).toThrow(/--max/);
    expect(() => main(['list', '--bas', base])).toThrow(/unknown/);
  });
});
