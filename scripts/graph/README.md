# CBO reference graph (P1)

Turns ABAP source already saved on disk into `graph.json`: objects as nodes, typed edges with the source line that proves each one. Deterministic Node script — no LLM, no SAP call, so it gives the same answer on ECC (where `GetWhereUsed` returns 404) and on S/4.

| File | Role |
|---|---|
| `abap-lexer.mjs` | statements, not a parser: drops `*` / `"` comments, lifts literals (`'…'`, `` `…` ``, `|…|`) into placeholders, joins lines up to the period, splits `A: b, c.` chains, keeps each statement's unit-relative start line |
| `extract-edges.mjs` | units → nodes + edges + unresolved + coverage |
| `ddic-edges.mjs` | repository facts as edges: TCodes (GetTransaction / TSTC·TSTCP → TRAN launches PROG or SM30 view), DDIC relations from DD* rows (Step G3a `ddic-reads.json`) or Step G3b checker FACT lines — typing, check tables, search helps, value tables, row types, view bases (customer objects only) |
| `ddic-queries.mjs` | Step G3a plan: the single-table `GetSqlQuery` statements on DD01L / DD03L / DD04L / DD05S / DD08L / DD26S / DD30L / DD31S / DD35L / DD40L for a package's members (`--dir`, chunked `IN` lists — ECC 50 / S4 200 names via `--sap-version`, row_number 5000 = ECC `TABLE_READ` cap; `--out` writes the plan + checker slices) |
| `collect-ddic-reads.mjs` | Step G3a collector: matches the `sap-checker` `dd-read` result files (MCP output `sql/`) to the plan by exact SQL text → `ddic-reads.json` |
| `build-package-graph.mjs` | one call for the stocker flow's Step G: member PROG / FUGR folders from the MCP output dir + tcodes / DDIC / usage files in the inventory dir → `graph.json`, `usage-result.json`, `usage.md` |
| `graph-step.mjs` | Step G of one package in one call: plan → batch read → collect → build for sources, includes, TCodes, DDIC and customer appends; `--step … \| usage-local \| jobs-local \| usage-names`, `--resume`, `--parallel` |
| `build-walk.mjs` | the member list `walk.json` of a package from SAP's own listing (`fetch-plan.mjs --package` + `sap-batch.mjs`), one rule set for every package; `--tcodes` merges the TCode reads into `tcodes.json` |
| `cbo-run.mjs` | runs of `/sc4sap:stock-cbo` over several packages: read plans for the package list, module per package, fresh inventories, run state (`cbo/_run/`), overview `cbo/index.md` |
| `graph-query.mjs` | callers / reach / impact / flow / components / stats / usage over a graph.json |
| `extract-fields.mjs` | field-level CRUD → `fields.json` (below); `query <fields.json> <T-F \| S-F \| T> [--md]` |
| `import-usage.mjs` | usage of another system — submitted by the user (ST03N / SM37 export as .xlsx or text, or a pasted list) or read there by direct calls (`--rfc`) — or of the connected one (`--measured`) → the `tcodes` / `jobs` side of `usage.json`, members only, with `source` |

## graph.json

```json
{ "package": "ZSD_MAIN", "module": "SD", "system": "DEV", "sapVersion": "ECC",
  "builtAt": "…", "extractor": "extract-edges@1",
  "nodes": [{ "id": "PROG:ZX", "type": "PROG", "name": "ZX", "scope": "member", "lines": 812, "srcHash": "…", "units": ["ZX", "ZXTOP"] }],
  "edges": [{ "from": "PROG:ZX", "to": "FUNC:BAPI_X", "kind": "calls", "bapi": true, "count": 2,
              "evidence": [{ "unit": "ZXF01", "line": 120, "text": "CALL FUNCTION 'BAPI_X' …" }] }],
  "unresolved": [{ "from": "PROG:ZX", "kind": "dynamic", "via": "calls", "token": "LV_FM", "count": 1, "evidence": [] }],
  "coverage": { "members": 214, "parsed": 61, "units": 300, "statements": 41000, "skipped": ["PROG:ZY"], "whereUsed": "unavailable (ECC 404)" } }
```

