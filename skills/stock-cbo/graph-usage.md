# CBO Stocking — Step G: Reference Graph + Usage

Runs between Step C (scouts) and Step D (finalize) of [`stocker-fanout.md`](stocker-fanout.md), for both callers (`stock-cbo`). It builds `graph.json` (who calls / includes / submits / reads / writes / types what, from source; how the DDIC objects relate — typing, check tables, search helps, value tables, row types, view bases — from DDIC) and, on ECC, `usage-result.json` (which members are actually used). Finalize then ranks from the graph instead of `GetWhereUsed`, which returns 404 on ECC.

`<DIR>` = the inventory directory from the `WALKED` line (namespace package `/ABC/X` → `ABC~X`). `<PLUGIN_ROOT>` = the folder that holds `skills/`, `scripts/`, `common/` (two levels above this skill's `SKILL.md`, or `$CLAUDE_PLUGIN_ROOT`); quote it in shell commands. `<SAPV>` = `ECC` or `S4` as in `stocker-fanout.md`.

Banner: `▶ phase=graph · agent=main · batch reads`. Every sub-step is mechanical — no judgment, so no Sonnet / Opus dispatch here. G1, G1b and G3a run as **batch reads on the main thread**: `scripts/graph/fetch-plan.mjs` writes the plan, `scripts/lib/sap-batch.mjs` runs it in one process (read tools only; DD-shaped `GetSqlQuery` only) and prints one line per call — `<id>⇥OK⇥<value>` or `<id>⇥ERROR⇥<message>`. Results stay on disk; never Read the sources or the SQL results. Batch fallback: when `sap-batch` fails as a whole (`sap-batch: <error>`, exit ≠ 0 — the bridge did not start), print `↳ batch reads unavailable: <error>` and run the same scope with `sc4sap:sap-checker` (`MODE: scout`, 10 objects per checker, at most 8 per message, one line per object `key="src" value="<folder>"` / `value="ERROR <message>"`, never read the source).

## One call (stock-cbo; the way to run G1, G1b, G2, G3a, G5 and G6)

```bash
node "<PLUGIN_ROOT>/scripts/graph/graph-step.mjs" --dir "<DIR>" --sap-version <SAPV> --lang <SAP_LANGUAGE> --system <SAP system id>
```

It runs the plan, read, collect and build scripts of the sections below in order, three readers at a time, and prints one line per step and a JSON summary. More than about 100 PROG + FUGR members → start it with `run_in_background: true` and wait for its end. Stopped half way → the same command with `--resume` (sources read since that run began are kept). **Never write a loop, a shell function or a script of your own around these steps**: several packages = this one command per package. After it: G4, then `--step build` once more when G4 brought usage. `batch reads unavailable` → every step that reads would fail the same way: do G1 – G3a with the single commands below and the batch fallback above, then `--step build`. The sections below say what each part does and hold the single commands for the other callers.

## G1 — Fetch sources (main thread, batch)

Scope = every `PROG/P` and `FUGR` in `walk.json → objects[]` (`PROG/I` members are includes: read through their owner, or in G1b). `calls` = 0 → skip.

```bash
node "<PLUGIN_ROOT>/scripts/graph/fetch-plan.mjs" --sources "<DIR>/walk.json" --out "<DIR>/fetch-src.json"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<DIR>/fetch-src.json"
```

Callers that keep sources between runs add `--skip-present "<SRC>"` to the first command (member folders already on disk are not fetched again). More than 150 calls → run the plan in parts, `--from 1 --to 150`, `--from 151 --to 300`, … (one Bash call each; a part takes about two minutes). `OK` lines carry the member folder (`GetProgFullCode` `output: "file"`, ends in `.prog` / `.fugr`). `<SRC>` = their parent directory (one MCP output directory). `ERROR` lines are not retried — `build-package-graph` lists those objects under `sourcesMissing`, and finalize names them in `index.md`.

### G1b — Includes no member program pulls in

Package includes no G1 folder holds: user-exit includes (included by SAP programs such as `MV45AFZZ`), leftovers, and includes a member program pulls in that its `GetProgFullCode` folder came back without:

```bash
node "<PLUGIN_ROOT>/scripts/graph/build-package-graph.mjs" --dir "<DIR>" --src "<SRC>" --orphans > "<DIR>/orphans.json"
node "<PLUGIN_ROOT>/scripts/graph/fetch-plan.mjs" --orphans "<DIR>/orphans.json" --out "<DIR>/fetch-incl.json"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<DIR>/fetch-incl.json"
```

`calls` = 0 → skip the last command. The files land in `<SRC>` as `<name>.incl.abap`. G5 joins an include to the member program whose source has `INCLUDE <name>`; the others become objects of their own. Its summary reports what is still missing under `orphanIncludes`.

## G2 — TCodes (main thread)

TRAN members → the plan holds one `GetTransaction` call per 100 (`calls` = 0 → skip only the second command):

```bash
node "<PLUGIN_ROOT>/scripts/graph/fetch-plan.mjs" --tcodes "<DIR>/walk.json" --out "<DIR>/fetch-tcodes.json"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<DIR>/fetch-tcodes.json" --out "<DIR>/listing"
node "<PLUGIN_ROOT>/scripts/graph/build-walk.mjs" --dir "<DIR>" --tcodes
```

The last one writes `<DIR>/tcodes.json`. It maps report / dialog TCodes to their program and parameter TCodes (SM30) to their view. A call with an `ERROR` line → its TCodes stay unmapped (the file is still written); add `TCode mapping unavailable: <message>` to the finalize prompt.

## G3 — DDIC relations

Two ways in. G3a reads the DD repository tables once per table kind. G3b is the per-object checker read: it is the fallback for what G3a could not read, and the only way for callers that do not allow `GetSqlQuery` (`module-to-process`). Edge kinds: `types` (field → DTEL, `.INCLUDE` / `.APPEND` → STRU, DTEL → DOMA), `checks` (field → check table, with cardinality), `searchHelp`, `valueTable`, `rowType`, `basedOn` (view → base table), `selects` (search help → selection method), `contains` (collective search help). Only customer (Z / Y / namespace) targets and members become nodes.

### G3a — DD reads (main thread, batch; stock-cbo only)

The one exception to "no `GetSqlQuery`" in this skill: **DD\* repository tables and repository short-text tables only** — the statements in the plan file, nothing else, never `acknowledge_risk`. They are metadata about the package's DDIC objects, never business rows. The `permission-approver` hook auto-approves these statements (`output: "file"` is part of the match — never drop it); any other form prompts. Neither the SQL text nor the results pass through the main thread.

```bash
node "<PLUGIN_ROOT>/scripts/graph/ddic-queries.mjs" --dir "<DIR>" --sap-version <SAPV> --lang <SAP_LANGUAGE> --out "<DIR>/ddic-plan.json"
```

It writes the plan (DD03L, DD08L, DD05S, DD35L, DD04L, DD01L, DD40L, DD26S, DD30L, DD31S — single-table `SELECT … WHERE … IN (…)`; S4 packs 200 names per statement, ECC 50 because the `TABLE_READ` condition travels in a URL), plus the object short texts in the logon language and English (DD02T, DD04T, DD01T, DD40T, DD30T, DD25T, TRDIRT, TSTCT, TFTIT, TLIBT, SEOCLASSTX — repository texts, never business rows; the relation map shows them as descriptions). On ECC, names containing `SELECT` or `JOIN` are left out: `TABLE_READ` refuses any condition with those words, literals included. It prints `{ plan, statements, slices: [{ from, to }] }`. `statements` = 0 → no DDIC members; skip G3. Otherwise run every statement as one batch (`sap-batch` refuses any statement that is not in the DD shape the hook auto-approves):

```bash
node "<PLUGIN_ROOT>/scripts/graph/fetch-plan.mjs" --ddic "<DIR>/ddic-plan.json" --out "<DIR>/fetch-dd.json"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<DIR>/fetch-dd.json"
```

Batch fallback (see the banner note): one `sap-checker` per slice, `MODE: dd-read`, prompt `Plan file: <DIR>/ddic-plan.json — run entries <from>–<to> (1-based, in order). For each entry call GetSqlQuery { sql_query: <entry.sql>, row_number: <entry.row_number>, output: "file" }.`

Then (main thread, one Bash call; `<SQLDIR>` = the `sql` folder of the MCP output directory, next to `<SRC>` — `<PROJECT>/.sc4sap/work/<alias>/mcp-output/sql`):

```bash
node "<PLUGIN_ROOT>/scripts/graph/collect-ddic-reads.mjs" --dir "<DIR>" --sql-dir "<SQLDIR>"
```

It matches each plan entry to its result file by exact SQL text and writes `<DIR>/ddic-reads.json` (`{ id, table, path, rows, truncated }` or `{ id, table, error }`), printing `{ reads, ok, errors, truncated }`. Batch `ERROR` lines (or checker `RUN … result=error` lines) are only for the progress line.

G3b then covers the gaps: a `dd03l-*` read failed or truncated → the tables of that statement; a `DD04L` / `DD01L` / `DD40L` / `DD26S` read failed → the DTEL / DOMA / TTYP / VIEW members of that statement. A failed `DD08L` / `DD05S` / `DD35L` / `DD30L` / `DD31S` read only loses cardinality or search help detail — no G3b for it. No result file was written (MCP server older than 4.8.19 ignores `output`; a fallback checker reports `result=inline`) → G3b for the whole scope; same when every read failed with the same error — print `↳ G3a DD reads unavailable: <error>`. On ECC an `is not allowed` error means the system's `ZMCP_ADT_DISPATCH` predates the DD allow list (reinstall via `/sc4sap:setup`).

### G3b — Per-object reads (`sc4sap:sap-checker` × n, `MODE: scout`)

DDIC metadata only (`GetTable` / `GetStructure` / `GetDataElement` / `GetDomain` / `GetTypeInfo`) — never `GetSqlQuery` / `GetTableContents`. Scope = the members G3a did not cover, 20 per checker, at most 8 checkers per message. It can share a message with G1.

```
MODE: scout
Objects (your whole scope): <NAME:TABL, NAME:STRU, NAME:DTEL, NAME:DOMA, NAME:TTYP, …>
For each object, one read; lines only for customer targets (name starts with Z or Y, or a /namespace/):
- TABL / STRU: GetTable (TABL) or GetStructure (STRU). Per field with a customer rollname or domname:
  key="types" value="<FIELDNAME>=<ROLLNAME>/<DOMNAME>" (no domname → "<FIELDNAME>=<ROLLNAME>").
  Per customer check table (field checktable, or DDL "with foreign key <TAB>"): key="check" value="<FIELDNAME>=<TAB>".
  Per included structure (.INCLUDE / .APPEND row precfield, or DDL "include <STRU>"): key="include" value="<STRU>".
  Per field search help (field shlpname, or DDL "with value help <SHLP>"): key="shlp" value="<FIELDNAME>=<SHLP>".
- DTEL: GetDataElement → key="domain" value="<DOMNAME or ->"; search help set → key="shlp" value="<SHLP>".
- DOMA: GetDomain → value table set → key="valtab" value="<TAB>".
- TTYP: S/4 only — GetTypeInfo → row type → key="rowtype" value="<ROWTYPE>". On ECC no line.
A field the answer does not have (older ECC bridge) gives no line — never guess.
```

Main writes every `CHECKER … END` block unchanged to `<DIR>/ddic-facts.md` (malformed block → repair once per `../../common/structured-return-repair.md`). A `BLOCKED` batch is not retried. Its objects then have no DDIC edges, and their DTEL / DOMA show `no-evidence`.

`build-package-graph` (G5) merges `ddic-reads.json`, `ddic.json` and `ddic-facts.md`. Its summary line names G3a reads that failed or were truncated (`ddicReads`).

## G4 — Usage (main thread, ECC only)

`<SAPV>` = `ECC` and the tools exist:

```bash
node "<PLUGIN_ROOT>/scripts/graph/graph-step.mjs" --dir "<DIR>" --system <SAP system id> --step usage-local
```

It reads `GetTcodeUsage` (every TRAN member) and `GetJobUsage` (every PROG member), 12 months, on the **connected** system and writes `<DIR>/usage.json` = `{ "system", "measuredAt", "tcodes", "jobs" }`; a side with a failed part is left out. TCodes of another system (G4u) → `--step jobs-local` instead, for the jobs only. S/4 or neither tool available → no `usage.json`. The graph is still built, and finalize skips the usage section.

### G4u — Usage from another system (QA / PRD)

A DEV profile (`config.json → tier` = `DEV`) measures developer tests, not business use. The destination is site-specific: every installation names its own — never assume one. Read `SAP_USAGE_RFCDEST` from the profile `sap.env`.

- **Set** → `graph-step.mjs --dir "<DIR>" --step usage-names` writes the TCodes as `usage-names-<k>.txt` (320 each). Per file: Read it, call `GetTcodeUsage` **directly** with these `tcodes`, `months: 12` and `destination: "<SAP_USAGE_RFCDEST>"` (always named), and Write only the answer's `used` names to `<DIR>/used-<k>.txt` (empty file when none). The batch runner refuses these calls on purpose: production may be behind the destination and the user is asked. Then `import-usage.mjs --dir "<DIR>" --rfc <DESTINATION> --system <the answer's system> --coverage <the answer's coverage, the lowest one>` (in `<PLUGIN_ROOT>/scripts/graph/`). `GetJobUsage` stays on the connected system — say so in the progress line. A call error (`RFC destination … failed`, missing authorization) → print it and fall through to the question below.
- **Not set** on a DEV profile → ask once (any SAP version — the file path works on S/4 too): `Read QA / PRD over RFC (Recommended)` / `Submit QA / PRD used TCodes (file)` / `Use <SAP system id> statistics` / `Skip usage`.
  - RFC → ask for the SM59 destination name (on the connected system, pointing to QA / PRD); prerequisites: the destination's user needs `S_RFC` for function groups `SWNC_COLLECTOR` + `SRFC` and workload read authorization (`S_TOOLS_EX`). Call once; success → offer to save it as `SAP_USAGE_RFCDEST` via `/sc4sap:sap-option` (one line, no auto-write).
  - File → the export recipe below.

Submitted file: print the export recipe, then take a file path or a pasted list:

```
QA/PRD → ST03N → Expert mode → Workload: Total → Month (pick the months) → Transaction Profile → Standard
→ Transaction tab → List → Export → Spreadsheet (.xlsx) or Local file (unconverted .txt).
Or paste TCode names here (any separator). Jobs (optional): SM37 list of program names, same way.
Window: how many months does the export cover?
```

A pasted list → write it to `<DIR>/usage-input-tcodes.txt` (Write tool) first. Then (main thread, one Bash call per kind):

```bash
node "<PLUGIN_ROOT>/scripts/graph/import-usage.mjs" --dir "<DIR>" --file "<file>" --system <QA SID> --months <n> [--kind jobs]
```

It keeps only package members, sets every member absent from the file to `false`, records `source` (system, file, date), and prints `{ kind, members, used, notInPackage }`. Exit 2 = no package member in the file → show the message, ask once for another file, else continue without usage. `notInPackage` > 0 is normal (other packages' TCodes) — print the count only. Submitted TCodes + live `GetJobUsage` may be combined; the usage result names each source in its caveats. Resume: an imported side (`source.kind` = `user-file`) is reused like a measured one (≤ 7 days).

## G5 — Build (main thread, one Bash call)

```bash
node "<PLUGIN_ROOT>/scripts/graph/build-package-graph.mjs" --dir "<DIR>" --src "<SRC>" --system <SAP system id> --sap-version <SAPV>
```

It prints one JSON line `{ graph, nodes, edges, unresolved, sourcesMissing, usage?, fields? }` and writes `<DIR>/graph.json` (+ `usage-result.json`, `usage.md` when `usage.json` exists; `fields.json` — field-level CRUD for the relation map's Fields tab — when G3a read DD03L). Exit code ≠ 0 → print the stderr line and continue to Step D without a graph (finalize falls back to the scout facts). Do not read the JSON files into the main context. Finalize reads them.

Progress line after G5: `↳ G graph <nodes> nodes · <edges> edges · used <direct>+<indirect> · unused <unused>` (+ ` · fields <refs> refs` when `fields` is present).

## G6 — Customer appends of standard tables (G3a callers only, after G5)

The Fields tab also lists the customer fields appended to the standard tables the package reads or writes (VBAK-ZZ…, CI_ includes). Two small DD03L rounds, read as in G3a (batch, or the checkers as its fallback); skip G6 when G1 parsed no source (no `reads` / `writes` in the graph) or `GetSqlQuery` is not allowed.

```bash
node "<PLUGIN_ROOT>/scripts/graph/ddic-queries.mjs" --dir "<DIR>" --sap-version <SAPV> --only appends --out "<DIR>/ddic-append-plan.json"
node "<PLUGIN_ROOT>/scripts/graph/fetch-plan.mjs" --ddic "<DIR>/ddic-append-plan.json" --out "<DIR>/fetch-append.json"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<DIR>/fetch-append.json"
node "<PLUGIN_ROOT>/scripts/graph/collect-ddic-reads.mjs" --dir "<DIR>" --sql-dir "<SQLDIR>" --plan ddic-append-plan.json --out ddic-appends.json
node "<PLUGIN_ROOT>/scripts/graph/ddic-queries.mjs" --dir "<DIR>" --sap-version <SAPV> --only append-fields --out "<DIR>/ddic-append-fields-plan.json"
node "<PLUGIN_ROOT>/scripts/graph/fetch-plan.mjs" --ddic "<DIR>/ddic-append-fields-plan.json" --out "<DIR>/fetch-append-fields.json"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<DIR>/fetch-append-fields.json"
node "<PLUGIN_ROOT>/scripts/graph/collect-ddic-reads.mjs" --dir "<DIR>" --sql-dir "<SQLDIR>" --plan ddic-append-fields-plan.json --out ddic-append-fields.json
```

`statements` = 0 in either round → stop G6 there (no standard table read, or no customer append). Then rerun G5 — it merges both files into `fields.json`. A failed round only loses the append fields; never fall back to G3b for it. Resume: both files ≤ 7 days old are reused.

## What finalize does with it

Spec: [`../../agents/sap-stocker.md`](../../agents/sap-stocker.md) § Dispatch_Modes → `MODE: finalize`. In short:

- `ref_count` per member = incoming edges in `graph.json` from other members, excluding `include` (`graph-query.mjs <graph.json> stats` → `degree[].in`). This replaces `n/a (ECC …)`.
- `inventory.json → objects[].usage` = `direct` / `indirect` / `unused` / `no-evidence` from `usage-result.json`. `inventory.json → usage` = `{ window, counts, caveats }`.
- `index.md` gets a **Usage** section: counts, the window caveats verbatim, and direct + unused lists. `no-evidence` is never called unused.

Resume: `tcodes.json` / `ddic-reads.json` + `ddic-facts.md` / `usage.json` in `<DIR>` that are ≤ 7 days old **and newer than `walk.json`** are reused (skip G2 / G3 / G4). G5 always reruns — it takes seconds.
