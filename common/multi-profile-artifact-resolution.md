# Multi-Profile Artifact Resolution

When multi-profile mode is active (`<project>/.sc4sap/active-profile.txt` exists), project-local artifacts live under `<project>/.sc4sap/work/<alias>/...` instead of directly under `.sc4sap/`. Skills that read or write artifacts **must** use the resolution rules below to stay correct across profile switches.

## Rules

### Write path — always the active profile

```
<project>/.sc4sap/work/{activeAlias}/<category>/<rest>
```

Categories: `program/`, `cbo/`, `customizations/`, `audit/`, `comparisons/`, `processes/`, `config-docs/`, `manuals/`, `specs/`, `interfaces/`, `templates/`. Writes NEVER fall back to another profile or to the project root.

Legacy (no active-profile.txt): writes go to `<project>/.sc4sap/<category>/<rest>` exactly as before.

### Read path — current profile first, then fall-through (read-only)

1. Look up `<project>/.sc4sap/work/{activeAlias}/<relative>`.
2. If not found, iterate other profiles in `<project>/.sc4sap/work/*/`. Return the first hit, **annotated** with `ℹ from=<otherAlias> (readonly cross-view)`.
3. Legacy fallback: `<project>/.sc4sap/<relative>`.

Cross-view reads let a QA-active session open a Dev-produced spec without copying it. The annotation is important: the skill must NEVER silently write back to a file it found through cross-view — that would corrupt the source profile. Treat cross-view reads as immutable.

## Package folder names

`<PACKAGE>` in a path `cbo/<MODULE>/<PACKAGE>/` is the package name in upper case; a namespace package holds slashes, so `/ABC/X` is the folder `ABC~X` (used-TCode graph: `ABC~X.used`; relation map: `ABC~X-relation-map-<lang>.html`). This holds for every skill that writes or reads such a folder; scripts take it from `scripts/lib/cbo-folder.mjs`. Inside the JSON files the package keeps its real name. **On a command line** a namespace name (package or object) is written the same way — `--packages "ABC~X, ABC~%"`, `object TABL:ABC~T` — because Git Bash turns an argument starting with `/` into a Windows path; the scripts convert it back. Not there → also look at the older nested form `<MODULE>/ABC/X/` (read only, never written).

## Target object not on the active system

The SAP object a skill works on (program, FM, package, table, form) is looked up on the **active profile's system only**.

- Not found → stop and tell the user. Never substitute a similarly named object (e.g. `ZDEMO0001` → `ZDEMO00010`) and never switch profiles on your own.
- If a cross-view artifact or another profile suggests where it lives, say so: `ZDEMO0001 is not on DEV1. An earlier manual exists under DEV2.` Then ask with `AskUserQuestion`: `Switch to <alias> and continue` / `Stop`. Switching follows `/sc4sap:sap-option switch` (pointer + `ReloadProfile`) and is announced in the report.
- Unattended runs (no user to answer) → stop with that message; do not switch.
- A similar name is only offered as an option in the question (`Did you mean ZDEMO00010?`), never used without an answer.

## Skill implementation pattern

Before any `Read` of an artifact path, walk the rules above. Pseudocode:

```
function resolveArtifact(relativePath):
  active = readFile('.sc4sap/active-profile.txt')
  if active:
    primary = '.sc4sap/work/' + active + '/' + relativePath
    if exists(primary): return { path: primary, from: active, crossView: false }
    for alias in listDirs('.sc4sap/work/'):
      if alias == active: continue
      candidate = '.sc4sap/work/' + alias + '/' + relativePath
      if exists(candidate): return { path: candidate, from: alias, crossView: true }
  legacy = '.sc4sap/' + relativePath
  if exists(legacy): return { path: legacy, from: null, crossView: false }
  return null
```

For writes:

```
function writePath(relativePath):
  active = readFile('.sc4sap/active-profile.txt')
  if active: return '.sc4sap/work/' + active + '/' + relativePath
  return '.sc4sap/' + relativePath  // legacy
```

## Affected skills

Skills that read or produce project-local artifacts must adopt this pattern:

