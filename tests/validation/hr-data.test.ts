import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// HR data has one switch per profile, sap.env MCP_HR_DATA (block | allow). Blocked is the default on every blocklist
// profile, "off" included; the table check, the MCP server and ZMCP_ADT_DISPATCH (allow_hr) all follow it.

const ROOT = join(__dirname, '..', '..');
const HOME = mkdtempSync(join(tmpdir(), 'sc4sap-home-'));
process.env.SC4SAP_HOME_DIR = HOME;

function workspace(profile: string, hr?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'sc4sap-hr-'));
  mkdirSync(join(dir, '.sc4sap'));
  writeFileSync(join(dir, '.sc4sap', 'config.json'), JSON.stringify({ blocklistProfile: profile }));
  if (hr !== undefined) writeFileSync(join(dir, '.sc4sap', 'sap.env'), `SAP_CLIENT=100\nMCP_HR_DATA=${hr}\n`);
  return dir;
}

function decide(table: string, cwd: string): string | null {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'hooks', 'block-forbidden-tables.mjs')], {
    cwd,
    env: { ...process.env, SC4SAP_HOME_DIR: HOME, SC4SAP_WORKSPACE_DIR: cwd, MCP_HR_DATA: 'allow' }, // the shell's value must not count
    input: JSON.stringify({ tool_name: 'mcp__plugin_sc4sap_sap__GetTableContents', tool_input: { table_name: table } }),
    encoding: 'utf8',
  });
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : null;
}

describe('HR data switch — table check', () => {
  it('blocked by default, on every blocklist profile', () => {
    for (const p of ['minimal', 'standard', 'strict', 'off'])
      for (const t of ['PA0008', 'HRP1001', 'CATSDB', 'PD9001', 'T526']) expect(decide(t, workspace(p)), `${p} ${t}`).toBe('deny');
  });

  it('any value but allow stays blocked', () => {
    for (const v of ['block', 'off', 'true', '']) expect(decide('PA0008', workspace('off', v)), v).toBe('deny');
  });

  it('blocklist off opens the rest', () => {
    for (const t of ['PAYR', 'PARTNER', 'USR02']) expect(decide(t, workspace('off')), t).toBeNull();
  });

  it('allow opens HR data only', () => {
    const dir = workspace('standard', 'allow');
    expect(decide('PA0008', dir)).toBeNull();
    expect(decide('HRP1001', dir)).toBeNull();
    expect(decide('USR02', dir)).toBe('deny');
  });
});

const form = (src: string, name: string) => {
  const a = src.search(new RegExp(`^FORM ${name} USING`, 'm'));
  return a < 0 ? '' : src.slice(a, src.indexOf('\nENDFORM.', a));
};

for (const v of ['', '_ecc', '_731']) {
  const file = join(ROOT, 'abap', `zmcp_adt_dispatch${v}.abap`);
  describe.skipIf(!existsSync(file))(`HR data switch — zmcp_adt_dispatch${v}`, () => {
    const src = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';

    it('every read action refuses HR data unless allow_hr is X, before SAP is read', () => {
      const reads: [string, string, string][] = [
        ['table_read', 'PERFORM table_read_personal USING lv_tab', "CALL FUNCTION 'VIEW_AUTHORITY_CHECK'"],
        ['remote_read', 'PERFORM remote_table_check USING lv_tab', 'DESTINATION lv_dest'],
        ['remote_count', 'PERFORM remote_table_check USING lv_tab', 'DESTINATION lv_dest'],
        ['remote_joblog', 'PERFORM joblog_program_hr USING lv_prog', "CALL FUNCTION '/SDF/CCM_AGS_CC_GET_JOBLOG'"],
      ];
      let seen = 0;
      for (const [name, check, read] of reads) {
        const f = form(src, name);
        if (!f) continue;
        seen++;
        expect(f, name).toMatch(/allow_hr/);
        expect(f.indexOf(check), name).toBeGreaterThan(0);
        expect(f.indexOf(check), name).toBeLessThan(f.indexOf(read));
      }
      expect(seen).toBeGreaterThan(1);
    });

    it('the rule covers SAP HR tables, customer tables, views and unknown names; credentials stay closed', () => {
      const hr = form(src, 'table_read_hr');
      for (const p of ['HRP*', 'HRT*', 'PCL*', 'CATS*']) expect(hr, p).toContain(`CP '${p}'`);
      expect(form(src, 'table_read_personal')).toContain('PERFORM table_read_customer');
      const c = form(src, 'remote_table_check');
      expect(c).toContain('FROM dd26s');
      // allow_hr lifts the HR rule only: a name or a view that cannot be checked is refused with it as well
      expect(c.match(/iv_hr <> 'X'/g)).toHaveLength(1);
      expect(c).toMatch(/cannot be checked'\.\n\s+ELSEIF iv_hr <> 'X'\.\n\s+PERFORM table_read_personal/);
      for (const p of ['USR*', 'UST*', 'USH*', 'RFCDES*']) expect(c, p).toContain(`lv_name CP '${p}'`);
    });

    it('a view passes the switch on to its base tables', () => {
      const f = form(src, 'view_read');
      if (f) expect(f).toContain(`"allow_hr":"' lv_hrflag '"`);
    });

    it('a job program that uses infotype structures counts as HR', () => {
      const f = form(src, 'joblog_program_hr');
      if (f) expect(f).toMatch(/LIKE 'P____' OR tabname LIKE 'PS____' OR tabname = 'PERNR'/);
    });

    it('VARIANT_CREATE: customer reports, no production client, no silent overwrite, committed only after success', () => {
      const f = form(src, 'variant_create');
      expect(src).toMatch(/WHEN 'VARIANT_CREATE'\.\s+PERFORM variant_create/);
      const save = f.indexOf("CALL FUNCTION 'RS_CREATE_VARIANT'");
      for (const guard of ["lv_own <> 'X'", 'FROM trnspace', 'lt_val IS INITIAL', 'lt_screen IS INITIAL', "lv_cat = 'P'", "lv_subc <> '1'", "ID 'P_ACTION' FIELD 'VARIANT'", "lv_over <> 'X'", 'lv_ename <> sy-uname', 'not on the selection screen']) {
        expect(f.indexOf(guard), guard).toBeGreaterThan(0);
        expect(f.indexOf(guard), guard).toBeLessThan(save);
      }
      expect(f.indexOf('ROLLBACK WORK')).toBeLessThan(f.indexOf('COMMIT WORK'));
      expect(f.indexOf('does not exist|', f.indexOf('COMMIT WORK'))).toBeGreaterThan(0); // success only for a variant VARID holds
      expect(f.match(/error_message +\+?= 10/g)).toHaveLength(4);
      expect(f).not.toMatch(/\bSUBMIT\b/);
    });

    it('has every routine once and no name of a customer system', () => {
      const names = [...src.matchAll(/^FORM (\w+)/gm)].map((m) => m[1]);
      expect(new Set(names).size).toBe(names.length);
      expect(form(src, 'table_read_personal')).not.toMatch(/ZS\w+/);
    });
  });
}
