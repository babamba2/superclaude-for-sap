# CBO Stocking — Walk, Haiku Scout Fan-out, Finalize

Shared by [`workflow-steps.md`](workflow-steps.md) (stock-cbo Step 3–7). The per-object `GetWhereUsed` graph — one call per package object — moves from one Sonnet stocker working serially to Haiku `sap-checker` workers running in parallel. The stocker keeps every judgment: tiering, business purpose, cross-module gaps, sensitive names, persistence. Model rationale: [`../../common/model-routing-rule.md`](../../common/model-routing-rule.md) § Tier 3 and § Checker fan-out in other skills.

`<DIR>` = the **absolute** directory of the `path=` in the `WALKED` line of Step A. It is resolved per [`../../common/multi-profile-artifact-resolution.md`](../../common/multi-profile-artifact-resolution.md), so it may be under `.sc4sap/work/<alias>/cbo/…` rather than `.sc4sap/cbo/…`; a namespace package `/ABC/X` has the folder `ABC~X` there — never rebuild it by hand.

`<SAPV>` = `sapVersion` from the active profile's `config.json` (`~/.sc4sap/profiles/<alias>/config.json`, legacy `.sc4sap/config.json`), read by the main thread before Step A. **ECC mode** (`<SAPV>` = `ECC`): `GetWhereUsed` returns ADT 404 for programs and tables on ECC, so no dispatch in this flow calls it — scouts write `callers` as `n/a (ECC — where-used unavailable)` and finalize scores from the source / DDIC reference graph built in Step G.

## Step A — Walk (main thread, batch)

Banner: `▶ phase=walk · agent=main · batch reads`. No agent: SAP's own listing goes from the server to a file and a script turns it into `walk.json`. **Never build, filter or retype the list yourself, and never write a script for it** — the member rules live in `build-walk.mjs` only. `<DIR>` here = `folder` of `cbo-run.mjs next`, else `<AB>/cbo/<MODULE>/<PACKAGE>` (absolute). In all three commands a namespace name is written in its folder form, `/ABC/X` → `ABC~X` (`arg` of `cbo-run.mjs next`; Git Bash turns a leading slash into a path). Three separate Bash calls:

```bash
node "<PLUGIN_ROOT>/scripts/graph/fetch-plan.mjs" --package "<PACKAGE>" --out "<DIR>/fetch-walk.json"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<DIR>/fetch-walk.json" --out "<DIR>/listing"
node "<PLUGIN_ROOT>/scripts/graph/build-walk.mjs" --dir "<DIR>" --package "<PACKAGE>" --module <MODULE> --key-programs "<KEY_PROGRAMS>"
```

The last one prints `WALKED objects=<n> batches=<b> path=<absolute path of walk.json>` (no flagship programs → leave `--key-programs` out). Members = every object of the package itself, all types, includes as `PROG/I`. A line `GENERATED proxy objects: <n>` counts what SAP generated for ABAP proxies (`"generated": "proxy"` in `objects[]`): they stay in the graph, but are never scouted or ranked as frequently used. A line `SUBPACKAGES not included: <PACKAGE>=<n> …` → tell the user in one line; each can be stocked as a package of its own. Only when the user wants them in this inventory: run the last command again with `--subpackages`. `WALKED objects=0` (no file is written) → SAP lists no object of its own under this name: check the name, or stock the subpackages it prints. An `ERROR` line of sap-batch or a `build-walk:` message → show it and stop.

**Walk reuse (optional, caller-enabled):** when the active-profile inventory directory already holds a `walk.json` for the same package that is ≤ 7 days old **and has `"builder": "build-walk@2"`** (an older one may be incomplete: rebuild it), the caller may skip this step and take `objects` / `batches` from that file (`<DIR>` = its directory). A `scout-facts.md` there with one `CHECKER … END` block per batch also skips Step C; a partial one → run Step C for the missing batches only and append.

## Step B — Gate

- `objects < 30` → skip Step C. Dispatch Step D without a facts file; the stocker runs step 3 (graph) itself as before (ECC mode: no graph — see Step D).
- `objects ≥ 30` → main reads `walk.json → batches[]` (`NAME:TYPE` strings only) and runs Step C.

## Step C — Scout fan-out (`sc4sap:sap-checker` × `batches`, `MODE: scout`)

One checker per batch (20 objects each; `build-walk.mjs` widens batches so there are at most 16). **At most 8 checkers per message** (one ADT session serves them all): batches 1–8 in the first message, the rest in a second message after the first returns. Banner per message: `▶ phase=scout · agent=sap-checker×<n> · model=Haiku`.

