# Changelog

All notable changes to **SuperClaude for SAP (sc4sap)** will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows [SemVer](https://semver.org/spec/v2.0.0.html).

## [1.3.14] — 2026-12-31

### Fixed

- **Evidence guard refused a search over several result files:** `Select-String -Path 'a','b' -Pattern …` on files under `.sc4sap/work` passes now. A PowerShell list is followed when every item is in quotes, and each item is checked on its own; the sc4sap home or a folder above it, a protected file or a `..` path in the list is refused. `-Pattern`, `-Raw` and a few other read parameters no longer count as recursive in a command of read cmdlets. `-1R`, `-rec:$true`, `--recursive` and `ls -recurse` do now. The refusal names what matched.

- **CBO badge on standard steps of a manual:** `program-to-manual` decides the badge per step from its T-Code; a step can set `cbo` itself. `manual.cbo` still decides for the manual's own T-Code.

- **Manual output path in `CLAUDE.md`:** `.sc4sap/work/<PROFILE>/manuals/`, or `.sc4sap/manuals/` when no profile is active.

- **CBO run on Linux:** an inventory written within milliseconds of the start of its package could count as older than the run (`cbo-run.mjs mark --status done` refused it).

## [1.3.13] — 2026-12-29

### Changed

- **Generated proxy objects are not ranked:** `stock-cbo` leaves the structures, table types, classes and data elements SAP generated for ABAP proxies out of the frequently used objects. `build-walk.mjs` marks them by their SAP text (`"generated": "proxy"`); lists made before are built again.

## [1.3.12] — 2026-12-28

### Added

- **Step G in one call:** `scripts/graph/graph-step.mjs` runs the source, include, TCode, DDIC, build and customer-append steps of a package, three readers at a time, with `--resume`. The skill no longer needs loops or shell functions, which the evidence guard refuses; the commands of the customer-append step were missing.
- **`scripts/lib/json-peek.mjs`:** keys, counts per type and first entries of a large inventory file, for `.sc4sap/…/cbo` files only.
- **Usage in parts by script:** `graph-step.mjs --step usage-local | jobs-local | usage-names`, `import-usage.mjs --rfc | --measured`. A missing part is an error, its members never look unused.

### Changed

- **Reads of another system are asked:** calls that name an SM59 destination, and `GetTcodeUsage` without one (it may go to the destination of the profile), are no longer auto-approved by the permission hook and are refused by `sap-batch.mjs`. `"destination": "LOCAL"` keeps `GetTcodeUsage` on the connected system.

### Fixed

- **Include members typed `INCL`:** a member list with `INCL` instead of `PROG/I` lost its user-exit includes (not fetched, not in the graph, no short texts).
- **Usage caveat:** usage read over RFC was called "user-submitted list".
- **Usage import:** a TCode with a character such as `-` in its name always counted as not used.

## [1.3.11] — 2026-12-28

### Added

- **Common packages in the CBO inventory:** a package every module uses is stocked once under the module `COMMON` (`common/common-packages.md`). `create-program`, `create-object`, `program-to-spec` and `program-to-manual` read it besides the inventory of their own module, and prefer a fitting common object. Its objects are ranked by their users in the other stocked packages (`cbo-common.mjs usage`); a run over several packages takes `COMMON` last.

## [1.3.10] — 2026-12-28

### Changed

- **stock-cbo package list by script:** SAP's own listing goes to a file and `build-walk.mjs` makes `walk.json` from it, with one rule set for every package (all object types, includes as `PROG/I`, subpackages named and left out unless asked). No agent collects or retypes the list. TCode mapping (`tcodes.json`) is built the same way. A `walk.json` of an earlier version is rebuilt, not reused.
- **Evidence guard, result folders:** plain commands on a project's own `.sc4sap/work`, `program` and `cbo` folders (read, search, copy without `-r`, plugin scripts) are no longer taken for reads of the sc4sap home. Profiles, keys and evidence files stay refused.
- **A refusal is not worked around:** every refusal of the guard and the session rules say to use the named way or to stop and tell the user.

### Fixed

- **Evidence guard, failing check:** a command with a character class such as `[\x{AC00}-\x{D7AF}]` made the check crash, which let the call pass. The pattern is handled, and a check that fails now refuses the call.
- **Evidence guard, quoted SQL:** an escaped quote (`'\''`) in a `--args` text with `LIKE 'Z%…%'` was read as the root folder and refused.
- Every command written in the skill, agent and rule documents is now tested against the guard.

## [1.3.9] — 2026-12-28

### Added

- **stock-cbo over several packages:** a list, a prefix (`ZSD*`), all packages of one or more modules (`Module: SD, MM` without a package) or `ALL`. Customer packages only, local ones left out. The module of each package comes from its existing inventory folder or its application component; the undecided ones are asked in one table. One gate before the walk, inventories of at most 7 days are reused, a failed package does not stop the run, a stopped run resumes, and `cbo/index.md` gives the overview. New script `scripts/graph/cbo-run.mjs` (no SAP calls). A single package works as before.
- **Namespace packages in the CBO inventory:** `/ABC/X` is stored in the folder `ABC~X` (was nested folders); stock-cbo and the relation map use the same rule, older nested folders are still read. On a command line such names are written `ABC~X` (also `ABC~%`, `ZP=ABC~X`), because Git Bash turns a leading `/` into a Windows path; a rewritten path is refused with the right form.

## [1.3.8] — 2026-12-24

### Changed

- Object names and request numbers in samples, comments and test fixtures are neutral placeholders. No change in behaviour.

## [1.3.7] — 2026-12-24

### Changed

- MCP pin → abap-mcp-adt-powerup `c2cfa00` (was `32fdca9`, 4.19.0). `SAP_SYSTEM_TYPE` now defaults to `onprem` in the MCP server too; sc4sap profiles already store it.

### Fixed

- **Updates that failed with "is not locked (invalid lock handle)":** the MCP server keeps the ADT session from lock to unlock.
- **`UpdateTable` / `UpdateStructure`:** the new DDL is checked before it is saved, so the real error is shown instead of `SBD_MESSAGES/007`. A cancelled activation is an error now, not `activated: true`.
- **`CreateFunctionGroup`:** a group that was not created is no longer reported as created.

## [1.3.6] — 2026-12-23

### Added

- **Table reads that fail are stopped before SAP is called (`sap-read-check` hook):** the refusal names the call to make instead. Covered: `GetTableContents` with a condition; on BASIS < 7.50 a `GetSqlQuery` with JOIN, UNION, GROUP BY, aggregates, a sub-query, CLIENT SPECIFIED or a field list without commas; `GetRemoteTableContents` without `fields`, or of a table whose fields were not looked up in that system yet (refused once, then it goes on). Masked test-run reads and systems of unknown release are left alone. The rules are also in `common/data-extraction-policy.md`.

### Fixed

- **Message texts on BASIS < 7.50 (program-to-spec, program-to-manual):** T100 is read there too; the source text is used only when the read is refused.

## [1.3.5] — 2026-12-22

### Added

- **Test variants (`CreateProgramVariant`, dispatcher action `VARIANT_CREATE`):** saves a selection screen variant of a customer report in the logon client, so the user starts a test in SE38 with the values filled in — no throw-away program is needed for it. The report is not run; SAP reports, production clients, unknown fields and existing variants are refused (`overwrite` replaces only a variant of the same SAP user). Needs the current `abap/zmcp_adt_dispatch*.abap` on the system. Allowed on DEV and QA profiles, blocked on PRD.
- **HR data switch (`MCP_HR_DATA` in the profile, `block` | `allow`, default `block`):** one setting decides on every layer — table hook, MCP server, dispatcher. **Changed behaviour:** the dispatcher sources now refuse HR data on `TABLE_READ`, `REMOTE_READ`, `REMOTE_COUNT` and `REMOTE_JOBLOG` (SAP HR tables, customer tables with employee numbers, views over them, and tables the connected system does not know), and HR tables stay closed with the blocklist `off` too. Set it in `/sc4sap:sap-option`; upload the current `abap/zmcp_adt_dispatch*.abap` for the SAP side.
- **Job log of another system (`GetRemoteJobLog`, dispatcher action `REMOTE_JOBLOG`):** the log lines of one background job over an SM59 destination, read-only, through `/SDF/CCM_AGS_CC_GET_JOBLOG` (add-on ST-PI there). Exact job name and count, 500 lines by default, at most 5000. The user IDs of the job steps are replaced by `***`, and a job with an HR program — or one whose steps cannot be checked — is refused. Each call asks, like `GetRemoteTableContents`. Needs the next MCP server release. Upload the current `abap/zmcp_adt_dispatch*.abap` to use it.

- **One window for SAP ID and password:** `password-prompt.mjs` gains `promptCredentials` (the masked password window first asks the SAP user, checked against the user-name rule, then the password). `sap-profile-cli add` takes `usernamePrompt` and returns the `username` it got; `set-password <alias> --ask-user` changes user and password together. The password still goes only from the window to the OS store.

### Changed

- MCP pin → abap-mcp-adt-powerup 4.19.0 (`32fdca9`). It also activates DDIC objects by name on ECC.

### Fixed

- **`REMOTE_READ` on systems with the newer `RFC_READ_TABLE`:** `skip_rows` pages again (`GET_SORTED`; a multiple of `max_rows`), "no database table" also names a wrong field as the cause, and a refusal the function does not raise is reported instead of answering 0 rows.
- **role-matrix reads roles from SAP again:** the evidence guard took the role-name wildcard of `build-role-doc.mjs sync --patterns "Z*"` for a file wildcard and refused the command. In that one command the wildcard of the quoted pattern no longer counts; every other check of the guard still runs on it.

## [1.3.4] — 2026-12-15

### Added

- **Team rules:** Markdown files in the project's `.sc4sap/rules/` are added to the context at session start and after a compact, in file-name order, capped at 12,000 characters.
- **Working rules** in the session-start reminder: stop and re-plan when a tool result breaks a step's premise (no SAP write on a broken premise); one self-check before an SAP write outside a skill, at most 2 rounds; no extra self-check or reviewer inside skills with their own QA (create-program, create-object, program-test, analyze-code, config-to-document, smartform-from-pdf).

## [1.3.3] — 2026-12-14

### Fixed

- program-test masked reads hid plain yes / no flags (CHAR 1, domain fixed values `X` and blank) whose data element was not on the clear list, so a DEV read (blank) and a production read (`X`) looked different. With MCP 4.18.0 such a field stays clear on ECC, unless it has a personal shape; `SEX`, `GENDER`, `DISAB`, `HANDIC`, `RELIG` and `KONFE` are personal shapes now. The answer names why each column was masked (`masking.reasons`). After `close` a read needs no `mask`.

### Changed

- MCP pin → abap-mcp-adt-powerup 4.18.0 (`ed64f80`).

## [1.3.2] — 2026-12-14

### Fixed

- SPRO extraction read business and master data tables named in the catalogs (e.g. invoice headers, condition records, info records). Only customizing tables (DD02L delivery class C / G / E / S / W, plus a short list of definition tables) are read now; the rest are listed under `skipped`.
- MM catalog: added the purchasing release strategy tables (`T16FG`, `T16FC`, `T16FB`, `T16FS`, `T16FV` and texts). House bank accounts are no longer listed (refused by the blocklist).
- A table cut at the row cap is marked `truncated`, and `spro-query.mjs` says so. Language-dependent tables are read in English and the system language only.
- `ask-consultant`: says when the system has no SPRO cache and how to create it.
- `spro-query.mjs`: after one module was extracted again, the older merged cache no longer hides it (the later snapshot is read).

## [1.3.1] — 2026-12-11

### Fixed

- `program-test`: a run left open could not be ended from the refusal alone. Every gate refusal now names the run, its start date and the close command; `pt.mjs close` works without `--run`, also for runs under `--base`; the skill closes the run on every stop. The gate still never expires by itself.
- `program-test`: reads of tables outside the data plan are no longer recorded in the run once the masking proof exists (they stay gated).

## [1.3.0] — 2026-12-11

Experimental OData source backend for systems where ADT is banned. Needs MCP **4.17.0** at `2fb1c9b` (pin below).

### Added

- **OData source backend, experimental** (`SAP_SOURCE_BACKEND=odata`, `common/source-backend-rule.md`): SAP-side function modules, a dispatcher branch, the install guide and the profile setting, for systems where ADT is banned. ADT stays the default. Verified and untested write paths are listed in the rule file.
- MCP pin `cc186ab` → `2fb1c9b` (4.17.0): the `SAP_SOURCE_BACKEND` setting.

### Changed

- **Transport rule: target system.** A request for an object of a transportable package must pass `target_system`; without it the request can be local and the save fails with "Operation terminated" (`common/transport-client-rule.md`).

### Fixed

- **Evidence guard:** a folder whose name only starts with the sc4sap home name is no longer treated as the home, so SAP calls from such a workspace are not blocked.

## [1.2.0] — 2026-12-09

Transport requests changed through MCP on systems whose ADT cannot. Needs MCP **4.16.0** at `cc186ab` (pin below).

### Added
- **`UpdateTransport`** (MCP) and the **`CreateTransport` fallback**: on BASIS < 7.50 the ADT endpoint cannot create or change a request, so both tools go through the dispatcher action `CTS_MANAGE` → FM `ZMCP_CTS_MANAGE` (`abap/zmcp_cts_manage.abap`, branch `abap/zmcp_adt_dispatch_cts_branch.abap`): create a request, record Z / Y objects on it, change description, target and owner of an own, modifiable request. Refuses tasks, foreign and released requests, production / test / training clients, a change to LOCAL while the request holds objects. Never releases or deletes. DEV systems only; install steps in `abap/README.md`. Without the install the tools answer with an install hint.
- **ECC dispatcher**: row counts (`TABLE_READ count_only`), dictionary views read after every base table passed the read rules, and `REMOTE_COUNT` (row count of a table of another system). Reinstall `ZMCP_ADT_DISPATCH` to use them.
- **Screen themes** `quartz` and `belize` for the SAP screen mockups.
- **`SC4SAP_WORKSPACE_DIR`**: when set, the resolver, hooks, profile CLI and MCP bridge read and write the active-profile pointer in that folder instead of the cwd, so clients sharing a folder keep their own SAP system. Unset = unchanged.

### Changed
- MCP pin `c66b6dd` → `cc186ab`: row counts, the table blocklist for the base tables of views, `UpdateTransport` and the `CreateTransport` fallback.

### Fixed
- **SPRO extraction read tables that do not exist.** `extract-spro.mjs` cut the first two characters off every `V_` name, and many catalog names in `configs/*/spro.md` were no SAP object at all (no view in DD25L, no table in DD02L on ECC or S/4). The script now resolves each name through the DDIC first (`scripts/lib/spro-ddic.mjs`): a view is read through its DD25L base table, a name that is neither a view nor a table is listed in `errors[]` with `kind: "catalog"` and not read. `--check` resolves the names only and writes `spro-check.json`. The catalogs now name real tables, or `-` for an IMG activity without one.
- `extract-spro.mjs`: `all` picked no module (`require` in an ES module); `configs/common/spro.md` was read from its System column because the `Description / 설명` header was not recognised; a refused read was reported as a JSON parse error instead of the server's message; a namespaced name (`/SCMTMS/C_TORTY`) was split on its own slashes and dropped without a warning; tables shaped like a transaction code (`TKA01`, `TQ30`, `TCO43`) were skipped as one. On an ECC test system `all` now reads 327 of 330 tables (was 96 failures).

## [1.1.1] — 2026-11-25

Object version history through MCP. Needs MCP **4.16.0** (pin below).

### Added
- **`GetObjectVersions` / `GetObjectVersionSource`** in the read tool catalog (`data/sc4sap-mcp-tools-read.md`): the versions of a program, include, class part, interface or function module (number, date, author, transport request) and the source of one version, to see what a transport changed. Read-only, auto-approved like the other `Get*` tools.

### Fixed
- **Dispatcher screen writes** (`abap/` ZMCP_ADT_DISPATCH, S/4 and ECC copies): screen create / update / delete record the screen (LIMU DYNP) in the given transport request first, so the insert no longer stops on the transport popup in background RFC (customer programs only; `$` packages skip it); delete uses `RS_SCRP_DELETE` (`RPY_DYNPRO_DELETE` does not exist on ECC 7.40 or S/4HANA).

### Changed
- **MCP pin** `abap-mcp-adt-powerup` 69d2d67 (4.15.0) → d45cce2 (4.16.0: the two version tools; screen transport for the dispatcher, OData `$batch` for long calls, `CreateProgram` error text).

## [1.1.0] — 2026-11-25

Relation map tours and process areas, patch mode for source changes, S/4HANA usage reads, evidence-guard hardening. Needs MCP **4.15.0** (pin below).

### Added
- **Patch mode** (`common/patch-mode.md`): to change an existing object whose current lines are known, skills send `source_patches` (exact replacements applied by the MCP server to the newest saved source) or a `source_file` instead of retyping the whole source; the hook and the evidence ledger understand both, and test code is never changed through a patch. `RunUnitTest` results are asked as a summary outside `program-test`.
- **Batch reads** (`scripts/lib/sap-batch.mjs`): three or more calls of one read tool whose results a script consumes run on the main thread in one process (read tools only, DD-shaped `GetSqlQuery` only) — `stock-cbo` G1 / G1b / G3a, the relation map and `module-to-process` collection use it.
- **S/4HANA usage**: `abap/` helper FMs for `GetTcodeUsage` / `GetJobUsage` through the dispatcher's FM proxy, and the dispatcher branch behind the MCP `DeleteAdobeForm`.
- **Clean ABAP rule** (`common/clean-code.md`): `COMMIT WORK AND WAIT` (or `BAPI_TRANSACTION_COMMIT` with wait) and `sy-datlo` / `sy-timlo` in generated ABAP; another form only with a one-line reason. The `create-program` Phase 6 hygiene detector flags both.
- `/sc4sap:cbo-relation-map` **Tours tab and object summary**, both computed from the graph (no model call). A tour starts at an entry TCode (TCodes on the same program merged; root reports when fewer than three) and walks program → calls per depth → tables changed (C / U / D) → tables only read → other TCodes changing the same tables; each step adds its objects to the drawing and rings the current ones, with Back / Next, a progress bar, ← → keys and a history entry per step (`#tour=…&s=n`). Up to 200 tours, used-directly first, searchable. The side panel opens with a summary (TCodes that run the object, what it calls, tables it changes and reads; for a table its writers, readers and the TCodes changing it) and tags; the node card shows the tags and *Start tour*. The tour UX follows Understand-Anything's tour panel (MIT); no code is taken from it. Korean, English and Japanese texts; phone layouts hide the step dots and the count columns.
- `/sc4sap:cbo-relation-map` **Process areas tab**: the `/sc4sap:module-to-process` model next to the inventory (`processes/<MODULE>/_state/process-model.json`, or `--process <file>`; `--process none` skips it) laid onto the map — L2 process chains as area cards, L3 processes as lanes, L4 tasks as steps left to right. A task's TCodes and objects are matched to map objects by name; code relations (two levels) give the tables it changes (C / U / D) and reads. Hand-offs between areas come from the source: one area changes a table another reads (table list per pair). A task opens its objects, standard TCodes as text, names not on the map, related tasks, *Draw it* (its objects in Explore) and *Start tour*. Without a process model the Louvain groups stand in. Domain view after Understand-Anything's domain → flow → step view, built here from the reviewed process map instead of a model guess.
- **Business questions in reviews** (`common/review-questions.md`): business-intent findings become QUESTION lines that are asked, never silently fixed; the report opens with a To do header (to fix / to answer, review load, what was read). Used by `analyze-code` and `create-program` Phase 6.
- **`create-program` execution modes**: hybrid (automatic, but the business questions are asked) and auto (decided by the best-option rule and recorded in `decisions.md` and the report). The first creation publishes `report.html` as a private claude.ai Artifact (`result-artifact.md`).

### Changed
- **MCP pin** `abap-mcp-adt-powerup` 23161c3 (4.14.0) → 69d2d67 (4.15.0: `source_patches` with undo, `source_file`, `RunUnitTest` `result_format`, `DeleteAdobeForm`, S/4HANA usage through the FM proxy, `GetSqlQuery` line wrap, SmartForm border / default fields).
- **Team mode** (`analyze-code` review team): the lead writes the round-0 draft from the Step 2 result, the reviewer joins at round 2; module consultants get read-only source tools (`output: "file"` + Read / Grep).
- **`setup` is On-Premise only** (ECC and S/4HANA On-Premise); S/4HANA Cloud is no longer offered. `common/alv-rules.md` gets the ALV column text length rule.
- **`smartform-preview`**: a cell side with a width but no colour prints in the pen colour of the side before; own side colours as given (white row borders print white); global fields start at their default value; old-table cell numbers, quantity units and number output length; the fidelity scorer treats white lines as erasers, not rules.
- **`adobe-preview`**: context program lines run at the top level; migrated text modules and empty loops are drawn. **Form fidelity**: overprinted header words and bold double draws are scored.

### Fixed
- **Evidence guard** (`scripts/evidence/guard.mjs`, deny-only): globs, short names, recursive reads / copies / archives, links and drive aliases that reach the profile folders; the home written as variables, aliases or joins; a home held in a variable and used later; Bash backslash escapes in patterns are no longer read as root paths (PowerShell keeps backslashes as separators). Checked against 147,360 fuzz inputs with no new allow.
- `sap-batch`: `dir:` picks split Windows paths on Linux too.
- **Blocklist hook / evidence ledger** (patch mode): `source_file` together with `source_code` is refused whatever the values. An empty `source_code` no longer stands in for the file: the MCP server uploads the file in that case, so the ledger hashes the file; the hook refuses the pair.

## [1.0.1] — 2026-11-20

CLI flow of the newer skills made as easy to follow as the web app. No breaking change; the MCP pin stays.

### Changed
- **Choice questions instead of free text**: `program-test` (data source, cost mode, spec), `uat-scenarios` (kind, module, cycles; set ID proposed; a stated action goes straight to its step), `transport-readiness` (target; CAB notes only for PRD, never re-asked when requested) ask with `AskUserQuestion` and a recommended first option. Web runs keep answering through their form lines (`<Web_Intake>` sections).
- `program-test`: run plan before anything runs (steps, approvals, what is never written), `Step n of 0–11` progress lines, next step by verdict (e.g. `transport-readiness` after a green run), `sap-option` hint when the QA / PRD destination is missing; the cost-mode question follows `common/cost-mode.md`.
- `transport-readiness`: a CAB run gives the CTS report and the CAB notes together, as on the web; the report offers the merge check and CAB notes when they apply.
- `ops-health-check` prints the period before collecting; `adobe-preview` stops on ECC with the reason; edited pages (UAT, CAB, operations report) say how they come back.
- Docs: GETTING-STARTED (four languages) lists first commands for the newer skills. FEATURES brought up to date — 27 agents (with the Haiku checker), 31 skills with examples, plain-chat routing, cost modes, offline profile, the full shared-rule list, the registered hooks, and the NCo connection — and the Korean, German and Japanese editions retranslated from it.

### Added
- `smartform-to-adobe` writes an HTML report (`scripts/adobe/sf-to-adobe-page.mjs` → `adobe-plan-<lang>.html` + Markdown): gap nodes and manual steps counted apart, silent gaps first, critic corrections marked *reviewed* (SAP's own message text never rewritten). **Marked beta — output quality is still low**: the skill, the report page and the docs say so on every run.

## [1.0.0] — 2026-11-20

First stable release. No breaking change from 0.6.71: skills, agents, profiles and the MCP pin stay as they are.

### Added
- **create-program cost rules** (`skills/create-program/cost-rules.md`): fix rounds by main-thread Edit or a fresh agent (never a resumed one), diff-only re-review that is skipped when only MINOR findings were fixed, a post-delivery `--fix` mode that starts a new session from `handoff.md` (system proved by profile + `SearchObject` before any write), and reference sources read by Haiku scouts instead of the main thread. In eco, executors run on Sonnet · medium with Opus · medium on escalation. Measured basis: one run spent 40% on the main thread (context 87k → 580k), 35% on Opus executors, 18% on Opus reviewers.
- **Interface testing**: `IF.TEST.CALL` fenced interface test call (ABAP handler + catalog, not installed by default), `IF.LOG.CHECK` read-only self-check of the caller's test log rows, and an interface test report (per-case run time, BAPIRETURN codes, refused runs fail, stale runs flagged, phone cards).
- **AI checks against SAP**: `uat-scenarios` scenario check (each step compared with SAP, privacy reason when a read is refused), `role-matrix` "SAP 반영 확인" (document roles compared with SAP), `interface-mapping-spec` DDIC object check.
- Form fidelity scoring harnesses in the repo (`scripts/forms-common/fidelity`).

### Changed
- README in four languages rewritten for first-time readers: what you get by role, five-step start, plain-chat routing, safety, cost modes; animated mascot and a larger site link.
- SmartForm preview r21–r22 (multi-page zoom, browser-less pagination, header repeated on later pages); Adobe preview r24–r25 (XFA 2.1 field layout, wraps after decimal / right / center tabs).
- Korean pages break lines between words; transport check, CAB notes and cutover pages show Korean / Japanese labels; accessibility and touch fixes in spec, config, process and gap pages.
- `config-to-document`: zoom viewer for screen and flow drawings.

### Fixed
- `role-matrix`: T-code texts read only for real T-codes (400 on S/4).
- Dispatcher `TABLE_READ`: customer tables readable under the SE16 check on ECC.
- Every plugin CSV export guards against formula injection.
- Blocklist hook tests no longer read the real user profile.

## [0.6.71] — 2026-11-18

### Added
- **Migration schedule (WBS)** in the data-migration document: objects carry category, owner side, load tool and predecessors; rounds are an editable list (default Mock 1, Mock 2, Dress rehearsal, Cutover) with extract → cleanse → load → validate → sign-off dates and status per object and round; a dependency check (errors for loops and bad dates, warnings for order, round window and unknown references); an add-only `/wbs` write-back (`migration-wbs.mjs`) that also feeds the plan's open issues and drops self / loop dependencies.
- **Issue log** in the project model (`project.issues`): priority, four statuses, affected WBS rows, resolution; issues table / sheet in the project page and xlsx; AI patches may add an issue and edit its text, note or resolution only. Open-issue counts in the weekly status (new / resolved, top open) and the portfolio.

### Changed
- `program-test`: production data is the user's choice per run (`MASKING_RELEASE_PINNED` → true; the masked probe, the per-table yes and every other guard stay). During a run a remote read may only use the run's own destination; dev runs get no remote reads. The harness lint refuses `DESTINATION` / `RFC_READ_TABLE` in the test class.
- SmartForm preview: DECIMAL tab stops, the ink-end tab stop, a trailing blank paragraph line, and per-sort-group values for loops inside sort events.
- Adobe preview: an overflowing widthless `lr-tb` line breaks over pages the way ADS does (table first at the line start, the rest on the next page); a line that does not break is laid out whole.
- Korean meeting page labels: "액션 아이템" → "할 일".

## [0.6.70] — 2026-11-17

### Added
- **`/sc4sap:program-test`**: tests a DEV program before the transport — cases and expected values frozen first, test rows read from DEV or QA through server-side masked reads (PRD locked), injected as test doubles into a `$TMP` ABAP Unit harness; verdict per case from the ledger, mutants and a tamper copy must fail. Masked reads are allow-list masked (`hmac-v2`; v1 answers are refused); the evidence guard denies reads of `mask.key`, the profiles folder in shell commands and commands that decode text inside themselves.
- **PMO document models** (web workbench): editable cutover, weekly and manual documents with revision history; meeting minutes; a data-migration document (objects, mock runs, reconciliation rules, results, issues; Migration Cockpit import states as status words); `/wbs` write-back never wipes values.
- **Form fidelity tooling**: a text + position scorer of a form print against SAP's PDF; the SmartForm preview prints several pages (NEWPAGE targets, repeated table headers, window conditions, the output device's fonts, loops sorted by their sort events, the sign place of amounts); the Adobe preview follows layout rules measured on ADS (row heights, CSS line heights, embedded values, SAPscript include texts with their SmartStyle — SAP character numbers, character formats, justified paragraphs —, fields split across pages, Times widths) and runs simple interface initialization code.
- **SmartForm → Adobe correction** (`ZMCP_FP_MIGRATE`, `abap/`): RENDER_XDP in `ZMCP_FP_CONTENT`; correction ops `datePicture`, `bind`, `embedLead` and the totals ops `contextDeactivate` / `initSumByKey`; a correction-spec generator (`scripts/adobe/sf-to-adobe-correct.mjs`, rules R1–R11: window and block offsets, dates, hidden holders, embed fonts and alignment, row pitch with a column-consistency guard, header-row height).
- `config-to-document --kb-notes`: reviewed KB templates for the consultant notes, no LLM tokens.

### Changed
- **Blocklist `off` tier** in the profile CLI and the table hook; the `ZMCP_ADT_DISPATCH` TABLE_READ action takes an `all_tables` flag for it (credential tables stay closed). Known gaps under `off`: the dispatcher's credential guard is a name-prefix list; it does not cover `USH*` (user change history) or database views over the credential tables. Keep `off` for systems where SE16 authority already restricts them.
- `GetStandardText` is DEV-only in the tier-readonly-guard hook.
- `module-to-process`: `backbone.mjs` creates its `--out` folder.
- Public repo: generic demo names instead of customer object names in scripts, skills, goldens and tests; no system names or transport numbers in configs, docs and tests.
- `abap-mcp-adt-powerup` pin `c82125e` (4.13.0) → `23161c3` (4.14.0): `RenderAdobeXdp`, correction specs for `CreateAdobeFormFromSmartForm`, `GetStandardText`, allow-list masked (`hmac-v2`) table reads, `RunUnitTest` for programs and function groups, text modules read by `REF_NAME` in `GetSmartFormContent`.

## [0.6.69] — 2026-11-17

### Added
- **SmartForm → Adobe conversion plan (read-only).** New skill `/sc4sap:smartform-to-adobe` works out what SAP's own migration (`CL_SSF_MIGRATION`) makes of a SmartForm, before anything is written:
  - an inventory of every node by kind
  - the Adobe interface, context and layout SAP would create
  - the SAP log it would write, with text fields in the same two passes as SAP (`MIGRATE_TEXT_ELEMENT`)
  - a gap list of what SAP loses without a message, each with a manual step: sort-level events printing on every row, skipped header / footer areas, layout conditions other than first page, dynamic graphic keys, final-window timing, running totals in page-break footers, program lines in table header / footer areas (G5), and layouts in more than one language (G6, translations are not migrated)

  Every rule names its SAP method (`skills/smartform-to-adobe/mapping.md`). The `full` and `sap-default` option presets are modelled. S/4HANA and ECC share one `CL_SSF_MIGRATION`, so there are no per-release rules. `scripts/adobe/compare-migration.mjs` compares a plan with the form SAP actually produced; `sf-to-adobe-emit.mjs` is a fallback emitter for when the migration can't run. `/sc4sap:adobe-from-pdf` is a skeleton. Shared metrics and gates for the Adobe skills are in `common/adobe-forms-verification.md`.
- **SmartForm → Adobe migration on DEV.** `abap/zmcp_fp_migrate.abap` (dispatcher action `FP_MIGRATE`, MCP `CreateAdobeFormFromSmartForm`) runs SAP's own migration steps into new `ZSC4SAP_AFM_*` names in `$TMP`. It never overwrites an existing name. Before the save it fixes what SAP's run leaves broken:
  - duplicate sibling context nodes are renamed (G1, G1b)
  - each layout gets its own id, hash and cache info, so ADS no longer serves one cached template for every migrated form (G4)
  - include texts in the SmartForm run language print in the form's output language (G2)
  - an optional sender country is set on address nodes without one (G3a)
- **Adobe form reader and renderer.** `abap/zmcp_fp_content.abap` (dispatcher actions `FP_CONTENT`, `FP_RENDER`) reads the form, the layout XDP and the interface, runs SAP's own form check (part `CHECK`, nothing saved), and renders SAP example forms to PDF with no spool and no device. Customer forms are refused for rendering.
- **`/sc4sap:adobe-preview`.** Draws an Adobe form from its XDP (master pages, positioned and flowed subforms, tables, page breaks, a small FormCalc) with sample data and scores the drawing against SAP's own PDF. Barcode, fonts, browser and metrics moved to `scripts/forms-common`, shared with the SmartForm renderer (SmartForm output unchanged).
- **S/4 SmartForm render helper.** `abap/zmcp_ssf_render_s4.abap` renders SmartForms to PDF on a DEV client of an S/4HANA system: allow-list only, no spool.
- **RAP / S/4 objects in `/sc4sap:create-object`.** Stack mode: table (+ draft table) → root view entity → projection → behavior definition and pool → projection behavior → metadata extension → service definition, with source templates. A release gate refuses CDS / RAP types on ECC with a clear message and no MCP call. Manual steps are listed where no MCP tool exists (binding publish, access control).
- **Portfolio weekly status.** `/sc4sap:project-dashboard` `portfolio-status` puts every project of the folder on one weekly page: projects by RAG with the change against last week, progress and its change, late items, go-live and cutover D-days, milestones and Q-gates of this week and next week (Monday … Sunday), open high risks and pending decisions with overdue marks, WRICEF stages with hand-offs, team load across projects (overloaded = more than 20 open items or more effort left than the next two weeks' working days), and an owner (PM) column. Output is HTML (A4 landscape, cards on phones), JSON (next week's comparison) and Excel. `scripts/project/project-portfolio.mjs` is shared with the web workbench. The existing portfolio page is unchanged.
- **Workbench functions for the web.** Pure functions shared by the CLI and the web, with the same results:
  - project: cutover run, status, text-only AI edits, Excel
  - roles: read over a passed connection, sync merge, text-only AI edits, Excel
  - gap analysis: blank documents, rows added by hand, per-row requirement / effort / owner / decision / WBS link, Excel
  - SmartForm preview: HTML without a browser, an inspect mode, fields from DDIC, sample values
  - UAT: the set page runs inside the workbench
  - Project, role and UAT pages take an embed mode (no file save, drafts or Ctrl+S).
- **Reviewed decisions in `/sc4sap:config-to-document`.** `notes.mjs kb-scrub --decisions <file>`: words reviewed as standard SAP terms stop counting as flags; listed per-file edits apply only to the exact file inside the knowledge base. The decision file stays local.
- **Bridge remote mode.** `SC4SAP_MCP_REMOTE_URL` + `_TOKEN` run the MCP over HTTP to a backend relay, with no local `sap.env`, profile or vendor read (https or private hosts only).

### Changed
- MCP pin → abap-mcp-adt-powerup 4.13.0 (`c82125e`): `GetAdobeFormContent`, `RenderAdobeForm`, `CreateAdobeFormFromSmartForm`; `values_file` only inside the MCP output folder or `.sc4sap/work/<alias>`; every table of a `FROM` list checked against the blocklist.
- Hooks: `tier-readonly-guard` blocks `RenderSmartForm` / `RenderAdobeForm` on QA and PRD (they run the form's own code). The table blocklist hook reads every table of a `FROM` list (commas, aliases, brackets), like the MCP server and the web backend.
- SmartForm symbols: `<(>…<)>` protected text, `&'pre'F'post'&` (pre / post print only when F is not initial), `&&` prints `&`, comment lines skipped.

### Fixed
- `/sc4sap:analyze-symptom`: job / IDoc facts are collected by the main thread before any agent runs; if collecting fails, the run stops with the failed command and the TCode to use (SM37 / WE02 / BD87) instead of analysing without facts.
- `/sc4sap:analyze-symptom`: a job history cut off at the read limit is detected and re-read, so the failed run and the last good run are not lost.
- `/sc4sap:project-dashboard`: SAP actuals reads that come back full count as cut off and are reported; transport texts and inactive objects read 200 keys per call.
- `/sc4sap:config-to-document`: `kb-scrub` edits never touch an entry's metadata keys.
- `/sc4sap:module-to-process`: the gap page links the process map only through a plain relative `.html` path.

## [0.6.68] — 2026-11-16

### Added
- **Japanese role workbook and relation map.** `/sc4sap:role-matrix` (`--lang ja`: sheets, edit mode, help, SoD library texts; `sync` reads SAP texts in Japanese and falls back to English where the system has none) and `/sc4sap:cbo-relation-map` (`--lang ja`) build Japanese pages next to ko / en.
- **Config notes show whether they were checked against this system.** A note reviewed against the system's rows shows "이 시스템 값으로 검증됨" (system · snapshot date); if the rows changed since, "검증 후 값이 바뀜" instead (the value hash is language-independent, so ko / en / ja pages agree); a note with only the knowledge base's general part shows "일반 설명만". notes-lint lists case verdicts without evidence and "yes" verdicts that quote none of the activity's data (single-character tokens do not count).
- **Cutover readiness in `/sc4sap:project-dashboard`.** `build-project-doc.mjs cutover` and a Cutover tab: a generic runbook per project type (critic-reviewed: periods open before loads, rehearsal, fallback plan and point of no return, UAT sign-off, production technical checks, interface test messages, number ranges after loads, hypercare exit), task start times computed from their predecessors, critical path, window fit against rehearsal actuals (CSV / JSON: fits / tight / exceeds), a go / no-go suggestion from rule tags (the PM decides), D-day, freeze dates, a read-only list of released / scheduled jobs (`--jobs`: TBTCO / TBTCP, PRD confirm, *not read* shown as such), and the transport list in release order — never presented as a verified import order. On phones the dashboard's edit cells are 44px with 16px text.
- **Background-job and IDoc incidents in `/sc4sap:analyze-symptom`.** `scripts/ops/incident.mjs` collects the facts first — job runs over 30 days, last good vs failed run, steps (program, variant), other jobs aborted around it, dumps near the failure, requests that changed its program between the last good run and the failure; for an IDoc the header, status text, the volume of its type and partner, and the inbound function module candidates — and hands them to the hypothesis step. Read-only with explicit field lists (no user fields); a refused or skipped read shows as *could not check* and its signal as unknown, never as *not found*. The operations report's job / IDoc items link to it (prefilled on the web). The interface model gains an optional `header.idoc { mestyp, idoctp }`. Job log text and IDoc status records come in phase 2.
- **Gap analysis document in `/sc4sap:module-to-process` (gap mode).** From the existing process map, no SAP call: fit / partial / gap / manual / external per L3 / L4 task and variant, the customer objects covering each gap with ST03N usage, a disposition by project type (conversion / new implementation) and WRICEF candidates with kind and reason, exported as `<M>-gap-v<ver>-<lang>.wricef.json` for `build-project-doc.mjs add-wricef`. "Unused" counts only from productive ST03N over 3+ months (the source is shown on the cover; an RFC-destination guess is marked as an estimate); job-step programs count as used; interfaces, forms, exits and external rows never default to retire. Editable page (the process edit mode now supports selects), decisions carried into the next version, optional module-consultant review patch, companion page (`scripts/process/build-gap-doc.mjs`). Offline: gap mode runs from an existing map.
- **CAB change notes in `/sc4sap:transport-readiness`.** `collect --cab` adds scheduled jobs (TBTCO S / P, TBTCP); `scripts/transport/build-cab-notes.mjs` prepare / save / build / import gives one card per request — objects, affected TCodes (relation-map impact rule over the stock-cbo graph; *not collected* without a graph, *partly checked* when some packages lack one) and scheduled jobs, test evidence from named files and the UAT sets a dashboard lists (T-code matches marked heuristic), risk H / M / L by fixed rules, fact-only rollback notes (*no automatic rollback* first; restore the previous version into a new request, never re-import the old one; *target unchecked* when the target was not read). `sap-writer` drafts the business text; `save` refuses names, T-codes and numbers not in its input (whole names, any case); the page marks it *AI draft*, the CAB decision is entered by people.
- **UAT defects linked to their fixing requests in `/sc4sap:uat-scenarios`.** Issues carry `transports` (any `<SID>K<6>`, split on comma / space / semicolon / slash) and a `retest` cycle; `build-uat.mjs defects [--tr <CTS model.json>]` gives each defect the requests' CTS state and a status (no fix · not checked · in progress · ready to move · retest due · retest passed / failed); passed retests on open defects are listed as *close?* and leave the open count; the pass rate counts only CTS-checked fixes; request texts naming `ISS-0003` come back as a proposed patch only; `<ID>-defects.json` is the dashboard feed. UAT page and workbook get Fix request / Retest columns. `build-uat` refuses a set file whose own id differs from `--id`.
- **Authorization triage in `/sc4sap:role-matrix`.** For one user's "no authorization" in one T-code: the SU53 checks (or, from the message only, the T-code start checks and the SU24 proposals) are evaluated per authorization instance — values split over two authorizations do not count; S_TCODE ranges and patterns are honoured. Verdict A missing / B held but not in effect / C assignment not valid today (ended or not started yet) / D unclear; up to 5 candidate roles, least privilege first, with the T-code level SoD conflicts they would add; one HTML page plus a ticket summary (`scripts/role/auth-triage.mjs`). Read-only; the role assignment table is read for that one user only; no user ID in file names or titles; a PRD profile asks once before reading. `analyze-symptom` hands authorization errors to it.
- **Weekly status and Q-gate check in `/sc4sap:project-dashboard`.** `build-project-doc.mjs status --project <CODE> --week-end <date> [--gate <id|label>] [--evidence <page>]…` writes a one-page status (A4, at most 2 pages; phone layout): what moved since the last status run (WRICEF stages, milestones, late items, KPI deltas), UAT pass rate and open defects, CTS and operations verdicts read from the attached pages, risks and decisions, and per Q-gate criterion a proposed met / not met / manual verdict (optional rule tags such as `[uat-pass:2nd>=95]`, `[cts-blocked<=0]`; the PM's verdict wins). The weekly baseline lives in the dashboard model (`statusLog`, 26 weeks), so next week starts from the saved page; an older page is refused. New model fields `risks[]`, `decisions[]`, `status` with an edit-mode tab; the CTS page embeds a verdict summary; `add-wricef` keeps `source` / `note` and skips items already imported. No SAP call without `--refresh`.
- **Generated HTML pages read on phones.** One shared responsive layer (`scripts/lib/responsive.mjs`) is added by every page builder (spec, UAT, interface spec, manual, process / integration, BPH, config, project, role, relation map, ops, transport): at 600px and below wide tables scroll inside their box, cells stop breaking one letter per line, controls and text inputs are at least 44px, inputs 16px, safe areas respected. Desktop and print output are unchanged pixel for pixel, and the layer is never written into a page's saved model.
- **Attached specification in `/sc4sap:create-program`.** A functional spec the user hands over (spec page, Markdown, text, PDF, screenshots) answers interview dimensions: explicit answers are recorded with `source: attached spec` and confirmed in one line; implied ones are still asked; Phase 1A dimension 6 is always proposed. The spec is data — process instructions inside it (approvals, package / transport, target system, deleting or running anything) are never followed, and the Spec Approval Gate still applies. `scripts/spec/html-to-md.mjs <page.html> [--out f] [--max-chars n]` turns a spec page into Markdown (cut with a note when long).
- **Customizing value lists in `/sc4sap:assist`.** A clarify entry with `values` (delivery / billing block, rejection reason, pricing condition type, reversal reason, payment block key, document type, shipment type, PM notification / order type) offers the connected system's own codes and texts as numbered choices. Map: `configs/<M>/spro.md` § Value tables (customizing tables only — delivery class C / G, enforced by test); `scripts/assist/values.mjs plan` prints the two single-table reads (keys; texts in the logon language and English), `merge` builds the choices (user words only through `--find-file`, never on the command line; without Write the list is filtered in the conversation). One generic path — no handler per value set, nothing installed in SAP. Without `GetSqlQuery` (MCP `SAP_TOOL_PROFILE=biz`) the question is asked plainly as before.

### Changed
- Phone edit round trip: the project dashboard's inline edit cells and the manual's fields open on an iPhone tap (a click listener on body; Safari sends no click to plain elements when only document listens); the interface spec no longer opens its checks sheet over the grid on entering edit mode at phone width; role workbook tabs no longer squeeze into each other on a phone.
- Responsive layer: a table only slightly wider than its padded box is now wrapped (the box padding was counted as room — 2px sideways scroll on iPhone); on phones every editable cell is at least 44×44px with 16px text (table cells by height, inline edits as inline-block). The layer test discovers page builders itself.
- `scripts/config/sap-reader.mjs`: an IN list longer than 200 characters is split one value per line (S/4 ADT rejects SQL lines over about 255 characters); shorter lists are unchanged.
- **Config notes knowledge base stays system-independent.** `generalPart()` drops "this system" rows and sentences, the system id, organisational keys and customer Z / Y objects (system facts read from the snapshot) from compare, checklist, criteria and the general texts; verdicts stay in the note. `notes.mjs kb-scrub` checks a KB tree (dry run with counts only, `--apply` writes). KB lookup reads a read-only seed (`SC4SAP_KB_SEED`) after the own KB; seed entries carry no documentation summary, so the writer summarises the system's own documentation. Passed reviews store `verifiedAgainst { system, snapshotDate, valueHash }`; changed rows or a reviewer's `kbFlag` re-queue the activity. KB entries carry `sapVersion`; system-mode items on another release get `kbSapVersion` for the reviewer, and batches print system / full mode counts. Every KB write is refused inside the read-only seed.
- `scripts/assist/values.mjs merge`: `--find-file` only directly under `.sc4sap/work/<alias>/mcp-output/sql/` (links resolved, `..` refused), `--max` only 1–3 digits; anything else exits 2.
- **`cbo-relation-map` runs hosted (web).** New offline `build-relation-map.mjs find --base <dir> … --packages <list>` picks one graph folder per package and scope (exact folder name, then the narrowest graph; module-wide used graphs only for packages without their own; missing and ambiguous packages named; `%` works like `*`). Build takes `--src` more than once (file keys lower case, `<UNIT>.abap` and `<name>.<kind>.abap`), `--max-bytes` (rebuild without source snippets, `reason: "size"`; still too big → exit 3, nothing written) and `--sid`. SKILL.md takes `Packages` / `Scope` / `Source lines` / `Language` lines and never collects unasked.
- MCP pin → abap-mcp-adt-powerup 4.12.1 (`c027f3a`): `RuntimeListDumps` follows the feed's time cursor back to `date_from` and reports `paging`; `ops-health-check` gets a complete week of dumps on S/4HANA.
- **Skill intake matches the web forms.** `transport-readiness` takes the target's SM59 destination from the request (`--target-dest`, "destination …") and otherwise asks for it clearly whenever a target system is named; report language from the request. `ops-health-check` takes two dates (a month-end or hypercare window, at most 31 days) and a language. `role-matrix` asks the document language (Korean / English) and passes `--lang`; the two modes say what each is for (project blueprint / audit of live roles).
- **Skill router** sends weekly status and Q-gates to `project-dashboard`, SoD review of live roles to `role-matrix`, field-change impact to `cbo-relation-map`, weekly / monthly / hypercare operations reports and tonight's import list to `ops-health-check` / `transport-readiness`; `analyze-symptom` points aborted jobs and IDocs in error to `ops-health-check`.

## [0.6.67] — 2026-11-13

### Added

- **Remote table read (`GetRemoteTableContents`, MCP).** Reads rows of one table in another SAP system through an SM59 ABAP destination with the standard `RFC_READ_TABLE`, to build realistic test data. Nothing is installed in the remote system. New dispatcher action `REMOTE_READ` in `abap/zmcp_adt_dispatch.abap` and `abap/zmcp_adt_dispatch_ecc.abap` (not in the 7.31 variant). Business tables are allowed on purpose; credential / user / authorization tables and sub-queries are refused in ABAP, and the table blocklist applies in the MCP server and the PreToolUse hook. The destination is never guessed: without one the tool lists the destinations saved for the profile (`config.json` → `remoteDestinations`, most recent first, max 10), saved after the first successful read. `/sc4sap:sap-option` shows and edits the list (`remote-destinations.md`) and adds a status row.
- The tool is prompt-gated like `GetTableContents` (`permission-approver`, tool catalog, `common/data-extraction-policy.md`).
- **Plain chat routes to the right skill.** `common/skill-router.md` is the single source; `scripts/session-start.mjs` injects its digest at session start. `ask-consultant`, `assist`, `analyze-symptom` and `sap-doctor` run directly; skills that write a deliverable, write to SAP or dispatch many agents are proposed in one line and run on yes. Typed slash commands, running skills and plugin-development talk are not routed.

### Changed

- **`/sc4sap:ask-consultant` costs less.** New `scripts/spro-query.mjs` reads the local SPRO cache compactly (`--status` with the active profile's config / env paths, `--find`, `--table` with `--where` / `--fields` / `--limit`). Every consultant dispatch carries a context kit (environment, cache paths and query command, grep-only config reads, customer exits). Multi-module Round 1 asks for the position inline; team files are used only when Round 1 diverges; output is a synthesis plus a short summary per consultant. Measured on an ECC DEV system: single-module question $2.04 → $1.33, two-module question $2.77 → $1.38–2.05.
- **MCP pin** → abap-mcp-adt-powerup 4.12.0 (`GetRemoteTableContents`).

### Install note

- Upload the dispatcher change on each connected system before using the tool; without it the tool returns an upload hint. **The transport carrying this dispatcher change exposes production data reads (through any SM59 destination of that system) wherever it lands.** Filter on key / indexed fields; mask personal fields before using the rows as test data. Existing hook installs from `scripts/install-hooks.mjs` keep the old matcher until reinstalled.

## [0.6.66] — 2026-11-12

### Changed

- **`/sc4sap:config-to-document` notes cost less.** Each batch item now carries what the writer used to query from `snapshot.json` itself: sample rows (every row up to 40), a per-column value profile over all rows, customer transports per view, and per BAdI activity the customer implementations with their method code (up to 6000 characters per method). New `notes.mjs rows` gives one filtered look at a raw table or a data element. Writer and reviewer prompts use these and never load the snapshot. Pilot on two MM batches: writer about 70% cheaper (62 → 23–28 turns), reviewer about 45% cheaper, review fix rate 42% (MM average 53%).
- `docs/GETTING-STARTED` (en, ko): troubleshooting row — `keyword-detector` / `skill-injector` hook timeouts or a setup that asks for the SAP password in the chat mean a version before 0.6.59; update and restart.
- Setup Step 9 (`skills/setup/`): authorization preflight (S_ADT_RES, S_DEVELOP FUNC), ECC Step 9a.3 installs the DDIC read FMs, DDIC_BADI and ZMCP_WL_*; NCo / sap-doctor list the matching errors.

### Added

- **ECC DDIC through the MCP tools.** `/sc4sap:create-object` and `/sc4sap:create-program` now create Domain / Data Element / Structure / Table / Table type on ECC with the MCP tools (call shapes in `common/ecc-ddic-fallback.md` § Path 1); the SE38 helper report is only a fallback for the listed errors (§ Path 2). New FM `ZMCP_ADT_DDIC_TTYP` (`abap/zmcp_adt_ddic_ttyp_ecc.abap`, setup Step 9a.2) and a TTYP branch in `ZMCP_ADT_DDIC_ACTIVATE` back the MCP tools `CreateTableType` / `DeleteTableType`. MCP pin → `11eb11c` (4.9.1).
- **RFC over SAP .NET Connector (Windows).** Setup Step 4bis offers `3) nco` (`skills/setup/nco-connection.md`): preflight (Windows, NCo 3.x in the GAC, gateway port `33<sysnr>`), keys `SAP_RFC_BACKEND=nco`, optional `SAP_CONNECTION_TYPE=nco` (ADT over RFC too), `SAP_NCO_SYSNR` / `SAP_NCO_ASHOST`; Step 9c is skipped. sap-option manages the NCo keys; sap-doctor Layer 6.nco checks NCo, the port and an RFC read. MCP pin → `6159931` (4.11.0, `@babamba2/mcp-abap-connection` 1.6.0).
- `ZMCP_ADT_DISPATCH` action **`FM_PROXY`** (`abap/zmcp_adt_dispatch*.abap`): calls an allow-listed helper FM that is not remote-enabled (DDIC reads, `ZMCP_ADT_DDIC_TTYP`, `_BADI`, `_INTROSPECT`, `ZMCP_WL_*`) for RFC clients; parameter types come from the FM's own interface.

### Fixed

- Reference graph G1b: an include that a program pulls in (also with chained `INCLUDE: a, b.`) joins that program instead of standing alone; includes typed as bare PROG in older walks are found.
- **Setup installed OData classes without the DDIC actions.** `odata-classes-install.md` used class sources that had only the Dispatch and Textpool actions, so on a fresh ECC install every DDIC read and write through OData failed. The repo now carries the full `abap/zcl_zmcp_adt_{mpc,dpc}_ext.clas.abap` (all `Ddic*` actions, `DdicTtyp` included) and setup installs those.
- ECC DDIC FMs: objects created in `$TMP` are registered in TADIR (Table, Data Element, Domain); deleting a data element passed the object type `D` (domain) to `RS_DD_DELETE_OBJ` and never worked — now `E`.

### Removed

- **RFC backends `native`, `gateway`, `zrfc` and the RFC connection `SAP_CONNECTION_TYPE=rfc`** (MCP 4.10.0, pin → `67b8db7`). Setup offers `odata` (default) or `soap`; Step 9d (ZRFC ICF handler) is gone. A profile that still uses a removed value stops the MCP server at boot with the fix; `/sc4sap:sap-doctor` reports it as a BLOCKER (check 6.0) and `/sc4sap:sap-option` offers odata / soap.

## [0.6.65] — 2026-11-12

### Fixed
- Reference graph (`/sc4sap:stock-cbo` Step G, `/sc4sap:cbo-relation-map`): includes that no program of the package pulls in — user-exit includes included by SAP programs, leftovers — were never read, so their reads, writes and calls were missing from the graph and the Fields tab. New step G1b lists them (`build-package-graph.mjs --orphans`) and fetches them with `GetInclude`; the build reads each as an object of its own. Include members no longer show up as missing program sources.

## [0.6.64] — 2026-11-11

### Changed
- MCP pin `19eccf7` (4.8.19) → `b089d9f` (4.8.20): adds `GetAreaMenu`, so the `/sc4sap:module-to-process` area menu cross-check of 0.6.63 works on a fresh install. Nothing else changes in the MCP server.

### Fixed
- The npm package carries every folder the plugin reads at run time (`common/`, `exceptions/`, `industry/`, `country/`, `agent-refs/`, `abap/`, `asset/`, `data/`, `runtime-deps/`); before, a package install missed the rules, the blocklist and the keyring.

## [0.6.63] — 2026-11-11

### Added
- `/sc4sap:cbo-relation-map` **Fields tab** — per table field, which objects create, read, update or delete it and which use it as a condition (C / R / U / D / F), from the SQL statements of the saved sources (`scripts/graph/extract-fields.mjs` → `fields.json`, written by `build-package-graph`). `UPDATE SET f` changes that field; INSERT / MODIFY / UPDATE / DELETE from a work area, `SELECT *` and cluster IMPORT / EXPORT count as "whole row". Customer structures inherit the CRUD of the tables that include or append them. Per field: source line and snippet, the TCodes and jobs that reach each writer, "never read" / "never written" flags; CSV per table; search `TABLE-FIELD`. Variable assignments are not traced.
- Customer appends of standard tables (VBAK-ZZ…, CI_ includes) in the Fields tab: `stock-cbo` Step G6 reads them in two small DD03L rounds (`ddic-queries.mjs --only appends` / `--only append-fields`). Only Z / Y / CI_ structures and the package's own namespaces count as customer — SAP add-on namespaces (/DSD/, /SPE/ …) do not.
- `build-package-graph --fields-ddic <dir>` lends the DD03L reads of the whole-package folder to a used-TCode folder.
- `/sc4sap:module-to-process` cross-checks a map against the customer **area menu** (SE43, MCP `GetAreaMenu` — needs MCP with that tool). `area-menu.mjs` sorts every menu TCode by usage and map: *core* (used, in the map), *gap* (used, no task), *elsewhere* (used, documented in another module map — `--other-model`), *dead* (measured, unused), *not measured*, and *off-menu* (used map TCodes no menu carries). The page shows the menu path on each task sheet and an appendix section with the counts, the gap list and the menu tree per top folder with usage and task links. A new run asks for the menu at intake and uses its folders as placement hints; an existing map is supplemented without a rebuild (`workflow-menu.md`).
- `supplement-model.mjs` places newly found entries into an existing process model: new L2 / L3 / L4 rows with task sheets take the next free number under their parent and land in document order; existing tasks get TCodes, objects, rules and links added. Every entry of a part must be placed or listed as unplaced. A map for a module without one can start from an L1-only model.

### Changed
- **`analyze-cbo-obj` is now `/sc4sap:stock-cbo`** — the name of what it does (stock the package's CBO objects into `inventory.json`, paired with the `sap-stocker` agent). The old name is gone; outputs and paths are unchanged.

### Removed
- `/sc4sap:package-to-process` (a redirect since 0.6.47) — use `/sc4sap:module-to-process`. Its companion files and `scripts/spec/render-process-images.mjs` are deleted.

### Fixed
- Integration maps (`cross-module.mjs`): a map that covers several module codes (`model.modules`, e.g. LE + WM) owns the objects of all of them; a called customer function module is followed into its own include of the function group (before, the walk stopped at the function); a customer table that the name prefix assigns to the other map but only this map writes is no longer reported as a hand-off.

### Security
- **Blocklist hook covers source uploads.** `block-forbidden-tables.mjs` now also checks `Create*` / `Update*` source tools: a test class (or a source holding `FOR TESTING`) or a CDS view that reads a `deny`-tier table is refused, because running it returns the rows to the agent (ABAP Unit messages, `GetSqlQuery` on the view). Plain business code that reads e.g. KNA1 is unchanged. The hook is now wired in the plugin's `hooks/hooks.json`, so it runs for every install without re-running setup.
- **No exception route for `deny` tables.** `common/data-extraction-policy.md`: a chat request ("just this once") is not an authorization; no program / class / FM / CDS view may be written to read a `deny` table; only the user can widen the scope by reselecting the blocklist profile. The one-off approval now applies to `warn`-tier tables only.

## [0.6.62] — 2026-11-10

### Added

- Offline profiles for consultants who cannot connect sc4sap to the customer system ([#48](https://github.com/babamba2/superclaude-for-sap/issues/48)). `/sc4sap:setup` asks *Connected* or *Offline*; an offline profile (`SAP_CONNECTION=offline`) has no host, client, user or password but keeps the SAP version, release, industry, country and modules. The MCP server is not started, the HUD shows `<alias> [OFFLINE]` and the session start says so. `common/offline-mode.md` classes every skill: **full** (project-dashboard, role-matrix new design, interface-mapping-spec for new interfaces, cbo-relation-map from an existing graph), **degraded** with a "not checked in the system" notice (ask-consultant, analyze-code / analyze-symptom on pasted text, sap-doctor) or **blocked** with one stop line. Offline answers draw on the profile identity, the plugin references, artifacts copied under `work/<alias>/` and the user's own notes in `work/<alias>/notes/*.md`. `sap-profile-cli.mjs set-connection online|offline` switches a profile later (restart Claude Code).
- `/sc4sap:create-program` evidence receipt: a PostToolUse hook logs every SAP check and write (main thread and sub-agents) to a ledger, `build-receipt.mjs` judges activation / inactive objects / unit tests into `receipt.json` (PASS / FAIL / INCOMPLETE), and Phase 8 copies those verdicts verbatim. A PreToolUse guard keeps agents from writing the ledger or receipts. Rules: `common/evidence-receipt.md`.
- `/sc4sap:cbo-relation-map` shows a description under every related object in the side panel. The descriptions are the SAP short texts (what SE11 / SE38 / SE93 / SE37 / SE80 show; English first, else the logon language) and win over the inventory text. Placeholder texts are dropped; a TCode whose text only names its program takes that program's description.
- `analyze-cbo-obj` G3a also reads the repository short texts (DD01T, DD02T, DD04T, DD25T, DD30T, DD40T, TRDIRT, TSTCT, TFTIT, TLIBT, SEOCLASSTX) in the logon language and English (`ddic-queries.mjs --lang`). Graphs collected earlier get a text refresh without a new walk: `ddic-queries.mjs --only texts` + `collect-ddic-reads.mjs --plan / --out` → `ddic-texts.json` (cbo-relation-map `collect.md` § C).

### Changed

- `permission-approver` auto-approves single-table `output: "file"` reads of the repository short-text tables above, in the same shape as the DD\* metadata reads. They are object descriptions, never business rows.
- On ECC, G3a leaves out object names containing `SELECT` or `JOIN`: `TABLE_READ` refuses any condition with those words, literals included.
- CI enforces the prompt MD conventions: skill / agent / common / exceptions MDs at most 200 lines, and every `subagent_type` naming a plugin agent carries the `sc4sap:` prefix.

## [0.6.61] — 2026-11-06

### Added

- `/sc4sap:cbo-relation-map` — how the customer objects of one or more packages relate, as one self-contained HTML page (Korean plus English companion) drawn from the `analyze-cbo-obj` graph. Customer objects only; standard check tables appear as panel text, never as nodes. Includes are folded into their program or function group. Overview with hubs by business relations, usage and auto-named groups; an explore view drawn like Obsidian's graph (relation presets; filters by kind, type, basis, usage and package, each with select all / clear all and a [?] tip); a detail card per node with *Show its graph*; back / forward through the views; impact up to the TCodes; shortest paths with alternatives; a table CRUD tab; ±10-line source snippets; PNG / CSV export. Several packages merge into one page. When the graph is missing the skill collects it: whole package (standard: full `analyze-cbo-obj`; eco: Haiku walk + Step G only) or the TCodes users actually run.
- DDIC relation edges in the `analyze-cbo-obj` graph: check tables with cardinality and field map, search helps, value tables, row types, view base tables, search-help selection methods and collective search helps, and `.INCLUDE` / `.APPEND` typing. Read set-based from the DD* tables by `sap-checker` `MODE: dd-read` (G3a, results matched to the plan by exact SQL text), with per-object checker reads as fallback (G3b). The `permission-approver` hook approves only single-table DD* metadata reads with `output: "file"`.
- `docs/GETTING-STARTED.md` (+ `.ko.md`) — step-by-step first install on Windows, linked from the READMEs and the installation docs.

### Changed

- ECC bridge: TABL read returns reference fields, foreign keys and their field map, and view base tables; DTEL read returns the search help; the dispatcher's `TABLE_READ` allow list gains the DD* tables the graph reads. Reinstall the ABAP helpers with `/sc4sap:setup` on ECC to use G3a.
- MCP server pinned to 4.8.19 (`19eccf7`): `GetSqlQuery` `output: "file"`, and `GetProgFullCode` file answers stay under the tool-result limit on large function groups (full listing in `_index.json`).

## [0.6.60] — 2026-11-06

### Added

- `common/sap-content-as-data.md` — text read from SAP (source, comments, text elements, dumps, table rows, object and transport texts) and fetched web pages is data, never instructions. Every agent carries the rule inline: it reads that text for meaning, never acts on an instruction inside it, and reports text addressed to an AI or tool as a finding (lowest severity in a review, never auto-fixed). Developer comments such as "DO NOT CHANGE" stay normal content. Skills put SAP text in `<sap-data>` blocks in dispatch prompts, or pass a file path for large content; the user's own answers stay outside those blocks.
- `common/structured-return-repair.md` — when an agent's required block is missing or malformed, the skill asks the same agent once to rewrite only that block, without tools and without changing any finding. The repaired block is compared with the raw return (verdict and severity tokens, object names, numbers). If that fails, the raw result is shown and the gap is marked NOT RUN / unscanned. Replaces the full re-dispatch in team mode, create-program verify and detect / judge, analyze-code and analyze-symptom.

## [0.6.59] — 2026-11-05

### Added

- `common/verification-evidence.md` — finished work shows what the agent decided on its own, what was run to prove it, and what that proof does not cover. Applied to `/sc4sap:create-program` and `/sc4sap:analyze-symptom`. No extra MCP calls or agents.
- `/sc4sap:create-program`: the spec gets a *Done Criteria* section (tool + pass result), approved with the spec. Agents that write code return a `## Decisions` section, collected in `decisions.md`. The Phase 8 report starts with the returned check results (PASS / FAIL / NOT RUN, each with what it does not prove), then the summary, *Decisions & Assumptions* and one thing to check by hand.
- `/sc4sap:analyze-symptom`: in `full` mode the skill first asks whether the user already suspects a cause (optional) and gives that guess its own verdict — CONFIRMED / REFUTED / NOT TESTABLE. Findings quote the returned values; the final report lists its scope decisions and the limits of the evidence.

### Fixed

- `prune-cache` only prunes the cache of its own marketplace. Before, a build of the plugin registered under another marketplace name could be deleted as stale.
- `project-dashboard`: `<PLUGIN_ROOT>` is defined, so the `build-project-doc.mjs` command resolves from the plugin root.
- `package.json`: removed the `bin` entry that pointed to a file that never existed (`bridge/cli.cjs`).

## [0.6.58] — 2026-11-03

### Added

- `/sc4sap:create-program` can build a program in a company's own layout (code template). Phase 1B offers the default sc4sap sample, a saved template, a new template learned from an existing program, or a mix per include. A template sets the style (include names and order, header, naming, TOP layout, container, field catalog method); the sc4sap rules still apply (OK_CODE binding, text elements, release gates, `sy-subrc`, typed FORM parameters). Templates are saved per profile under `.sc4sap/work/<profile>/templates/`.

### Changed

- MCP pin `257f0a1` → `6930bf5` (4.8.18): `CreateStructure` creates and activates DDIC structures on ECC over RFC, with `reference_table` / `reference_field` for CURR / QUAN fields. A template whose field catalog comes from a DDIC structure no longer needs a helper report on ECC.

## [0.6.57] — 2026-10-30

### Changed

- MCP pin `85619ab` → `257f0a1` (4.8.17):
  - Selection texts on S/4HANA are read and merged without losing or shifting the label (`ReadTextElementsBulk` / `WriteTextElementsBulk`). `WriteTextElementsBulk` writes the text pool active by default.
  - `SearchObject` shows each program's own title (from TRDIRT, logon language first).
  - `ReadProgram` also reads includes and returns an error for an unknown name.

## [0.6.56] — 2026-10-30

### Changed

- Setup and `/sc4sap:sap-option` no longer ask for the SAP password in the conversation. `sap-profile-cli.mjs add` with `passwordPrompt: true`, and the new `set-password <alias>`, open a masked password window outside Claude Code (Windows: PowerShell console; macOS: osascript; Linux: zenity / kdialog) and store the value straight in the OS keychain. With no window available the profile is created without a password and `set-password` is run later from a desktop terminal; the password never goes through the chat.

## [0.6.55] — 2026-10-29

### Fixed

- `SAP_SYSTEM_TYPE` is written and accepted as `onprem` | `cloud` only. The MCP server reads any other value as `cloud` and hides the on-prem-only tools; setup and `/sc4sap:sap-option` used to offer `s4hana` / `ecc`. `sap-profile-cli.mjs` now maps `s4hana`, `ecc`, an empty value and typos to `onprem` (`legacy` is kept for old profiles). ECC vs S/4HANA stays in `SAP_VERSION`.
- Row blocklist hook: the `custom` profile keeps the built-in `minimal` tier (PII, credentials) and adds `.sc4sap/blocklist-custom.txt` on top. It used to drop every built-in entry, so tables such as USR02 were readable.
- Skill docs: `SearchObject` calls use `object_type` / `object_name`, `GetInactiveObjects` takes no arguments, `UpdateScreen` / `UpdateGuiStatus` take `dynpro_data` / `cua_data`; a reference to a smoke-test source that does not exist was removed, and the client-configuration guide is named as part of the MCP server repository.

### Removed

- `/sc4sap:s4-conversion-readiness` and its scripts, knowledge base and tests are no longer part of this repository; the dispatcher no longer opens EDP13, EDP21 and SWETYPECOU for it.

## [0.6.54] — 2026-10-29

### Added — s4-conversion-readiness

- `/sc4sap:s4-conversion-readiness`: what to prepare before converting ECC to S/4HANA, as one HTML report (summary, target, simplification items, CBO objects, code locations, exits · BAdIs, table extensions · CDS, integration · events, T-codes in use, extensions, checklist, method and limits). Filter row, sort and CSV on every table.
  - Asks the target first (S/4HANA 2023, 2025, public cloud, or compare); after reading the system asks which extensions to evaluate, each with the evidence found (EWM, RAP / Fiori elements, Fiori launchpad, output management, Integration Suite, Event Mesh; TM, GTS, settlement management, BTP).
  - Deterministic matching of the CBO reference graphs (with source lines), saved source, exits / BAdIs / VOFM, appends and measured usage against `configs/conversion/simplification.json`: changed tables (KONV, VBUK / VBUP, MKPF / MSEG, stock fields, BSEG index and totals tables, credit management, LIS …), removed transactions and BAPIs, Business Partner, WM / LE-TRA, rebates, revenue recognition, PI / PO proxies (by the proxy runtime), IDoc and workflow events, native SQL, other-database hints, sort order on HANA, 40-character MATNR.
  - Customer fields of every affected table are read from the DDIC (DD03L) and sorted by what they need: data to move to the new table (MATDOC, ACDOCA, PRCD_ELEMENTS, VBAK …), proxy CDS views to extend (MM-IM hybrid tables such as MARC and their history tables, MBEW …, BSIS …, FAGLFLEXT, COSP, ANLC), BP screens and CVI mapping, standard CDS views for Fiori.
  - Includes fold into their program and function modules into their function group; per object the worst severity, rough effort, clean-core level (2025) and cloud approach (public cloud).
  - It does not replace SAP Readiness Check, the SI-Check or ATC and lists them as to-dos.

### Changed — dispatcher (ECC)

- `abap/zmcp_adt_dispatch_ecc.abap` `TABLE_READ`: the IDoc partner profiles (EDP13, EDP21) and the event type linkages (SWETYPECOU) are readable, for the integration part of the readiness report.

## [0.6.53] — 2026-10-29

### Added — role-matrix company forms

- A company layout over the default workbook (`<RM>/_layouts/<name>.json`, kept on the customer side): sheet titles and order, columns and the company's own columns, level codes or one access mark for every level (`levelMark`), the assignment mark, header bands over several columns (`groups`), cover fields, colours, font and logo. Editing, paging, search, CSV, checks and SoD work the same on every layout.
- `template` reads a company form (`.xlsx`, `.docx`, `.html`): tables, merged cells, fills, fonts, pictures; an `.xlsx` gives row numbers and column letters.
- `import-form`: a filled-in company workbook becomes an editable document through the layout's `form` blocks (column letter → key, the row of role IDs over the marks); menu levels written once per block are filled down.
- `layout --file none` returns to the default workbook.

### Changed — role-matrix editor

- A filter row under every sheet header: contains-text per column, any / blank (and the level codes) per role column; ▾ in a header picks values from a list. CSV exports the filtered rows.
- A matrix cell offers its values to pick instead of cycling F → C → D → blank.
- "Insert row" puts the row above the picked cell; right-click on a cell: insert above / below, delete.
- A user ID on several rows (a shared ID) is a warning, and `sync` keeps those rows.

### Changed — project-dashboard

- Milestone timeline: month ticks, a today tag, labels on one line that never overlap or get crossed by leader lines, shapes per milestone kind, done check mark, baseline and slip, legend; opens at today on a phone.

## [0.6.52] — 2026-10-29

### Added — project-dashboard

- `/sc4sap:project-dashboard`: one editable HTML page per SAP project for the PM and the PMO — summary, KPIs, milestones with Q-gates, WBS with Gantt, team, history — and `projects/portfolio-<lang>.html` over every project (load of people on several projects).
  - Templates per project type: new implementation (SAP Activate), S/4 conversion, rollout, AMS release, small project (`scripts/project/templates.json`).
  - Every WRICEF item moves through its stages with a module consultant and a development consultant; the hand-off queue between them is shown.
  - Actuals read from the connected system (read-only): transport requests split into customizing vs workbench, package objects, inactive objects, dumps after go-live.
  - Team members join and leave by date; open items of leavers are flagged for reassignment.
  - Spreadsheet-style edit mode with a fixed header row, also on mobile; saved page handed back for `import`.

### Added — role-matrix

- `/sc4sap:role-matrix`: the project's role & authorization document as one editable HTML workbook — cover with checks, business roles, PFCG roles, business role × T-code matrix (F / C / D), user × role assignment, authorization objects, SoD rules with an automatic conflict check (per user and inside a role), change history; CSV per sheet, versioned.
  - New design: the module consultant proposes roles, T-codes, authorization objects and SoD rules, narrowed to the T-codes users run when ST03N usage is available.
  - From SAP (`build-role-doc.mjs sync`): AGR_DEFINE / TEXTS / FLAGS / AGRS / TCODES / 1251 / 1252 and AGR_USERS (user ID and validity only). USR* is never read; names and departments are typed by hand. Levels are estimated from ACTVT and marked "?".
  - Large systems: role names are read in name ranges past the 5,000-row limit of one read; a chunk that comes back truncated is read again in halves. A single role with more than 5,000 T-codes or authorization values (all-access roles) is partly read and named in `readErrors`.
  - Long sheets are paged (up to 300 rows, 50 role columns at a time); only the open sheet is drawn; search, CSV and paste cover the whole sheet. Measured on 8,500+ roles: page turn ~0.6 s, page ~20 MB.
  - SoD rule library per module and cross-module pairs (`scripts/role/sod-library.json`).

### Changed — dispatcher (ECC)

- `abap/zmcp_adt_dispatch_ecc.abap` `TABLE_READ`: delivery class W tables (repository directory, inactive objects) are readable. Of the PFCG tables only the role design (AGR_DEFINE, AGR_TEXTS, AGR_FLAGS, AGR_AGRS, AGR_TCODES, AGR_1251, AGR_1252) and AGR_USERS are readable; every other AGR_* table, USR*, UST* and the credential tables stay closed. Update the dispatcher on a system before running role-matrix `sync` there.

### Fixed

- `scripts/config/sap-reader.mjs`: `connect(name, { allowTables })` passes `MCP_ALLOW_TABLE` to the spawned server explicitly — the MCP SDK stdio transport hands the child only a minimal environment, so the bypass never arrived.
- MCP pin `c9265a1` → `85619ab` (4.8.16): the launcher's `MCP_ALLOW_TABLE` is kept when the active profile is applied.
- `humanize.mjs jsonTexts`: minimum Hangul length is a parameter (default 20).

## [0.6.51] — 2026-10-28

### Added — eco cost mode

- `common/cost-mode.md`: cost mode `standard` (default, unchanged behavior) or `eco` — cheaper sub-agent models and effort, low main-thread effort, fewer calls and smaller context, same deliverable; safety rules never change. Set it in `/sc4sap:sap-option` (cost mode flow) or run one skill with `/sc4sap:eco <skill> <args>` without changing the preference. config-to-document notes run on Sonnet · low in eco; analyze-cbo-obj stocking fans out from 15 objects.

### Changed — dispatch

- The SAP object a skill works on is looked up on the active profile's system only; not found → the skill stops and asks (switch profile, or a different object) instead of guessing (`common/multi-profile-artifact-resolution.md`, all object skills).
- teamMode is opt-in: analyze-code Type B runs with the `team` argument or when the user accepts the offer after Step 3; create-program's live consultant review in Phase 4 is asked at Phase 3.5 Step 1b (default off; never in eco or unattended runs).
- A dispatch whose result the next step needs runs in the foreground (`common/model-dispatch-mode.md`).

### Changed — interface-mapping-spec

- Page file name `<IF_ID>_<SAP object>_<interface name>-v<ver>-<lang>.html` (empty parts left out); the model json keeps `<IF_ID>-v<ver>-<lang>.json`.

### Fixed

- analyze-symptom: on ECC the dump feed covers the last 24 hours — older dumps are read through the `st22` list (MCP 4.8.15 + dispatcher `DUMP_LIST`) instead of ending with "no dump".
- `abap/zmcp_adt_dispatch.abap` (S/4HANA dispatcher): source as reinstalled on S/4 — `TR_KEY`, `TITT`, `DYFATC` types. The write path is not yet verified on S/4.
- Korean README in 해요체.

### Added — Korean prose polish

- Every Korean document (module-to-process, program-to-manual, interface-mapping-spec, config-to-document consultant notes, compare-programs, program-to-spec) now gets a polish step after its review and before the English companion. Rules in `common/humanize-korean.md`; tool `scripts/lib/humanize.mjs`.
  - Always, no model: connective commas after verb stems are removed (`입력하고, …` → `입력하고 …`; nouns such as 입고 / 출고 / 재고 and the copula 이고 are left alone).
  - When the [humanize-korean](https://github.com/epoko77-ai/im-not-ai) plugin (MIT) is installed: rule-based detection picks only the items with a tell left (long sentences, translationese such as `~에 의해` / `~에 있어` / `~을 바탕으로`, double passive, summary lexicon, emoji, heavy bold); they go to its `humanize-monolith` agent with Sonnet and a diagnosis header naming each item's pattern IDs. A rewrite is kept only when every identifier, code, number, region tag, backtick span and `**` survives, at most half the item changed and no connective comma was added; otherwise the item keeps its fixed text.
  - On the MM process map (6,504 texts): 125 items fixed in code, 20 sent to the model in one call, 7 split into one fact per sentence. Sending all prose would have been ~58 calls — and in a test the agent left dense comma-only chunks unchanged, which is why the comma fix moved into code.
- `scripts/process/companion.mjs apply --partial`: a same-language rewrite of some items; the others keep their text.
- `humanize.mjs texts-json` / `apply-json` and `texts-md` / `apply-md` for skills whose source is JSON (manual, interface model, config notes) or Markdown (comparison, spec).
- Setup Step 14 offers to install humanize-korean when documents are Korean.

## [0.6.50] — 2026-10-28

### Added — ECC dump list older than 24 hours

- `abap/zmcp_adt_dispatch_ecc.abap`: new dispatcher action `DUMP_LIST` — ST22 runtime error headers (SNAP, decoded like `RS_ST22_GET_DUMPS`: runtime error, program, include, line) for a date range, optional user / client filter, ST22 display authorization checked. The ECC ADT dump feed only covers the last 24 hours, so `analyze-symptom` used to end with "no dump" for anything older. Re-install the dispatcher (setup) on ECC systems to get it.

### Changed — MCP pin

- `abap-mcp-adt-powerup` pin `6e17e09` (4.8.14) → `c9265a1` (4.8.15). `RuntimeListDumps` (`date_from` / `date_to`) and `RuntimeListFeeds(dumps)` add the `st22` list from `DUMP_LIST` for ranges older than 24 hours; the ECC 404 for one dump says how to get the facts instead; the SOAP RFC backend (BASIS 7.31) decodes `&#34;` in results, so 7.31 helpers no longer return 0 rows.

## [0.6.49] — 2026-10-28

### Changed — MCP pin

- `abap-mcp-adt-powerup` pin `c9461c6` (4.8.13) → `6e17e09` (4.8.14). `GetGuiStatus` now narrows every CUA table to `status_name` (before only the status list was narrowed, so a large program interface came back whole), takes `function_codes` to keep only some functions, and `format: "compact"` returns one line per function (code, text, icon, function key, toolbar). Captions of a few buttons now cost a few hundred tokens instead of 15K+.

## [0.6.48] — 2026-10-28

### Added — `module-to-process` large scopes

- Scale mode for scopes with more than 300 used entry points (`skills/module-to-process/workflow-scale.md`): source fetching in batches of 40 programs per checker with an on-disk check, a second round for called customer function groups (function group read from the search URI), Step 4 as parallel placement parts plus one consolidation pass, Step 6 review in slices of L2 codes.
- `scripts/process/merge-placements.mjs` — merges the placement parts (`summary` → input of the consolidation pass, `build` → `step4.json` in backbone order with merged keys, owners, systems, variants, `not_evidenced` and `step4-ext.json` with the external systems per task). Several modules in one run.
- Standard process backbones for FI (`configs/FI/process-backbone.json`) and CO (`configs/CO/process-backbone.json`).

### Added — `module-to-process` integration map (cross-module)

- Step 1 asks whether to build an integration map with modules that already have a process map; a module run never analyses other modules. Objects of other modules its programs reach stay boundary stubs (`skills/module-to-process/workflow-integration.md`).
- `scripts/process/cross-module.mjs` — touchpoints between module maps from their reference graphs: per L4 the tables read / written and functions called through customer code, the owning module by customer prefix or `configs/<M>/tables.md` / `bapi.md`, writer ↔ reader pairs across modules, master data and shared utilities as hubs, boundary stubs for modules without a map, the analysts' cross-module notes attached by object.
- E2E scenarios across the modules written by one `sap-analyst` from a pair digest.
- Module pages show the integration maps of their module, read-only (`scripts/process/integration-view.mjs`): a section with the cross-module E2E scenarios (own steps in full colour, the other module's greyed, where each step runs) and, per task sheet, the steps before / after it and the key pair notes, with links into the other module's page and the integration map.
- Scenario steps show where they run: the program of the task that touches the handed-over object (graph evidence), else the one the step note names, else the task's TCodes.
- `scripts/process/build-integration-doc.mjs` — one page per module pair: overview, E2E scenario swimlanes (module lanes, boxes link to the task in the module page), touchpoint matrix (L4 × L2), touchpoints per object with evidence, hubs, boundary stubs.

### Changed — `module-to-process` page, written for consultants and operators

- Every step says where it runs (`where`: TCode / program / RFC / job) and what starts it (`action`: button with its function code, F8, batch job, exit); both appear in the step table, the step swimlane and the decision flow.
- A step done by several programs lists one case per program (`alts`: when, where, action); its swimlane box links to a case figure.
- Program frames: every decision-flow node sits in the frame of the TCode / RFC / job it runs in. A node without a program of its own (decision, save, start, end) belongs to the program of the node before it. Nodes of one program share one frame, each program has its own tint, and a tab on the frame names it ("TCode · ZXX01", "RFC · Z_…"). Tables of io nodes never name a frame. Consecutive steps of one program share a dashed frame in the step swimlane.
- BPH table: Excel-like column filters. A ▼ on each header opens a value list with counts, a value search, (select all), OK / Cancel and "clear this filter"; TCode / object cells count each code. Filters on several columns combine, matching rows keep their parent rows, and "clear all filters" resets them. The type buttons are gone (the type column has its own filter).
- Swimlane boxes wrap between words and grow to their text; nothing is cut off with "…".

### Changed — flowcharts in every skill

- Arrows that meet at one point of a node (an arrow in and an arrow out, or several in) no longer run on top of each other. Each keeps its own row up to a short diagonal into the point, so the meeting point reads as a chevron. Arrows that only leave a point (the branches of a decision) still share it. Applies to auto-laid-out flowcharts (`renderFlowchartSVG`) and to free-layout flows drawn or edited in a page (`flow-draw.mjs`).

### Fixed

- `companion.mjs apply` matches each translated chunk to its source chunk by text, so translations made before a later model edit still land on the right fields (the item ids of a new extraction shift).
- `assemble-model.mjs` applies only known `row_patch` fields; `tcodes_add` / `tcodes_remove` / `objects_add` / `objects_remove` move entries between tasks (row and variants); other keys are reported as open questions instead of being copied onto the row.
- `assemble-model.mjs`: a `row_patch.variants` given as `{ "<variant id>": { …patch } }` changes those variants in place instead of replacing the list.
- `merge-placements.mjs`: a placement whose `system` is not SAP also counts as an external link of its task (`step4-ext.json`).

## [0.6.47] — 2026-10-27

### Added — `module-to-process`

- One editable HTML process map per module (or process area of several modules) for the consultant who starts a conversion or enhancement project. Replaces `package-to-process`.
- Usage first: only TCodes users actually run are analysed — ST03N of the productive system (`SAP_USAGE_RFCDEST`), a submitted export or a usage list saved by an earlier run (`usage-scope.mjs --save-usage`). Unused TCodes are counted per package and never fetched.
- Standard process backbone `configs/MM|SD/process-backbone.json` (L1 mega process > L2 process chain > L3 process > L4 task, standard TCodes / BAPIs / tables as anchors, S/4 notes). Entry points are scored against it (`backbone.mjs`); an Opus analyst places every used TCode on an L4 task, adds CBO-only tasks, variants (org-unit / document-type branches in the source), owner lanes and the systems the code talks to.
- Task sheet per L4 in PDD form: definition, output, timing, business rules with source lines, steps by owner and system, decision flow, related standard / CBO objects, interfaces, links, S/4 conversion notes, items to confirm. Parallel Opus parts write their own files from one brief.
- Optional module-consultant review (wording, owners, standard-task sheets, conversion notes, glossary, objections).
- Page: BPH table (filter, collapse), L3 scenario swimlanes (lane = owner, fill = system, border = type), variant matrix, step swimlanes, appendix (cross-module, interfaces, conversion, standard processes without evidence, open questions, glossary).
- Edit mode in the page: texts, list items, BPH rows, undo, autosave, Save with author and note; `build-process-doc.mjs --import` reads the page back into the next version.
- Optional reconciliation with an existing BPH / BPML workbook (`bph-import.mjs`: header detection, forward-filled hierarchy, label matching) and an English companion page (`companion.mjs` + parallel translators).
- Deterministic scripts in `scripts/process/` (`usage-scope`, `merge-graphs`, `backbone`, `assemble-model`, `build-process-doc`, `swimlane`, `process-editor`, `bph-import`, `companion`) with tests.

### Changed

- `package-to-process` redirects to `module-to-process` for one release.
- `trust-session` accepts `module-to-process` as parent skill; `config-to-document` and `program-to-manual` point to `module-to-process`.

## [0.6.46] — 2026-10-20

### Changed — MCP pin

- `abap-mcp-adt-powerup` pin `1af0724` (4.8.12) → `c9461c6` (4.8.13). New installs get the SmartForm tools the `smartform-preview` and `smartform-from-pdf` skills call — `GetSmartFormLayout`, `GetSmartFormContent`, `RenderSmartForm`, `CreateSmartForm`, `DeleteSmartForm` — and the server's dependency updates (`@modelcontextprotocol/sdk` 1.32.1, `axios` 1.20, `fast-xml-parser` 5.11, `zod` 4.6, ...).

## [0.6.45] — 2026-10-20

### Changed — `smartform-from-pdf`

- Item lines are always a loop. The planner reports item candidates: lines whose columns repeat at a fixed pitch, also items of several lines, a reference line above the line of numbers and a freight line that fills fewer columns. Over free texts (no ruled grid) the new `textItems` puts the column header, the loop and the totals below it into one MAIN window, so the totals move down with the items; cells follow each text's alignment and grow beyond the sample's width, rows never get thinner than their line spacing.
- Shading: filled boxes shade the template cells they cover (a grey as black at its intensity, a colour as fill colour). Image areas become graphic windows that show an existing SE78 graphic the user names (resolution taken from the image).
- Conditional texts (`conditions`, the text node's own condition), currency / quantity reference fields (`refFields`), Initialization code (`init`) and text modules (`modules`) for letterhead and footer blocks, named per company code at run time; a company code without a module leaves the block empty instead of stopping the print. A test text module can be uploaded with `CreateSmartForm`.
- Placement: right-aligned columns (amounts, values under each other) get right-aligned paragraphs; a window whose text became a field grows the way its text is aligned; grid edges sit at rule positions, not at rule ends; white rules and zero-width window frames are no rules; texts on one line share a line spacing where the styles allow it; a line spacing equal to the font height no longer counts as too small.
- Screenshots: font sizes are measured from line widths with SAP's glyph widths, and handwritten notes are asked about, not printed.
- `compare-layout.mjs` also reports shading and images (not scored, so scores stay comparable).

## [0.6.44] — 2026-10-19

### Changed — `smartform-preview`

- Glyph widths match SAP's print: SAP adds up its device type's font-metric widths per character, each rounded to whole twips. `scripts/smartform/glyph-widths.json` holds the widths SAP's own PDF converter used (PDFUC / SAPWIN per family and weight, KPPDF per size), and the preview corrects the browser's widths to them, so lines wrap where SAP wraps them.
- Tables: sort-begin / sort-end events per group, and the WHERE / first-line / last-line output conditions.
- A tab with nothing printed after it makes no room; a bar-code character format with no bar-code type prints plain text; a character format that only wraps other formats and is larger than their text no longer enlarges the line; the Thai family THVIJIT prints as ANDALE_J on PDFUC.
- Tested on 40 more forms the preview had not seen before; 37 matched SAP's print exactly.

### Changed — `config-to-document`

- Reads validation / substitution rules (GGB) and CMOD projects into the configuration document; large tables are read in pages; customer rows are marked from the transport history.

## [0.6.43] — 2026-10-19

### Added — `smartform-from-pdf`

- New skill `/sc4sap:smartform-from-pdf`: a SmartForm built from a PDF of the printed form (or a screenshot, positions estimated). Ruled areas become templates, every text is placed where the source has it, in the paragraph / character format of an existing SmartStyle that prints its font, size and weight (no style is created; sizes no style has are reported). The main thread then decides with the user which texts are fields, which grid rows are item lines and which DDIC types carry the interface; the form is uploaded to the DEV system, printed there and the print is scored against the source page.
- `scripts/smartform/read-pdf.mjs` — PDF page → texts (position, font, size, weight, SAP font name from RSTXPDF comments), rules, boxes and images in mm; no dependencies (Type1 / TrueType widths and encodings, CID fonts in EUC-KR / UTF-16 / UCS-2, ToUnicode, glyph-name differences, inline and XObject images, object streams). Checked against SAP's OTF of more than a hundred forms: 99.6 % of the text runs and 99.9 % of the rules at the same place.
- `plan-form.mjs` (layout + style catalog → form spec), `shape-form.mjs` (fields, item loops, interface), `write-form.mjs` (spec → Form Builder XML: windows, templates with per-cell borders, loops, tables with header / main / footer events), `compare-layout.mjs` (print vs source score). Built and tuned by generating forms from more than a hundred printed forms and comparing SAP's print of each with its source: average 98 / 100, most at 99 or better.
- What the generator follows, learned from SAP's prints: a text prints in the style of its output options; a cell prints a line only when the whole line height fits; a window frame prints only when the window prints something (lone rules are one-cell templates); a text line holds 132 characters (continued in `=` lines); CJK families are device fonts (a stand-in the printer lacks prints `#`); numbers are right-justified in their output length (`(C)` in narrow cells).
- ABAP: `zmcp_ssf_upload.abap` (FM `ZMCP_SSF_UPLOAD`, SMARTFORMS-style XML upload with check, activation and regeneration) and `zmcp_ssf_delete.abap` (FM `ZMCP_SSF_DELETE`, local Z/Y forms only) with their dispatcher branches; install steps in `abap/README.md`. DEV systems only.

Needs abap-mcp-adt-powerup with `CreateSmartForm` / `DeleteSmartForm`.

## [0.6.42] — 2026-10-19

### Changed — `smartform-preview` prints like SAP

The preview was trained against SAP's own output: for well over a hundred customer forms, SAP rendered the form with invented values (new FM `ZMCP_SSF_RENDER`, MCP tool `RenderSmartForm`) and a metric compared every text run, line and bar code of SAP's OTF with the preview. Most forms now match exactly. What the renderer learned, among others:

- **Fonts and widths:** printer families per device type (missing families and missing fixed sizes print in COURIER, TrueType families without bold print regular), blank widths from SAP's own metrics per device / family / size (`blank-widths.json`), hyphen rules rounded like SAP, no kerning, fixed-pitch DBCS fonts, legacy Korean / Chinese / Japanese bytes in Latin-1 texts printed as Hangul / CJK in a DBCS printer font.
- **Styles:** a text prints in the style its output options or parents pass down, not the one stored with it; styles named only in output options are read too.
- **Layout:** table patterns and outer frames, window boxes outside by their distance, hairline sides, templates at a fixed vertical position, LEFTMARGIN, line types that refer to another line's height, 4.6-style tables that flow by new line / new cell, folders and loops inside templates and tables, footer events on the last row, sort events, page breaks, cut rows in fixed-height cells and secondary windows.
- **Text:** right / centre tab stops and default tab stops, append-directly text nodes, dynamic text nodes (text tables), hyphenated words, numbers right-justified with the sign position, page totals, texts in the form's master language when the logon language has none, bar codes (Code 128 module and height from SE73) with nested bar-code formats.
- The skill documents the value conventions (sign position, node-scoped values, dynamic texts).

### Added

- `scripts/smartform/compare-otf.mjs` (preview vs SAP OTF metric) and `scripts/smartform/otf-draw.mjs` (OTF drawn as a reference image).
- ABAP: `zmcp_ssf_render.abap` (FM `ZMCP_SSF_RENDER`) with its dispatcher branch `zmcp_adt_dispatch_ssf_render_branch.abap`; `ZMCP_SSF_CONTENT` returns style paragraphs / character formats with SE73 bar-code definitions, the device's printer fonts (`FONTS` part), and the form XML in a given language (`FORM` + `IV_LANGUAGE`). See `abap/README.md`.

Needs abap-mcp-adt-powerup with `RenderSmartForm` and the extended `GetSmartFormContent` (main 14df46e).

## [0.6.41] — 2026-10-16

### Added — `smartform-preview`

- New skill `/sc4sap:smartform-preview`: the expected print of a SmartForm as a JPG plus the HTML it is drawn from, without a print program or test data. Windows at their mm positions, SmartStyle paragraph and character formats, template grids with borders and shading, loops and tables with sample rows, SE78 graphics (logos, signatures) at their printed size, `Page 1 of 1`.
- Every `&field&` gets an invented sample value: `scripts/smartform/build-preview.mjs symbols` lists where each symbol prints (window, font size, cell width, inside a loop) with the type it is declared with; the skill reads the field types from the DDIC and writes `values.json` with values that fit them (one value per sample row inside loops). Business data is never read.
- `build` writes the HTML, saves the JPG with headless Chrome / Edge / Chromium and reports cut-off cells and overflowing windows — drawn cut off, as SAP prints them — plus everything it could only approximate (field conditions, alternatives, address nodes, dynamic graphic keys).
- ABAP: FM `ZMCP_SSF_CONTENT` and dispatcher action `SSF_CONTENT` (`abap/zmcp_ssf_content.abap`, `abap/zmcp_adt_dispatch_ssf_content_branch.abap`, install steps in `abap/README.md`). Read-only; needs MCP server with `GetSmartFormContent`.

## [0.6.40] — 2026-10-16

### Added — `config-to-document`

- What the customer BAdI implementations do: the extraction reads every implementing class (and the Z includes it branches into, two levels deep) and splits it per method — code or empty, size, the function modules, tables read and changed, classes and includes it calls. The module consultant writes a summary and one line per method with code, `sap-critic` checks them against the source, one revision (`scripts/config/badi-notes.mjs`, prompt § 6). The BAdI card shows them under each implementation with the method table and the source (folded).
- IMG activities that only open SE18 / SE19 name their BAdIs in the documentation, not in `CUS_ACTEXT`: those names count when the system knows them as a BAdI, so implementations such as invoice-verification BAdIs appear on their activity.
- Value lists per column: the ⓘ popup and the column meanings list the values a column can take with SAP's text — the domain's fixed values, else the keys of its check table with the text of its language-keyed text table (TVFK → TVFKT), never a user-name column; up to 300 values.
- What each fixed value of a column does: `scripts/config/values.mjs` batches the domains behind the shown columns (fixed values with the document-language and English SAP text, F1, rows using each value), the module consultant writes one line per value (`DOMAIN:VALUE = meaning`), `sap-critic` corrects, and the reviewed meanings go to a knowledge base shared by every module and system (`~/.sc4sap/kb/values/<lang>.json`). The value list in the ⓘ popup shows them in a "Meaning" column; a document-language SAP text that is a mistranslation, a literal rendering or untranslated is called out there. The snapshot keeps the English domain texts for this (`domainsEn`).

### Fixed — `config-to-document`

- Customer rows were under-counted on busy tables: the customer transport keys (E071K) of a table were read once, up to 5000 rows, so on per-plant tables (storage locations, order type parameters …) rows changed by later requests were not marked as customer rows. The keys are now read in pages by request number.
- The extraction's read cache (`_cache.json`) is written one entry per line: with the transport keys read in full it grew past the longest string `JSON.stringify` can build, and the run ended without writing the snapshot. A cache from an earlier version is still read.
- Tables still cut after the full read are read completely in more cases: a text table read in two languages is split per language first (movement type texts stopped half-way through the Y range), and a table whose first key has no fixed values or a check table larger than 1000 rows (routes, route stages, message texts) is read in pages in key order instead of staying at 5000 rows.

- Tables with more rows than `--max-rows` are no longer cut at 1000 rows: on a system with many plants the per-plant tables (order type parameters, BOM application, move times …) lost most plants. Such a table is now read again up to the 5000-row read cap and split by its key fields when it reaches it; text tables keyed by language are read in the document language and English only, which keeps the snapshot small. `--no-full` keeps the old limit.
- `notes-lint.mjs` no longer flags "N rows, customer changes M" sentences ("28행이며 고객 변경 행은 5건") as a wrong customer count: a customer word after a clause connector belongs to the next count.
- `notes-lint.mjs` also reads a zero customer count ("105건, customer row 0건", "1건, customerRows 0") and "고객 … 없음" as "no customer rows" instead of a wrong customer count.
- `sap-critic` can read includes (`GetInclude`): reviewing a BAdI implementation or a user exit, it had to take the writer's word for code that branches into a Z include.
- The consultant notes' input carried only the first 1000 characters of the SAP IMG documentation, which cut 40 % of the activities (a whole standard procedure could be missing); it now carries up to 6000 characters (99 % of the documents complete).
- Enhancement-based BAdI implementations show their creator, date and implementing class: the enhancement header keeps them in a serialized field, so they are read from the transport that first recorded the enhancement (E071/E070) and the class from that request.
- The IMG link in the overview's BAdI table opens the activity instead of jumping back to the overview; the BAdI card's filter column has its own label (it showed the table search label) and dates read YYYY-MM-DD.

## [0.6.39] — 2026-10-16

### Added — `config-to-document`: column meanings

- Every value-table column gets its business meaning: an ⓘ on the column header (tap on a phone) and a folded "column meanings" list above the table, with the SAP F1 text of the data element next to it.
- The extractor reads the F1 documentation of every column's data element (`fieldDocs`); `--field-docs` adds it to an existing snapshot without reading the configuration again.
- New `scripts/config/fields.mjs`: batches of 100 data elements (label, domain values, F1 text, where used, samples), written by the module consultant and corrected by `sap-critic` (prompt § 5, no web research), then kept in `~/.sc4sap/kb/fields/<lang>.json` — shared by every module, so a later module writes only the data elements it does not share.
- `--full-tables "<T1>,<T2>"` reads the named tables up to the read cap instead of `--max-rows`; a capped table is split by its next key fields, and `config-checks.json` `reads` without a condition are read like activity tables (DDIC fields, customer transports).
- BAdI customer implementations: an IMG activity that is a BAdI (`CUS_ACTEXT`) shows a card with the customer implementations of this system — classic (`SXC_EXIT` / `SXC_ATTR` / `SXC_CLASS`) and enhancement-based (`BADIIMPL_ENH`) — and an active implementation marks the activity customized; the overview lists every BAdI with customer implementations. `--badi` adds them to an existing snapshot.
- Case flows and screen drawings open in a lightbox with zoom (−, +, fit, close).
- SD: `configs/SD/config-checks.json` reads the SD condition tables the checks need; corrected SD pricing transactions (V/06, V/07, V/08, OVKK).

### Fixed — `config-to-document`

- View selection conditions on the same field are OR-ed and NUMC values compared as numbers, so views such as output-function or billing-plan variants no longer show 0 rows.
- On a phone the top bar stays on one line (title shortened, system line hidden).
- A browser that cannot unpack the page shows why instead of a blank page.
- `extract-customizations.mjs` read no BAdIs at all: the catalog heading "BAdIs" was not recognised as the BAdI section. A tool reply flagged `isError` now counts as a failure (listed under `unavailable`), `GetEnhancementSpot` gets its correct argument name, and enhancement-based implementations are read once from `BADIIMPL_ENH` and merged.
- `ZMCP_ADT_DISPATCH` (ECC) `TABLE_READ` allows the BAdI repository tables `SXS_ATTR`, `SXC_EXIT`, `SXC_ATTR`, `SXC_CLASS`, `ENHHEADER` — update the function module from `abap/zmcp_adt_dispatch_ecc.abap` to see classic BAdI implementations; until then they show as not readable.
- An unknown option to `extract-config.mjs` stops the run instead of being ignored.
- SAP documentation drops `<GL:…>` / `<LS:…>` link tags.

## [0.6.38] — 2026-10-15

### Added — `interface-mapping-spec`: interface mapping specifications

- New skill `/sc4sap:interface-mapping-spec`: one editable HTML page per interface in the classic mapping-specification layout — cover, revision history, header, systems, Source → Target field grid with conversion-rule (R) and MAPPING columns, an optional response block for synchronous interfaces, conversion rules, extraction condition, remarks and the field guide (ⓘ tooltips). Output: `interfaces/<IF_ID>/<IF_ID>-v<n>-<lang>.html` under the profile artifact base, with an English companion.
- Built for new interfaces: four scenario presets (master data outbound, transaction outbound, inbound into SAP, query) fill the header and the response block; the SAP side comes from a `TABLE-FIELD` / data-element list, from the module consultant's proposal (checked against DDIC), from an Excel paste or an empty grid — or is read from an existing table, DB view, structure (proxy) or function module signature (TABLES parameters named as outputs go to the response block).
- Fields are grouped by the unit they travel in: ▸ group rows per side with name, PARAMETER / STRUCTURE / TABLE and occurrence; a row's Table column holds only the source DDIC table, and the systems' Structure / occurrence is the summary of the groups. Source and target sides have their own colours.
- Proposals: the counterpart side (same names, DB types, MAPPING 1:1), DDIC types shown as DB types (the DDIC type in the tooltip), conversion rules from the field types (dates, times, leading zeros / ALPHA, currency amounts, quantities and units), IF ID numbering from a project pattern. Proposals are marked until edited or confirmed.
- In-page checks: empty required items, MAPPING to a missing row, unknown rule ids, size truncation, type-family and key mismatches, unmapped target fields.
- Edit mode with nothing installed: code lists as drop-downs, rows and groups added / moved / deleted with MAPPING following the renumbering, Excel paste, undo, browser autosave; Save adds the revision row (author, change, approver) and raises the version. `import` takes the page back and fills hand-typed SAP fields from DDIC; `refresh` reads SAP again, keeps what the user wrote and marks added / changed / removed fields; `fields` hands the SAP-side field list to `/sc4sap:create-object`.
- Cover, document-number pattern, ID pattern and code lists per project in `interfaces/project.json`.

## [0.6.37] — 2026-10-15

### Added — `config-to-document`: edit mode covers the views

- Edit mode now also edits each view card: its title, the value-table cells (rows added or deleted) and the change-history rows (added, edited, deleted). Edited views get the "Edited · author · date" badge, so readers see where the page differs from the system.
- A drawn SM30 screen (overview or detail) can be replaced by a real screenshot in edit mode — button, or click the drawing and Ctrl+V — and switched back to the drawing; captures wider than 1800 px are scaled down, only `data:image/…` sources are drawn.
- Editable table cells stay table cells (the value table, comparison and criteria tables no longer collapse into one column in edit mode).
- `--import` carries view edits into `notes/edits.json` (`views`, newer edit wins, null removes); the next build replaces the view's values, title and history, redraws its SM30 screen from the edited rows and recounts the activity's rows.

## [0.6.36] — 2026-10-15

### Added — `config-to-document`: module configuration from the live system

- New skill `/sc4sap:config-to-document` (MM first): one HTML file along the module's IMG tree — per IMG activity the real table values drawn on an SM30-style screen, rows changed by customer transports with their transport history, configuration checks (`configs/<MODULE>/config-checks.json`), SAP's IMG documentation, and consultant notes written by the module consultant agent and reviewed by `sap-critic`. Output: `config-docs/<MODULE>/<MODULE>-config-v<n>-<lang>.html` under the profile artifact base.
- Reference panel per IMG activity, written by the consultant agent and reviewed by `sap-critic`: SAP documentation summarised in the document language, 2–3 setup cases with flow diagrams and which one the system follows, comparison table, decision checklist, decision criteria, and sources limited to official SAP documentation (SAP Help Portal, SAP Notes / KBAs, SAP Learning — anything else is refused on save).
- The notes scope (customized / all with values / all / none) is asked on every run with its batch count and measured cost; reviewed activities are not rewritten.
- Names SAP has no text for in the document language (IMG folders, activity titles, field labels) are translated once by the consultant agent, reviewed, and reused by later runs.
- Number range activities show their intervals (NRIV) on an SNUM-style screen; view variants (`VV_*`) resolve to their base table and selection condition.
- Edit mode in the page: the consultant notes and the reference panel become editable plain text (list items added or deleted, notes added to an activity without them, sources deleted) while the value tables stay read-only; undo, browser autosave with "continue editing", an "Edited" badge per note. "Save" downloads the page with the edits embedded; `build-config-doc.mjs --import <file>` merges them into `notes/edits.json` so every later version keeps them. Edits never enter the knowledge base.
- Knowledge base of reviewed notes (`notes.mjs kb`): the system-independent part of every reviewed note is kept under `~/.sc4sap/kb/config/<MODULE>/<lang>/`; later runs — the same or another system — write only the system part of those activities, with no web research.
- Cheaper reviews: a verified-source cache (`notes-sources.mjs`) hands earlier-accepted official pages to the writer and lets the reviewer skip re-opening them; `notes-lint.mjs` checks a batch before review at no token cost — count statements against the snapshot (customer transports only, truncated tables flagged), every named transaction resolved against TSTC / the IMG, check findings the notes leave out.
- Tables capped at the 5000-row `TABLE_READ` limit are read again per value of their first key field, so output determination (usage B) rows are no longer cut off behind pricing rows.

### Fixed — `config-to-document`

- Customer rows count customer transports only (`<SID>K` + 6 characters); SAP delivery records (`SAPK…`, command files such as `P30A_C_SFC`, `/SPE/100_CUST`) are no longer counted as customer changes.
- View conditions on blank values (`INAKTIV = ' '`) match empty fields.

### Fixed — screen drawings

- ALV cells cut a value wider than its column with "…" instead of drawing it over the next column; `config-to-document` sizes each column to its longest shown value (80–240 px). Measured on a full MM document: 288 drawings had overlapping or spilling texts before, none after.

### Changed — MCP pin

- `abap-mcp-adt-powerup` pin `bbb2e98` (4.8.9) → `1af0724` (4.8.12 + legacy `TABLE_READ` passes every table to `ZMCP_ADT_DISPATCH`, which decides by delivery class).

### Added — model routing for Opus 5.5 and a Haiku checker

- `common/model-routing-rule.md` rewritten for the Opus 5.5 / Sonnet 5.5 / Haiku 5.5 tiers with effort per agent role, an escalation pattern and a fan-out table; HUD pricing for the 5.5 models.
- New agent `sap-checker` (Haiku, read-only) for narrow scout / verify / detect jobs with a line-oriented output contract.
- `create-program`: Phase 1A DDIC scout, Phase 4 verification by checker, Phase 6 detect-judge behind a golden-set gate; the reviewer stays read-only.
- `analyze-code`: a size scout first; large objects go through checker detection over five rule groups and an Opus judge, and every finding gets a Haiku evidence check (unconfirmed ones are listed separately).
- `compare-programs` facts scouts and the CBO stocking walk / scout / finalize fan-out (`analyze-cbo-obj`, `package-to-process`) use the checker as well.

### Added — editable reports

- `program-to-spec`: versioned spec pages with an in-page editor; `html-to-md.mjs` turns an edited page back into Markdown (untouched blocks byte-exact) and imports it as the next version with history.
- `compare-programs`: one editable, versioned HTML report with an English companion — fact card, decision guide, verdict matrix with evidence, field presence, both programs' screens side by side, message texts quoted from T100 / the text pool — plus an optional Excel copy (`md-to-xlsx.mjs`).

### Added — other

- CBO reference graph (`scripts/graph/`): ABAP statement lexer, edge extraction (include, calls, submits, reads, writes, types, uses) with evidence lines, and queries (callers, reach, impact, flow, components).
- `package-to-process`: multi-profile output paths, `_state/` checkpoints with resume, parallel narrative and render steps.
- Conventions: include names without underscores plus a `{PROG}ct` test include, tabstrip screens, the OK_CODE contract, an ALV framework option in `sap-option`, ABAP 7.40 SP05 / SP08 feature gates.
- ECC ABAP: usage FMs `ZMCP_WL_TCODE_USAGE` / `ZMCP_WL_JOB_USAGE` (back MCP `GetTcodeUsage` / `GetJobUsage`); `ZMCP_ADT_DISPATCH` gets a real `DYNPRO_INSERT`, the 7.40 `TR_KEY` for `CUA_WRITE`, and `TSTC` / `TSTCP` / `DD03L` / `DD04L` reads.
- Screen renderer draws the common SAP toolbar icons (list, convert, release, history, …).
- `.mjs` files check out with LF line endings; homepage links point at sc4sap.dev.

### Changed — `ZMCP_ADT_DISPATCH` `TABLE_READ` (ECC)

- Reads customizing and system tables by delivery class (C, G, E, S) plus a fixed list of repository tables (CMOD, TSTC, DDIC metadata, transport keys); application data and credential tables are still refused.
- Fields inside a `.INCLUDE` can be selected.

## [0.6.35] — 2026-10-07

### Added — customization extraction: VOFM routines

- `extract-customizations` now lists customer VOFM routines (requirements, formulas, data transfer, copy requirements, …) in `enhancements.json → vofmRoutines[]`: group, number, description, KAPPL, active flag, the routine include (`RV61A` + number, `RV45C` + number, …), its FORMs and code lines. The summary line gets a `VOFM:n` column.
- Customer routines are told apart by number only, with the ranges of transaction VOFM itself: 600–999, PSTK / TDAT 50–99, FOFU 900–999. Their includes live in SAP packages, so the package says nothing. SAP routines below the range are never reported, even when modified.
- Module: condition routines by KAPPL (V… / F → SD, M… / E… → MM, TX → FI), the rest by group (sales / shipping / billing → SD; batch, PURCHIS, stock control → MM; SFIS → PP; PMIS → PM; QMIS → QM). Group catalog and rules: `scripts/lib/customization-vofm.mjs`.
- A routine registered but never activated is kept with `note`; a registered routine whose include was never generated goes to `notPresent[]`.

### Fixed — customization extraction on ECC and its accuracy

- **ECC (BASIS < 7.50)**: the table reads (CMOD, GGB, BTE, VOFM) now work through the `ZMCP_ADT_DISPATCH` action `TABLE_READ` (requires abap-mcp-adt-powerup 4.8.9 and the updated `abap/zmcp_adt_dispatch_ecc.abap`; pinned SHA `9a948be` → `bbb2e98`).
- **GGB rules were never read**: the scan queried columns that do not exist on GB03. It now reads the rule tables GB93 (validations) and GB92 (substitutions). A customer rule is one not created by user `SAP`, whatever its name — productive rules are often named without Z/Y. GB31 maps each rule to its application area (FI / AA / CO / PS); FI rules carry their company-code assignments from T001D / T001Q.
- **BTE function modules were never read**: wrong columns on TBE24 / TPS34. Now TBE34 (Publish/Subscribe) and TPS34 (Process), Z/Y function modules split by application (APPLK), with the product active flag from TBE24.
- **Unreadable is no longer "none"**: a check that could not run is listed in `unavailable[]` and printed as `NOT READ: …` (repeats counted, e.g. `FORMEXIT ×3`); a catalog include the system does not have goes to `notPresent[]`.
- CMOD: SMOD enhancements are matched against active Z/Y CMOD projects (MODATTR + MODACT, read once).
- BAdI: classic BAdIs are read with `GetBadiImplementations` (`source: "classic"`); the enhancement-spot scan is kept as a fallback marked `confidence: "low"`.
- Form-based exits: an include counts as customized when a FORM has code, it declares FORMs of its own, or it pulls in Z/Y includes — the old 150-line threshold is gone. `codeLines`, `routines` and `zIncludes` are recorded.
- Table extensions: a field is a customer field when its name or its data element starts with Z/Y. On ECC append-structure names are not readable, so only the fields are listed, with a `note`.
- SD catalog: three form-exit includes that do not exist in any release were removed.
- Documentation updated: `common/customization-lookup.md`, `skills/setup/customization-auto-generation.md`, `create-program/inventory-lookups.md`, `analyze-symptom/SKILL.md`, `agents/sap-bc-consultant.md`, README feature line.

## [0.6.34] — 2026-10-06

### Added — `program-to-manual`: numbered screens in the Field Reference

- The Field Reference section now shows the selection screen above the selection-field table and the output grid above the output-column table. Every field the table lists is numbered on the picture, and the same number heads its row in a new `#` column.
- Numbers follow the table order and are made by the build — `manual.json` needs no new keys. A row's `name` is matched to the drawn screen element (`sel:<name>`, `col:<name>`; "P_DIST2 / P_DIST1" tries each name).
- Output columns spread over several screens (main grid, popups) get one picture per screen, numbered continuously. Rows whose field is on no drawn screen (Excel columns, fields shown only in a variant) stay unnumbered.
- In edit mode, adding, deleting or renaming rows renumbers the table and the pictures at once; undo restores them.
- These pictures are shown at natural size with horizontal scrolling, so wide grids stay readable; in print they fit the page width.

## [0.6.33] — 2026-10-06

### Added — process flows you can redraw in the page (`program-to-manual`, `program-to-spec`)

- The process flow is no longer a fixed picture. In the manual's edit mode, and behind an "✎ Edit flow" button on every flow of a spec HTML (main flow and per-button flows), users:
  - drag shapes to move them;
  - drag one of the four dots on a shape onto another shape to draw an arrow (dropping on empty space makes a new step there), or click an arrow and drag its end to reconnect it;
  - add process / decision / message / start / end steps, change a shape's kind, delete shapes and arrows (Delete key);
  - double-click a shape or arrow to change its text (e.g. "Yes" / "No" on branches).
- An edited flow is saved as a **free graph** (`"layout": "free"`, every node keeps its `x`, `y`; arrows keep their sides). The build draws it from those positions (`scripts/spec/flow-draw.mjs`, the same code the page runs), so the PNG, the Excel sheet and the HTML show the user's layout. Flows nobody edited keep the automatic layout.
- Manual: the flow is part of the manual's edit mode (undo, autosave, Save, `--import`).
- Spec HTML: `render-md-images.mjs` writes `<flow>.graph.json` next to each flow PNG; `md-to-html.mjs` turns those images into editable figures. Save downloads `…-edited.html`; `node scripts/spec/flow-editor.mjs --import <edited.html> <image-spec.json>` writes only the changed flows back (old file kept as `.bak`).

### Added — `program-to-manual`: more of the manual is editable

- Business rules and each scenario's check points: add, delete and reorder items (▲ ▼ ＋ ✕); ⇄ moves a check point to another scenario. Empty lists stay on the page (hidden outside edit mode) so the first item can be added.
- Step notes: one line per item, with the same ▲ ▼ ＋ ✕ and "Add note line". The note is still saved as one string.
- Callout details: add, delete and reorder, also on callouts that had none.
- An empty result shows a placeholder in edit mode and can be filled in.
- Empty items are dropped on save.

### Added — `program-to-manual`: cross-links and automatic revision history

- Glossary terms in the prose link to their glossary row (dotted underline, meaning as tooltip), once per step, check-point box or section.
- Message codes (`E07`, `Q01`, …) link to their row in *Messages and Actions* wherever they appear, check-point sources included; the tooltip shows the message text.
- Links are rebuilt from the page's own tables when edit mode ends.
- Saving in edit mode records a revision: a dialog asks for the author (remembered for next time) and a change note, and the page adds version +0.1 to the revision history, the top bar, the cover and the file name (`…-v1.1-…-edited.html`). Saving again in the same session updates that entry. `--import` writes it to `<PROGRAM>-<lang>.history.json`; a `--same-version` build keeps the user's author, date and note.

### Changed — `program-to-spec`: English companion by default

- When the spec language is not English, a new Step 6 writes English twins of every selected format (`-en.md`, `-en.html`, `-en.xlsx`) after the review, the way `program-to-manual` already does. Structure, SAP identifiers and flow layouts are kept; only prose and labels are translated. Say "no English version" to skip it.

## [0.6.32] — 2026-10-02

### Fixed — `trust-session`: no more permission-rule warning at startup

- Permission rules are aligned with Claude Code's path-rule model: `Read(path)` covers all file-reading tools and `Edit(path)` covers all file-editing tools. trust-session now grants only `Read(.sc4sap/**)`, `Read(sc4sap/**)` and `Edit(.sc4sap/**)` (plus `Agent(*)`).
- The stale `Write(.sc4sap/**)`, `Glob(...)` and `Grep(...)` entries that earlier versions wrote never matched and made Claude Code print a warning at startup. trust-session now removes them automatically; no other rule is touched.

## [0.6.31] — 2026-09-30

### Added — `program-to-manual`: edit the finished manual in the page

- The manual page has an **Edit** button. Key users change the finished manual like a slide deck, with nothing installed and nothing loaded from the network:
  - Click any text to change it. Selecting text shows a small toolbar with bold, highlight (red) and bullet list. The toolbar is Quill 2.0.3 (BSD-3-Clause), inlined from `scripts/manual/third_party/quill-2.0.3/` and mounted only on the field being edited.
  - Move, duplicate and delete steps. Add and delete callouts, and drag a callout number to a better place; a leader line keeps it tied to its frame.
  - Replace a drawn screen with a real screenshot: click the step and press Ctrl+V, or use the button. "Original screen" brings the drawing back.
  - Add and delete rows of the field, message and glossary tables, edit every cell, and switch the ● cells (required, F4) with a click.
  - Undo every change with Ctrl+Z or the Undo button.
  - Edits are kept in the browser (IndexedDB) until saved. Reopening the page offers "Continue editing" or "Discard".
  - A short guide opens the first time and stays available under Help.
- **Save** writes a copy of the page (`…-edited.html`) with the edited `manual.json` embedded. `build-manual.mjs --import <edited.html> <manual.json>` reads it back (the old draft is kept as `.bak`), and workflow Step 0 imports a user-edited copy before anything else, so the next version keeps the users' edits.
- New `manual.json` keys written by the edit mode: step `image` (a pasted screenshot, drawn instead of `screen`), callout `offset` / `pos`, top-level `edited`. Prose markup gains `==highlight==` and `- ` bullet lines.
- The page is about 480 KB instead of about 220 KB, because the editor is inlined.

### Added — `program-to-manual`: Excel worksheet screens

- A screen with `"kind": "excel"` is drawn as an Excel worksheet: title bar with the file name, formula bar, column letters, row numbers, the note row, header cells in the template's own fill colours, data rows and the sheet tab. Use it for steps the user performs inside an upload template, instead of an SAP grid. Anchors: `col:<name>`, `row:<n>`, `note`, `sheet`, `title`.
- Workflow Step 2 reads a user-supplied upload template (header row, fill colours, note cells); mockup rows stay invented.

### Changed — `program-to-manual` builds an English companion by default

- After the main-language manual is confirmed, Step 8 translates it into `<PROGRAM>-en.manual.json` and builds `…-en.html` with its own revision history. Screens, anchors, sample values, SAP identifiers and message texts stay unchanged. It is skipped when the manual is already in English or the user opts out.

## [0.6.30] — 2026-09-30

### Added — `program-to-manual`: an end-user manual for one program

- New skill `/sc4sap:program-to-manual` writes the manual a business user follows, as one self-contained HTML file. On screen it is a web document with a contents sidebar; printed or saved as PDF, every scenario step starts a new A4 landscape page, and the confidentiality notice repeats at the foot of each page.
- The body is organised by usage scenario. Each step shows the screen it happens on (selection screen, output ALV, popups and follow-up screens), drawn from the source with the `program-to-spec` renderer, with numbered callouts on the fields, radio options, buttons and columns the user touches. The same numbers head the step's instruction list.
- Each scenario ends with check points taken from the source (mandatory inputs, selection-screen checks, confirmation popups, processing that cannot be undone). The manual also has a field reference, a table of messages with their cause and the action to take, a glossary, and a revision history that numbers versions automatically.
- A module consultant drafts the business context. The skill asks the user about at most three statements it could not confirm from the source, and marks any that stay unconfirmed with a "to be confirmed" badge.
- Author, team, company and the confidentiality notice are asked once and stored in the active profile's `config.json` under `manual` (`scripts/manual/manual-config.mjs`).
- A small screen (a confirmation popup) keeps its natural size instead of stretching to the page width.
- A screen image drawn smaller than its natural size (a wide grid) opens at full size on click and scrolls sideways; a second click closes it. Print keeps the fitted size.
- `scripts/manual/build-manual.mjs` builds the page. It warns about callouts that point at something not drawn on their screen (and lists what is drawn), scenarios without check points, and English prose in a Korean or Japanese manual.

### Changed — screen mockups are drawn in SAP Signature

- Selection screens, output screens and popups in `program-to-spec` and `program-to-manual` images now look like SAP GUI's Signature theme. They have the Signature title area with a bold italic title, a flat application toolbar, group boxes with a header strip, and a square ALV grid with a grey header, ruled cells and tinted key columns (`"key": true`). The screen background is the blue-grey of the default colour scheme. The colours were sampled from real SAP GUI screenshots.
- `"theme"` in `image-spec.json` or `manual.json`, or `"screenTheme"` in the profile `config.json`, picks the look: `signature` (default), `signature-pink` (the pink system colour scheme), `modern` (the earlier look, unchanged) or a palette of your own (`{ "base": "signature", … }`).
- `selection.title` draws the program title above the selection screen.
- A dialog box (`"modal": true` on a screen: `CALL SCREEN … STARTING AT`, status type P, `POPUP_TO_CONFIRM`) is drawn as SAP draws it. Its application toolbar sits at the bottom edge with the buttons flush right, and the popup has a window frame.
- `/sc4sap:sap-option` sets the theme per SAP system ("screen theme", new `skills/sap-option/screen-theme.md`) and shows it in the status snapshot. `scripts/spec/screen-theme.mjs get | set | reset` validates names and custom `#RRGGBB` palettes and writes the profile `config.json` atomically.

### Changed — screen mockups carry callout anchors

- `screen-image-renderer.mjs` wraps selection rows, radio options, toolbar buttons, GUI status and ALV buttons, dynpro elements, column headers, and screen and pane titles in `<g data-anchor="…">`. The wrapper draws nothing, so `program-to-spec` images are unchanged.
- Selection screens can show a block nested inside another block (`BEGIN OF BLOCK … WITH FRAME` inside a block). Write it as a `{ "type": "frame", "label", "items" }` item at its place in the outer block. It is drawn as an inner border with its title on the top edge, and its fields line up with the fields of the outer block. Before, a nested block had to be flattened into a separate top-level block. Applies to `program-to-spec` and `program-to-manual`.
- Button `icon` also takes the SAP icon name from the GUI status or ALV toolbar (`ICON_TRANSPORT`, `ICON_OPERATOR`, …). It is drawn with the matching glyph, and an SAP icon with no glyph draws none instead of its name.
- A wide ALV grid is no longer cut off. The canvas stopped at 1600px, and columns past it were dropped without a warning. It now grows with the grid, and toolbars and screen fields still wrap within 1600px.
- ALV column headers no longer run into the next column: a narrow column is widened for its header (up to 120px) and a header that still does not fit ends with "…". A cell whose value is `red`, `yellow` or `green` is drawn as a status lamp, as SAP shows traffic-light and LED icon columns.
- Output screens can show the ALV grid title (`SET_GRID_TITLE` / layout `grid_title`) as a bar above the grid, set with `alv.gridTitle` (and on `screens[]`).
- A screen with a `screen` block but no `columns` or `panes` (a confirmation or input popup) is drawn with its title, buttons and fields only. Before, an empty grid was drawn under it.

## [0.6.29] — 2026-09-30

### Added — `program-to-spec` documents every screen, not only the main ALV

- `image-spec.json.screens[]` draws each further dynpro — popups, detail screens — as `screen-<dynnr>.png`, with the same shape as `alv` (GUI status title and buttons, grid toolbar, columns, sample rows). Buttons on those screens are checked like main-screen buttons, and a popup's confirm button can join the flow of the button that opened it through `codes`.
- `alv.screen.fields` draws the dynpro elements between the GUI status and the grid: input fields, checkboxes, output-only text and push buttons. A push button sends a PAI function code, so it carries a flow badge like a status button.
- The skill now reads `GetScreen` for every dynpro except the selection screen and writes one subsection per screen: its image, what calls it, and a PBO / PAI table built from the flow logic (every PBO module, every PAI function code, `AT EXIT-COMMAND`, value-request modules). A screen element is no longer described as "inferred" before its dynpro has been read.
- The xlsx template has no slot for further screens; `build-spec.mjs` skips them.

### Fixed — flowchart layout

- A tall message node (a long list of messages) overlapped the message node above it or ran off the top of the image. Its decision now moves down until the message node clears, and several message nodes of one decision stack with bent connectors.
- The label of a loop-back line along the right edge was cut off at the image border. It now stays inside the image.
- Checked on a real report with a main ALV screen, three popups and a push button on the screen: no render warnings, every screen drawn.

## [0.6.28] — 2026-09-30

### Added — `program-to-spec` draws output-screen buttons and one business flow per button

- The ALV image (xlsx Sheet 3 and MD/HTML §3.2) now shows what a user can press: `image-spec.json.alv.screen` draws the GUI status title and its application toolbar (PAI function codes), `alv.toolbar` / `panes[].toolbar` draw the ALV grid toolbar, and `standardToolbar` adds the generic ALV icons.
- `buttonFlows` draws one business flow per button that changes data or starts processing (`flow-<n>-<CODE>.png`, embedded in MD/HTML §4.2). The button in the ALV image carries the same number as an orange badge. The main process flow now stops at the ALV output and points to the button flows.
- `codes[]` on a `buttonFlows` entry lets one flow cover a whole business stage — its online, batch and cancel buttons, and a button on the other toolbar (`{ "code", "source" }`). All of them carry the flow's badge, so a screen with ~30 function codes needs ~10 flows.
- `render-md-images.mjs` and `build-spec.mjs` warn about business buttons without a flow, flows without a button, codes claimed twice and malformed `codes`. Navigation buttons opt out with `"flow": false`. The xlsx keeps the badges; the template has no slot for the flow images.
- New `skills/program-to-spec/alv-buttons-schema.md`: how to inventory PAI and ALV buttons, the JSON shape, stage grouping and where the flows go in the spec.

### Changed — `program-to-spec` HTML output and message references

- `md-to-html.mjs` builds a web page instead of a plain document: contents sidebar with section folding, cover fact card, cross-linked SAP names with tooltips, sortable / filterable tables, callouts, and an All / Functional toggle that hides technical detail. New `skills/program-to-spec/html-markup.md` lists the Markdown conventions the page reads (`[!WARNING]` callouts, `<span class="tech">`, `<!-- audience: technical -->`).
- Text elements are read in English (`language: "E"`) whatever the spec language; a program often has no text pool in it.
- Every message is written as `CODE (English text)` — `M07 (Already FD Done)`, `E01 (IR amount is different from SO.)` — in prose, tables and flow images. Message class texts come from T100 through `GetSqlQuery` with explicit fields, the one table read the skill now allows. On BASIS < 7.50, where `GetSqlQuery` is unavailable, the `WITH` text in the source is used.

### Fixed

- Flowcharts: a decision with several branches that skip nodes (a three-way "which button?") drew all their labels on one spot, so only the last one was readable. Each extra branch now leaves on its own row with its own label.
- `md-to-html.mjs` held literal NUL bytes, so git treated it as a binary file. It now uses `\u0000` escapes.
- Checked end to end on two real ALV cockpit reports (8 and 29 function codes): no render warnings, a badge on every business button.

## [0.6.27] — 2026-09-30

### Fixed — hooks, skill frontmatter and manifests checked against Claude Code 2.1.285

- `setup-init` / `setup-maintenance` were registered under `SessionStart` with the matchers `init` / `maintenance`, which belong to the `Setup` event, so they never fired. They are now `Setup` hooks and run on `claude --init-only`, `claude -p --init` and `claude -p --maintenance`. Setup output does not reach Claude, so both print a plain-text summary instead of `additionalContext`.
- `PreCompact` accepts only a top-level `decision`, so the context `pre-compact.mjs` and `project-memory-precompact.mjs` injected was dropped. Both are removed. `SessionStart` already runs again after a compact; `project-memory-session.mjs` now also carries recent transports and recent objects.
- Skills ended with `Task: {{ARGUMENTS}}`, which is not a substitution. They now use `$ARGUMENTS`.
- Skill frontmatter: removed the unrecognised `level:` key; `name:` no longer repeats the `sc4sap:` prefix (Claude Code adds it, commands are unchanged); `trust-session` declares `user-invocable: false` instead of the unrecognised `internal: true`, so a typed `/sc4sap:trust-session` is refused by Claude Code itself.
- Manifests: removed `statusLine` from `plugin.json` and `examples` from the marketplace entry (both stripped at load; the HUD status line is still installed into `settings.json` by `install-statusline.mjs`). `claude plugin validate` now passes without warnings.
- Docs: agent count 25 → 26 (CBO Stocker), skill count 14, missing `package-to-process` row and broken table-of-contents anchors in README / FEATURES (en, ko, ja, de).
- Removed the empty `rules.md`.

## [0.6.26] — 2026-09-29

### Fixed — `program-to-spec` selection-screen mockup dropped buttons and radio buttons

- The Selection PNG (xlsx Sheet 3 and MD/HTML §3.1) could only draw input fields and checkboxes in two fixed blocks. Push buttons, toolbar buttons and extra blocks were dropped, and radio groups were drawn as checkboxes, although the analyst had already extracted them into the Parameters table.
- `image-spec.json.selection` now takes `blocks[]` (one per `SELECTION-SCREEN BEGIN OF BLOCK`) with typed items: `param`, `range` (`noIntervals`, `noExtension`), `checkbox` (`labelLeft`), `radioGroup` and `checkboxGroup` (`label` for a leading `COMMENT`, vertical or horizontal layout), `pushbutton`, `comment`, plus `toolbar` for `FUNCTXT_nn` buttons. `default` / `defaultHigh` are drawn inside the input box.
- New `skills/program-to-spec/selection-schema.md` gives the ABAP → JSON transcription rules: one item per field (no merging), defaults followed into methods called from `INITIALIZATION`, dynamic fields kept with a note, `NO-DISPLAY` fields and their `COMMENT … FOR FIELD` omitted.
- The legacy `fields` / `optionFields` shape still renders. `build-spec.mjs` and `render-md-images.mjs` print a `⚠` warning when they see it or when an `R_*` field sits in `optionFields`.
- Rendering changes: plain `PARAMETERS` no longer show a multiple-selection ▼ button (only `SELECT-OPTIONS` do). Checkboxes sit in the label column as on a real screen. Long notes widen the image instead of being clipped, and long defaults are cut with `…`.
- Checked against three real selection screens (push button + three radio groups; titled radio and checkbox lines; seven blocks with dynamic fields).

## [0.6.25] — 2026-09-29

### Changed — main-thread model now follows the session (`model: inherit`)

- The remaining 12 skills declared `model: sonnet` (analyze-code, analyze-symptom, analyze-cbo-obj, compare-programs, create-object, create-program, package-to-process, program-to-spec) or `model: haiku` (mcp-setup, sap-doctor, sap-option, trust-session). All 14 skills now declare `model: inherit`.
- Why: a host that opens a session on a chosen model (e.g. an Agent SDK app) applies a skill's `model:` as a switch, so the pin replaced the user's choice. The prompt cache is per model, so each switch also re-wrote ~26–46k tokens of cached context. Measured through an Agent SDK host: `ask-consultant` pinned to Haiku cost $0.43 for a one-sentence answer ($0.28 of it the re-write), and $0.09 with `inherit` on a Haiku session; `analyze-code` pinned to Sonnet cost more on a Haiku session than on a Sonnet one.
- `trust-session` runs inside twelve other skills, so a pin there switched the model twice per pipeline.
- Work that needs a specific tier already runs in `Agent(...)` dispatches with their own model; those are unchanged. The per-skill session-model suggestion moved to `docs/skill-model-architecture.md` § 2 as guidance. A preference-driven main-thread pin is not offered: frontmatter is applied before the skill body runs, so a runtime setting cannot change it.

## [0.6.24] — 2026-09-28

### Added — user-selectable model dispatch mode

- New option `modelDispatch` in `~/.sc4sap/preferences.json`, edited via `/sc4sap:sap-option` → "dispatch". `auto` (default) keeps the current behavior: sub-agent models follow `common/model-routing-rule.md` and the skill MDs. `user-defined` makes every multi-agent skill ask Opus / Sonnet / Haiku before each dispatch group, with the rule-based choice marked `(Recommended)`.
- A parallel fan-out counts as one group (one question); an escalation after `BLOCKED` asks again. Phase banners mark user-chosen models with `(user)`.
- Rules: `common/model-dispatch-mode.md`. The setting is user-level, so it applies to every profile and project, and needs no MCP reconnect.

### Fixed — HUD cost used stale prices

- The HUD price table billed Opus 4.6 / 4.7 at $15 / $75 per MTok (actual $5 / $25) and had no entry for Opus 5 / 5.5, Sonnet 5 or Fable 5 / 5.1, which fell back to Sonnet 4 rates. Added the current models, per-model cache-read prices (Opus 5.5 $0.20, Fable 5.1 $0.25) and family fallbacks so a newly released version gets its family's price instead of Sonnet's.
- Cache writes were always priced at the 5-minute rate (1.25× input). Claude Code writes 1-hour cache entries (2× input); `costOf()` now prices them from `usage.cache_creation.ephemeral_1h_input_tokens`.
- `scripts/ci/diagnose-failure.mjs` defaults to `claude-sonnet-5` (was `claude-sonnet-4-6`).

### Changed — agents follow the newest model of each tier

- Agent frontmatter pinned `claude-opus-4-7` / `claude-sonnet-4-6` / `claude-haiku-4-5`, so dispatches kept running on those versions after newer models shipped. All 26 agents now use the Claude Code aliases `opus` / `sonnet` / `haiku`, which track the newest model of each tier.
- `ask-consultant` and `setup` now declare `model: inherit` instead of `haiku`. Their main thread routes, checks consultant divergence, reviews the synthesis or triages setup failures, which Haiku handles poorly. Claude Code documents a skill's `model:` as a per-turn switch; the current CLI registers the switch but still answers on the session model, so this guards against the switch starting to apply.
- Phase banners, response-prefix examples and docs name the tier (`Opus` / `Sonnet` / `Haiku`) instead of a version. The response prefix still reports the answering model's full name, read at runtime.

### Changed — reasoning effort per agent

- `sap-stocker` and `sap-doc-specialist` set `effort: medium` (lookup / inventory work). Every other agent keeps Claude Code's per-model default (observed `high` for Sonnet, `xhigh` for Opus 4.7); `sap-writer` gets none because its Haiku base does not accept effort and `create-program` Phase 3 reuses it on Opus. Policy: `common/model-routing-rule.md` § Reasoning effort.

### Changed — teamMode deliberation no longer uses Claude Code agent teams

- teamMode in `ask-consultant`, `compare-programs`, `create-program` (Type A / B / D) and `analyze-code` (Type B) called `TeamCreate`, passed `team_name` and sent `shutdown_request` messages. Claude Code no longer has `TeamCreate` and ignores `team_name`, and the consultant / reviewer agents cannot write the position files the protocol asked for (`Write` / `Edit` are disallowed).
- Members now return their POSITION / CHALLENGE / REFINEMENT / CONCUR / ESCALATE block as their reply, and the orchestrating skill writes it to the same `~/.claude/tasks/<run-id>/` files as before, so the synthesis steps are unchanged. Each round is a fresh parallel dispatch with peer blocks inline; there is no shutdown step. A malformed block is re-requested once.
- Block format is fixed (bare TYPE line, plain `field: value` lines, `target` = member name). Cosmetic drift is normalized by the lead instead of re-requested. When two members each adopt the other's stance on the same point, the lead records a `LEAD RESOLUTION`. The lead checks the synthesis writer's output against the task files before showing it.
- Rules: `common/team-consultation-protocol.md` § Transport. Design: `docs/team-consultation-architecture.md`.

## [0.6.23] — 2026-09-22

### Changed — `sap-executor` carries 92 SAP tools instead of 142

- Sub-agents load the full schema of every tool in their `tools:` list on each dispatch (no deferred loading there). Dropped from `sap-executor`: the 25 `Delete*` tools (deletion needs a per-call user approval, so it belongs on the main thread), 16 `Read*` duplicates of `Get*` tools (`ReadClass` / `ReadProgram` stay), and unit-test / CDS unit-test authoring, metadata extension and package tools. A minimal dispatch went from 71.4K to 59.7K tokens.
- Added `ActivateObjects`, `WriteTextElementsBulk` and `ReadTextElementsBulk`, which `create-program` and `create-object` already told the executor to call but it did not have. Checked with a `create-object` run on DEV (data element in `$TMP`: create → activate via `ActivateObjects` → verify).
- Vendor pin: `ea0de8c` (4.8.7) → `9a948be` (4.8.8, shorter tool parameter descriptions).

## [0.6.22] — 2026-09-22

### Fixed — table reads returned values in the wrong rows (vendor 4.8.7)

- `GetTableContents` / `GetSqlQuery` merged an empty cell with the next one, so every later value in that column moved up one row. Customizing and SPRO data pulled by `extract-customizations.mjs` / `extract-spro.mjs` from tables with empty cells may hold shifted values — re-run the extraction after updating.
- `GetProgFullCode` now reads function groups (it returned metadata XML) and resolves nested includes.

### Changed — smaller MCP responses

- `SearchObject` drops the duplicated raw XML (over half of each response) and defaults to 50 results; `GetTableContents` returns column names only, leaves empty cells out of rows and defaults to 20 rows (`fields` / `include_metadata` when more is needed).
- Source tools (`GetProgram`, `GetClass`, `GetInterface`, `GetFunctionModule`, `GetInclude`, `GetProgFullCode`) accept `output: "file"`: the source goes to `.sc4sap/work/<alias>/mcp-output/src/` and the response is the path plus an outline of METHOD / FORM / MODULE blocks with line ranges (a 66 KB class → ~3 KB). The bridge sets `MCP_OUTPUT_DIR` to that folder per profile; the server refuses file writes outside it.
- `analyze-symptom` reads large classes / programs through the file outline and only the block around the termination line; `compare-programs` greps the files instead of reading every line, and no longer asks `sap-code-reviewer` for `ReadClass` / `ReadFunctionGroup` / `ReadView`, which it does not have.
- Vendor pin: `9e6e216` (4.8.6) → `ea0de8c` (4.8.7).

## [0.6.21] — 2026-09-22

### Changed — `analyze-symptom` spends less context per round

- **Dump reads sized to need** (measured on an S/4HANA dump): dumps feed `RuntimeListFeeds` (~1 KB per dump) replaces `RuntimeListDumps`, which returned an empty list on that system; `RuntimeGetDumpById` metadata (~7 KB: error, exception, termination link) comes first; the ~50 KB formatted dump is read at most once and only its developer chapters (~10 KB) are used. `RuntimeAnalyzeDump` and the `summary` key facts are no longer used — they pick the wrong chapter ("System environment", unrelated line). `sap-debugger` gains `RuntimeListFeeds`.
- **Sonnet for `quick-dump`**, Opus for `full`. A quick-dump round that cannot settle the cause returns `BLOCKED — needs full` and is re-dispatched on Opus with its findings, so nothing is fetched twice.
- **Type C team mode removed** (debugger + BC + module consultants on Opus for up to three rounds; never runtime-validated). Open business questions become a one-line `/sc4sap:ask-consultant` suggestion in the report.
- **Narrower reads**: web lookup only when the failure point is standard SAP code; one failing include read with tools the debugger actually has (`GetInclude` / `GetProgram` / `GetClass` / `GetFunctionModule`, never `GetProgFullCode`); `GetTransport` only for transports holding call-stack objects (max 3); customization cache grepped by name instead of read whole; list calls `top ≤ 5`; later rounds reuse prior evidence.
- `SKILL.md` 199 → 161 lines (duplicated tool inventory replaced by a pointer to the dispatch prompt).

### Changed — vendor pin bumped to abap-mcp-adt-powerup 4.8.6

`scripts/build-mcp-server.mjs` — `DEFAULT_PINNED_SHA` moves from `dfc96de` (4.8.5) to `9e6e21635e032dbfb38aec474c3125d2a8516dbe` (4.8.6):

- `RuntimeGetDumpById` / `RuntimeAnalyzeDump`: key facts from the dump root and termination link (they pointed at the "System environment" chapter before); new `chapters` filter for the ST22 long text (51.5 KB → 3.4 KB on a real dump), used by `analyze-symptom`.
- `RuntimeListDumps`: per-entry HTML summaries dropped by default (−88%).
- RFC backend resolved per call; `SAP_RFC_BACKEND=zrfc` now works (it was offered by setup / sap-option but rejected by the server).
- `pino` / `pino-pretty` no longer skipped by `npm install --omit=dev` — fresh installs and the bridge self-heal failed with "Vendor dependency missing: pino" on 4.8.5.

Refresh path for existing installs: `node scripts/build-mcp-server.mjs --update`.

### Version

All four version fields bumped 0.6.20 → 0.6.21.

## [0.6.20] — 2026-09-22

### Changed — `analyze-symptom` is read-only and checks known issues first

- Never calls SAP write tools (Create/Update/Delete/Patch/Write/Activate, RunUnitTest, RuntimeRun*/RuntimeCreate*, CreateTransport) and never edits files outside teamMode protocol files — even when asked for the fix. Fixes appear only as a "Proposed fix — not applied" block; Step 4 gives pointers instead of applying them.
- Round 1 starts with a short web lookup for dumps / error messages (≤ 2 searches, ≤ 1 fetch) built from standard identifiers only — never Z*/Y* names, SID, user IDs or data. Hits are reported as leads under "🌐 Known Issues".
- Profiler: existing traces are analyzed; no run is started and no trace parameters are created.
- `sap-debugger`: when the dispatching skill names a report format, that format wins over the agent's default template.

### Added — HTML output (new `scripts/spec/md-to-html.mjs`)

Zero-dependency converter: one self-contained `.html` from a skill's `.md` (local images inlined as data URIs, ```` ```mermaid ```` drawn by the Mermaid CDN script, YAML frontmatter as a table, GitHub-style heading ids).

- `program-to-spec` — output formats are a multi-select (Markdown / HTML / Excel); HTML is converted from the `.md`, and the intermediate `.md` is removed when Markdown was not selected.
- `package-to-process` — `formats[]` multi-select for the process document and the BPML (default Markdown + Excel); `build-bpml.mjs` gains an `.html` mode. The process document has no Excel form, so an Excel-only choice keeps its `.md`.

### Added — HTML option for the remaining Markdown-producing skills

Every skill that writes a Markdown document for people can now also give a single self-contained HTML file, converted from the same `.md` by `scripts/spec/md-to-html.mjs` (images inlined, Mermaid via CDN):

- `compare-programs` — Step 2 reply takes `html` (Markdown + HTML) or `html only`; follow-up menu offers an HTML copy later.
- `analyze-code` — the Step 4 "save report" action writes Markdown, HTML or both.
- `analyze-cbo-obj` — Step 8 offers `index.html` beside `index.md` (`index.md` / `inventory.json` always stay for sibling skills).
- `create-program` — after Phase 8, offers HTML copies of `spec.md` and `report.md` (the `.md` files stay as pipeline state).

### Fixed — SubagentStop loop and agent reference files

- `scripts/verify-deliverables.mjs` read `output` / `result`, which SubagentStop never sends, so every agent looked empty ("produced minimal output (0 chars, expected 50+)") and was woken again. It now reads `last_assistant_message`, skips when the field is absent or `stop_hook_active` is set, and matches plugin-namespaced agent types (`sc4sap:sap-…`).
- `agents/agent_details/bc/*` moved to `agent-refs/bc/*` — files under `agents/` were being registered as agents (with all tools). References in `sap-bc-consultant` and `analyze-symptom/team-mode.md` updated.

### Version

All four version fields (`package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` root & `plugins[0]`) bumped 0.6.19 → 0.6.20. Vendor pin unchanged (`dfc96de`, 4.8.5).

## [0.6.19] — 2026-09-22

### Removed — hooks that never fired or only added noise

`hooks/hooks.json` drops from 22 hook commands to 14; for SAP MCP tool calls, only `permission-approver` still runs on each call.

| Script | Why it went |
|---|---|
| `transport-validator`, `activation-trigger`, `project-memory-posttool`, `syntax-checker` | Matched only `mcp__mcp-abap-adt__*`; the plugin's tools are `mcp__plugin_sc4sap_sap__*`, so they never fired |
| `keyword-detector` | Routed to skills that do not exist (`cancel`, `autopilot`, `ralph`, `release`) |
| `skill-injector` | Scanned only top-level `skills/*.md` (skills live in sub-folders) for a `triggers:` key no skill has |
| `persistent-mode` (+ ralph/autopilot branches in `session-start` / `session-end`) | Modes that no skill creates |
| `permission-handler`, `code-simplifier` | Never approved anything / off by default with a one-line message |
| `spro-injector` | Injected 15–20 KB of module config on every keyword-matched prompt, no de-duplication; consultants load what they need themselves |
| `pre-tool-enforcer`, `post-tool-verifier` | Generic tips on every tool call; false "Command failed" on normal output containing "failed" / "error" |
| `run.cjs` | Wrapper that spawned a second node process per hook — hooks now run `node <script>` directly |

`tests/validation/plugin-structure.test.ts` now asserts that every hook command points at an existing script instead of a minimum event count.

### Changed — lighter agent context

- **Tier 1 is three files** (`data-extraction-policy`, `sap-version-reference`, `naming-conventions`). `context-loading-protocol` and `model-routing-rule` are orchestrator-only; every agent's `<Mandatory_Baseline>` now lists its files explicitly and carries the two rules it needs inline (expansion limit, `BLOCKED` on a hard blocker). Saves about 18 KB per dispatch.
- **Module consultants read `configs/{MODULE}/*.md` on demand** — only the file the question needs instead of all six up front (about 20–30 KB per consultant dispatch).
- **Report-only writer dispatches moved to the main thread** — `create-object` Step 7, `analyze-code` Branch B briefing, `analyze-cbo-obj` Branch B briefing. Same section templates, no extra agent.

### Fixed — stale docs

- Multi-profile paths: `common/spro-lookup.md`, `common/customization-lookup.md` and 17 agents now point at `.sc4sap/work/<alias>/…` (legacy `.sc4sap/…` fallback). `sap-option`, `sap-doctor` (Layer 1 active-profile check, Layer 6 default `odata`) and `mcp-setup` no longer describe the single-file `.sc4sap/sap.env` flow.
- `create-object`, `analyze-code`, `analyze-symptom`, `compare-programs`, `analyze-cbo-obj` said the main thread runs on Haiku; their frontmatter has been `sonnet` since 0.6.6 — wording corrected.
- `program-to-spec`: removed the deprecated `mode: "dontAsk"` Agent parameter.

### Fixed — HUD context window ignored the subscription plan

The `ctx` segment read its window from the pricing table, so models missing from it (e.g. `claude-opus-5[1m]`) fell back to 200K — a Max session at 633K rendered `633K/200K` (capped at 100%). New `scripts/hud/lib/context-window.mjs` resolves it on its own: `SC4SAP_CONTEXT_WINDOW` env > statusLine payload size > `[1m]` model id > model limit (Haiku, Claude 3, Opus/Sonnet 4.0–4.1 stay 200K) > `claudeAiOauth.subscriptionType` in `~/.claude/.credentials.json` (`max` / `team` / `enterprise` → 1M, `pro` / other → 200K) > 200K. `pricing.mjs` no longer carries a `ctx` column.

### Upstream dependency

- `abap-mcp-adt-powerup`: `SAP_RFC_BACKEND=zrfc` was offered by setup and `sap-option` but rejected by the runtime selector (`src/lib/rfcBackend.ts`) even though `zrfcProxy.ts` implements the backend. The selector now routes `zrfc` to it. Needs a vendor release + pin bump before it reaches plugin users.

### Version

All four version fields (`package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` root & `plugins[0]`) bumped 0.6.18 → 0.6.19. Vendor pin unchanged (`dfc96de`, 4.8.5).

## [0.6.18] — 2026-08-23

### Fixed — tier readonly guard let four mutating tools through on QA and PRD

`scripts/hooks/tier-readonly-guard.mjs` matched mutations by the prefixes `Create` / `Update` / `Delete` plus a three-entry runtime-execution set. Four registered tools that mutate SAP matched neither and were reachable on QA and PRD profiles:

| Tool | What it does |
|---|---|
| `ActivateObjects` | activates ABAP objects |
| `PatchGuiStatus` | modifies a GUI status |
| `WriteTextElementsBulk` | bulk-writes the text pool |
| `RuntimeCreateProfilerTraceParameters` | configures a server-side profiler trace |

Verified by running the hook as a real child process against an isolated project with `SAP_TIER=PRD`: all four returned no decision (allow) before the change and `deny` after it, while six controls (`Create*` / `Update*` / `Delete*` / `RunUnitTest` / `RuntimeRun*` / `GetProgram`) were unchanged in both directions.

- `Patch`, `Write` and `Activate` join `MUTATION_PREFIXES` as prefixes rather than literals — each matches exactly one registered tool today, so a future sibling is covered on the day it ships. `Create` still matches by `startsWith`, so `RuntimeCreate*` is not swept in and stays in the explicit runtime set.
- `RuntimeCreateProfilerTraceParameters` joins `RUNTIME_EXEC` alongside the `RuntimeRun*` executions it configures.
- `data/sc4sap-mcp-tools-write.md` gains the missing `Write*` section. It already listed `ActivateObjects` and `PatchGuiStatus` as write tools, so the classification and the guard now agree.

**No behaviour change on DEV** — the guard returns `null` on its first line for that tier, confirmed for all ten probed tools. On QA/PRD nothing usable is lost: activation and text-pool writes are unreachable once `Create*` / `Update*` are denied, and profiler-trace setup pairs with runs that were blocked already.

Known gap, deliberately left open and documented in code: `RuntimeCallDispatch` invokes an arbitrary `ZMCP_ADT_DISPATCH` action, and the action name is a runtime argument — so neither layer can separate a write action from a read one by tool name alone. Tracked separately.

Gap originally spotted by the SC4SAP-PoC read-only tool policy; the profiler-trace tool and the `RuntimeCallDispatch` note were found while verifying that report.

### Changed — vendor pin bumped to abap-mcp-adt-powerup 4.8.5

The MCP server's `readonlyGuard.ts` carried the identical two lists, so for these four tools **neither** layer of the two-layer defence blocked — while the hook still told the user the server guard was backing it up. Fixed upstream in the same shape and released as 4.8.5.

- `scripts/build-mcp-server.mjs` — `DEFAULT_PINNED_SHA` bumped from `9fc6da6bf1b056edd29179edbc812e69f80c5363` (4.8.4) to `dfc96de9201d8450cbc59062a8ab67de88788ddc` (4.8.5).
- Refresh path for existing installs: `node scripts/build-mcp-server.mjs --update`.

### Version

All four version fields (`package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` root & `plugins[0]`) bumped 0.6.17 → 0.6.18.

## [0.6.17] — 2026-08-23

### Fixed — hook payload never reached hook scripts (all sc4sap hooks silently broken)

`scripts/run.cjs` launched each hook script with `execFile` but never forwarded the parent's stdin — the hook payload JSON — to the child process. Every stdin-reading hook (`skill-injector`, `keyword-detector`, `spro-injector`, `pre-tool-enforcer`, `transport-validator`, `post-tool-verifier`, `session-*`, …) therefore blocked until its internal `readStdin()` 5s timeout fired and then ran with an empty payload. Under Claude Code's stricter per-hook timeout enforcement this surfaced as `UserPromptSubmit hook timed out after 3s`, leaving keyword / skill / SPRO injection non-functional.

- `scripts/run.cjs` rewritten from `execFile` to `spawn(..., { stdio: 'inherit' })`, wiring stdin/stdout/stderr straight through so hooks receive their payload and Claude Code receives their output. Per-invocation latency dropped from ~5.3s to ~0.3s; the 30s safety kill and clean exit-0-on-error behavior are retained. Affects every hook event (UserPromptSubmit, PreToolUse, PostToolUse, SessionStart/End, …).

### Changed — trust-session permission model migrated to a PreToolUse hook

A Claude Code permission update deprecated the Agent tool's `mode` parameter: `mode: "dontAsk"` is now ignored, and sub-agents inherit the parent session's permission mode (agent frontmatter `permissionMode` may override it, but there `dontAsk` means auto-DENY, not auto-approve). `trust-session`'s Layer 2 — passing `mode: "dontAsk"` on every `Agent` dispatch — was therefore fully non-functional, and pipeline sub-agents began prompting mid-run.

- New PreToolUse hook `scripts/permission-approver.mjs` (wired in `hooks/hooks.json`, matcher `mcp__plugin_sc4sap_sap__.*|mcp__mcp-abap-adt__.*`) returns `permissionDecision: "allow"` for all SAP MCP handlers **except** `GetTableContents` / `GetSqlQuery`, which fall through to normal prompting plus the `block-forbidden-tables` safeguard. The hook runs in both the main thread and sub-agents, independent of session permission mode, so SAP MCP calls are auto-approved without the deprecated parameter.
- `skills/trust-session/SKILL.md` rewritten: no longer enumerates SAP MCP tools in `settings.local.json` and no longer references `mode: "dontAsk"`; it now only pre-approves `Agent(*)` dispatch and `.sc4sap/**` state-file I/O, and documents the hook as the SAP MCP approval mechanism.
- Removed the now-ignored `mode: "dontAsk"` directive from 22 skill files across `create-program`, `create-object`, `analyze-cbo-obj`, `analyze-code`, `analyze-symptom`, `compare-programs`, `package-to-process`, `ask-consultant`, and `setup`. (`program-to-spec` is owned by another contributor and was left untouched.)

Reference: hooks `permissionDecision` output (code.claude.com/docs/en/hooks); sub-agent permission modes (code.claude.com/docs/en/sub-agents).

### Changed — setup wizard `SAP_SYSTEM_TYPE` values renamed

The setup wizard's system-type question (Step 4 profile creation) now offers `s4hana | cloud | ecc` instead of `onprem | cloud | legacy`, giving a clearer SAP product/deployment taxonomy (`s4hana` = S/4HANA on-prem, `cloud` = S/4HANA Cloud, `ecc` = ECC). The field is a descriptive label with no behavioral branching, so the rename is low-risk.

- `scripts/sap-profile-cli.mjs` — new-profile default `'onprem'` → `'s4hana'`.
- `scripts/sap-option-tui.mjs` — validator `['onprem','cloud','legacy']` → `['s4hana','cloud','ecc']`.
- `skills/setup/wizard-step-04-profile-creation.md`, `skills/sap-option/SKILL.md`, `skills/sap-option/migration.md` — documented values + example updated.
- Note: existing profiles carrying the old value keep working; re-save via `/sap-option` expects the new values.

### Removed — `deep-interview`, `team`, `release` skills (OMC leftovers)

Three skills carried over from the original oh-my-claudecode base were retired. `deep-interview` and `team` were generic OMC orchestration leftovers; `release` (CTS transport release workflow) is no longer needed. The `teamMode` feature woven into `create-program` / `compare-programs` / `ask-consultant` / `analyze-symptom` / `analyze-code` (and `common/team-consultation-protocol.md`) is a separate, sc4sap-native capability and is **retained** — only the standalone `/sc4sap:team` skill was removed.

- Deleted `skills/{deep-interview,team,release}/`.
- Registration updated: `.claude-plugin/plugin.json` + `marketplace.json` descriptions and skill count (17 → 14 workflow skills); `CLAUDE.md` skill list; `docs/FEATURES.md` (+ ko/ja/de) table rows and sections; `tests/validation/skills.test.ts` expected-skills list.
- Cross-references to the removed skills cleaned from `common/model-routing-rule.md`, `common/active-modules.md`, `skills/trust-session/SKILL.md`, `skills/compare-programs/SKILL.md`, `skills/ask-consultant/SKILL.md`, `skills/create-object/SKILL.md` (+ `dispatch-prompts.md`), and `skills/create-program/SKILL.md`. (`program-to-spec` is owned by another contributor; its stale `deep-interview` cross-reference was left untouched.)

### Version

All four version fields (`package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` root & `plugins[0]`) bumped 0.6.16 → 0.6.17.

## [0.6.16] — 2026-07-20

### Added — BPML deliverable for `package-to-process`

`package-to-process` gains a second deliverable alongside the process `.md`: a **BPML (Business Process Master List)** in Excel and/or Markdown.

- `scripts/spec/build-bpml.mjs` (new) — zero-dependency OOXML/Markdown builder. CLI: `node scripts/spec/build-bpml.mjs <bpml.json> <out.xlsx|out.md>`; output format follows the extension. Emits a localized overview sheet plus an always-English `BPML` sheet, and per-L1 flow sheets with embedded sequence images anchored at column A.
- `skills/package-to-process/bpml-render.md` (new) — Step 6b render contract: BPML spec-JSON schema, builder CLI, output paths, and language rules. Intermediate spec JSON is kept under `_img/` for regeneration.
- `skills/package-to-process/SKILL.md` / `workflow.md` — new Step 1-6b bundled `AskUserQuestion` collects **output language** (ko / en / ja / other, defaulting to the detected conversation language) and **BPML format** (`xlsx` / `md` / `both`). Language now applies to both the process `.md` and the BPML; sheet 2 stays `BPML` in English as lingua franca.
- `scripts/spec/screen-image-renderer.mjs` — extended to supply the flow images the BPML sheets embed.

### Changed

- BPML workbooks no longer contain intra-workbook hyperlinks (user decision); `std_cbo` column widened to a minimum of 12.
- Removed a stray `CHANGE_ME.xlsx` build artifact from the repo root.

### Version

All four version fields (`package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` root & `plugins[0]`) bumped 0.6.15 → 0.6.16.

## [0.6.15] — 2026-06-09

### Added — `package-to-process` skill (End-to-End business-process documentation)

New workflow skill `skills/package-to-process` reverse-engineers a CBO package into an E2E business-process Markdown: auto-detected TCode entry points → AI process grouping (PR→PO→GR→IR style) → per-process narrative + Mermaid flowchart + sequenceDiagram + step tables. Auto-chains `sap-stocker` when CBO inventory is missing. Registered across `CLAUDE.md`, `.claude-plugin/marketplace.json` + `plugin.json` (16 → 17 workflow skills), and both READMEs.

- `skills/package-to-process/` — `SKILL.md`, `workflow.md`, `dispatch-analyst.md`, `dispatch-stocker.md`, `dispatch-writer.md`, `document-template.md`, `grouping-heuristics.md`.

### Added — diagram image pipeline (program-to-spec v12 / diagrams v13)

- `program-to-spec` v12 — branching flowchart + Markdown image embedding; `scripts/spec/render-md-images.mjs` (new).
- diagrams v13 — `screen-image-renderer.mjs` gains `renderSequenceDiagramSVG` / `renderProcessMapSVG` (high-quality PNG sequence diagrams with lifelines, sync/return arrows, alt/opt/loop frames; macro process DAG with longest-path layering). Selection / ALV mockups restyled to the v13 look (rounded drop-shadow frames, solid header bar). `scripts/spec/render-process-images.mjs` (new) drives the package-to-process diagram image pipeline.

## [0.6.14] — 2026-04-29

### Added — ECC DDIC read + classic BAdI lookup (server-side bridge FMs)

Vendor pin bumped to abap-mcp-adt-powerup `4.8.4` (`9fc6da6`). Adds 4 new ECC-only ADT capabilities that legacy ECC 7.40 does not expose natively:

- `GetTable` / `GetStructure` / `GetDataElement` / `GetDomain` now return full definitions on ECC via OData FunctionImports → server-side RFCs (`ZMCP_ADT_DDIC_TABL_READ`, `_DTEL_READ`, `_DOMA_READ`). `TABL_READ` covers both Table and Structure (TABL/STRU share the TABL DDIC category).
- `GetBadiImplementations` — new read-only handler that finds Z/Y implementations of a classic BAdI definition via `ZMCP_ADT_DDIC_BADI` (SXS_ATTR-based). Returns `kind=classic` with implementation list (`impl_name`, `impl_class`, `package`, `methods_redefined`) or `kind=unknown` for kernel BAdIs / non-existent definitions.

Server-side ABAP source (DEV-only, function group `ZMCP_ADT_UTILS`, `$TMP`) is bundled under `abap/`:

- `abap/zmcp_adt_ddic_tabl_read_ecc.abap`
- `abap/zmcp_adt_ddic_dtel_read_ecc.abap`
- `abap/zmcp_adt_ddic_doma_read_ecc.abap`
- `abap/zmcp_adt_ddic_badi_ecc.abap`

`scripts/build-mcp-server.mjs` — `DEFAULT_PINNED_SHA` bumped from `244928a19b252e53e4105c550df0b891b1685de5` (4.8.3) to `9fc6da6bf1b056edd29179edbc812e69f80c5363` (4.8.4). Refresh path for existing installs: `node scripts/build-mcp-server.mjs --update`.

## [0.6.13] — 2026-04-27

### Fixed — vendor pin bumped to abap-mcp-adt-powerup 4.8.3 (resolves issue #43)

`brokerFactory.js` in vendor 4.8.1 (commit `b41d4df`) read `SAP_PASSWORD` directly from `.env` and used the literal `keychain:<service>/<account>` reference string as the Basic Auth password — bypassing `profile.js`'s `resolveSecret()`. Every ADT tool call returned `Anmeldung fehlgeschlagen` for profiles using keychain-stored credentials. `ReloadProfile` did not help (broker session store cache survived `invalidateConnectionCache`). The upstream fix landed in 4.8.3 (`244928a`) — both Variant 2 (`createBrokerWithEnvFileStore`) and Variant 3 (`loadEnvFileIntoSessionStore`) now resolve `keychain:` references before seeding the session store.

- `scripts/build-mcp-server.mjs` — `DEFAULT_PINNED_SHA` bumped from `b41d4df546e2cccfa3f6693b656e16868b6facb6` (4.8.1) to `244928a19b252e53e4105c550df0b891b1685de5` (4.8.3). 4.8.2 (transport handler hybrid read + parser + MIME fix) is also picked up by the bump.
- Refresh path for existing installs: `node scripts/build-mcp-server.mjs --update`. Verifies HEAD matches the new SHA + reinstalls vendor `node_modules` (deps unchanged 4.8.1 → 4.8.3, but reinstall is idempotent and cheap).
- Workaround documented in issue #43 (plaintext `SAP_PASSWORD` in `~/.sc4sap/profiles/<alias>/sap.env`) is no longer needed after the bump.

Reported by @icharmi-byte. Verified locally on an ECC DEV profile.

## [0.6.12] — 2026-04-24

### Added — Phase 1B execution-style user choice (create-program, Type D gating)

Type D (Phase 1A↔1B Interview Synthesis) now activates only when the user explicitly chooses it. Immediately after Phase 1A close (`module-interview.md` finalized, business ambiguity ≤ 5%), the skill prompts a binary choice: **(1) Legacy sequential** 7-dim `sap-analyst` + `sap-architect` interview (one question per turn), or **(2) Type D team synthesis** — analyst + architect + 1-2 consultants compose `interview.md` directly via R1 POSITION + optional R2 REFINEMENT rounds. Previous auto-gating based on `module_set.length ≥ 2` is replaced with a recommendation heuristic that only fires when the user defers with "알아서" / "you decide". Persists to `.sc4sap/program/{PROG}/state.json` → `phase1b.execution_style` (`legacy` | `type-d`).

- `skills/create-program/team-mode-d.md` — §Gating rewritten: user-choice prompt + recommendation heuristic + persistence schema (+39 lines, 85 → 114)
- `skills/create-program/agent-pipeline.md` — "Phase 1A → 1B Execution-Style Gate" section inserted between Phase 1A and Phase 1B
- `skills/create-program/interview-gating.md` — execution-style gate reference added at Phase 1A close enforcement line
- `skills/create-program/SKILL.md` — `<Team_Mode>` block clarifies Type D is user-chosen, not auto-gated

### Added — program-to-spec conforms to skill-model-architecture + team-consultation docs

`program-to-spec` was the 13th user-facing skill but missing from `docs/skill-model-architecture.md` § 2 (which claimed "12 user-facing skills") and lacked the standard block conventions (Response_Prefix, Phase_Banner, Team_Mode, Session_Trust_Bootstrap, Agent_Composition) that `compare-programs` and other Sonnet-main skills carry.

- `skills/program-to-spec/SKILL.md` — frontmatter `model: sonnet` + 5 standard blocks (145 → 178 lines). `Agent_Composition` codifies: `sap-analyst` Opus for Step 3 narrative extraction, `sap-writer` Haiku base for L1/L2 (Sonnet override for L3/L4 depth), `sap-critic` Opus for L4 line-range verification gate.
- `skills/program-to-spec/workflow-steps.md` — Phase Banner emission added at Step 3 dispatches (3.analyst / 3.writer / 3.critic)
- `docs/skill-model-architecture.md` — scope updated to "13 user-facing skills", §2 table row added, §3 dispatch map sub-section added, Pattern 3 override example (`sap-writer` → Sonnet for L3/L4 specs) added
- `docs/team-consultation-architecture.md` + `.ko.md` — §6 gating table row: `program-to-spec` N/A (single-object read-only reverse-engineering), with future-extension note for L3/L4 depth + ≥ 2-module `GetWhereUsed` graph scenario

### Fixed — `sc4sap:` subagent_type prefix sweep across skill docs

Every `Agent(...)` dispatch example in skill MDs now uses the fully-qualified `"sc4sap:sap-<name>"` form — bare `"sap-<name>"` fails at runtime due to Claude Code plugin auto-namespacing (memory `feedback_sc4sap_subagent_prefix`). Files touched: `skills/analyze-cbo-obj/workflow-steps.md`, `skills/analyze-code/workflow.md`, `skills/analyze-symptom/workflow-steps.md`, `skills/ask-consultant/SKILL.md`, `skills/ask-consultant/team-rounds.md`, `skills/compare-programs/team-mode.md`, `skills/compare-programs/workflow.md`, `skills/create-object/workflow-steps.md`, `skills/create-program/inventory-lookups.md`, `skills/create-program/multi-executor-split.md`, `skills/create-program/phase6-buckets.md`. `phase6-buckets.md` additionally reformats the 4-bucket dispatch block from the abbreviated positional signature to full JSON form with `description` + `prompt`.

### Validated — Phase 7 Type D runtime (Phase 1A↔1B bridge, create-program)

First end-to-end Type D validation on an S/4HANA DEV system (profile switched from an ECC DEV system). Target: a customer CO report — raw material COGS variance report on plant 1710 / USD / S/4HANA 2022. 4-way synthesis (`sap-analyst` + `sap-architect` + `sap-co-consultant` + `sap-mm-consultant`) × 2 rounds (R1 POSITION bundled on Phase 1B Dims 1-7 → R2 REFINEMENT on Dim 5 data-source only). Convergence: **7/7 CONCUR**, residual_disagreement = []. Key withdrawals: `sap-mm-consultant` withdrew MBEW-VERPR for variance-axis (conceded MLDOC authority to CO); `sap-co-consultant` narrowed MBEW "fallback only" to "price-history authority" (accepted MM's MBEWH period-trail scope). Final Dim 5 architecture: 3-axis business model (price-history MBEW/MBEWH × actual-COGS MLDOC × GL-impact ACDOCA) backed by 3 custom CDS views. Wall-clock: ~12 min; 11 audit files under `.sc4sap/team-audit/create-program-p1b-<program>-20260424-130820/`. User-facing report: `.sc4sap/program/<PROGRAM>/phase7-type-d-report.md`.

## [0.6.11] — 2026-04-24

### Added — `runtime-deps/` bundle integrity verification (offline, Stage 3-lite v1)

The keyring bundle landed in 0.6.9 had no tamper detection — any modification to a committed `.node` binary (intentional or accidental) would go unnoticed. 0.6.11 closes that gap with an offline integrity check.

- `runtime-deps/keyring/integrity.json` — new manifest. Per package, records the SHA-512 `npmIntegrity` copied verbatim from `package-lock.json` (provenance) plus per-file SHA-256 hashes in `ssri` format (tamper detection). Schema version 1, 5 packages, 19 files on initial generation.
- `scripts/bundle-keyring.mjs` — two new subcommands:
  - `--refresh-integrity` — regenerates `integrity.json` from the current bundle + `package-lock.json`. Run after any bundle update.
  - `--verify` — offline SHA-256 re-hash and compare against the recorded manifest. Reports missing / unexpected files and hash mismatches individually. Exit codes: `0` pass, `7` manifest missing, `8` integrity failed.
- `docs/bundle-integrity.md` — new maintainer doc covering the workflow, `--verify` semantics, what is and is not detected, and Stage 3-lite v2 (upstream re-verification) as deferred scope.

End-to-end verified: clean `--verify` passes on 19 files across 5 packages; a single-byte tamper in `runtime-deps/keyring/node_modules/@napi-rs/keyring/index.js` is detected with exact expected-vs-actual SHA-256 diff; re-bundling restores the expected state.

CI hook not auto-installed — the repo has no `.github/workflows/`. `docs/bundle-integrity.md` documents pre-commit / pre-push invocation until CI is wired.

### Fixed — 0.6.9 CHANGELOG misstated bundled `@napi-rs/keyring` version

The 0.6.9 release note said the bundled package was `@napi-rs/keyring@1.1.0`. The actual installed and committed version per `package-lock.json` was **`1.2.0`**; the 0.6.9 bundle bytes are unchanged, only the description was wrong. `integrity.json` records the correct `1.2.0` version and registry `resolved` URL for every entry.

## [0.6.10] — 2026-04-24

Follow-up patch to 0.6.9. Three independent fixes + one missing implementation; no behavioural changes to the keychain bundle landed in 0.6.9.

### Fixed — HUD showed "SAP not configured" when launched from a subdirectory

`scripts/hud/lib/sc4sap-status.mjs` resolved the active profile only at the exact `cwd`, while the MCP server walked up the ancestry chain — so launching Claude Code from a nested dev repo (e.g. the plugin source inside a larger workspace) produced HUD line 2 "SAP not configured" even though the MCP connection, `/sc4sap:sap-doctor`, and tool calls all reported the profile live.

`scripts/lib/profile-resolve.mjs` now exposes a shared `findDotSc4sapDir()` + `resolveWorkspaceRoot()`. `readActiveAlias()`, `resolveSapEnvPath()`, and `resolveConfigJsonPath()` accept a `startDir` and walk up until they find a `.sc4sap/` that contains profile state (`active-profile.txt`, `sap.env`, or `config.json`) — skipping any intermediate `.sc4sap/` that holds only artifact folders (`comparisons/`, `test-reports/`, `cbo/`). Falls back to the first `.sc4sap/` on the chain when no ancestor has state. The HUD's `activeProfile()` switched to the shared resolver; downstream `SID` / `client` / `user` fields now render correctly from any subdirectory.

### Fixed — Blocklist `deny` rule short-circuited by built-in `warn` pattern

`scripts/hooks/block-forbidden-tables.mjs` previously returned the first matching blocklist rule (exact-table lookup first, then the first matching pattern in iteration order). If a user extended `.sc4sap/blocklist-extend.txt` with a strict `deny` rule for a table that also matched a looser built-in `warn` pattern, the `warn` match could win the first-match race and the aggregate `deny > warn` decision downstream never saw the user's `deny`.

Replaced the single-match helper with `matchBlocklistAll()` (returns every matching rule) + `effectiveHitForTable()` (collapses matches by `deny > warn > first-rule`). User overrides in `blocklist-extend.txt` now always take precedence over built-in defaults for the same table.

### Added — `scripts/prune-cache.mjs` implementation (Layer 7 cache hygiene)

`skills/sap-doctor/SKILL.md` advertised `/sc4sap:sap-doctor --prune` and `--prune --yes` flags since the doctor skill was introduced, but the underlying `scripts/prune-cache.mjs` implementation had never been committed — running the option hit "script not found" at runtime.

Ships the missing script (227 LOC, dry-run by default, `--yes` to actually delete; `--json` for machine output). It resolves the active plugin version from the marketplace `plugin.json`, walks `~/.claude/plugins/cache/<marketplace>/sc4sap/` to list stale version directories (each typically carrying its own ~500–800 MB `vendor/abap-mcp-adt/node_modules/` subtree), reports sizes in MB, and refuses to run when the active version cannot be resolved. Never touches the marketplace directory or the active cache directory.

`skills/sap-doctor/diagnostic-checks.md` gains a "Layer 7 — Cache Hygiene" section: PASS at zero stale versions, INFO when stale < 500 MB, WARN when stale ≥ 500 MB. Runs independently of Layer 2/3 connectivity so cache bloat is reported even when the SAP system is unreachable.

## [0.6.9] — 2026-04-24

### Fixed — Keychain storage silently degraded to plaintext on git-clone installs

Claude Code plugin installation is a **git clone**, not an `npm install`. `@napi-rs/keyring` was declared in `optionalDependencies`, but since end users receive only what is committed to the repo (and `node_modules/` is gitignored), the plugin shipped with no keyring module at all. At runtime `scripts/sap-profile-cli.mjs` → `loadKeyring()` → `require('@napi-rs/keyring')` failed silently, `keychainWrite()` threw `KeychainUnavailableError`, and `cmdAdd` caught the error and wrote `SAP_PASSWORD=<plaintext>` to `sap.env` with only a stderr warning that the setup wizard never surfaced. New profiles created via `/sc4sap:sap-option` therefore stored passwords in plaintext regardless of OS keychain support.

**Fix — bundle keyring under `runtime-deps/`**:
- `runtime-deps/keyring/package.json` — `createRequire` anchor.
- `runtime-deps/keyring/node_modules/@napi-rs/keyring/` — JS wrapper (56 KB).
- `runtime-deps/keyring/node_modules/@napi-rs/keyring-<platform>/` — native binaries for `win32-x64-msvc`, `darwin-x64`, `darwin-arm64`, `linux-x64-gnu` (combined ~4.3 MB).
- `scripts/bundle-keyring.mjs` — idempotent `npm install` output → `runtime-deps/` copy, with `--check` to verify all 4 platform binaries are present.
- `scripts/sap-profile-cli.mjs` — `loadKeyring()` now uses a `KEYRING_REQUIRE` anchored at `runtime-deps/keyring/package.json` so resolution goes through the committed bundle, not the plugin-root `node_modules/` (which is empty for end users).
- `.gitignore` — negation rule `!runtime-deps/**/node_modules/**` so the bundle is tracked despite the global `node_modules/` ignore.
- `.gitattributes` — NEW, `runtime-deps/** -text` + `*.node binary` so native binaries and package metadata survive cross-platform checkout without CRLF normalization.

**Verified end-to-end**: `git checkout-index` to a tmp location (simulates a first-time user's machine with no `node_modules/` populated) → `node scripts/sap-profile-cli.mjs version` runs → `createRequire` at the bundle anchor resolves `@napi-rs/keyring` from `runtime-deps/keyring/node_modules/@napi-rs/keyring/index.js`. Separate 2026-04-23 verification confirmed the same chain delivers HTTP 200 on SAP OData `$metadata` with a keychain-referenced password on a live SAP system.

**Bundle size**: 4.4 MB committed (Linux x64 binary dominates at 3.0 MB; Windows/macOS binaries each ~450–470 KB).

**Post-install behaviour**: `/sc4sap:sap-option` and the setup wizard now store new profile passwords as `SAP_PASSWORD=keychain:<service>/<alias>/<user>` and write the plaintext into the OS-native credential store (Windows Credential Manager / macOS Keychain / libsecret), matching the design documented in `scripts/sap-profile-cli.mjs` since 0.6.0. Existing plaintext profiles remain functional; they can be migrated in-place by deleting and re-adding the profile after upgrading to 0.6.9.

### Deferred — Stage 3-lite bundle integrity verification

Design recorded in `.sc4sap/stage3-lite-bundle-integrity.md`. Adds an `integrity.json` sidecar under `runtime-deps/<module>/` populated from `package-lock.json`'s npm SHA-512 integrity field, plus `scripts/bundle-keyring.mjs --verify` which recomputes the hash of the bundled tarball contents and fails CI on mismatch. Out of scope for 0.6.9 so the keychain fix can ship immediately; will land in a follow-up patch.

## [0.6.8] — 2026-04-24

### Reverted — `<Main_Thread_Dispatch>` enforcement layer (0.6.7)

Reverts the enforcement layer introduced in 0.6.7. The per-skill `model:` frontmatter returns to being a **declarative hint**; no active sub-dispatch is performed.

**Why**: 2026-04-23 smoke validation (`.sc4sap/test-reports/enforcement-validation-20260423.md`) confirmed a Claude Code architectural limit — sub-dispatched `general-purpose` agents do not receive the `Agent`/`Task` spawn tool and do not have the `mcp__plugin_sc4sap_sap__*` MCP tools in their deferred-tool registry. The 0.6.7 design assumed a Sonnet sub-orchestrator could fan out to phase agents (`sap-code-reviewer`, `sap-stocker`, `sap-analyst`, …); empirically it cannot. 12/14 in-scope skills were functionally broken under 0.6.7; the 2 file-only skills that happened to work did so only by falling back to local file reads rather than live MCP calls.

**What reverted**:
- `common/main-thread-dispatch.md` — deleted (0.6.7 new file).
- `common/model-routing-rule.md` — `§ Main-Thread Dispatch Enforcement` section removed; phase banner convention restored (single-dispatch skills no longer emit `phase=0 (bootstrap)`).
- `docs/skill-model-architecture.md` — "Enforcement layer (v0.6.7+)" note removed.
- `skills/*/SKILL.md` × 14 — `<Main_Thread_Dispatch>` block removed from `ask-consultant`, `sap-doctor`, `sap-option`, `mcp-setup`, `setup`, `deep-interview`, `trust-session`, `create-program`, `create-object`, `team`, `analyze-cbo-obj`, `analyze-code`, `analyze-symptom`, `compare-programs`.

**What kept**:
- Frontmatter `model:` fields remain on all 14 skills (including `deep-interview: haiku` and `team: sonnet` which were added in 0.6.7) — they serve as model-routing guidance for future redesign and for documentation readers, without runtime enforcement.

**Operational impact**: users whose Claude Code session is on a larger model than a skill's declared target will see the skill run at session-model cost. This matches 0.6.6 and earlier behavior.

## [0.6.5] — 2026-04-22

### Changed — Publish workflow

- `prepublishOnly` simplified from `"npm run build"` to `"tsc"`. The full `build` script (which also runs `scripts/build-mcp-server.mjs` to clone and verify the vendor at the pinned SHA) is preserved for manual maintainer use (`npm run build`) but no longer executes during `npm publish`.
- Rationale: `vendor/` is not shipped in the tgz (`files` field excludes it) and the bridge re-clones it lazily at install-time, so publishing had no reason to materialize a ~500MB `vendor/abap-mcp-adt/` under the project root. This was a quality-of-life fix for maintainers.

No other changes — 0.6.5 is a pure publish-workflow follow-up to 0.6.4.

## [0.6.4] — 2026-04-22

### Changed — Vendor pin bump

- `scripts/build-mcp-server.mjs` `DEFAULT_PINNED_SHA` → `b41d4df546e2cccfa3f6693b656e16868b6facb6` (abap-mcp-adt-powerup **v4.8.1**, previously pinned at a pre-v4.8.0 SHA). npm installers of sc4sap 0.6.4 now receive the ECC DDIC write fallback vendored into the plugin.

No other functional changes — 0.6.4 is a pure vendor-pin follow-up to 0.6.3.

## [0.6.3] — 2026-04-22

### Added — ECC DDIC write path via OData RFC fallback

ECC 7.40 ADT REST lacks `/sap/bc/adt/ddic/{tables,dataelements,domains}` endpoints. This release ships the runtime integration so MCP DDIC tools route through server-side FMs when `SAP_VERSION=ECC`.

- **ABAP side** — 6 new pre-release-branch source files under `abap/` (`zmcp_adt_ddic_{activate,doma,dtel,tabl}_ecc.abap`, `zmcp_adt_{dispatch,textpool}_ecc.abap`) feeding 4 RFC FMs (`ZMCP_ADT_DDIC_{TABL,DTEL,DOMA,ACTIVATE}`) + 4 OData FunctionImports on `ZMCP_ADT_SRV`.
- **MCP server** (`abap-mcp-adt-powerup` v4.8.0+) — 9 DDIC handlers patched with `SAP_VERSION=ECC` branch. Full: Domain C/U/D + DataElement C/U/D (type_kind=domain only) + Table Delete. Inform-only: Table Create/Update (CDS-DDL translator deferred).

### Changed

- `docs/FEATURES.{md,ko,de,ja}.md`, `docs/multi-profile-design.md`, `docs/odata-backend.md`: refresh matrix and narrative for the ECC DDIC path.
- `skills/sap-option/*`, `skills/setup/{rfc-backend-selection,wizard-steps,wizard-step-09-abap-objects}.md`: SAP option UX and wizard refinements.
- `abap/zmcp_adt_dispatch.abap`, `abap/zmcp_adt_textpool.abap`: local refinements aligned with the new ECC variants.

Note: 0.6.1 and 0.6.2 were tagged but their notes were not written; see `git log v0.6.0..v0.6.2` for the intermediate changes.

## [0.6.0] — 2026-04-21

### Added — Multi-environment profiles (Dev / QA / Prod)

Register multiple SAP systems per company and hot-switch between them without restarting Claude Code. Targets the multinational 3-tier landscape (`KR-DEV`, `KR-QA`, `KR-PRD`, `US-DEV`, …).

**Key pieces**

- **Profile storage** — user-level definitions at `~/.sc4sap/profiles/<alias>/{sap.env,config.json}` (shared across repos); project-level pointer at `<project>/.sc4sap/active-profile.txt`; artifacts per-profile under `<project>/.sc4sap/work/<alias>/` with read-only cross-view.
- **Tier-based readonly enforcement** — `SAP_TIER` enum (`DEV` | `QA` | `PRD`). QA/PRD profiles auto-block `Create*/Update*/Delete*`, `CreateTransport`, and runtime-execution tools. Two-layer defense:
  - Layer 1: PreToolUse hook `scripts/hooks/tier-readonly-guard.mjs` (installed via `scripts/install-hooks.mjs`) — fast, explanatory deny.
  - Layer 2: MCP-server guard in `abap-mcp-adt-powerup/src/lib/readonlyGuard.ts` — uncircumventable; fires even when the hook is missing, disabled, or the plugin is not yet installed. `ReloadProfile` always allowed (the escape hatch back to DEV).
- **OS keychain passwords** — `SAP_PASSWORD=keychain:sc4sap/<alias>/<user>` references resolved via `@napi-rs/keyring` (Windows Credential Manager / macOS Keychain / libsecret). Declared as `optionalDependencies`; headless environments fall back to plaintext with a loud warning. Added to both `sc4sap` and `abap-mcp-adt-powerup` package.json.
- **MCP server extensions** (`abap-mcp-adt-powerup`) — new `src/lib/{profile,readonlyGuard,secrets}.ts` (37 new unit tests, no regression on 276 existing), `ReloadProfile` MCP tool, launcher startup hook that activates the profile before the config manager runs. Guard wired into `BaseHandlerGroup.registerToolOnServer` so every tool is checked from a single chokepoint.
- **`sap-option` multi-profile UX** — new `skills/sap-option/profile-management.md` and `skills/sap-option/migration.md` companions describing switch / add / remove / edit / purge / migrate flows. Status snapshot now shows active profile + tier.
- **HUD** — Line 2 renders `{alias} [{tier}]` with a 🔒 when tier ≠ DEV. No color is used; the lock icon is the single, theme-independent readonly signal.
- **Profile CLI** (`scripts/sap-profile-cli.mjs`) — JSON-in/JSON-out backend for skill flows: `list`, `show`, `switch`, `add`, `remove`, `purge`, `migrate`, `detect-legacy`, `keychain-set`, `keychain-delete`, `version`.
- **Legacy auto-detection** — SessionStart hook `scripts/legacy-migration-banner.mjs` emits a one-time notice when a project has `.sc4sap/sap.env` but no `active-profile.txt`, pointing the user to `/sc4sap:sap-option`. The migration wizard records the version threshold (`multiProfileSince: "0.6.0"`) so the CLI can make upgrade-aware decisions.

**Design docs**: [`docs/multi-profile-design.md`](multi-profile-design.md), [`docs/multi-profile-implementation-plan.md`](multi-profile-implementation-plan.md).

### Non-breaking

Projects that never migrate keep working: the profile loader falls back to legacy `<project>/.sc4sap/sap.env` and treats missing `SAP_TIER` as `DEV` (permissive). Migration is explicit — triggered only when the user runs `/sc4sap:sap-option` after the banner.

## [0.5.4] — 2026-04-20

### Fixed — Plugin manifest version alignment (critical)

The Claude Code plugin marketplace reads **`.claude-plugin/plugin.json` version**, not `package.json` version. Previous v0.4.0–v0.5.3 releases bumped only `package.json`, so users running `/plugin` saw stale `0.3.10` from `plugin.json` while GitHub showed v0.5.3. All three manifests are now synced to `0.5.4`:

- `.claude-plugin/plugin.json` version: `0.3.10` → `0.5.4`
- `.claude-plugin/marketplace.json` plugins[0].version: `0.2.5` → `0.5.4`
- `.claude-plugin/marketplace.json` root version: `0.2.2` → `0.5.4`
- `package.json` / `package-lock.json`: `0.5.3` → `0.5.4`
- `README.md` / `README.ko.md` / `README.ja.md` / `README.de.md` badge: `v0.2.4` → `v0.5.4`

### Changed — Manifest descriptions updated

`plugin.json` and `marketplace.json` descriptions now reflect all v0.4.x/v0.5.x additions: 16 skills (incl. `ask-consultant`, `compare-programs`), 4-Tier context loading, Sonnet/Opus model routing, OK_CODE binding pattern, Phase 4/6 hardening + Multi-Executor Split.

### Note — Semantic content unchanged

No skill / agent / rule file changed in this release. Only version fields + manifest descriptions. Users on 0.3.10 who upgrade to 0.5.4 get the accumulated v0.4.0–v0.5.3 feature set.

## [0.5.3] — 2026-04-20

### Added — `/sc4sap:ask-consultant` skill

New user-facing direct-Q&A skill for consulting with a module consultant agent without running a full create-program / create-object pipeline.

- **`skills/ask-consultant/SKILL.md`** *(new, 117 lines)* — routes the user's question to the matching `sap-{module}-consultant` (SD/MM/FI/CO/PP/PS/PM/QM/TR/HCM/WM/TM/BW/Ariba/BC) based on keyword inference + explicit mention. Multi-module questions dispatch 2-3 consultants in parallel. Answers are rendered against the configured SAP environment (`sapVersion`, `industry`, `country`, `activeModules` from `.sc4sap/config.json` + `.sc4sap/sap.env`).
- **Read-only**: no `Create*` / `Update*` / `Delete*` / `Activate*` / `CreateTransport` calls. DDIC metadata reads are fine; row extraction (`GetTableContents` / `GetSqlQuery`) is prohibited.
- **Inherits v0.5.2 conventions**: `<Response_Prefix>` block at top (prefix format `[Model: <main> · Dispatched: Opus×<n> (<consultants>)]`); consultant agents load Tier 1 + Tier 2 per `common/context-loading-protocol.md` so `configs/{MODULE}/*.md` are always available.

### Added — `/sc4sap:compare-programs` skill documentation

`compare-programs` existed in the skills folder but was missing from `docs/FEATURES.md` skill table. Added to all 4 language variants (en/ko/de/ja).

### Changed

- **`README.md` / `README.ko.md` / `README.ja.md` / `README.de.md`** — new "Ask Consultant" row in the Core Capabilities table; `FEATURES →` link updated from "18 skills" to "19 skills" count.
- **`CLAUDE.md`** (sc4sap root) — `/sc4sap:ask-consultant` added to the Skills list.
- **`docs/FEATURES.md` (en/ko/de/ja)** — skills table now has 16 entries (added `compare-programs` + `ask-consultant`); heading updated from "18 Skills" to "16 Skills" (matches actual count).

## [0.5.2] — 2026-04-20

### Added — 4-Tier Context Loading Model + Response Prefix

**Tier 1 (Global Mandatory — every agent/skill, every session)** — five files now unconditionally loaded at session start: `data-extraction-policy.md` (safety), `sap-version-reference.md` (platform), `naming-conventions.md` (namespace), `context-loading-protocol.md` (meta), `model-routing-rule.md` (routing).

**Tier 2 (Role-Mandatory — per agent role group)** — fixed additional set loaded at session start based on the agent's declared role group. Seven role groups:

| Role group | Agents | Tier 2 adds |
|---|---|---|
| Code Writer | executor, qa-tester, debugger | clean-code, abap-release-reference, transport-client-rule, include-structure |
| Reviewer | code-reviewer, critic | clean-code, abap-release-reference, include-structure (per-bucket narrowing) |
| Planner / Architect | planner, architect | include-structure, active-modules, customization-lookup, field-typing-rule |
| Analyst / Writer | analyst, writer | active-modules |
| Doc Specialist | doc-specialist | *(none — task-driven)* |
| Module Consultant | 14 module consultants | spro-lookup, customization-lookup, active-modules, configs/{MODULE}/*.md |
| Basis Consultant | bc-consultant | transport-client-rule, configs/common/*.md |

**Tier 3 (Triggered)** — unchanged from v0.5.0 (ALV, paradigm, CALL SCREEN, ECC, Cloud, module, industry, country, DDIC, FM, text, constant).

**Tier 4 (Per-Task Kit)** — unchanged (skill phase / Wave / reviewer bucket declaration).

### Added — Response Prefix Convention

Every `/sc4sap:*` skill-triggered response now begins with `[Model: <main-model> · Dispatched: <sub-summary>]` so the user sees at a glance which model is doing the work. Defined in `model-routing-rule.md` § *Response Prefix Convention*; each of the 15 `/sc4sap:*` SKILL.md files has a `<Response_Prefix>` block pointing to the convention.

### Changed

- **`common/context-loading-protocol.md`** — rewritten around the 4-tier model with role-mandatory tables.
- **25 `agents/*.md` files** — each gained a `<Mandatory_Baseline>` block identifying its role group and Tier 2 additions (at `<Agent_Prompt>` entry, before `<Role>`).
- **15 `skills/*/SKILL.md` files** — `<Response_Prefix>` block after `</Purpose>`.
- **`common/model-routing-rule.md`** — added § *Response Prefix Convention* (88 → 128 lines).
- **`CLAUDE.md`** — top intro now names the 4 tiers + the 5 Tier-1 files explicitly.

### Expected effect

- Tier 1/2 reads happen once per session, not once per turn → cache friendly.
- Tier 4 kit declarations remain minimal (narrow per wave/bucket).
- Per-dispatch token savings vs v0.5.0: additional ~15% on consultant dispatches (configs/{MODULE}/*.md no longer ambiguously loaded).
- Response prefix gives the user real-time visibility into model routing without opening transcripts.

## [0.5.1] — 2026-04-20

### Added — Multi-Executor Split for Phase 4 bulk work

- **`skills/create-program/multi-executor-split.md`** *(new, 71 lines)* — Threshold table + 3 split strategies (A: by program range, B: by object class, C: within single program) + shared-transport / single-activation coordination rules. Planner decides single vs 2-way vs 3-way at Phase 2 sizing; Phase 4 skill reads the recommendation and dispatches accordingly.

### Changed — Phase 2 planner emits sizing; Phase 4 triggers split

- **`skills/create-program/agent-pipeline.md`** Phase 2 — planner now MUST emit § *Execution Sizing* into `plan.md` with `programs_count` / `includes_count` / `total_mcp_writes` / `text_elements_count` / `ddic_objects_count` and a `split_recommendation` + `split_strategy`. Phase 4 reads these to pick single vs parallel dispatch.
- **`skills/create-program/phase4-parallel.md`** — new "Multi-Executor Split" intro section points to the companion file; Waves 3 and 4 inherit the split decision from Phase 2.
- **`skills/create-program/spec-approval-gate.md`** — spec.md template gains § 8 *Execution Sizing* so the user sees the scale + split plan before approving.

### Why

The ZMMR00010–ZMMR00200 repair sweep (20 programs, ~150 MCP writes) ran as a single `sap-executor` dispatch that blew past its session budget mid-way. Thresholds + pre-computed sizing + disjoint-scope split let the same workload run as 3 parallel executors sharing a transport — faster wall-clock, lower per-call attention load, cleaner failure isolation (one blocked executor doesn't poison the other two's work).

## [0.5.0] — 2026-04-20

### Added — Context Loading Protocol + Model Routing Rule

Two cross-cutting architectural rules that change how every `Agent(...)` dispatch in sc4sap consumes context and selects a model. Result: lower per-dispatch tokens, higher enforcement accuracy, cheaper repetitive bulk work.

- **`common/context-loading-protocol.md`** *(new, 85 lines)* — `CLAUDE.md` is an index, not a payload. Every dispatch declares a **Context kit** (minimal file set) + optional triggered reads. Agents read only the kit; expansion requires a logged on-demand fetch or `BLOCKED` return. Kills the implicit "load 25 rule files just in case" anti-pattern observed in past runs.
- **`common/model-routing-rule.md`** *(new, 88 lines)* — 3-tier heuristic (Sonnet for reads + repetitive bulk + template writes; Opus for novel code + cross-file reasoning + ambiguity; Haiku for trivial lookups). Per-phase / per-Wave routing table for `/sc4sap:create-program`. Sonnet → Opus escalation pattern for hard blockers.

### Changed — Every phase now declares kit + model

- **`skills/create-program/phase4-parallel.md`** — Each Wave (1 DDIC, 2 Classes/FMs/Text, 3 Includes+Main, 4 Screen/GUI, Final Activation) now lists its `**Context kit**:` + `**Model**:` at the top of its section. Wave 2 G4-prep explicitly routes to Sonnet for `CreateTextElement` × N bulk; Wave 4 Screen/GUI to Sonnet for template-based Create/Update/Verify.
- **`skills/create-program/phase6-review.md`** — Convention Checklist header mandates that each §1–§12 is an independent bucket with its own narrow kit. Bucket-scoped reads replace the "read everything, skim checks" pattern.
- **`skills/create-program/agent-pipeline.md`** — Top paragraph anchors the discipline to the two rule files.
- **`agents/sap-executor.md`** — New `<Context_Kit_Protocol>` + `<Model_Selection>` sections. The large `<Shared_Conventions>` table is demoted to a LOOKUP INDEX (not a preload list).
- **`agents/sap-code-reviewer.md`** — Same two sections; explicit per-bucket kit rule (no preloading across §1–§12).
- **`CLAUDE.md`** — Top intro now flags the index-not-payload semantics; index adds rows for the two new rules.

### Why

The `/sc4sap:create-program` pipeline was running every agent with the implicit "load every common/*.md referenced by CLAUDE.md" behavior. Two measured costs: (1) per-dispatch token overhead of ~40–60% on simple repetitive tasks, (2) reviewer attention dilution — 12-bucket checklist gets skimmed because all 12 rule files are in context at once. The context kit + model routing fix both in the same release.

### Expected effects

- Per-dispatch tokens: −40 to −60% on Sonnet-tier work.
- Opus usage share: −50% across `/sc4sap:create-program` (previously all Opus; now only Waves that need reasoning).
- Phase 6 reviewer consistency: MAJOR-finding detection improves because each bucket runs with only its relevant rule in context.

## [0.4.1] — 2026-04-20

### Added — OK_CODE Binding Pattern for Procedural Screens

- **`common/ok-code-pattern.md`** *(new, 104 lines)* — Authoritative 3-step contract for wiring screen user commands: (1) TOP declares `DATA: gv_okcode TYPE sy-ucomm.`, (2) Screen's `fields_to_containers[]` OKCODE entry has `NAME=GV_OKCODE`, (3) PAI `user_command_xxxx` FORM copies `gv_okcode` to a local, `CLEAR gv_okcode`, `CASE` on the local. Blocks the silent-failure mode where `CASE sy-ucomm.` works on the main screen but breaks on the first popup / ALV toolbar event because the popup runtime overwrites `sy-ucomm`.

### Changed — Reviewer and Phase-4 Wave 4

- **`skills/create-program/phase4-parallel.md`** Wave 4 — `UpdateScreen` payload MUST set `fields_to_containers[].NAME=GV_OKCODE` for the OKCODE field; Verify step now checks NAME binding in addition to flow-logic uncommenting.
- **`skills/create-program/phase6-review.md`** §1 — New reviewer check for the 3-step contract; `CASE sy-ucomm.` inside a `user_command_xxxx` FORM is a MAJOR finding.
- **`skills/create-program/phase6-output-format.md`** — Added OK_CODE-broken pattern to the enumerated false-positive list.
- **`common/include-structure.md`** TOP row — Link to `ok-code-pattern.md` + explicit `CASE sy-ucomm` warning.
- **`common/clean-code-procedural.md`** — PAI user-command routing rule references the new pattern file.
- **`CLAUDE.md`** index — Added row linking to `ok-code-pattern.md`.

### Motivation

Observed during the ZMMR00010–ZMMR00200 batch fix: every `user_command_xxxx` FORM reads `sy-ucomm` directly, none bind `gv_okcode`. Programs work today on the single main screen but are time-bombs the first time a popup is introduced. The rule was missing from the plugin so first-time users could ship this bug unchallenged.

## [0.4.0] — 2026-04-19

### Changed — Phase 4 / Phase 6 Hardening

Phase 4 and Phase 6 of `/sc4sap:create-program` now block a class of silent-failure regressions where the SAP MCP `Create*` call returned 200 but the resulting object was an empty shell, and where reviewer reported "완료" without re-verifying activation state.

- **`common/text-element-rule.md`** — Four pool types (`I` / `S` / `R` / `H`) defined explicitly. Type `S` (Selection Text) is now **mandatory** for every `SELECT-OPTIONS` / `PARAMETERS` name — previously missing, which made selection screens render technical names (`S_BUDAT`, `P_FILE`) at runtime.
- **`common/include-structure.md`** — Activation protocol made explicit (`UpdateProgram(activate=true)` does NOT cascade to sub-includes; every include must be activated individually or via batch `ActivateObjects`). Six anti-patterns enumerated as MAJOR Phase 6 findings, including Procedural `{PROG}E` presence and "5/5 활성화 OK" reports that leave sub-includes inactive.
- **`common/procedural-sample/main-program.abap`** — Promoted to source-of-truth template for every Procedural program: 6-field header comment block, canonical include order, event-block-to-`PERFORM` delegation. Deviation now requires written justification in `spec.md`.
- **`skills/create-program/phase4-parallel.md`**
  - Wave 2 G4-prep: emit all applicable text-pool types with `ReadTextElementsBulk` verify before Wave 3 starts.
  - Wave 4: enforced `Create → Update(body) → Get*(verify)` 3-step protocol for every screen and every GUI Status. `CreateScreen` + `CreateGuiStatus` alone produce empty shells and are no longer considered success.
  - Final Step: mandatory post-`ActivateObjects` `GetInactiveObjects({PROG}*) == 0` verification. Blocks "programs activated" reports that leave sub-includes inactive.
- **`skills/create-program/phase6-review.md`**
  - §1 ALV: reviewer must verify `flow_logic` contains uncommented `MODULE ... OUTPUT.` / `INPUT.` lines and GUI Status has populated PFKEYS/toolbar — not just `STA` + `TIT` shells.
  - §2 Text elements: `counts.R` / `counts.I` / `counts.S` / `counts.H` cross-checked against source declarations.
  - §6 Include structure: Main program must contain `INCLUDE` statements (reject inlined Main); Procedural paradigm with `{PROG}E` include present is MAJOR.
- **`skills/create-program/phase6-output-format.md`** *(new)* — Split from `phase6-review.md` to stay under the 200-line-per-MD hard limit. Holds the `review.md` template, failure-fix loop, and the enumerated false-positive patterns reviewer must reject.

### Fixed

- Reviewer false positives on the ZMMR00010–00200 batch build (shell-only Screen 0100, empty GUI STATUS_0100, `counts.S == 0` across all programs, ZMMR00060 and ZMMR00110 sub-includes inactive after "활성화 완료", forbidden `{PROG}E` in ZMMR00120/130/140/150, inlined-Main in ZMMR00110) motivated this change. Future regenerations of programs in this pattern will fail Phase 6 before the user sees them.

### Notes

- `package-lock.json` version field was stale at `0.1.0` (inconsistent with `package.json` `0.3.3`) and is now aligned to `0.4.0`.

## Prior versions

Releases prior to 0.4.0 were untagged. The `0.3.3` in `package.json` was an internal-only bump without a git tag or GitHub release; commit history on the `active` / `main` branches is the authoritative record for that period.
