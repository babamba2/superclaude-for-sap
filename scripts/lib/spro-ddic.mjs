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

// DD02L-CONTFLAG values that mark customizing / system tables.
const CUSTOMIZING_CLASSES = new Set(['C', 'G', 'E', 'S', 'W']);

// Delivery class A / L, but the rows are definitions a consultant treats as configuration.
const CONFIG_DESPITE_CLASS = new Set([
  'T351', 'T351P', 'T415A', 'QDSV', 'QDDR', 'QPRVK', 'TKA03', 'T357G', 'EDIPORT', 'EDPP1',
]);

// Business / master data in or near the catalogs. Refused even when the DDIC lookup failed.
const BUSINESS_TABLES = new Set([
  'RBKP', 'NAST', 'KONH', 'EINE', 'EORD', 'KNMT', 'CSKS', 'CSKT', 'CSLT', 'CABN', 'QINF', 'QMTB',
]);

// SAP_LANGUAGE (ISO) to the one-character SAP language key stored in SPRAS.
const SAP_LANGUAGE_KEYS = {
  EN: 'E', KO: '3', DE: 'D', JA: 'J', ZH: '1', ZF: 'M', FR: 'F', ES: 'S', IT: 'I',
  PT: 'P', RU: 'R', PL: 'L', NL: 'N', CS: 'C', HU: 'H', TR: 'T', TH: '2',
};

// Tables whose language key is the data itself (the list of languages): never narrowed by language.
const ALL_LANGUAGE_TABLES = new Set(['T002']);

/**
 * Whether a table's rows belong in the configuration cache.
 * @param {string} table table name
 * @param {string|undefined} contflag DD02L delivery class; undefined = DDIC not read
 * @returns {boolean} false for business / master data
 */
export function isConfigTable(table, contflag) {
  if (contflag === undefined) return !BUSINESS_TABLES.has(table);
  return CUSTOMIZING_CLASSES.has(contflag) || CONFIG_DESPITE_CLASS.has(table);
}

/**
 * Language keys to read from language-dependent tables: English plus the system language.
 * @param {string|null} language SAP_LANGUAGE (ISO code); empty means English
 * @returns {string[]|null} null when the code is unknown, so no language filter applies
 */
export function languageKeys(language) {
  const iso = String(language || 'EN').trim().toUpperCase();
  const key = SAP_LANGUAGE_KEYS[iso];
  return key ? [...new Set(['E', key])] : null;
}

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
 * @param {Set<string>|Map<string, string>} tables active table names (DD02L); a Map also carries the delivery class
 * @returns {Map<string, {table: string|null, via: 'view'|'table'|'strip-prefix'|null, contflag?: string}>}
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
    const hit = out.get(name);
    if (hit.table && tables instanceof Map) hit.contflag = tables.get(hit.table);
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

  const tables = new Map();
  for (const part of chunk([...candidates], LOOKUP_CHUNK)) {
    const list = part.map((n) => `'${n}'`).join(',');
    for (const r of await select(client, `SELECT tabname, contflag FROM dd02l WHERE as4local = 'A' AND tabclass IN ('TRANSP','POOL','CLUSTER') AND tabname IN (${list})`)) {
      tables.set(String(r.TABNAME).trim(), r.CONTFLAG === undefined ? undefined : String(r.CONTFLAG).trim());
    }
  }
  return resolveCatalogNames(names, views, tables);
}

/**
 * Finds the language key field of each table (DD03L: a key field of type LANG).
 *
 * @param {{callTool: Function}} client MCP SDK client
 * @param {string[]} names table names, whitelisted
 * @returns {Promise<Map<string, string>>} table to language field; tables without one are absent
 * @throws {Error} when the DDIC lookup fails
 */
export async function resolveLanguageFields(client, names) {
  const out = new Map();
  for (const part of chunk(names, LOOKUP_CHUNK)) {
    const list = part.map((n) => `'${n}'`).join(',');
    for (const r of await select(client, `SELECT tabname, fieldname FROM dd03l WHERE as4local = 'A' AND keyflag = 'X' AND datatype = 'LANG' AND tabname IN (${list})`)) {
      const table = String(r.TABNAME).trim();
      if (!ALL_LANGUAGE_TABLES.has(table)) out.set(table, String(r.FIELDNAME).trim());
    }
  }
  return out;
}
