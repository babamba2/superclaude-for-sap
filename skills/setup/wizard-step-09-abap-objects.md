# Wizard Step 9 — ABAP Utility Objects Installation

Referenced by [`wizard-steps.md`](wizard-steps.md) — this file holds the full Step 9 content: three bundles installed in package `$TMP` (**local-only, not transportable** by design — these are developer/reuse helpers, not business logic).

## 9.0 — Tier gate (MANDATORY — runs before 9a)

Read `SAP_TIER` from `~/.sc4sap/profiles/<activeAlias>/sap.env`. Branch:

| Tier | Behaviour |
|---|---|
| `DEV` | Proceed to system-dedup check (9.0b) → 9a → 9b → 9c as applicable |
| `QA` / `PRD` | **REFUSE all install steps**. Print the CTS import block below and skip to Step 10. |

### QA/PRD — CTS import guidance (print verbatim)

> ⚠️  Step 9 ABAP object installation is disabled on QA/PRD tiers by design.
>
> The utility objects (`ZMCP_ADT_UTILS` function group, `ZIF_S4SAP_CM` interface,
> `ZCL_S4SAP_CM_*` ALV OOP classes, and optionally `ZCL_ZMCP_ADT_*` OData
> classes) must be transported into this system via the Change & Transport
> System (CTS), not installed ad-hoc.
>
> Recommended path:
>   1. Install the utilities on the matching DEV profile first
>      (`/sc4sap:sap-option switch {ISO}-DEV` → `/sc4sap:setup`).
>   2. Collect them in a CTS Workbench request on DEV (transaction `SE09`).
>   3. Release the transport on DEV, then import to QA/PRD via the standard
>      TMS import queue (transaction `STMS` on the target system).
>
> Why: the utilities live in package `$TMP` (local-only) on DEV by default —
> you will need to either (a) move them to a transportable package before
> releasing, or (b) re-create them in a transportable package on DEV as part
> of a one-time bootstrap transport. Talk to your Basis team for the package
> assignment (common choice: `Z_SC4SAP_UTILS`, delivery class `S` or `C`).

Record the skip in `~/.sc4sap/profiles/<alias>/.abap-utils-installed`:

```json
{ "installedAt": null, "dedupKey": "<SAP_URL>#<SAP_CLIENT>", "skippedReason": "tier=<QA|PRD>", "objects": [] }
```

Proceed to Step 10 after printing the guidance.

## 9.0b — System dedup check (DEV only)

Compute `dedupKey = SAP_URL + '#' + SAP_CLIENT`. Iterate sibling profiles under `~/.sc4sap/profiles/*/.abap-utils-installed`; if any sentinel has the same `dedupKey` AND `installedAt != null`, skip the actual install and reuse:

```json
{ "installedAt": "2026-04-21T...", "dedupKey": "<same>", "skippedReason": "already-installed-on-sibling", "via": "<siblingAlias>", "objects": [...] }
```

If no match, proceed to 9a. Write the sentinel on successful activation of the final bundle.

## 9.0c — Authorization preflight (DEV only)

The installing user needs, besides the ADT logon itself:

- `S_ADT_RES` with `URI = /sap/bc/adt/*` — without it every ADT call returns 403 `ExceptionResourceNoAuthorization`.
- `S_DEVELOP` for `OBJTYPE = FUGR` **and** `OBJTYPE = FUNC` (`ACTVT = 01, 02, 03, 06, 07`, `DEVCLASS = $TMP`). Developer roles often carry `FUGR` and `PROG` but not `FUNC`: the function group and the empty FMs are then created, and the source upload fails with "You have no display authorization".

Missing → stop and ask the user to have the role extended (SU53 shows the failed check), then resume at 9a.

## 9a. Function Modules `ZMCP_ADT_UTILS`

Required by the MCP server for Screen, GUI Status, and Text Element operations.

