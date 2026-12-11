import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildReceipt, ledgerEntry, parseAunit, projectRoot, responseText } from '../../scripts/evidence/lib.mjs';
import { decide } from '../../scripts/evidence/guard.mjs';

const ROOT = join(__dirname, '..', '..');
const NS = 'mcp__plugin_sc4sap_sap__';
// MCP handlers answer { isError, content: [{ type: 'text', text: JSON }] } (return_response).
const mcp = (data: unknown, isError = false) => ({ isError, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });

const AUNIT_OK = `<?xml version="1.0" encoding="utf-8"?><aunit:runResult xmlns:aunit="http://www.sap.com/adt/aunit" xmlns:adtcore="http://www.sap.com/adt/core">
<program adtcore:uri="/sap/bc/adt/programs/programs/zmmr0010" adtcore:type="PROG/P" adtcore:name="ZMMR0010"><testClasses>
<testClass adtcore:name="LTCL_CALC"><testMethods>
<testMethod adtcore:name="SUM_OK" executionTime="0"/>
<testMethod adtcore:name="EMPTY_INPUT" executionTime="0"><alerts><alert kind="warning" severity="tolerable"><title>Slow</title></alert></alerts></testMethod>
</testMethods></testClass></testClasses></program></aunit:runResult>`;
const AUNIT_FAIL = AUNIT_OK.replace('<testMethod adtcore:name="SUM_OK" executionTime="0"/>',
  '<testMethod adtcore:name="SUM_OK" executionTime="0"><alerts><alert kind="failedAssertion" severity="critical"><title>Critical Assertion Error: Sum</title></alert></alerts></testMethod>');

let clock = 0;
const at = () => new Date(Date.UTC(2026, 10, 10, 9, 0, clock++));
const entry = (tool: string, tool_input: unknown, tool_response?: unknown) =>
  ledgerEntry({ tool_name: NS + tool, tool_input, tool_response, session_id: 's1' }, at());

const write = (name: string) => entry('UpdateProgram', { program_name: name, source_code: '...', transport_request: 'DEVK900001' });
const activate = (names: string[], failed: string[] = []) =>
  entry('ActivateObjects', { objects: names.map((name) => ({ name, type: 'PROG/P' })) },
    mcp({ success: failed.length === 0, objects: names.map((name) => ({ name, status: failed.includes(name) ? 'failed' : 'activated' })), errors: failed.map((n) => ({ message: `${n}: syntax error line 12` })) }));
const inactive = (names: string[]) => entry('GetInactiveObjects', {}, mcp({ success: true, count: names.length, objects: names.map((name) => ({ name, type: 'PROG/I' })) }));
const legacyRun = (xml: string) => entry('RunUnitTest', { tests: [{ container_class: 'ZMMR0010', test_class: 'LTCL_CALC', container_type: 'PROG' }] },
  mcp({ success: true, run_id: 'legacy-sync', run_result: xml }));
const byId = (r: { checks: { id: string; status: string; result: string }[] }, id: string) => r.checks.find((c) => c.id === id)!;

describe('evidence ledger entries', () => {
  it('reads every response shape Claude Code may pass', () => {
    expect(responseText(mcp({ a: 1 }))).toContain('"a": 1');
    expect(responseText(mcp({ a: 1 }).content)).toContain('"a": 1');
    expect(responseText('plain')).toBe('plain');
  });

  it('ignores non-SAP and read-only calls, records writes by name', () => {
    expect(ledgerEntry({ tool_name: 'Bash', tool_input: {} })).toBeNull();
    expect(entry('GetProgram', { program_name: 'ZMMR0010' })).toBeNull();
    expect(entry('CreateTransport', { description: 'x' })).toBeNull();
    expect(write('zmmr0010top')).toMatchObject({ kind: 'write', names: ['ZMMR0010TOP'] });
  });

  it('parses ABAP Unit XML — tolerable alerts pass, critical alerts fail', () => {
    expect(parseAunit(AUNIT_OK)).toMatchObject({ methods: 2, failed: 0, programs: ['ZMMR0010'] });
    expect(parseAunit(AUNIT_FAIL)).toMatchObject({ methods: 2, failed: 1, failed_methods: ['SUM_OK'] });
    expect(parseAunit('not xml')).toBeNull();
  });
});