- **id** = `TYPE:NAME`. Types: PROG INCL FUGR FUNC CLAS INTF TABL VIEW STRU DTEL DOMA TTYP SHLP TRAN DYN.
- **scope**: `member` (in the walk.json member list; parsed units inherit their owner's scope unless the list names includes), `custom` (Z*/Y*/customer namespace), `standard`, `dynamic` (DYN placeholders). Only parsed members have outgoing edges; the rest are leaves.
- **FUNC inside a FUGR**: statements between `FUNCTION` and `ENDFUNCTION` belong to `FUNC:<name>` (`parent` = the FUGR); FORMs and TOP code belong to the FUGR. `reach` follows a FUNC's parent edges and adds the parent node.
- **DDIC node type** is inferred: name in SQL → TABL; `x-comp`, `TABLE OF x`, `INCLUDE STRUCTURE/TYPE x`, `TABLES x` → STRU; plain `TYPE x` → DTEL with `guess: true`. A type given in the member list wins. P2 enrich corrects TABL/VIEW/DDLS and STRU/TTYP/DTEL.
- **Edges** merge per `(from, kind, to)`: `count` = all hits, `evidence` ≤ 5. `confidence: "low"` marks guesses (see below); absent = high. `srcHash` (sha1/16) per unit and owner allows incremental rebuilds.

## fields.json (field-level CRUD)

`build-package-graph.mjs` writes it next to `graph.json` when DD03L rows exist. SQL statements only — a field "changes" when a database statement writes it; work-area assignments are not traced.

```json
{ "extractor": "extract-fields@1",
  "tables": { "ZSDT0431": { "type": "TABL", "scope": "member", "fields": [{ "name": "STATUS", "pos": 3, "key": false, "rollname": "ZSDE_ST", "struct": "ZSDS_EXT" }] },
              "VBAK": { "type": "TABL", "scope": "append", "fields": [{ "name": "ZZPRIO", "pos": 1, "struct": "ZAVBAK" }] } },
  "structures": { "ZAVBAK": { "fields": ["ZZPRIO"], "tables": ["VBAK"] } },
  "refs": [{ "t": "ZSDT0431", "f": "STATUS", "op": "U", "from": "PROG:ZSDR0431", "count": 2, "evidence": [{ "unit": "ZSDR0431F01", "line": 88, "text": "UPDATE …" }] }],
  "coverage": { "units": 0, "statements": 0, "sql": 0, "dynamic": 0, "tables": 0, "structures": 0, "refs": 0 } }
```

- **op**: `C` INSERT · `R` SELECT list · `F` WHERE / JOIN ON / GROUP BY / HAVING / ORDER BY · `U` UPDATE SET (that field) or UPDATE … FROM (row) · `D` DELETE · MODIFY = `C` + `U`. Field `*` = the whole row (SELECT *, writes from a work area) and counts for every field.
- **tables**: member TABL / VIEW with all fields; a standard table only with the fields of its customer `.APPEND` / `.INCLUDE` structures (Z*, Y*, namespace, CI_*), `scope: "append"`. Standard fields are never listed.
- **structures**: a customer structure included or appended into a table inherits the CRUD of the fields it contributes.
- **Appends of standard tables** need two DD03L rounds after the graph exists: `ddic-queries.mjs --only appends` (→ `ddic-appends.json`), then `--only append-fields` (→ `ddic-append-fields.json`), each collected with `collect-ddic-reads.mjs --plan … --out …`.
- **Not caught**: dynamic `FROM (lv)` (counted in `coverage.dynamic`), `EXEC SQL`, SQL in macros, an unqualified column that two joined tables share (kept on both with `confidence: "low"`), a host variable spelled like a field without `@` in a WHERE (counted as a condition read).

## Edge kinds and their regex limits

| kind | from statement | notes / limits |
|---|---|---|
| include | `INCLUDE x [IF FOUND]` | from the unit holding it; `INCLUDE <icon>` and commented lines ignored |
| calls | `CALL FUNCTION 'X'` · `PERFORM f IN PROGRAM p` · `PERFORM f(p)` | `bapi`, `destination[]`, `update`, `async`, `background`, `form[]`; local PERFORM → no edge |
| submits | `SUBMIT p` · `SUBMIT (c)` | `andReturn`, `viaSelectionScreen`, `job` |
| starts | `CALL TRANSACTION 'T'` · `LEAVE TO TRANSACTION 'T'` | `skipFirstScreen`, `bdc` (USING) |
| launches | `--tcodes` file (TSTC / GetTransaction) | TRAN → PROG; parameter TCode → VIEW (`VIEWNAME`) or TRAN, with `via` (e.g. SM30), evidence unit `TSTCP` |
| reads | every `FROM` / `JOIN` after `SELECT` (also subqueries, `OPEN CURSOR`, `WITH`) · `IMPORT … FROM DATABASE x(…)` | `FROM @itab` skipped; `FROM (lv)` → dynamic |
| writes | `INSERT x FROM` · `INSERT INTO x VALUES` · `UPDATE x` · `MODIFY x FROM` · `DELETE FROM x` · `DELETE x FROM` · `EXPORT … TO DATABASE` | `ops[]`. Internal tables excluded by: `TABLE` keyword, `INDEX` / `TRANSPORTING` / `WHERE` without FROM, declared data objects (DATA, inline `DATA(x)`, signatures), `->` / `-` / `<fs>`, and LT_/GT_/MT_-style prefixes. A target neither declared nor seen in SQL / TABLES → `confidence: "low"` |
| uses | `TYPE REF TO c` · `NEW c( )` · `c=>` · `CREATE OBJECT … TYPE c` · `INHERITING FROM` · `INTERFACES` · `CATCH cx` · `RAISING cx` | local classes and self skipped; `REF TO` a non-class-looking name → low; `NEW x( )` only for class-looking names |
| types | `TYPE` / `LIKE` / `TABLE OF` / `RANGE OF` / `INCLUDE STRUCTURE` / `TABLES` / `SELECT-OPTIONS … FOR` in declarations only | local TYPES, built-ins, `ABAP_*`, SY/SYST skipped; `LIKE x` only for TABLES names or `x-comp` |
| types (DDIC) | DD03L / DD04L rows (`ddic-reads.json`, `ddic.json`) or `ddic-facts.md` (Step G3b) | TABL/STRU → DTEL, TABL/STRU → STRU (`.INCLUDE` / `.APPEND` PRECFIELD), DTEL → DOMA; customer names only; evidence unit `DD03L` / `DD04L` |
| checks | DD03L CHECKTABLE + DD08L (`card` = CARDLEFT:CARD, `frkart`) + DD05S (field map in the evidence text) | TABL → check table; `*` (generic) and standard check tables skipped |
| searchHelp | DD04L SHLPNAME (DTEL → SHLP), DD35L (TABL field → SHLP) | |
| valueTable | DD01L ENTITYTAB | DOMA → TABL |
| rowType | DD40L ROWTYPE / ROWKIND | TTYP → STRU / TABL (ROWKIND S) or DTEL (E); counts for usage |
| basedOn | DD26S | VIEW → base TABL (database / projection / maintenance views; CDS not covered); counts for usage |
| selects / contains | DD30L SELMETHOD / DD31S SUBSHLP | SHLP → selection TABL / VIEW; collective SHLP → included SHLP |
| dynamic | `CALL FUNCTION lv` · `SUBMIT (lv)` · `CALL TRANSACTION lv` · `FROM (lv)` · `INSERT/UPDATE/MODIFY/DELETE (lv)` · `PERFORM … IN PROGRAM (lv)` · `CREATE OBJECT … TYPE (lv)` | → `DYN:<VIA>:<TOKEN>` node + `unresolved[]`. A token that is a `CONSTANTS … VALUE 'X'` of the same object resolves to X with `confidence: "low"`, `constant: <name>` |

Not caught (by design or regex limit): calls inside macros (`DEFINE`), SQL assembled in strings / `EXEC SQL`, `CALL METHOD (lv)`, `CALL CUSTOMER-FUNCTION`, BAdI / enhancement calls, workflow / RFC metadata, CDS sources, string templates spanning lines, `NEW x( )` for data types, type-pool types (typed as DTEL guesses). Incoming edges from other packages are invisible to source parsing — `coverage.whereUsed` states it.

## CLI

```bash
# from GetProgFullCode output:"file" folders (<prog>.prog/, <grp>.fugr/, loose <x>.clas.abap …)
node scripts/graph/extract-edges.mjs --prog-dir <dir> [--prog-dir <dir2>] --out graph.json \
     --members walk.json --tcodes tcodes.json --system DEV --sap-version ECC
# from an explicit list: [{ "file": "…", "unit": "ZXF01", "object": "PROG:ZX" }] (paths relative to units.json)
node scripts/graph/extract-edges.mjs --units units.json --members "ZX:PROG,ZTAB:TABL" --out graph.json

node scripts/graph/import-usage.mjs --dir <inventory dir> --file st03n-qas.xlsx --system QAS --months 3
node scripts/graph/build-package-graph.mjs --dir <inventory dir> --src <MCP output src> --system DEV --sap-version ECC
node scripts/graph/graph-query.mjs graph.json callers ZSD_LOG --kinds writes
node scripts/graph/graph-query.mjs graph.json reach TRAN:ZSD01 --kinds launches,calls,submits --depth 3
node scripts/graph/graph-query.mjs graph.json impact FUNC:Z_SD_POST
node scripts/graph/graph-query.mjs graph.json flow ZSD_LOG --md
node scripts/graph/graph-query.mjs graph.json components [--entries PROG:ZA,PROG:ZB] --md
node scripts/graph/graph-query.mjs graph.json stats --md
node scripts/graph/graph-query.mjs graph.json usage usage.json --md
```

`--members` takes walk.json (`objects[{name,type}]`, also supplies `package` / `module`), a JSON list, or `NAME:TYPE,…`. Every listed member becomes a node (`unreferenced: true` when no parsed source mentions it). A TCode or parameter ID sharing its name with a program / view does not hide the object. Ids may be bare names (a member wins). JSON on stdout by default; `--md` gives a short table.

- **flow** — writers (with `ops`, confidence) and readers of a table, each with the PROG / TRAN nodes that reach it through launches / include / calls / submits / starts; `sequence` = writer → reader pairs.
- **components** — entry points = TRAN nodes with `launches`, else `--entries`, else root member programs. Two entries join when one reaches the other or one writes a table the other reads / writes. Each component lists entries, members touched, written tables and `sharedTables` (writers → readers); `unreached` = source members no entry reaches.
- **usage** — used-object list from `usage.json` = `{ "tcodes": <GetTcodeUsage result>, "jobs": <GetJobUsage result> }`. `direct` = TCode used in the window (and the program it launches) or program run as a job step; `indirect` = reached from a direct object through launches / include / calls / submits / starts / uses / reads / writes / types, with the shortest path in `via`; `unused` = measured false and not reached; `no-evidence` = neither (FMs, classes, DDIC). TRAN without a program mapping carries `unmapped`. `caveats` states the measured window (ST03N months kept, oldest kept job). Dynamic calls (`CALL TRANSACTION sy-ucomm` menus) are not followed, so opening a menu does not mark every target used.
- **stats** — edges by kind, nodes by scope:type, member in/out degree (`inByKind`), isolated members, unresolved and low-confidence counts, coverage.

## How P2 / P3 consume it

- **P2 — stocker.** Walk = `build-walk.mjs` (`walk.json`, no model). Fetch: Haiku checkers save every source member with `GetProgFullCode output:"file"` and return paths only. Extract: this script writes `graph.json` next to `inventory.json` (profile-resolved `cbo/<MODULE>/<PACKAGE>/`). Enrich: TCodes → `--tcodes`, DDIC type fixes for `guess` nodes, S/4 only: `GetWhereUsed` for incoming external edges. Finalize: `ref_count` = `stats.degree[].in` (per kind), flagship boost = `reach` from key programs, role hints from read/write patterns (log table = written only, config = read only). Incremental: re-extract only owners whose `srcHash` changed.
- **P3 — process mapping (now `module-to-process`).** Entry points = `launches`; process candidates = `components`; step order = `flow` per shared written table (writer → reader = document hand-off, e.g. order → delivery → billing); the analyst receives the component sub-graph plus evidence lines and only names and narrates the process.
- **Later (P4)** — analyze-code §14 = `impact`; create-program reuse = `callers <table> --kinds writes`; compare-programs = reads / writes / calls set differences.

Tests: `tests/validation/graph.test.ts` (synthetic fixtures in `tests/fixtures/graph/`, invented ZGT names; a golden test reads a real program from the local work folder only when it exists and never copies it).
