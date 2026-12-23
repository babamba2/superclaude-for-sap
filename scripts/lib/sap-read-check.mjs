// Table reads that fail, or remote ones that mostly do, recognised before SAP is called, with the call to make instead:
// GetTableContents with a condition, GetSqlQuery statements a system below BASIS 7.50 cannot answer, GetRemoteTableContents
// without a field list or of a table not looked up in that system yet. Used by scripts/hooks/sap-read-check.mjs.
// Same rules as the desktop apps' bridge/sap-read-check.cjs; the CLI edition of the plugin carries the same code.

import { createHash } from 'node:crypto';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readActiveSapEnv } from './profile-resolve.mjs';

/** First BASIS release with the free SQL service; older ones answer through the dispatcher's one-table read. */
const FREE_SQL_RELEASE = 750;
/** How long a lookup of a remote table's fields counts: about one working session, as a new chat does not know the lengths. */
const LOOKUP_KEEP_MS = 4 * 3600_000;
/** Names models use for a condition on GetTableContents, which has none. */
const CONDITION_FIELDS = ['where', 'where_clause', 'condition', 'filter'];
/** Folder of the lookup notes; the desktop apps use the same one, so a read they refused once is not refused again here. */
const LOOKUP_FOLDER = 'sc4sap-app-remote-tables';

/**
 * True when the active profile names an ABAP release below 7.50.
 * @param {string} cwd folder of the call
 * @returns {boolean} false also when the profile or its release is unknown
 */
export function isLegacySystem(cwd) {
  const digits = String(readActiveSapEnv(cwd)?.env.ABAP_RELEASE ?? '').replace(/\D/g, '');
  if (digits.length < 2) return false;
  return Number(digits.length === 2 ? `${digits}0` : digits.slice(0, 3)) < FREE_SQL_RELEASE; // "74" and "7.40" are 740
}

/** Statement text with quoted values emptied, so a value such as 'JOIN' is not read as a keyword. */
const withoutLiterals = (sql) => sql.replace(/'(?:[^']|'')*'/g, "''");

/**
 * Why a system below 7.50 cannot answer a statement. Same grammar as the server's legacyTableRead.js
 * (parseCountSelect, parseSimpleSelect).
 * @param {string} sql the sql_query of the call
 * @returns {string} what to write instead, '' = the statement can be answered
 */