1. Check if function group `ZMCP_ADT_UTILS` already exists via `SearchObject` (query=`ZMCP_ADT_UTILS`, objectType=`FUGR`)
2. If NOT found, create the objects using MCP tools:
   - `CreateFunctionGroup` — name: `ZMCP_ADT_UTILS`, package: `$TMP`, description: `MCP ADT Utility Functions`
   - `CreateFunctionModule` — name: `ZMCP_ADT_DISPATCH`, group: `ZMCP_ADT_UTILS`, description: `MCP ADT Dispatcher for Screen/GUI Status`
   - `CreateFunctionModule` — name: `ZMCP_ADT_TEXTPOOL`, group: `ZMCP_ADT_UTILS`, description: `MCP ADT Text Pool Read/Write`
   - `UpdateFunctionModule` — for each FM, read the ABAP source from the plugin directory and upload via UpdateFunctionModule. **Pick the file per `SAP_VERSION`** from the active profile's `sap.env`:
     - `SAP_VERSION=S4` → `abap/zmcp_adt_dispatch.abap`, `abap/zmcp_adt_textpool.abap`  (primary / S/4HANA)
     - `SAP_VERSION=ECC` → `abap/zmcp_adt_dispatch_ecc.abap`, `abap/zmcp_adt_textpool_ecc.abap`  (ABAP 7.40 / ECC)
     - Fallback (value absent or unrecognised): treat as S4 and log a warning.
   - **Invariant — FM object name is always `ZMCP_ADT_DISPATCH` / `ZMCP_ADT_TEXTPOOL`** regardless of which source file is picked. The MCP client calls those names directly (`callDispatch` / `callTextpool` in `rfcBackend`), and the `FUNCTION <name>` identifier at the top of every variant file is exactly `zmcp_adt_dispatch` / `zmcp_adt_textpool` (no `_ecc` suffix). Release-specific variants exist only as sibling files at the *source* layer (`*_ecc.abap`), never at the installed-object layer.
   - **Text pools on a transport need dispatcher action `TEXTPOOL_CORR`** (records `LIMU REPT` before `ZMCP_ADT_TEXTPOOL` writes; `INSERT TEXTPOOL` itself records nothing). A system whose `ZMCP_ADT_DISPATCH` predates it refuses text-pool writes that pass `transport_request` — re-upload the dispatcher source above to update it; `ZMCP_ADT_TEXTPOOL` is unchanged.
   - Known ECC/S4 divergences that justify the sibling files:
     - **`RS_CUA_INTERNAL_FETCH` table param `TIT`** — ECC 7.40 expects `rsmpe_titt`; S/4HANA primary uses `rsmpe_tit`. Passing the wrong one fails with "parameter TIT — types match, but not the length".
     - **Screen container/field line types** — `RPY_DYCATT` / `RPY_DYFIELD` exist on S/4HANA but not ECC 7.40. ECC variant declares internal tables using the FM's actual TABLES-parameter table types (`DYCATT_TAB`, `DYFATC_TAB`) instead.
     - **Source header format** — ADT REST API (used by UpdateFunctionModule) rejects the SE37-style `*"Local Interface:` comment block ("Parameter comment blocks are not allowed"). The ECC variant uses inline `FUNCTION ... IMPORTING ... EXPORTING.` syntax; the S/4 primary keeps the SE37 display format for human reading (this blocks MCP pour on S/4 currently — once resolved we can keep one format everywhere).
   - When uploading, pass `transport_request=LOCAL` (objects are in `$TMP` and not transportable).
   - Both function modules MUST be set as **RFC-enabled**.
   - Activate all objects.
3. If already found, skip creation and report "ZMCP_ADT_UTILS already exists"
4. Test by calling `SearchObject` for `ZMCP_ADT_DISPATCH` to verify

## 9a.2 — DDIC Write Fallback FMs (ECC ONLY — skip on S/4HANA)

**Tier gate:** Read `SAP_VERSION` from `sap.env`. If `S4`, skip 9a.2 entirely — the MCP server uses ADT's native DDIC write paths on S/4HANA. If `ECC`, proceed below.

**Why:** ECC's ADT REST API does not support DDIC writes (TABL / TTYP / DTEL / DOMA), so the MCP server falls back to RFC-exposed wrappers around `DDIF_*_PUT` / `DDIF_*_ACTIVATE`. These five FMs provide that fallback (OData function imports `DdicTabl` / `DdicTtyp` / `DdicDtel` / `DdicDoma` / `DdicActivate` in Step 9c).

1. All five FMs live in the same function group `ZMCP_ADT_UTILS` (created in 9a) — do NOT create a separate group.
2. Create each FM via `CreateFunctionModule` (group: `ZMCP_ADT_UTILS`, transport: `LOCAL`):
   - `ZMCP_ADT_DDIC_TABL` — description `MCP DDIC: Table CREATE/UPDATE/DELETE (ECC)`
   - `ZMCP_ADT_DDIC_TTYP` — description `MCP DDIC: Table type CREATE/UPDATE/DELETE (ECC)`
   - `ZMCP_ADT_DDIC_DTEL` — description `MCP DDIC: DataElement CREATE/UPDATE/DELETE (ECC)`
   - `ZMCP_ADT_DDIC_DOMA` — description `MCP DDIC: Domain CREATE/UPDATE/DELETE (ECC)`
   - `ZMCP_ADT_DDIC_ACTIVATE` — description `MCP DDIC: Activate TABL/TTYP/DTEL/DOMA (ECC)`
