# Stock CBO — Workflow Steps

Referenced by `SKILL.md`; the steps for **one** package. Several packages → [`multi-package.md`](multi-package.md), which runs Step 3–7 per package and replaces the intake and the hand-off. The orchestration is **3 main-thread Socratic steps** (Step 1 / 1.5 / 2) followed by the **scripted walk, the scouts and one delegated `sap-stocker` finalize** (Step 3–7) and a **main-thread hand-off summary** (Step 8).

## Main-thread Socratic intake

**Step 1 — Ask for the CBO package name** (exactly one question)
> "Which CBO package do you want to analyze? (e.g., `ZSD_MAIN`, `ZMM_CORE`). Several are fine too: a list, a prefix like `ZSD*`, one or more modules (`Module: SD, MM`), or `ALL` for every customer package."

- A list, a prefix, modules or `ALL` → continue with [`multi-package.md`](multi-package.md).
- Verify the final package with `GetPackage(<name>)`. If it does not exist, report and stop.

**Step 1.5 — Ask about flagship programs in this package** (exactly one question, optional)
> "Are there any programs in this package that are especially frequently used? If yes, list them comma-separated (e.g., `ZSDR_ORDER_ALV, ZSDR_BILL_POST`). Type `skip` if none or unknown."

- Accept comma-separated PROG names. Normalize to uppercase and trim whitespace.
- Verify each name via `SearchObject(<name>, PROG)`. For unknown names, print a one-line warning (`"ZXXX not found — ignored"`) and drop them.
- Keep the validated list as `<KEY_PROGRAMS>` (may be empty).
- **Why this step exists**: CBO objects referenced by user-marked flagship programs carry stronger business signal than pure internal reference count. In the stocker's scoring pass they receive a `key_boost = len(used_by_key_programs) * 10` so they surface at the top of the inventory.

**Step 2 — Ask which module this package belongs to** (exactly one question, constrained list)
> "Which SAP module does this package belong to? Pick one of: SD / MM / PP / PM / QM / WM / TM / TR / FI / CO / HCM / BW / PS / Ariba — or COMMON, when every module uses it."

- Valid values = folder list under `configs/`, plus `COMMON` ([`../../common/common-packages.md`](../../common/common-packages.md); it has no `configs/` folder). Reject anything else and re-ask.
- Normalize to uppercase (e.g., `sd` → `SD`) and verify `configs/<MODULE>/` exists (not for `COMMON`).

## Delegated stocking (walk → Haiku scout fan-out → finalize)

**Step 3–7 — Scripted walk, checker scouts, stocker finalize** — full dispatch spec in [`stocker-fanout.md`](stocker-fanout.md):

1. Walk (main thread, scripts only) → `walk.json` + `WALKED objects=<n> batches=<b>`.
2. `objects ≥ 30` → `sap-checker` × `b` (`MODE: scout`, one batch each, ONE message) → main writes `scout-facts.md`. Smaller packages skip this step.
3. Step G (main + Haiku `sap-checker` source fetch) → `graph.json` + on ECC `usage-result.json` — spec [`graph-usage.md`](graph-usage.md).
4. `sap-stocker` `MODE: finalize` → steps 3–8 from the facts file and the graph → the standard success block.

The walk scripts and the stocker's finalize dispatch together make the full inventory pass — consult `agents/sap-stocker.md` § Investigation_Protocol and § Success_Criteria for the authoritative spec. Summary of what happens inside:

- **Walk** (`GetPackageContents` through `sap-batch.mjs`, then `build-walk.mjs`): every object of the package, all types.
- **Reference graph** (`GetWhereUsed` per object, filtered to in-package callers): `ref_count`, `used_by_key_programs`, `key_boost`, `score`.
- **Frequently-used tier**: package-size thresholds (small <30 ≥2 · medium 30–150 ≥3 · large >150 ≥5); flagship-referenced → always pinned. Generated proxy objects (`generated` in `walk.json`) are never in it, pinned or not.
- **Business purpose inference** (DDIC signals): role classification — `header / line / log / mapping / classification / config / util / service / event / dto` — plus 1–2 sentence purpose.
- **Cross-module gap** (read `SAP_ACTIVE_MODULES` from `sap.env`/`config.json`): per `common/active-modules.md` matrix, flag expected-but-missing integration fields (e.g., MM CBO without `PS_POSID` when PS is active) → `inventory.json → crossModuleGaps[]`.
- **Sensitive-name check** against `exceptions/custom-patterns.md` (PII / HR / CUST / BANK / PRICE / ...). Never calls `GetTableContents`; `GetSqlQuery` only for the Step G3a DD* reads ([`graph-usage.md`](graph-usage.md)).
- **Persist** `.sc4sap/cbo/<MODULE>/<PACKAGE>/{index.md, inventory.json}` (+ optional `raw-walk.md` if the package has <200 objects); a namespace package `/ABC/X` has the folder `ABC~X`.