export function legacySqlProblem(sql) {
  const text = sql.replace(/\s+/g, ' ').trim().replace(/;$/, '').trim();
  const code = withoutLiterals(text);
  const forms = 'This system is below BASIS 7.50 and GetSqlQuery reads one table there: SELECT f1, f2 FROM tab WHERE <condition>, or SELECT COUNT(*) FROM tab WHERE <condition>.';
  const word = /\b(JOIN|UNION|GROUP BY|HAVING)\b/i.exec(code)?.[1];
  if (word) return `${forms} ${word.toUpperCase()} does not work. Read each table by itself (carry the keys over with IN (…)) and join or total the rows yourself.`;
  if (/\b(CLIENT SPECIFIED|USING CLIENT)\b/i.test(code)) return `${forms} CLIENT SPECIFIED / USING CLIENT does not work: leave it out and pass the client as the tool's own field, "client": "200".`;
  if ((code.match(/\bSELECT\b/gi) ?? []).length > 1) return `${forms} A sub-query does not work. Read the inner table first and put its values into IN (…).`;
  if (/^SELECT COUNT ?\( ?\* ?\)(?: AS [A-Za-z]\w*)? FROM [\w/]+(?: WHERE .+)?$/i.test(text)) return '';
  const m = /^(SELECT (?:SINGLE |DISTINCT )?)(.+?)( FROM [\w/]+(?: (?:AS )?(?!WHERE\b|ORDER\b|UP\b)[A-Za-z]\w*)?(?: WHERE .+?)?(?: ORDER BY .+?)?(?: UP TO \d+ ROWS)?)$/i.exec(text);
  if (!m) return `${forms} Write the statement in one of these two forms.`;
  const list = m[2].trim();
  if (/\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(list)) return `${forms} Other aggregates do not work. Read the rows and total them yourself.`;
  if (list === '*') return '';
  if (/[()']|\bCASE\b/i.test(list)) return `${forms} Expressions do not work in the field list. Read the plain fields and convert them yourself.`;
  if (/\bAS\b/i.test(list)) return `${forms} A field alias (AS) does not work. Use the field names as they are.`;
  if (!/\S\s+\S/.test(list.replace(/\s*,\s*/g, ','))) return '';
  const fixed = `${m[1]}${list.split(/[\s,]+/).filter(Boolean).join(', ')}${m[3]}`;
  return `Fields must be separated by commas on this system: a list with spaces is taken for one field name. Send: ${fixed}`;
}

/** The empty file that says a table's fields were looked up at a destination; its time is the time of the lookup. */
const lookupFile = (dest, table) =>
  join(tmpdir(), LOOKUP_FOLDER, createHash('sha256').update(`${dest}|${table.toUpperCase()}`).digest('hex').slice(0, 32)); // 32 hex digits, as the apps write them

/** Notes a lookup. */
function noteLookup(dest, table) {
  const file = lookupFile(dest, table);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
}

/** True when the table's fields were looked up at the destination a short time ago. */
function lookedUp(dest, table) {
  try {
    return Date.now() - statSync(lookupFile(dest, table)).mtimeMs < LOOKUP_KEEP_MS;
  } catch {
    return false;
  }
}

/**
 * Judges one SAP table read. May throw (temp folder not writable): the caller then lets the call go on.
 * @param {string} tool short tool name, e.g. GetSqlQuery
 * @param {Record<string, unknown>} args its input
 * @param {string} cwd folder of the call (selects the profile)
 * @returns {string} the refusal with the call to make instead, '' = the call may go on
 */
export function readProblem(tool, args, cwd) {
  if (!args || typeof args !== 'object') return '';
  const table = String(args.table_name ?? '').trim();
  const names = Array.isArray(args.fields) ? args.fields.map(String).filter((f) => f.trim()) : [];
  if (tool === 'GetTableContents') {
    const used = CONDITION_FIELDS.find((f) => args[f] !== undefined);
    if (!used) return '';
    const condition = typeof args[used] === 'string' && args[used].trim() ? args[used].trim() : '<condition>';
    return `GetTableContents has no "${used}" field. Use GetSqlQuery with "sql_query": "SELECT ${names.join(', ') || '<f1, f2>'} FROM ${table || '<table>'} WHERE ${condition}" and "row_number" for the row limit; client, mask and acknowledge_risk stay as they are.`;
  }
  if (tool === 'GetRemoteTableContents') {
    const dest = String(args.destination ?? '').trim();
    if (!table || !dest) return ''; // without a destination the server answers the saved list
    const look = `Read its fields there first: GetRemoteTableContents with "destination": "${dest}", "table_name": "DD03L", "fields": ["FIELDNAME", "LENG"], "where": "TABNAME = '${table.toUpperCase().replace(/'/g, "''")}' AND AS4LOCAL = 'A'", "max_rows": 1000. No rows = the table is not in that system: do not read it, tell the user. Otherwise name only the fields needed, together at most 450 characters (a row over 512 fails); split a wider read into several calls that each carry the key fields.`;
    if (table.toUpperCase() === 'DD03L') {
      for (const m of String(args.where ?? '').matchAll(/'([\w/]+)'/g)) if (m[1].length > 1) noteLookup(dest, m[1]); // 'A' is the version
    } else if (args.count_only !== true && !names.length) return `The "fields" of ${table} are missing. ${look}`;
    // a masked read belongs to a program-test run: its tables come from the run's plan, a DD03L detour is not part of it
    else if (!args.mask && !/^DD\d/i.test(table) && !lookedUp(dest, table)) {
      noteLookup(dest, table); // refused once only, so a system whose DD03L cannot be read is never locked out
      return `${table} has not been looked up on ${dest} yet: it may be missing there or have other fields. ${look}`;
    }
    return '';
  }
  if (tool === 'GetSqlQuery' && typeof args.sql_query === 'string' && args.sql_query.trim() && isLegacySystem(cwd)) return legacySqlProblem(args.sql_query);
  return '';
}
