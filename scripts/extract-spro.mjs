#!/usr/bin/env node
/**
 * SPRO Config Extraction Script
 *
 * Reads SPRO table lists from configs/{MODULE}/spro.md,
 * queries each table via the running MCP server's GetSqlQuery tool,
 * and writes results to .sc4sap/spro-config.json. Catalog names are resolved
 * through the DDIC first (scripts/lib/spro-ddic.mjs): a maintenance view is read
 * through its DD25L base table, and a name that is neither a view nor a table is
 * reported as a catalog error (errors[].kind = 'catalog') instead of being read.
 *
 * Usage:
 *   node scripts/extract-spro.mjs [modules...]
 *   node scripts/extract-spro.mjs SD MM FI CO
 *   node scripts/extract-spro.mjs all
 *   node scripts/extract-spro.mjs --check all   # resolve names only, write spro-check.json
 *
 * Requires: MCP server running (bridge/mcp-server.cjs) —
 * this script connects to it via the MCP client SDK.
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, statSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { isConfigTable, languageKeys, resolveDdicNames, resolveLanguageFields } from './lib/spro-ddic.mjs';
import { resolveArtifactBase, resolveSapEnvPath } from './lib/profile-resolve.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CONFIGS_DIR = resolve(ROOT, 'configs');
// Output under the active profile's artifact base (`.sc4sap/work/<alias>/`) in
// multi-profile mode, or `.sc4sap/` in legacy mode. The shared resolver walks
// `<cwd>/.sc4sap/active-profile.txt` to determine the right folder.
const OUTPUT_DIR = resolveArtifactBase(process.cwd());
// Single module → per-module file; multiple/all → merged file
const isSingleModule = () => selectedModules.length === 1;
const getOutputFile = () => isSingleModule()
  ? resolve(OUTPUT_DIR, `spro-config-${selectedModules[0]}.json`)
  : resolve(OUTPUT_DIR, 'spro-config.json');
const BRIDGE = resolve(ROOT, 'bridge', 'mcp-server.cjs');

// Parse args. `--check` resolves every catalog name against the DDIC and reports
// the ones that are neither a view nor a table, without reading any rows.
const argv = process.argv.slice(2);
const CHECK_ONLY = argv.includes('--check');
let selectedModules = argv.filter((a) => a !== '--check');
if (selectedModules.length === 0 || selectedModules[0] === 'all') {
  selectedModules = readdirSync(CONFIGS_DIR).filter(d => {
    try { return statSync(resolve(CONFIGS_DIR, d)).isDirectory(); } catch { return false; }
  });
}

// SAP DDIC table name whitelist — uppercase letter start, A-Z / 0-9 / _ only, 2..30 chars.
// Anything else is refused before reaching GetSqlQuery. Defends against malicious or
// malformed entries in configs/{MODULE}/spro.md flowing into a raw SQL string.
// An optional /NAMESPACE/ prefix is allowed (e.g. /SCMTMS/C_TORTY in configs/TM).
const TABLE_NAME_RE = /^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z][A-Z0-9_]*$/;

function isValidTableName(name) {
  // 30 = DDIC table name length limit (DD02L-TABNAME), namespace included.
  return typeof name === 'string' && name.length >= 2 && name.length <= 30 && TABLE_NAME_RE.test(name);
}

// Read an SAP setting (e.g. SAP_VERSION: S4 | ECC) from the active profile's
// sap.env (multi-profile) or the legacy project sap.env. Used to filter rows
// in modules whose spro.md has a System column (e.g. MM) so that ECC-only
// rows are skipped on S/4 and vice versa.
function readSapSetting(key) {
  if (process.env[key]) return process.env[key].trim().toUpperCase();
  const hit = resolveSapEnvPath(process.cwd());
  const fallback = resolve(ROOT, '.sc4sap', 'sap.env');
  const candidates = [];
  if (hit) candidates.push(hit.path);
  if (existsSync(fallback)) candidates.push(fallback);
  for (const p of candidates) {
    try {
      const text = readFileSync(p, 'utf-8');
      const m = text.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, 'm'));
      if (m) return m[1].replace(/^["']|["']$/g, '').trim().toUpperCase();
    } catch { /* ignore */ }
  }
  return null;
}
const SAP_VERSION = readSapSetting('SAP_VERSION');
const LANGUAGE_KEYS = languageKeys(readSapSetting('SAP_LANGUAGE'));
// Rows read per table; a table that reaches it is marked `truncated` in the cache.
const ROW_CAP = 9999;
console.log(`[spro] SAP_VERSION: ${SAP_VERSION ?? '(unset — no System-column filtering)'}`);