- `/sc4sap:create-program` — writes `program/<name>/{platform,interview,spec,plan,report,...}.md`
- `/sc4sap:program-to-spec` — reads existing programs, writes spec.md / spec.xlsx
- `/sc4sap:analyze-code` — writes review report
- `/sc4sap:stock-cbo` — writes `cbo/<MODULE>/<PACKAGE>/{index.md,inventory.json}`; runs over several packages also `cbo/index.md` (overview) + `cbo/_run/` (run state)
- `/sc4sap:cbo-relation-map` — reads `cbo/<MODULE>/<PACKAGE>/graph.json` (active profile only), writes `<PACKAGE>-relation-map-{ko,en}.html` next to it
- `/sc4sap:compare-programs` — writes `comparisons/<NAME>-v<n>-<lang>.html` + `.md` source + `<NAME>-<lang>.history.json` + `_img/` / `_assets/` screen pictures
- `/sc4sap:config-to-document` — writes `config-docs/<MODULE>/<MODULE>-config-v<n>-<lang>.html` + `snapshot.json` + `_cache.json` (read cache) + `notes/` (consultant notes, review)
- `/sc4sap:interface-mapping-spec` — writes `interfaces/<IF_ID>/<IF_ID>-v<n>-<lang>.{json,html}` + `_i18n/` (companion texts); reads / writes `interfaces/project.json` (cover, ID pattern, code lists) and `interfaces/_answers/`
- `/sc4sap:program-to-manual` — writes `manuals/<PROGRAM>-v<n>-<lang>.html` + `<PROGRAM>-<lang>.history.json` + `_src/` / `_draft/` manual.json
- `/sc4sap:program-to-spec` — writes `specs/<OBJECT>-v<n>-<lang>.{md,html}` + `<OBJECT>-<lang>.history.json` + `<OBJECT>-<date>-<lang>.xlsx` + `_assets/` / `_img/` / `_tr/` (specs written before per-profile folders stay in `.sc4sap/specs/`)
- `/sc4sap:smartform-preview` — writes `smartforms/<FORM>/<FORM>-preview.{jpg,html}` + `values.json` (invented sample values)
- `/sc4sap:smartform-from-pdf` — writes `smartforms/<FORM>/` (`layout.json`, `styles.json`, `spec.json`, `shape.json`, `<FORM>.xml`, `<FORM>.printed.pdf`, `compare.json`)
- `/sc4sap:project-dashboard` — writes `projects/<CODE>/` (`<CODE>-project.json`, `<CODE>-dashboard-v<ver>-<lang>.html`, history, `_src/`, `_i18n/`) + `projects/portfolio-<lang>.html`
- `/sc4sap:role-matrix` — writes `roles/<CODE>/` (`<CODE>-roles.json`, `<CODE>-role-matrix-v<ver>-<lang>.html`, `_src/`)
- `/sc4sap:program-test` — writes `program/<PROG>/test/<run>/` (agents: `cases.json`, `expected.json`, `plan.json`, `test-class.abap`; scripts / capture hook only: `state.json`, `rows/` (masked), `src/`, `harness/`, `pt-receipt.json`, `report.md`); capture marker `<project>/.sc4sap/program-test/active.json`
- `/sc4sap:uat-scenarios` — writes `uat/<ID>/<ID>-uat.json` + exports `<ID>-uat-{A,B}.xlsx`; `uat/_answers/`, `uat/_patch/` (consultant drafts and accepted proposals)
- `/sc4sap:transport-readiness` — writes `transport/<date>/` (`collect.json`, `model.json`, `tr-check-<lang>.{html,md}`)
- `/sc4sap:ops-health-check` — writes `ops-check/<to>/` (`collect.json`, `model.json`, the operations report `ops-report-<to>-<lang>.{html,md}`)
- `/sc4sap:analyze-symptom` — writes audit reports
- `/sc4sap:create-object` — writes nothing long-term (transient state only)
- Setup / sap-option — manage profile files themselves; outside this pattern

Each affected skill's SKILL.md should explicitly state "uses multi-profile artifact resolution per `common/multi-profile-artifact-resolution.md`" so the LLM picks up the rule at dispatch time.

## Invariants

- **Never** write to `<project>/.sc4sap/` directly when `active-profile.txt` exists — always scope under `work/<alias>/`.
- **Never** write to a cross-view path — cross-view is read-only by definition.
- When surfacing a cross-view read to the user, always show the origin alias. This prevents confusion when QA sees a Dev-authored spec and accidentally edits it with the current-profile context in mind.
- Legacy projects (no active-profile.txt) behave identically to pre-0.6.0 — no breaking change.