`inventory.json` schema example (authoritative — also referenced by `create-program`, `create-object`):
```json
{
  "package": "ZSD_MAIN",
  "module": "SD",
  "scanned_at": "<ISO timestamp>",
  "sap_version": "<S4|ECC>",
  "key_programs": ["ZSDR_ORDER_ALV", "ZSDR_BILL_POST"],
  "objects": [
    {
      "name": "ZSD_ORDER_LOG",
      "type": "TABL",
      "ref_count": 7,
      "key_boost": 20,
      "score": 27,
      "used_by_key_programs": ["ZSDR_ORDER_ALV", "ZSDR_BILL_POST"],
      "role": "log",
      "purpose": "append-only sales-order processing log keyed by VBELN",
      "keys": ["MANDT", "VBELN", "POSNR", "LOGDATE"],
      "fk_to_standard": ["VBAK-VBELN", "VBAP-POSNR"],
      "reuse_hint": "extend this table instead of creating a new order log — used by both flagship programs",
      "usage": "indirect"
    }
  ],
  "usage": { "window": { "tcodes": { "months": 12, "coverage": 3 }, "jobs": { "months": 12, "oldest": "20260928", "complete": false } },
             "counts": { "direct": 6, "indirect": 8, "unused": 26, "no-evidence": 58 }, "caveats": ["…"] },
  "crossModuleGaps": []
}
```

Sort order in `objects[]`: every object with `used_by_key_programs` non-empty first, then the rest by `score` descending.

Sort order in `index.md`:
1. `## 📌 Pinned — used by flagship programs` (grouped by the flagship program that pulls each in)
2. `## Frequently used tables`, `## Frequently used structures`, ... (remaining non-pinned frequently-used objects, by score descending)
3. `## Usage` (only with `usage-result.json`: counts, caveats verbatim, direct and unused lists)
4. `## Sensitive CBO objects` (name-pattern flagged; suggest additions to `.sc4sap/blocklist-extend.txt`)

## Main-thread hand-off (branches on `Logic-heavy` flag)

**Step 8 — Hand-off summary** (auto, on stocker success)

Read the `Logic-heavy: <true|false>` line from the stocker's return block (classification rule defined in [`../../agents/sap-stocker.md`](../../agents/sap-stocker.md) § Output_Format). Branch:

### Branch A — `Logic-heavy: false` (DDIC-dominant package) · **canned summary, main thread**

No agent dispatch. Main thread prints:
```
CBO inventory written:
  .sc4sap/cbo/<MODULE>/<PACKAGE>/index.md
  .sc4sap/cbo/<MODULE>/<PACKAGE>/inventory.json

📌 Pinned (used by flagship programs [P1, P2]): P objects — always surfaced first
Frequently used: N tables · M structures · K data elements · P classes · Q FMs
Cross-module gaps: G (or "n/a — SAP_ACTIVE_MODULES unset")
Sensitive objects flagged: X

Downstream skills (/sc4sap:create-program, /sc4sap:program-to-spec, /sc4sap:create-object)
read inventory.json and prefer pinned objects > frequently-used objects > new creation.
```

### Branch B — `Logic-heavy: true` (FM / class / interface / large PROG in the inventory) · **briefing, main thread**

Structured counts alone do not convey what the business-logic assets DO. The main thread reads `inventory.json` and renders a reader-facing briefing directly (user's conversation language) — no extra agent, no MCP re-reads. Start with the same "CBO inventory written:" header block as Branch A.

Required sections (15–25 lines, markdown):
1. **📌 Pinned highlights** — for each pinned object, one line: name · type · 1-sentence purpose · reuse_hint.
2. **🔧 Business-logic assets** — top 3 most-referenced FUGR/CLAS/INTF (outside pinned). For each: name · what it does in business terms · when to call it vs write new. None in the inventory → top 3 largest `PROG` with `usage` `direct` / `indirect` instead: name · what it does · which TCode runs it (programs are read for logic, not called — say so).
3. **🔗 Cross-module gaps** — if `crossModuleGaps[]` non-empty, explain each gap in one sentence with a concrete remediation hint. If empty, one line "No integration gaps detected for active modules: <list>".
4. **⚠️ Sensitive objects** — if any, list with short reason and blocklist-extension suggestion. Skip section if none.
5. **▶ Next step hint** — one line pointing to which downstream skill to run next (create-program / create-object / program-to-spec).

Be concrete: prefer "ZFM_CALC_SD_MARGIN — calculates gross margin per sales order line; call from any billing-related new program" over generic "utility FM".

### Overview (both branches)

Only when `cbo/index.md` exists under the active artifact base (an earlier run over several packages wrote it): refresh it with `node "<PLUGIN_ROOT>/scripts/graph/cbo-run.mjs" overview`. No question, no output line.

### HTML view (both branches, optional)

End the hand-off with one line: *"Also want an HTML view of index.md? (y/N)"* — skip the question if the user already asked for HTML at intake. On yes, run `node "<PLUGIN_ROOT>/scripts/spec/md-to-html.mjs" .sc4sap/cbo/<MODULE>/<PACKAGE>/index.md` (`<PLUGIN_ROOT>` = two levels above this skill folder) → `index.html` next to it. `index.md` and `inventory.json` always stay — sibling skills read them.

### Failure handling (both branches)

On `BLOCKED: <reason>` from the stocker, re-dispatch that mode once on Opus per [`stocker-fanout.md`](stocker-fanout.md); still blocked → surface the reason verbatim and stop — never do the stocker's work on the main thread.