```
MODE: scout
Objects (your whole scope): <NAME:TYPE, NAME:TYPE, …>          ← main inlines the batch
Package member list: <DIR>/walk.json → objects[]  (Read it; use it ONLY to filter callers — every object
  in your scope is a package member: fetch all of them, never drop one as "not in package")
Flagship programs: <KEY_PROGRAMS or "none">
For each object return:
- key="callers" value="in_pkg=<n> names=<up to 10 in-package caller names> flagship=<flagship names or ->"
  — GetWhereUsed once. Compute flagship= from the full caller list FIRST, then keep only callers whose
    name is in objects[] for in_pkg / names.
  — DTEL / DOMA: no callers line and no GetWhereUsed (their where-used lists are huge and add no signal).
  — ECC mode: the main thread replaces this whole bullet with:
    key="callers" value="n/a (ECC — where-used unavailable)" for every object — do NOT call GetWhereUsed.
- key="ddic" value="<short text + key fields (TABL / VIEW) | component count (STRU / TTYP) |
  domain + length (DTEL / DOMA) | FM list (FUGR) | first method or signature head (CLAS / INTF / FUNC) | title (PROG)>"
  — the matching Get* tool; object types you have no tool for (DDLS, BDEF, SRVD, SRVB, …) → value="-".
  — INCL / TRAN / PARA (and any other type not listed above) → value="-" without a fetch; never read include source.
- key="lines" value="<n>" — flagship PROG only: GetProgFullCode with output: "file", count from the outline.
  No lines fact for any other object.
```

Main writes every `CHECKER … END` block unchanged to `<DIR>/scout-facts.md`. A `BLOCKED` batch → split its inline list in two and re-dispatch once; still blocked → list those names under `## Unscanned` at the end of the file.

## Step G — Reference graph + usage

Runs on every package after Step C (or after the gate when Step C is skipped). It fetches the sources, then collects TCode mapping, DDIC typing and, on ECC, TCode / job usage, and builds `<DIR>/graph.json` (+ `usage-result.json`). Spec: [`graph-usage.md`](graph-usage.md). A failure in any sub-step degrades to fewer edges, never a stop.

**Module `COMMON` only** — then count the users in the other stocked packages (one call, no SAP): the `usage` command of [`../../common/common-packages.md`](../../common/common-packages.md) → `<DIR>/external-usage.json`. Without it the shared objects rank as unused.

## Step D — Finalize (`sc4sap:sap-stocker`, `MODE: finalize`)

Banner: `▶ phase=finalize (stocker) · agent=sap-stocker · model=Sonnet`.

```
MODE: finalize
Package <PACKAGE> (module <MODULE>, SAP version <SAPV>). Flagship programs: <KEY_PROGRAMS or "none">.
Plugin root: <PLUGIN_ROOT>
Inputs: <DIR>/walk.json, <DIR>/scout-facts.md (absent when the gate skipped Step C),
  <DIR>/graph.json and <DIR>/usage-result.json (each absent when Step G could not build it),
  <DIR>/external-usage.json (module COMMON only).
Run Investigation_Protocol steps 3–8.
```

How the stocker uses the facts is defined in [`../../agents/sap-stocker.md`](../../agents/sap-stocker.md) § Dispatch_Modes: the graph (step 3) comes from the `callers` facts; step 5 still reads DDIC itself for the pinned and frequently-used objects (keys, check tables for `fk_to_standard`); Logic-heavy PROG sizes come from `lines` facts or its own read. Objects that have no `callers` fact by design (DTEL / DOMA) or carry `n/a (ECC …)` are NOT re-queried with `GetWhereUsed` — only names under `## Unscanned` are. In ECC mode finalize never calls `GetWhereUsed` (also when the gate skipped Step C): it ranks from `graph.json` (in-package incoming edges) + flagship pins, or — without a graph — by flagship pins + DDIC signals, and states which at the top of `index.md`.

`BLOCKED` from finalize → re-dispatch once with `model: "opus"` and the blocker context ([`../../common/model-routing-rule.md`](../../common/model-routing-rule.md) § Escalation pattern); still blocked → surface and stop.

The success block (with `Logic-heavy:`) is unchanged, so the hand-off steps of both callers work as before. `walk.json`, `scout-facts.md` and the Step G files stay in `<DIR>` as raw artifacts.

## walk.json shape

```json
{
  "package": "ZSD_MAIN",
  "module": "SD",
  "key_programs": ["ZSDR_ORDER_ALV"],
  "builder": "build-walk@2",
  "objects": [{ "name": "ZSD_ORDER_LOG", "type": "TABL" }],
  "batches": [["ZSD_ORDER_LOG:TABL", "ZSD_ORDER_S01:STRU"]]
}
```