3. Upload sources via `UpdateFunctionModule` (pass `activate=true`, `transport_request=LOCAL`):
   - `abap/zmcp_adt_ddic_tabl_ecc.abap` → `ZMCP_ADT_DDIC_TABL`
   - `abap/zmcp_adt_ddic_ttyp_ecc.abap` → `ZMCP_ADT_DDIC_TTYP`
   - `abap/zmcp_adt_ddic_dtel_ecc.abap` → `ZMCP_ADT_DDIC_DTEL`
   - `abap/zmcp_adt_ddic_doma_ecc.abap` → `ZMCP_ADT_DDIC_DOMA`
   - `abap/zmcp_adt_ddic_activate_ecc.abap` → `ZMCP_ADT_DDIC_ACTIVATE`
4. **Install order matters — TABL / TTYP / DTEL / DOMA must all be present before running any CREATE flow, and ACTIVATE must be present before any CREATE action returns.** Install in the order listed above (TABL → TTYP → DTEL → DOMA → ACTIVATE); the precheck requires every sibling's FORM references to resolve inside the function group.
5. **FORM naming invariant** — each FM defines its TADIR helper with a FM-specific suffix: `register_tadir_tabl` / `_ttyp` / `_dtel` / `_doma`. Do NOT rename to a shared `register_tadir` — ADT's FG-wide precheck treats duplicate FORMs across sibling FMs as compile errors.
6. **FM object name invariant** — installed names must be exactly `ZMCP_ADT_DDIC_TABL` / `_TTYP` / `_DTEL` / `_DOMA` / `_ACTIVATE`. The MCP client calls those names directly; the `FUNCTION <name>` identifier inside every ECC variant file matches (no `_ecc` suffix). Release-specific variants exist only as sibling source files, never at the installed-object layer — same pattern as 9a.
7. These FMs MUST be set as **RFC-enabled** (same manual SE37 step as dispatch/textpool — `TFDIR.FMODE` is not writable via ADT REST).
8. After install: re-verify via `SearchObject` for each of the five FM names.

**S/4HANA note:** if `SAP_VERSION=S4`, these five ECC-only files are NOT installed. S/4HANA's `sc4sap` MCP server handles DDIC writes directly via ADT endpoints (`CreateTable` / `CreateTableType` / `CreateDataElement` / `CreateDomain`). Do not port these FMs to the S/4 primary layer.

## 9a.3 — DDIC Read + Workload FMs (DDIC read FMs: ECC ONLY; `ZMCP_WL` workload FMs: ECC and S/4HANA)

On ECC the MCP server reads tables, data elements and domains, BAdI implementations and ST03N usage through these FMs (ADT 7.40 has no DDIC read endpoints). Without them `GetTable` / `GetDataElement` / `GetDomain` fail with "`<FM>` is not installed on this system".

| FM | Group | Source |
|---|---|---|
| `ZMCP_ADT_DDIC_TABL_READ` | `ZMCP_ADT_UTILS` | `abap/zmcp_adt_ddic_tabl_read_ecc.abap` |
| `ZMCP_ADT_DDIC_DTEL_READ` | `ZMCP_ADT_UTILS` | `abap/zmcp_adt_ddic_dtel_read_ecc.abap` |
| `ZMCP_ADT_DDIC_DOMA_READ` | `ZMCP_ADT_UTILS` | `abap/zmcp_adt_ddic_doma_read_ecc.abap` |
| `ZMCP_ADT_DDIC_BADI` | `ZMCP_ADT_UTILS` | `abap/zmcp_adt_ddic_badi_ecc.abap` |
| `ZMCP_WL_TCODE_USAGE` | `ZMCP_WL` (create in `$TMP`) | ECC: `abap/zmcp_wl_tcode_usage_ecc.abap` · S/4HANA: `abap/zmcp_wl_tcode_usage_s4.abap` |
| `ZMCP_WL_JOB_USAGE` | `ZMCP_WL` | ECC: `abap/zmcp_wl_job_usage_ecc.abap` · S/4HANA: `abap/zmcp_wl_job_usage_s4.abap` |

On S/4HANA install only the two `ZMCP_WL` rows (the four DDIC rows stay ECC-only; native ADT serves them). `GetTcodeUsage` / `GetJobUsage` reach them there through `ZMCP_ADT_DISPATCH` action `FM_PROXY` (no OData function import); the dispatcher needs the release that has `FM_PROXY` with both names on its allow list.

`CreateFunctionModule` + `UpdateFunctionModule` (`activate=true`) as in 9a. They need not be remote-enabled: the MCP server reaches them through `ZMCP_ADT_DISPATCH` (`FM_PROXY` on the `nco` backend, the OData function imports on `odata`).

**Message class writes (ECC 7.40 and S/4HANA):** `ZMCP_MSAG_UPDATE` (group `ZMCP_ADT_UTILS`, source `abap/zmcp_msag_update.abap`, not remote-enabled) — `UpdateMessageClass` deletes messages through it (dispatcher action `MSAG_UPDATE`, in both dispatcher sources of 9a) and falls back to it when ADT fails. Install it before the dispatcher upload; skip on BASIS 7.31. Details: `abap/README.md`.