// Row matches the active system if:
//   - no System column present (legacy 3-col layout), OR
//   - System cell lists both ECC and S4 (universal), OR
//   - SAP_VERSION is unset (can't filter → include), OR
//   - cell contains a token matching SAP_VERSION.
function systemMatches(systemCell) {
  if (!systemCell) return true;
  const tokens = systemCell
    .split(/[\/,]/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const hasEcc = tokens.includes('ECC');
  const hasS4 = tokens.includes('S4') || tokens.includes('S4HANA') || tokens.includes('S/4');
  if (hasEcc && hasS4) return true;
  if (!SAP_VERSION) return true;
  if (SAP_VERSION === 'ECC') return hasEcc;
  if (SAP_VERSION === 'S4' || SAP_VERSION === 'S4HANA') return hasS4;
  return tokens.includes(SAP_VERSION);
}

// Parse table names from spro.md.
// Column layout is inferred from the most recent header row so modules can
// use either 3-col (| Config | Table/View | Description |) or 4-col
// (| Config | System | Table/View | Description |) tables without a hard-
// coded index — previously the parser assumed column 2 was always the table
// name, which on MM's 4-col layout captured 'System' and 'ECC' as tables.
function parseTablesFromSproMd(modulePath) {
  const content = readFileSync(modulePath, 'utf-8');
  const tables = new Map(); // tableName -> description
  const lines = content.split('\n');

  // Defaults matching the common 3-col layout (reset each time a header is seen).
  let tableIdx = 1;
  let systemIdx = -1;
  let descIdx = 2;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.startsWith('|') || !line.endsWith('|')) continue;
    const cells = line.slice(1, -1).split('|').map((c) => c.trim());
    if (cells.length < 3) continue;

    // Separator row: |---|---|---|
    if (cells.every((c) => c === '' || /^:?-+:?$/.test(c))) continue;

    // Header row — recompute column roles.
    const lower = cells.map((c) => c.toLowerCase());
    const hdrTable = lower.findIndex((c) => c === 'table/view' || c === 'table');
    // Bilingual headers ("Description / 설명", configs/common) count as the description column too.
    const hdrDesc = lower.findIndex((c) => c === 'description' || c.startsWith('description /'));
    if (hdrTable >= 0 && hdrDesc >= 0) {
      tableIdx = hdrTable;
      descIdx = hdrDesc;
      systemIdx = lower.findIndex((c) => c === 'system');
      continue;
    }

    const tableCol = cells[tableIdx] ?? '';
    const descCol = cells[descIdx] ?? '';
    const systemCol = systemIdx >= 0 ? (cells[systemIdx] ?? '') : '';

    if (!systemMatches(systemCol)) continue;

    // Handle entries like "T077D / TONR" — take the first name of the cell.
    // A namespaced name (/SCMTMS/C_TORTY) carries its own slashes — split those cells on " / " only.
    const parts = (tableCol.startsWith('/') ? tableCol.split(/\s+\/\s+/) : tableCol.split('/')).map((p) => p.trim());
    for (const part of parts) {
      // Keep the catalog name as written (view or table); resolveDdicNames()
      // maps a maintenance view to its base table from DD25L before any read.
      // No shape-based transaction-code skip: TKA01 / TQ30 look like VN01 but are tables.
      // A transaction code left in a catalog surfaces as "not in the DDIC" instead.
      const raw = part;
      // "-" marks an IMG activity with no readable table (transaction-only or framework config).
      if (/^[-–—]$/.test(raw)) break;
      const tableName = raw.toUpperCase();
      if (!isValidTableName(tableName)) {
        if (raw) console.warn(`[spro] Rejected invalid table name from ${modulePath}: ${JSON.stringify(raw)}`);
        break;
      }
      if (!tables.has(tableName)) {
        tables.set(tableName, descCol);
      }
      break; // Take only the first valid table
    }
  }

  return tables;
}

