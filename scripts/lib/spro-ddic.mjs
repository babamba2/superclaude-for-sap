/**
 * DDIC name resolution for the SPRO extractor (scripts/extract-spro.mjs).
 *
 * The SPRO catalogs (configs/{MODULE}/spro.md) name an IMG activity by its
 * maintenance view (V_T001) or by its table (T001). A maintenance view cannot be
 * read with SELECT, so the extractor needs the base table. The former rule —
 * drop the first two characters of any V_ name — guessed: it is right only when
 * the view's base table happens to equal the name without V_, and it silently
 * turned a catalog name that exists nowhere in SAP into a failed read.
 *
 * This module asks the DDIC instead: DD25L for the view's base table (ROOTTAB),
 * DD02L for table existence. A name that is neither a view nor a table is
 * reported as a catalog error and never read.
 */

// Names per DD25L / DD02L IN-list. Keeps one SELECT URL well below the ~8 KB
// limit some ICM configurations apply to OData requests.
const LOOKUP_CHUNK = 40;

/**
 * Splits a list into chunks.
 * @template T
 * @param {T[]} list items
 * @param {number} size chunk size
 * @returns {T[][]} chunks in order
 */
function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Resolves catalog names to readable tables from DDIC lookup results. Pure — no SAP call.
 *
 * Order per name: an active view in DD25L → its ROOTTAB; else an active table in
 * DD02L → the name itself; else a V_ name whose stripped form is a table → that
 * table, marked `strip-prefix` (the catalog should name the table directly); else unresolved.
 *
 * @param {string[]} names catalog names, upper case
 * @param {Map<string, string>} views view name → base table (DD25L ROOTTAB)
 * @param {Set<string>} tables active table names (DD02L)
 * @returns {Map<string, {table: string|null, via: 'view'|'table'|'strip-prefix'|null}>}
 *   per catalog name: the table to read (null = not in the DDIC) and how it was found
 */
export function resolveCatalogNames(names, views, tables) {
  const out = new Map();
  for (const name of names) {
    const root = views.get(name);
    if (root && tables.has(root)) out.set(name, { table: root, via: 'view' });
    else if (tables.has(name)) out.set(name, { table: name, via: 'table' });
    else if (name.startsWith('V_') && tables.has(name.slice(2))) out.set(name, { table: name.slice(2), via: 'strip-prefix' });
    else out.set(name, { table: null, via: null });
  }
  return out;
}

/**
 * Runs one read-only SELECT and returns its rows.
 * @param {{callTool: Function}} client MCP SDK client connected to the sc4sap server
 * @param {string} sql ABAP SQL text
 * @returns {Promise<object[]>} rows
 * @throws {Error} with the server's own message when the call fails
 */
async function select(client, sql) {
  const res = await client.callTool({ name: 'GetSqlQuery', arguments: { sql_query: sql, row_number: 9999 } });
  const text = res?.content?.[0]?.text ?? '';
  if (res?.isError) throw new Error(text || 'GetSqlQuery failed');
  return JSON.parse(text).rows ?? [];
}

/**
 * Looks every catalog name up in DD25L and DD02L, then resolves it.
 * Names must already have passed the extractor's table-name whitelist, so they are
 * safe to place in the IN-list.
 *
 * @param {{callTool: Function}} client MCP SDK client
 * @param {string[]} names catalog names, upper case, whitelisted
 * @returns {Promise<Map<string, {table: string|null, via: string|null}>>} see resolveCatalogNames
 * @throws {Error} when a DDIC lookup itself fails — the caller decides the fallback
 */
export async function resolveDdicNames(client, names) {
  const views = new Map();
  for (const part of chunk(names.filter((n) => n.startsWith('V_')), LOOKUP_CHUNK)) {
    const list = part.map((n) => `'${n}'`).join(',');
    for (const r of await select(client, `SELECT viewname, roottab FROM dd25l WHERE as4local = 'A' AND viewname IN (${list})`)) {
      views.set(String(r.VIEWNAME).trim(), String(r.ROOTTAB).trim());
    }
  }

  // Table candidates: every name, every V_ name without the prefix, every base table found.
  const candidates = new Set(names);
  for (const n of names) if (n.startsWith('V_')) candidates.add(n.slice(2));
  for (const root of views.values()) if (root) candidates.add(root);

  const tables = new Set();
  for (const part of chunk([...candidates], LOOKUP_CHUNK)) {
    const list = part.map((n) => `'${n}'`).join(',');
    for (const r of await select(client, `SELECT tabname FROM dd02l WHERE as4local = 'A' AND tabclass IN ('TRANSP','POOL','CLUSTER') AND tabname IN (${list})`)) {
      tables.add(String(r.TABNAME).trim());
    }
  }
  return resolveCatalogNames(names, views, tables);
}