describe('receipt verdicts', () => {
  it('PASS when activation, inactive list and tests all line up', () => {
    const r = buildReceipt([write('ZMMR0010'), write('ZMMR0010F01'), activate(['ZMMR0010', 'ZMMR0010F01']), inactive(['ZOTHER']), legacyRun(AUNIT_OK)], 'zmmr0010', { unitTestRequired: true });
    expect(r.verdict).toBe('PASS');
    expect(byId(r, 'unit_test').result).toBe('2 test method(s), 0 failed');
  });

  it('FAIL when an object failed or changed after activation', () => {
    expect(byId(buildReceipt([write('ZMMR0010'), activate(['ZMMR0010'], ['ZMMR0010'])], 'ZMMR0010'), 'activation').status).toBe('FAIL');
    const r = buildReceipt([write('ZMMR0010F01'), activate(['ZMMR0010F01']), write('ZMMR0010F01'), inactive([])], 'ZMMR0010');
    expect(byId(r, 'activation').result).toContain('changed after its last activation: ZMMR0010F01');
    expect(r.verdict).toBe('FAIL');
  });

  it('an active text-pool write after activation is no change; activate=false still is', () => {
    const pool = (activateFlag: boolean | undefined, answer?: unknown) => entry('WriteTextElementsBulk',
      { program_name: 'ZMMR0010', text_elements: [{ type: 'I', key: '001', text: 'x' }], ...(activateFlag === undefined ? {} : { activate: activateFlag }) }, answer);
    const ok = (action: string) => mcp({ success: true, program_name: 'ZMMR0010', activate: action === 'WRITE', rfc_action: action, steps_completed: [action === 'WRITE' ? 'write_active' : 'write_inactive'] });
    // the pool write is made after the activation (the ledger clock ticks per entry)
    const run = (mk: () => ReturnType<typeof entry>) => { const pre = [write('ZMMR0010'), activate(['ZMMR0010'])]; const w = mk(); return { w, r: buildReceipt([...pre, w, inactive([])], 'ZMMR0010') }; };
    for (const mk of [() => pool(true, ok('WRITE')), () => pool(undefined, ok('WRITE')), () => pool(undefined)]) {
      const { w, r } = run(mk);
      expect(w).toMatchObject({ kind: 'write', names: ['ZMMR0010'], writes_active: true });
      expect(byId(r, 'activation').status).toBe('PASS');
      expect(r.verdict).toBe('PASS');
    }
    for (const mk of [() => pool(false, ok('WRITE_INACTIVE')), () => pool(false), () => pool(true, mcp({ error: 'RFC failed' }, true))]) {
      const { w, r } = run(mk);
      expect(w).toMatchObject({ writes_active: false });
      expect(byId(r, 'activation').result).toContain('changed after its last activation: ZMMR0010');
      expect(r.verdict).toBe('FAIL');
    }
  });

  it('FAIL names objects written but never activated separately from stale ones', () => {
    const r = buildReceipt([write('ZMMR0010'), write('ZMMR0010TOP'), activate(['ZMMR0010']), inactive([])], 'ZMMR0010');
    expect(byId(r, 'activation').status).toBe('FAIL');
    expect(byId(r, 'activation').result).toContain('no activation recorded after the write: ZMMR0010TOP');
    expect(byId(r, 'activation').result).not.toContain('changed after its last activation');
  });

  it('FAIL when an own object is still inactive; an inactive list older than the last change does not count', () => {
    expect(byId(buildReceipt([write('ZMMR0010'), activate(['ZMMR0010']), inactive(['ZMMR0010I01'])], 'ZMMR0010'), 'inactive').status).toBe('FAIL');
    const old = buildReceipt([activate(['ZMMR0010']), inactive([]), write('ZMMR0010'), activate(['ZMMR0010'])], 'ZMMR0010');
    expect(byId(old, 'inactive').status).toBe('NOT RUN');
  });

  it('unit tests: failure, zero methods, async result by run_id, stale run', () => {
    expect(byId(buildReceipt([legacyRun(AUNIT_FAIL)], 'ZMMR0010'), 'unit_test').result).toContain('SUM_OK');
    expect(byId(buildReceipt([legacyRun('<aunit:runResult></aunit:runResult>')], 'ZMMR0010'), 'unit_test').status).toBe('NOT RUN');
    const run = entry('RunUnitTest', { tests: [{ container_class: 'ZCL_MM_CALC', test_class: 'LTCL' }] }, mcp({ success: true, run_id: 'R42' }));
    const res = entry('GetUnitTestResult', { run_id: 'R42' }, mcp({ success: true, run_id: 'R42', run_result: AUNIT_OK.replace(/ZMMR0010/g, 'ZCL_MM_CALC') }));
    expect(byId(buildReceipt([run, res], 'ZMMR0010', { also: ['ZCL_MM_CALC'] }), 'unit_test').status).toBe('PASS');
    const stale = buildReceipt([legacyRun(AUNIT_OK), write('ZMMR0010')], 'ZMMR0010');
    expect(byId(stale, 'unit_test').result).toContain('code changed after this run');
  });

  it('INCOMPLETE without any evidence; optional unit test NOT RUN does not block', () => {
    expect(buildReceipt([], 'ZMMR0010').verdict).toBe('INCOMPLETE');
    const r = buildReceipt([write('ZMMR0010'), activate(['ZMMR0010']), inactive([])], 'ZMMR0010');
    expect(r.verdict).toBe('PASS');
    expect(buildReceipt([write('ZMMR0010'), activate(['ZMMR0010']), inactive([])], 'ZMMR0010', { unitTestRequired: true }).verdict).toBe('INCOMPLETE');
  });

  it('other programs never leak into the receipt', () => {
    const r = buildReceipt([write('ZSDR0001'), activate(['ZSDR0001'], ['ZSDR0001']), inactive(['ZSDR0001'])], 'ZMMR0010');
    expect(byId(r, 'activation').status).toBe('NOT RUN');
    expect(byId(r, 'inactive').status).toBe('NOT RUN');
  });
});

