# Stock CBO — Several Packages, Modules or the Whole System

Read by [`SKILL.md`](SKILL.md) when the scope is more than one package. Each package still goes through the unchanged single-package pipeline ([`stocker-fanout.md`](stocker-fanout.md)) into its own `<AB>/cbo/<MODULE>/<PACKAGE>/` (a namespace package `/ABC/X` → folder `ABC~X`); this file covers what comes before, between and after.

`<AB>` = the active profile's artifact base ([`../../common/multi-profile-artifact-resolution.md`](../../common/multi-profile-artifact-resolution.md)). `<RUN>` = `node "<PLUGIN_ROOT>/scripts/graph/cbo-run.mjs"`, run from the project folder: it finds `<AB>/cbo` itself, calls no SAP, prints one JSON line (`ok: false` = exit 1, `error` says what to do). `<PLUGIN_ROOT>` as in [`graph-usage.md`](graph-usage.md). The run lives in `<AB>/cbo/_run/`; never keep the package list or the progress in your own memory, never edit those files. **Namespace packages:** the user may type `/ABC/X`, on a command line you always write `ABC~X` (`ABC~%`, `ZP=ABC~X`) — Git Bash turns `/ABC/X` into a Windows path. An `error` that says the run file is damaged → show it and ask: restore the file, or start over with `--new` (it is set aside, nothing is lost silently).

## Scope

| Input | Packages |
|---|---|
| `ZSD_MAIN` | one package → [`workflow-steps.md`](workflow-steps.md), not this file |
| `ZSD_MAIN, ZMM_CORE` | the list (comma or space) |
| `ZSD*` (or `ZSD%`) | every customer package that matches |
| `ALL` | every `Z*` / `Y*` package; customer namespaces only when named: `ALL, /ABC/*` (→ `--scope "ALL, ABC~%"`) |
| no package, but a `Module:` line | `ALL`, then only the packages of those modules |

Optional lines: `Module: SD` or `Module: SD, MM` · `Flagship programs: …` · `Language: …` (the language of your answers). With named packages, one module applies to all of them and several are the allowed ones; with a prefix or `ALL`, the modules filter. Only customer packages are ever taken; local ones (`$TMP`, software component LOCAL) only when named.

## 1 — Package list

```bash
<RUN> resolve --scope "<scope>"
node "<PLUGIN_ROOT>/scripts/lib/sap-batch.mjs" --plan "<plan>" --out "<out>"
```

Repeat both with the `plan` / `out` that `resolve` prints until `phase` = `ready` — first the package search (`SearchObject` DEVC; an answer cut at its limit is split into narrower prefixes), then one `GetPackage` per package (application component, local or not). Write `*` as `%` when the shell refuses it. More than 150 `calls` → run the plan in parts (`--from` / `--to`, as in `graph-usage.md` G1). Never read the result files. An answer that cannot be read (error text, cut JSON) is asked again; it never counts as "no packages". `sap-batch` fails as a whole → make the calls of the plan file directly and Write each answer text to `<out>/<id>.json`.

- `error` names an unfinished run → show its `run` counts and ask once: `Resume (Recommended)` → go to § 4 / `Start over` → `resolve --scope … --new` (`--new` on this first call only). Packages already stocked are reused either way.
- `refused` (not customer packages) and `missing` (not on this system) → name them; nothing left → stop.
- `packages` = 1 → run it as a single package.
- `incomplete` = searches that kept failing. Say at the gate that packages under those prefixes may be missing.

## 2 — Module per package

`<RUN> plan [--modules SD,MM]` decides per package, first hit wins: the user's answer · the single module of the `Module:` line (named packages) · the module folder that already holds its inventory · the application component, or its parent package's when it has none. Components that serve several modules (CA, BC, LO, …) are not guessed. A package every module uses → `COMMON` ([`../../common/common-packages.md`](../../common/common-packages.md)); it runs last. BASIS < 7.50 does not return the component, so there most new packages end up here:

`undecided` not empty → **one** question for all of them: a table `# · Package · Description · Component · Suggested module` (more than 40 rows → group them by suggestion, list the packages without one), then `Accept the suggestions` / free text such as `ZAB_X = MM, ZCD% = SD, ZTEST% = skip` / `Leave the undecided out`. Never one question per package. Pass the answer on (namespace packages by their `arg`):

```bash
<RUN> plan --assign "ZAB_X=MM, ZCD%=SD, ZTEST%=skip"     # or: --assign suggested · --skip-undecided
```

`matchedNothing` lists patterns that hit no package → tell the user, a name is probably mistyped. `plan` may be repeated; its options add up (`--reset` forgets them, and so does the next `resolve`: a cancelled plan leaves nothing behind). Still undecided after the answer → leave them out with `--skip-undecided` and say so at the gate.

## 3 — One gate

First, unless a `Flagship programs:` line was given, ask Step 1.5 **once for the whole run** (skip is fine). Verify each name with `SearchObject(<name>, PROG)`; its `packageName` gives `--flagship "ZSDR_A=ZSD_MAIN, …"`. `flagshipNotInRun` → one warning line.

Then print, from the last `plan` output, and wait for the answer:

```
Packages <n> · to stock <toRun> · reused <fresh> (inventory of at most 7 days)
| Module | Packages | Reused | To stock | Package names |
Left out: <excluded reasons with counts> · notes · incomplete searches
Customer namespaces are not included unless named.          ← only for ALL
```

State that packages run one after the other, that each takes minutes (large ones much longer) and costs a stocker run, and that the run can be stopped and resumed at any time. Options: `Start` / `Narrow` (→ `--only`, `--drop`, `--modules`; print the gate again) / `Refresh the reused ones too` (→ `--refresh`) / `Cancel`. `toRun` = 0 → no walk: offer the refresh or show the overview (`<RUN> overview`).

On yes → `<RUN> start`. Never `start` without it.

## 4 — The run

Repeat until `finished: true`:

1. `<RUN> next` → `package`, `arg`, `module`, `folder`, `keyPrograms`, `position`. Print `▶ package <position> · <MODULE>/<PACKAGE>`. The profile must stay the same for the whole run.
2. Steps A, B, C, G, D of [`stocker-fanout.md`](stocker-fanout.md) with that package, module, flagship list and `folder` (= `<DIR>`; `arg` = the package name in the commands of Step A) — walk reuse included, so a package a stopped run left open goes on from its files. No hand-off, briefing, HTML question or other question here.
3. `<RUN> mark --package <arg> --status …` (`arg` from `next`):
   - `done` after the success block — refused when `inventory.json` and `index.md` were not written in this run; then finalize once more or mark it `failed`
   - `empty` when the walk returned `objects=0` (skip the other steps)
   - `failed --reason "<BLOCKED reason>"` after the one Opus re-dispatch also failed, or the error line of the walk scripts — then **go on with the next package**

   One line to the user: package · objects · pinned · frequently used, or the reason.

Three failures in a row with the same connection or authorization error → stop and report it; `next` continues later with the package that is open. Do not read `inventory.json` or `index.md` during the run. When the context grows large, stop after a `mark` and tell the user to run the same command in a new session: it resumes.

## 5 — End

`next` with `finished: true` has written the overview `<AB>/cbo/index.md` (per module: packages, objects, pinned, frequently used, date; what was not stocked and why). Print one summary for the whole run:

```
CBO run finished — <scope>
Stocked <done> · reused <fresh> · empty <empty> · failed <failed>
| Module | Packages | Objects | Pinned | Frequently used |          ← from the overview's first table
Failed: <package> — <reason>
Overview: <AB>/cbo/index.md
```

Failed or empty packages → add that the same command again retries the failed and the empty ones and reuses the rest.

Then once: *"Also want HTML views? (overview / every package / no)"* → `node "<PLUGIN_ROOT>/scripts/spec/md-to-html.mjs" "<index.md>"` for the overview, or also for each package's `index.md`. Next step hint: `/sc4sap:cbo-relation-map` takes several packages.