**Transport requests on ECC (BASIS < 7.50, DEV only):** `ZMCP_CTS_MANAGE` (group `ZMCP_ADT_UTILS`, source `abap/zmcp_cts_manage.abap`, not remote-enabled) — `CreateTransport` falls back to it where ADT cannot create a request, and `UpdateTransport` (objects, description, target, owner of an own request) always uses it (dispatcher action `CTS_MANAGE`, in `zmcp_adt_dispatch_ecc.abap`). Never releases or deletes. Install it before the dispatcher upload; skip on S/4HANA and BASIS 7.31. Details: `abap/README.md`.

After the last upload call `ReloadProfile` before testing — an open RFC session keeps the old function group loaded and answers `CX_SY_DYN_CALL_ILLEGAL_FUNC` for the new FMs.

## 9b. ALV OOP Reuse Handlers `ZIF_S4SAP_CM` / `ZCX_S4SAP_EXCP` / `ZCL_S4SAP_CM_*`

Reusable ALV Grid + ALV Tree + SALV wrapper library consumed by generated programs (e.g. via `/sc4sap:create-program`) and custom dialogs.

1. Check if interface `ZIF_S4SAP_CM` already exists via `SearchObject` (query=`ZIF_S4SAP_CM`, objectType=`INTF`). If yes, skip 9b entirely and report "ALV OOP handlers already installed".
2. Source location: `abap/alv-oop-handlers/` (7 objects = 14 files, `.abap` source + `.xml` ADT metadata pairs).
3. Uses **standard message class `S_UNIFIED_CON`** (messages `013 No data found`, `000 &1 &2 &3 &4`). Do **not** create a custom message class — it is already shipped by SAP and the exception class is hardcoded against it. If `S_UNIFIED_CON` is missing from the system (very rare), stop and inform the user.
4. Create in **dependency order** (MCP calls: `CreateInterface`/`CreateClass` → `UpdateInterface`/`UpdateClass` with source from the `.abap` file → activate):
   - **① `ZIF_S4SAP_CM`** (interface) — no Z deps. Source: `zif_s4sap_cm.intf.abap`. Description from `.intf.xml` → `DESCRIPT`.
   - **② `ZCX_S4SAP_EXCP`** (exception class) — `CreateClass` with superclass `CX_STATIC_CHECK`, category `40` (exception), final, public. Source: `zcx_s4sap_excp.clas.abap`.
   - **③ `ZCL_S4SAP_CM_OALV`** (ALV Grid subclass of `CL_GUI_ALV_GRID`) — no Z deps. Source: `zcl_s4sap_cm_oalv.clas.abap`.
   - **④ `ZCL_S4SAP_CM_OTREE`** (ALV Tree subclass of `CL_GUI_ALV_TREE`) — no Z deps. Source: `zcl_s4sap_cm_otree.clas.abap`.
   - **⑤ `ZCL_S4SAP_CM_ALV_EVENT`** (event handler for `CL_GUI_ALV_GRID`) — no Z deps. Source: `zcl_s4sap_cm_alv_event.clas.abap`.
   - **⑥ `ZCL_S4SAP_CM_TREE_EVENT`** (event handler for `CL_GUI_ALV_TREE`) — no Z deps. Source: `zcl_s4sap_cm_tree_event.clas.abap`.
   - **⑦ `ZCL_S4SAP_CM_ALV`** (main container manager) — depends on ①②③④⑤⑥. Source: `zcl_s4sap_cm_alv.clas.abap`. Implements `ZIF_S4SAP_CM`.
5. After each object: run `GetAbapSemanticAnalysis` for syntax, then activate. If activation fails at step ⑦ with unresolved references, verify ①–⑥ are **active** (not just created) via `GetInactiveObjects`.
6. Final check: `SearchObject` for `ZCL_S4SAP_CM_ALV` returns an active object → report "✅ ALV OOP handlers installed (7 objects)". Then set `alvFramework: "s4sap-cm"` in the profile `config.json` unless it already holds `custom` (also when step 1 found them already installed). The handlers live in `$TMP` — programs in transportable packages need them transported first, or `alvFramework = none`.
7. On partial failure (some objects created, others failed): surface which object failed and the error; do NOT auto-delete successfully created objects — let the user decide whether to retry or remove.

## 9c. OData Backend Classes + Cache Utility — CONDITIONAL

Only when `SAP_RFC_BACKEND=odata`. Installs `ZCL_ZMCP_ADT_MPC/DPC/_EXT` classes + `ZMCP_ADT_FLUSH_CACHE` program + prints Basis registration guide. Full procedure in **[`odata-classes-install.md`](odata-classes-install.md)**.