// Query a table via MCP
async function queryTable(client, tableName, where = '') {
  // Defense-in-depth: re-validate even if parseTablesFromSproMd was bypassed.
  if (!isValidTableName(tableName)) {
    return { success: false, error: `invalid table name rejected: ${JSON.stringify(tableName)}` };
  }
  try {
    const result = await client.callTool({
      name: 'GetSqlQuery',
      arguments: {
        sql_query: `SELECT * FROM ${tableName}${where}`,
        row_number: ROW_CAP,
      },
    });

    // A refused or failed call carries the server's message as plain text — keep it
    // instead of letting JSON.parse replace it with a syntax error.
    if (result.isError) return { success: false, error: result.content?.[0]?.text || 'GetSqlQuery failed' };
    if (result.content && result.content[0] && result.content[0].text) {
      const data = JSON.parse(result.content[0].text);
      return {
        success: true,
        total_rows: data.total_rows || 0,
        columns: data.columns || [],
        rows: data.rows || [],
      };
    }
    return { success: false, error: 'Empty response' };
  } catch (e) {
    // Transport failure or a non-JSON reply; the name itself was resolved via the DDIC.
    return { success: false, error: e.message };
  }
}

async function main() {
  console.log(`[spro] Modules: ${selectedModules.join(', ')}${CHECK_ONLY ? ' (check only)' : ''}`);
  // Collect all tables per module
  const moduleData = {};
  const allTables = new Map(); // tableName -> { modules: [], description }

  for (const mod of selectedModules) {
    const sproPath = resolve(CONFIGS_DIR, mod, 'spro.md');
    if (!existsSync(sproPath)) {
      console.error(`[spro] Warning: ${sproPath} not found, skipping ${mod}`);
      continue;
    }

    const tables = parseTablesFromSproMd(sproPath);
    moduleData[mod] = tables;

    for (const [name, desc] of tables) {
      if (!allTables.has(name)) {
        allTables.set(name, { modules: [mod], description: desc });
      } else {
        allTables.get(name).modules.push(mod);
      }
    }
  }

  console.log(`[spro] Catalog names: ${allTables.size}`);

  // Start MCP client
  console.log('[spro] Connecting to MCP server...');
  const transport = new StdioClientTransport({
    command: 'node',
    args: [BRIDGE],
  });

  const client = new Client({ name: 'spro-extractor', version: '1.0.0' });
  await client.connect(transport);
  console.log('[spro] Connected.');

  // Map every catalog name to a readable table through the DDIC (DD25L / DD02L).
  let resolved;
  try {
    resolved = await resolveDdicNames(client, [...allTables.keys()]);
  } catch (e) {
    // DDIC read refused on this system: fall back to the old guess so extraction still runs.
    console.warn(`[spro] DDIC lookup failed (${e.message}) — falling back to dropping the V_ prefix`);
    resolved = new Map([...allTables.keys()].map((n) => [n, { table: n.startsWith('V_') ? n.slice(2) : n, via: 'fallback' }]));
  }

  const errors = [];
  const unresolved = [];
  const readTargets = new Map(); // table -> { modules, description, catalogNames }
  const skipped = []; // business / master data: listed in the catalog, never read
  for (const [name, info] of allTables) {
    const hit = resolved.get(name);
    if (!hit?.table) {
      unresolved.push({ name, modules: info.modules });
      errors.push({
        table: name,
        modules: info.modules,
        kind: 'catalog',
        error: 'not in the DDIC — no active view (DD25L) or table (DD02L) by this name; fix configs/<MODULE>/spro.md',
      });
      continue;
    }
    if (!isConfigTable(hit.table, hit.contflag)) {
      const seen = skipped.find((s) => s.table === hit.table);
      if (seen) seen.modules = [...new Set([...seen.modules, ...info.modules])];
      else skipped.push({ table: hit.table, modules: [...info.modules], kind: 'delivery_class', contflag: hit.contflag ?? null });
      continue;
    }
    if (hit.via === 'strip-prefix') {
      console.warn(`[spro] ${name} is not a view; read ${hit.table} instead — name the table in the catalog`);
    }
    const target = readTargets.get(hit.table);
    if (target) {
      for (const m of info.modules) if (!target.modules.includes(m)) target.modules.push(m);
      target.catalogNames.push(name);
    } else {
      readTargets.set(hit.table, { modules: [...info.modules], description: info.description, catalogNames: [name] });
    }
  }
  const uniqueCount = readTargets.size;
  console.log(`[spro] Readable tables: ${uniqueCount} · not in the DDIC: ${unresolved.length}`);
  for (const u of unresolved) console.log(`  ? ${u.name} (${u.modules.join(', ')})`);
  if (skipped.length) console.log(`[spro] Skipped, not customizing data: ${skipped.map((s) => s.table).join(', ')}`);

  if (CHECK_ONLY) {
    const check = {
      timestamp: new Date().toISOString(),
      system: SAP_VERSION ?? 'unknown',
      resolved: Object.fromEntries([...resolved].map(([n, r]) => [n, r])),
      unresolved,
      skipped,
    };
    mkdirSync(OUTPUT_DIR, { recursive: true });
    const checkFile = resolve(OUTPUT_DIR, isSingleModule() ? `spro-check-${selectedModules[0]}.json` : 'spro-check.json');
    writeFileSync(checkFile, JSON.stringify(check, null, 2), 'utf-8');
    console.log(`[spro] Check written: ${checkFile}`);
    await client.close();
    process.exit(0);
  }

  // Query tables in batches
  const BATCH_SIZE = 5;
  const tableNames = [...readTargets.keys()];
  const results = {};
  let successCount = 0;
  let failCount = 0;

  // Language-dependent tables are narrowed to English and the system language.
  let languageFields = new Map();
  if (LANGUAGE_KEYS) {
    try {
      languageFields = await resolveLanguageFields(client, tableNames);
    } catch (e) {
      console.warn(`[spro] Language fields not read (${e.message}) — reading all languages`);
    }
  }

  for (let i = 0; i < tableNames.length; i += BATCH_SIZE) {
    const batch = tableNames.slice(i, i + BATCH_SIZE);
    const batchNum = Math.floor(i / BATCH_SIZE) + 1;
    const totalBatches = Math.ceil(tableNames.length / BATCH_SIZE);
    console.log(`[spro] Batch ${batchNum}/${totalBatches}: ${batch.join(', ')}`);

    const batchResults = await Promise.all(
      batch.map(async (tableName) => {
        const field = languageFields.get(tableName);
        if (field) {
          const list = LANGUAGE_KEYS.map((k) => `'${k}'`).join(',');
          const narrowed = await queryTable(client, tableName, ` WHERE ${field} IN (${list})`);
          // No row in these languages, or the filter was refused: read the table whole.
          if (narrowed.success && narrowed.rows.length) return { tableName, result: { ...narrowed, languages: LANGUAGE_KEYS } };
        }
        return { tableName, result: await queryTable(client, tableName) };
      })
    );

    for (const { tableName, result } of batchResults) {
      const info = readTargets.get(tableName);
      if (result.success) {
        results[tableName] = {
          description: info.description,
          modules: info.modules,
          total_rows: result.total_rows,
          columns: result.columns,
          rows: result.rows,
          truncated: result.rows.length >= ROW_CAP,
          languages: result.languages,
        };
        successCount++;
        console.log(`  ✓ ${tableName}: ${result.total_rows} rows${result.rows.length >= ROW_CAP ? ' (truncated)' : ''}`);
      } else {
        errors.push({ table: tableName, modules: info.modules, error: result.error });
        failCount++;
        console.log(`  ✗ ${tableName}: ${result.error}`);
      }
    }
  }

  // Organize by module
  const moduleResults = {};
  for (const mod of selectedModules) {
    moduleResults[mod] = {};
    const tables = moduleData[mod];
    if (!tables) continue;

    for (const [catalogName, desc] of tables) {
      const tableName = resolved.get(catalogName)?.table;
      if (tableName && results[tableName] && !moduleResults[mod][tableName]) {
        moduleResults[mod][tableName] = {
          description: desc,
          // Present only when the catalog names a view: consultants see which IMG entry it came from.
          ...(catalogName !== tableName ? { catalog_name: catalogName } : {}),
          total_rows: results[tableName].total_rows,
          ...(results[tableName].truncated ? { truncated: true } : {}),
          ...(results[tableName].languages ? { languages: results[tableName].languages } : {}),
          data: results[tableName].rows,
        };
      }
    }
  }

  // Write output
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const output = {
    timestamp: new Date().toISOString(),
    system: SAP_VERSION ?? 'unknown',
    modules: moduleResults,
    errors,
    skipped,
    summary: {
      modules_processed: selectedModules.length,
      tables_success: successCount,
      tables_failed: failCount,
      total_tables: uniqueCount,
      catalog_not_in_ddic: unresolved.length,
      tables_skipped_not_customizing: skipped.length,
      tables_truncated: Object.values(results).filter((r) => r.truncated).length,
    },
  };

  const outputFile = getOutputFile();
  writeFileSync(outputFile, JSON.stringify(output, null, 2), 'utf-8');

  console.log('\n[spro] === Summary ===');
  console.log(`  Modules: ${selectedModules.join(', ')}`);
  console.log(`  Tables: ${successCount} success / ${failCount} failed / ${uniqueCount} total`);
  console.log(`  Output: ${outputFile}`);

  await client.close();
  process.exit(0);
}

main().catch((e) => {
  console.error('[spro] Fatal error:', e);
  process.exit(1);
});