describe('hooks end to end', () => {
  const run = (script: string, payload: unknown, args: string[] = []) =>
    spawnSync(process.execPath, [join(ROOT, 'scripts', 'evidence', script), ...args], { input: JSON.stringify(payload), encoding: 'utf-8', env: { ...process.env, DISABLE_SC4SAP: '' } });

  it('record.mjs writes the ledger, build-receipt.mjs writes the receipt', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sc4sap-evidence-'));
    const call = (tool: string, tool_input: unknown, tool_response?: unknown) => run('record.mjs', { tool_name: NS + tool, tool_input, tool_response, cwd: dir, session_id: 's1' });
    call('UpdateProgram', { program_name: 'ZMMR0010' });
    call('ActivateObjects', { objects: [{ name: 'ZMMR0010' }] }, mcp({ success: true, objects: [{ name: 'ZMMR0010', status: 'activated' }] }));
    call('GetInactiveObjects', {}, mcp({ success: true, count: 0, objects: [] }));
    expect(readFileSync(join(dir, '.sc4sap', 'evidence', 'ledger.jsonl'), 'utf-8').trim().split('\n')).toHaveLength(3);
    const b = spawnSync(process.execPath, [join(ROOT, 'scripts', 'evidence', 'build-receipt.mjs'), 'ZMMR0010', '--root', dir], { encoding: 'utf-8' });
    expect(b.status).toBe(0);
    expect(b.stdout).toContain('PASS');
    expect(existsSync(join(dir, '.sc4sap', 'program', 'ZMMR0010', 'receipt.json'))).toBe(true);
    expect(spawnSync(process.execPath, [join(ROOT, 'scripts', 'evidence', 'build-receipt.mjs'), 'ZMMR0010', '--root', dir, '--unit-test', 'required'], { encoding: 'utf-8' }).status).toBe(2);
  });

  it('project root never climbs into the home profile store', () => {
    const dir = mkdtempSync(join(homedir(), '.sc4sap-root-test-'));
    try {
      expect(projectRoot(dir)).toBe(dir);
      mkdirSync(join(dir, '.sc4sap'));
      expect(projectRoot(join(dir, '.sc4sap'))).toBe(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('project root ignores a stray .sc4sap nested inside the state tree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sc4sap-nested-root-'));
    try {
      const progDir = join(dir, '.sc4sap', 'program', 'ZMMR0010');
      mkdirSync(join(progDir, '.sc4sap', 'state'), { recursive: true });
      expect(projectRoot(progDir)).toBe(dir);
      expect(projectRoot(join(progDir, '.sc4sap'))).toBe(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('guard denies agent writes to the ledger and receipts only', () => {
    expect(decide({ tool_name: 'Write', tool_input: { file_path: 'C:/p/.sc4sap/program/ZMMR0010/receipt.json' } })).toBeTruthy();
    expect(decide({ tool_name: 'Edit', tool_input: { file_path: '/p/.sc4sap/evidence/ledger.jsonl' } })).toBeTruthy();
    expect(decide({ tool_name: 'Bash', tool_input: { command: 'echo {} >> .sc4sap/evidence/ledger.jsonl' } })).toBeTruthy();
    expect(decide({ tool_name: 'PowerShell', tool_input: { command: 'Remove-Item -Recurse .sc4sap\\evidence' } })).toBeTruthy();
    expect(decide({ tool_name: 'Write', tool_input: { file_path: '/p/.sc4sap/program/ZMMR0010/report.md' } })).toBeNull();
    expect(decide({ tool_name: 'Write', tool_input: { file_path: '/other/receipt.json' } })).toBeNull();
    expect(decide({ tool_name: 'Bash', tool_input: { command: 'node "C:/x/scripts/evidence/build-receipt.mjs" ZMMR0010 --also ZCL_A' } })).toBeNull();
    expect(decide({ tool_name: 'Read', tool_input: { file_path: '/p/.sc4sap/evidence/ledger.jsonl' } })).toBeNull();
    // a sibling folder that only starts with ".sc4sap" (the standalone app's workspace) is not the sc4sap home
    const cli = 'node "C:/x/bin/sc4sap-cli.cjs" call GetSession --args \'{}\'';
    expect(decide({ tool_name: 'Bash', tool_input: { command: `cd "C:/Users/u/.sc4sap-app-hanta/workspace" && ${cli}` } })).toBeNull();
    expect(decide({ tool_name: 'Bash', tool_input: { command: 'cd "C:/Users/u/.sc4sap" && ls' } })).toBeTruthy();
    expect(decide({ tool_name: 'Bash', tool_input: { command: 'cd ~/.sc4sap/profiles && ls' } })).toBeTruthy();
    const out = JSON.parse(run('guard.mjs', { tool_name: 'Write', tool_input: { file_path: '/p/.sc4sap/evidence/x' } }).stdout);
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny');
  });
});

describe('evidence ledger — patch mode and unit test summaries', () => {
  it('hashes the source_file the server uploaded, like source_code', async () => {
    const { mkdtempSync, writeFileSync } = await import('fs');
    const { join } = await import('path');
    const { tmpdir } = await import('os');
    // @ts-expect-error — plain .mjs module without type declarations
    const { srcSha } = await import('../../scripts/evidence/lib.mjs');
    const p = join(mkdtempSync(join(tmpdir(), 'ev-')), 'z1.prog.abap');
    writeFileSync(p, '﻿REPORT z1.\r\nWRITE 1.\r\n');
    const viaFile = entry('UpdateProgram', { program_name: 'Z1', source_file: p });
    const viaCode = entry('UpdateProgram', { program_name: 'Z1', source_code: 'REPORT z1.\nWRITE 1.' });
    expect(viaFile.source_sha256).toBe(srcSha('REPORT z1.\nWRITE 1.'));
    expect(viaFile.source_sha256).toBe(viaCode.source_sha256);
    expect(viaFile.source_file).toBe(p);
  });

  it('hashes the source_file when source_code is an empty string (the server uploads the file then)', async () => {
    const { mkdtempSync, writeFileSync } = await import('fs');
    const { join } = await import('path');
    const { tmpdir } = await import('os');
    // @ts-expect-error — plain .mjs module without type declarations
    const { srcSha } = await import('../../scripts/evidence/lib.mjs');
    const p = join(mkdtempSync(join(tmpdir(), 'ev-')), 'z2.prog.abap');
    writeFileSync(p, 'REPORT z2.\nWRITE 2.\n');
    const e = entry('UpdateProgram', { program_name: 'Z2', source_file: p, source_code: '' });
    expect(e.source_sha256).toBe(srcSha('REPORT z2.\nWRITE 2.'));
    expect(e.source_sha256).not.toBe(srcSha(''));
    expect(e.source_file).toBe(p);
  });

  it('records source_patches as count + hash of the canonical patch JSON, plus the server upload hash', async () => {
    const { createHash } = await import('crypto');
    const patches = [{ new_string: 'WRITE 2.', old_string: 'WRITE 1.' }, { old_string: 'a', new_string: 'b', replace_all: true }];
    const canon = JSON.stringify([
      { old_string: 'WRITE 1.', new_string: 'WRITE 2.', replace_all: false },
      { old_string: 'a', new_string: 'b', replace_all: true },
    ]);
    const e = entry('UpdateProgram', { program_name: 'Z1', source_patches: patches },
      mcp({ success: true, patched: { count: 2, replacements: 3, bytes: 20, source_sha256: 'f'.repeat(64) } }));
    expect(e.kind).toBe('write');
    expect(e.source_sha256).toBeUndefined();
    expect(e.source_patches).toEqual({
      count: 2,
      sha256: createHash('sha256').update(canon, 'utf8').digest('hex'),
      uploaded_sha256: 'f'.repeat(64),
    });
    // key order in the call does not change the hash; a different patch does
    const same = entry('UpdateProgram', { program_name: 'Z1', source_patches: [patches[0], { replace_all: true, new_string: 'b', old_string: 'a' }] });
    expect(same.source_patches.sha256).toBe(e.source_patches.sha256);
    const other = entry('UpdateProgram', { program_name: 'Z1', source_patches: [{ old_string: 'WRITE 1.', new_string: 'WRITE 3.' }] });
    expect(other.source_patches.sha256).not.toBe(e.source_patches.sha256);
  });

  it('never records source_patches mixed with a source field as a plain source upload', () => {
    const p = [{ old_string: 'WRITE 1.', new_string: 'WRITE 2.' }];
    for (const source_code of ['', '   ']) {
      const e = entry('UpdateProgram', { program_name: 'Z1', source_code, source_patches: p });
      expect(e.source_sha256).toBeUndefined();
      expect(e.source_patches).toBeUndefined();
      expect(e.source_patches_mixed).toEqual(['source_code']);
    }
    const f = entry('UpdateProgram', { program_name: 'Z1', source_file: '/x.abap', source_patches: p });
    expect(f.source_file).toBeUndefined();
    expect(f.source_patches_mixed).toEqual(['source_file']);
  });

  it('reads a result_format "summary" run and fails it on a failing method', () => {
    const run = (summary: unknown) => entry('RunUnitTest', { tests: [{ container_class: 'ZMMR0010', test_class: 'LTCL', container_type: 'PROG' }] },
      mcp({ success: true, run_id: 'object-sync', run_summary: summary }));
    const ok = run({ classes: 1, methods: 2, passed: 2, failed: 0, failures: [] });
    expect(ok.aunit).toMatchObject({ methods: 2, failed: 0, outside_fail: false, summary: true, programs: ['ZMMR0010'] });
    const bad = run({ classes: 1, methods: 2, passed: 1, failed: 1, failures: [{ class: 'LTCL', method: 'sum_ok', kind: 'failedAssertion', severity: 'critical', title: 'Sum', details: [] }] });
    expect(bad.aunit).toMatchObject({ failed: 1, failed_methods: ['SUM_OK'], first_alert: 'Sum' });
    const r = buildReceipt([write('ZMMR0010'), activate(['ZMMR0010']), inactive([]), bad], 'zmmr0010', { unitTestRequired: true });
    expect(r.checks.some((c: { status: string }) => c.status === 'FAIL')).toBe(true);
  });
});
