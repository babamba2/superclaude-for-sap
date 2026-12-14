import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without type declarations
import { isConfigTable, languageKeys, resolveCatalogNames, resolveDdicNames, resolveLanguageFields } from '../../scripts/lib/spro-ddic.mjs';

describe('resolveCatalogNames', () => {
  const views = new Map([['V_T001', 'T001'], ['V_TVKOV', 'TVKOV_X']]);
  const tables = new Set(['T001', 'TKA01', 'CSKA', 'TVKOV_X']);

  it('reads a real maintenance view through its DD25L base table', () => {
    const r = resolveCatalogNames(['V_T001', 'V_TVKOV'], views, tables);
    expect(r.get('V_T001')).toEqual({ table: 'T001', via: 'view' });
    // Base table differs from the name without V_ — the old two-character cut got this wrong.
    expect(r.get('V_TVKOV')).toEqual({ table: 'TVKOV_X', via: 'view' });
  });

  it('reads a plain table name as is', () => {
    expect(resolveCatalogNames(['TKA01'], views, tables).get('TKA01')).toEqual({ table: 'TKA01', via: 'table' });
  });

  it('marks a V_ name that is no view but whose stripped form is a table', () => {
    expect(resolveCatalogNames(['V_CSKA'], views, tables).get('V_CSKA')).toEqual({ table: 'CSKA', via: 'strip-prefix' });
  });

  it('leaves a name that is neither a view nor a table unresolved', () => {
    const r = resolveCatalogNames(['V_TKA01_GJ', 'KANK'], views, tables);
    expect(r.get('V_TKA01_GJ')).toEqual({ table: null, via: null });
    expect(r.get('KANK')).toEqual({ table: null, via: null });
  });
});

describe('resolveDdicNames', () => {
  /** Fake MCP client answering DD25L / DD02L SELECTs from fixed sets. */
  function fakeClient(views: Record<string, string>, tables: string[], fail = false) {
    const sqls: string[] = [];
    return {
      sqls,
      async callTool({ arguments: args }: { arguments: { sql_query: string } }) {
        const sql = args.sql_query;
        sqls.push(sql);
        if (fail) return { isError: true, content: [{ type: 'text', text: 'table read refused' }] };
        const names = [...sql.matchAll(/'([A-Z0-9_]+)'/g)].map((m) => m[1]);
        const rows = /FROM dd25l/i.test(sql)
          ? names.filter((n) => views[n]).map((n) => ({ VIEWNAME: n, ROOTTAB: views[n] }))
          : names.filter((n) => tables.includes(n)).map((n) => ({ TABNAME: n }));
        return { content: [{ type: 'text', text: JSON.stringify({ rows }) }] };
      },
    };
  }

  it('resolves views, tables and unknown names in one pass', async () => {
    const client = fakeClient({ V_T001: 'T001' }, ['T001', 'TKA01']);
    const r = await resolveDdicNames(client, ['V_T001', 'TKA01', 'V_TKA01', 'V_TKA01_GJ']);
    expect(r.get('V_T001')).toEqual({ table: 'T001', via: 'view' });
    expect(r.get('TKA01')).toEqual({ table: 'TKA01', via: 'table' });
    expect(r.get('V_TKA01')).toEqual({ table: 'TKA01', via: 'strip-prefix' });
    expect(r.get('V_TKA01_GJ')).toEqual({ table: null, via: null });
  });

  it('asks DD02L for readable table classes only', async () => {
    const client = fakeClient({}, ['T001']);
    await resolveDdicNames(client, ['T001']);
    const dd02l = client.sqls.find((s) => /FROM dd02l/i.test(s));
    expect(dd02l).toContain("tabclass IN ('TRANSP','POOL','CLUSTER')");
  });

  it('splits long name lists into IN-lists of at most 40', async () => {
    const names = Array.from({ length: 95 }, (_, i) => `V_Z${String(i).padStart(3, '0')}`);
    const client = fakeClient({}, []);
    await resolveDdicNames(client, names);
    for (const sql of client.sqls) {
      expect([...sql.matchAll(/'[A-Z0-9_]+'/g)].filter((m) => !/^'(A|TRANSP|POOL|CLUSTER)'$/.test(m[0])).length).toBeLessThanOrEqual(40);
    }
    expect(client.sqls.filter((s) => /FROM dd25l/i.test(s))).toHaveLength(3);
  });

  it('throws the server message when a DDIC read is refused', async () => {
    await expect(resolveDdicNames(fakeClient({}, [], true), ['V_T001'])).rejects.toThrow('table read refused');
  });
});

describe('isConfigTable', () => {
  it('keeps customizing and system delivery classes', () => {
    for (const flag of ['C', 'G', 'E', 'S', 'W']) expect(isConfigTable('T16FS', flag)).toBe(true);
  });

  it('drops business and master data', () => {
    expect(isConfigTable('RBKP', 'A')).toBe(false);
    expect(isConfigTable('KALKU', '')).toBe(false);
  });

  it('keeps the listed definition tables of class A or L', () => {
    expect(isConfigTable('T351', 'A')).toBe(true);
    expect(isConfigTable('T415A', 'L')).toBe(true);
  });

  it('still refuses known business tables when the DDIC was not read', () => {
    expect(isConfigTable('RBKP', undefined)).toBe(false);
    expect(isConfigTable('T001', undefined)).toBe(true);
  });

  it('gets the delivery class through resolveCatalogNames', () => {
    const r = resolveCatalogNames(['RBKP'], new Map(), new Map([['RBKP', 'A']]));
    expect(r.get('RBKP')).toEqual({ table: 'RBKP', via: 'table', contflag: 'A' });
  });
});

describe('languageKeys', () => {
  it('reads English plus the system language', () => {
    expect(languageKeys('KO')).toEqual(['E', '3']);
    expect(languageKeys('en')).toEqual(['E']);
    expect(languageKeys(null)).toEqual(['E']);
  });

  it('applies no filter for an unknown code', () => {
    expect(languageKeys('XX')).toBeNull();
  });
});

describe('resolveLanguageFields', () => {
  it('maps tables with a language key to that field', async () => {
    const sqls: string[] = [];
    const client = {
      async callTool({ arguments: args }: { arguments: { sql_query: string } }) {
        sqls.push(args.sql_query);
        return { content: [{ type: 'text', text: JSON.stringify({ rows: [{ TABNAME: 'T16FD', FIELDNAME: 'SPRAS' }] }) }] };
      },
    };
    const r = await resolveLanguageFields(client, ['T16FD', 'T16FS']);
    const own = {
      async callTool() {
        return { content: [{ type: 'text', text: JSON.stringify({ rows: [{ TABNAME: 'T002', FIELDNAME: 'SPRAS' }] }) }] };
      },
    };
    expect((await resolveLanguageFields(own, ['T002'])).size).toBe(0);
    expect([...r]).toEqual([['T16FD', 'SPRAS']]);
    expect(sqls[0]).toContain("keyflag = 'X' AND datatype = 'LANG'");
  });
});
