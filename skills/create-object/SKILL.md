---
name: create-object
description: ABAP object creation workflow — confirm transport+package, auto-create and activate
model: inherit
---

# SC4SAP Create Object

> **Offline profile** ([`common/offline-mode.md`](../../common/offline-mode.md)): blocked — reply with the stop line there and stop.

Guided ABAP object creation workflow. Hybrid mode: confirms transport and package interactively, then auto-creates, writes initial code, and activates the object.


<Purpose>
sc4sap:create-object handles the full lifecycle of creating a new ABAP object: determining the right object type, confirming package and transport assignment, creating the object via MCP, generating a well-structured initial implementation, and activating it — all in one workflow.
</Purpose>

<Response_Prefix>
Every response triggered by this skill MUST begin with `[Model: <main-model> · Dispatched: <sub-summary>]` per [`../../common/model-routing-rule.md`](../../common/model-routing-rule.md) § Response Prefix Convention.
</Response_Prefix>

<Phase_Banner>
Multi-phase skill. Before each `Agent(...)` dispatch, emit `▶ phase=<id> (<label>) · agent=<name> · model=<Opus|Sonnet|Haiku>` per [`../../common/model-routing-rule.md`](../../common/model-routing-rule.md) § Phase Banner Convention. Resolve the dispatch mode first per [`../../common/model-dispatch-mode.md`](../../common/model-dispatch-mode.md): `auto` (default) uses the model below/in the rule; `user-defined` asks the user Opus / Sonnet / Haiku (recommended one first) before each dispatch group.
</Phase_Banner>

<Use_When>
- User says "create", "new class", "new program", "create object", "add a function module", "new table", etc.
- A new ABAP development artifact needs to be created from scratch
- User knows what they want to build but needs the creation scaffolded correctly
- RAP / CDS on S/4: "RAP stack", "RAP 스택", "business object", "Fiori app from a table", "OData service", "CDS view", "custom entity", "table function", "metadata extension", "behavior definition" → [`rap-stack.md`](rap-stack.md)
</Use_When>

<Do_Not_Use_When>
- Modifying an existing object -- use direct MCP `Update*` tools (`UpdateClass`, `UpdateProgram`, `UpdateInclude`, etc.) in patch mode ([`../../common/patch-mode.md`](../../common/patch-mode.md))
- Creating multiple interdependent objects -- use `/sc4sap:create-program` for a full program with includes
- User just wants to understand what type to use -- ask a module consultant agent directly
</Do_Not_Use_When>

<Session_Trust_Bootstrap>
**MANDATORY — runs as Step 0 before any MCP call or user interaction.**

Invoke `/sc4sap:trust-session` with `parent_skill=sc4sap:create-object` to pre-grant all MCP tool + file-op permissions for this session (eliminates per-tool "Allow this tool?" prompts during Create* + activation flow).

- If `.sc4sap/session-trust.log` already has a line within the last 24h, skip silently.
- Otherwise run it and surface the one-line confirmation.

Full spec: see [`../trust-session/SKILL.md`](../trust-session/SKILL.md).
</Session_Trust_Bootstrap>

<Supported_Object_Types>
| Type | MCP Create Tool | Description |
|------|----------------|-------------|
| Class | `CreateClass` | ABAP OO class (local or global) |
| Interface | `CreateInterface` | ABAP OO interface |
| Program | `CreateProgram` | Executable program (report) |
| Function Module | `CreateFunctionModule` + `CreateFunctionGroup` | RFC-capable function module |
| Table | `CreateTable` | Transparent database table |
| Structure | `CreateStructure` | ABAP structure (type definition) |
| Table Type | `CreateTableType` | DDIC table type (row type, access mode, primary key) |
| Data Element | `CreateDataElement` | Domain-based data element |
| Domain | `CreateDomain` | Value domain with fixed values or ranges |
| CDS View / View Entity / Projection / Custom Entity / Table Function | `CreateView` + `UpdateView` | DDL source decides the kind; custom entity + query class, table function + AMDP class (`CreateClass`) — S/4 only |
| Metadata Extension | `CreateMetadataExtension` + `UpdateMetadataExtension` | DDLX (Fiori UI annotations) — S/4 only |
| Service Definition | `CreateServiceDefinition` | OData service definition — S/4 only |
| Service Binding | `CreateServiceBinding` (`ValidateServiceBinding` fails on 8xx: GET not supported) | OData V2 / V4 binding; publish is manual — S/4 only |
| Behavior Definition | `CreateBehaviorDefinition` + `UpdateBehaviorDefinition` | RAP managed / unmanaged / projection — S/4 only |
| Behavior Pool | `CreateBehaviorImplementation` + `UpdateBehaviorImplementation` | RAP behavior implementation class — S/4 only |
| CDS Unit Test | `CreateClass` + `UpdateLocalTestClass` (rap-stack.mjs single) | test class with CDS test doubles — S/4 only |
| RAP Stack | plan of the above | table → views → BDEF + pool → projection BDEF → DDLX → SRVD → SRVB ([`rap-stack.md`](rap-stack.md)) |
| Screen | `CreateScreen` | Dynpro screen (selection screen or dialog) |
| GUI Status | `CreateGuiStatus` | PF-Status (menu bar, toolbar, function keys) |
</Supported_Object_Types>

<RAP_Objects>
**MANDATORY** for any CDS / RAP type: read [`rap-stack.md`](rap-stack.md). Gate first (§ 1): on ECC every CDS / RAP object is refused with the gate message and no MCP call; on S/4 each type has a minimum release. A RAP stack is built from `scripts/create-object/rap-stack.mjs plan` (names, sources, order) and run step by step by `sap-executor`; publish, binding category and access control (DCLS) are manual (no MCP tool).
</RAP_Objects>

<ECC_DDIC_Fallback>
**MANDATORY** on ECC: read [`../../common/ecc-ddic-fallback.md`](../../common/ecc-ddic-fallback.md) before creating any Table / Structure / Data Element / Domain. Path 1 (default): the normal MCP tools with the ECC call shapes (`CreateTable` / `CreateStructure` with `fields`, `CreateDataElement` with a domain) — created, transported and activated through the `ZMCP_ADT_DDIC_*` FMs. Path 2 (fallback, only on the listed errors): helper report in `$TMP` from the templates under `ecc/`, run by the user in SE38.
</ECC_DDIC_Fallback>

<Field_Typing_Rule>
**MANDATORY** for every Table / Structure / Table Type field-type decision (standard MCP flow **and** ECC helper-program fallback): read [`../../common/field-typing-rule.md`](../../common/field-typing-rule.md).

Priority: **Standard DE (1)** → **existing CBO DE (2)** → **new CBO DE (3)** → **Data Type + Length (4, last resort)**. Raw primitives like `LIFNR CHAR 10` / `MATNR CHAR 40` / `BUKRS CHAR 4` are forbidden when an authoritative SAP data element exists. Before each field, run `SearchObject` against `DTEL` and check `.sc4sap/cbo/<MODULE>/<PACKAGE>/inventory.json` and, whatever the module, the common packages ([`../../common/common-packages.md`](../../common/common-packages.md)). The common list also covers other object types: show a match before creating a new object of the same purpose.
</Field_Typing_Rule>

<Function_Module_Rule>
**MANDATORY** for every `UpdateFunctionModule` source emission: read [`../../common/function-module-rule.md`](../../common/function-module-rule.md).

FM signature is stored inline in the `FUNCTION` statement source (SAP parses it on write and updates TFDIR/FUPARAREF automatically). There is no separate "parameters" endpoint. Every FM source MUST declare `IMPORTING / EXPORTING / CHANGING / TABLES / EXCEPTIONS` clauses directly between `FUNCTION {name}` and the first `.`. Never emit the placeholder `" You can use the template 'functionModuleParameter' ...` line, never use `*"*"Local Interface:` blocks as a substitute, never declare shadow locals like `lv_iv_xxx TYPE ...` to stand in for missing parameters.

Remote-Enabled (RFC) flag is a separate concern — stored in TFDIR.FMODE, not in source. Currently requires manual SE37 Properties update; flag this in the completion report.
</Function_Module_Rule>

<Hybrid_Mode>
**Confirm** (interactive):
- Object name (enforce Z/Y prefix, max 30 chars, uppercase)
- Package assignment (search with `GetPackage` if unsure)
- Transport number (list open transports via `ListTransports`, or create new)
- Short description

**Auto-execute** (after confirmation):
- Create object via appropriate MCP Create* tool
- Generate initial implementation (skeleton with proper structure)
- Activate the object
- Verify activation via `GetInactiveObjects`
</Hybrid_Mode>

<Workflow_Steps>
**MANDATORY**: Follow the step sequence defined in [`workflow-steps.md`](workflow-steps.md).

Per-step model allocation (the main thread follows the session model — `model: inherit`; creation delegates to `sap-executor`; the report is rendered on main):

| Step | Owner | Model | Role |
|------|-------|-------|------|
| 0 Trust | skill-to-skill | Sonnet | permission bootstrap |
| 1 Classify | main | **Sonnet** | keyword → object type |
| 2 Metadata | main | **Sonnet** | name / package / transport / description (Q&A + `SearchObject` + `ListTransports` + naming validation) |
| 3 Pre-Creation Check | main | **Sonnet** | `SearchObject` (name-exists guard) |
| 3.5 Version Branch | main | **Sonnet** | `SAP_VERSION` ECC vs S/4 routing |
| **4 + 5 + 6 Create + Implement + Activate (standard flow)** | **`sap-executor`** with `model: "opus"` override | **Opus** | One dispatch covers: `CreateClass`/`CreateProgram`/... → `UpdateClass`/`UpdateProgram`/... with initial implementation code → `ActivateObjects` → `GetInactiveObjects` verify. The Opus override is justified because Step 5 is novel code generation (`common/model-routing-rule.md` § Tier 1 (Opus)) — field typing priority 1–4, class constructor + method signatures, FM inline parameter declarations, etc. |
| **4-ECC DDIC Helper Program (ECC fallback)** | **`sap-executor`** with `model: "opus"` override | **Opus** | Only after Step 4 returned `ecc-fallback-needed` (no OData backend, `ZMCP_ADT_DDIC_*` not installed, or old MCP). Executor picks the matching template from `skills/create-object/ecc/`, substitutes names, fills the field list per `common/field-typing-rule.md`, and `CreateProgram` + `UpdateProgram` + `ActivateObjects` the helper into `$TMP`. |
| **7 Completion Report** | main | **Sonnet** | Pure formatting from the executor's structured return — no agent dispatch. Localizes to the user's current conversation language. Render rules: `dispatch-prompts.md` § Step 7. For ECC fallback, use the mandatory report format there verbatim (do NOT rephrase the ⚠ header + 3-step SE38/SE11 checklist). |

At Step 2 (metadata collection) — when the object belongs to a specific SAP module (MM table, SD structure, PS data element, …) — the main thread reads `SAP_ACTIVE_MODULES` from `sap.env` / `config.json` and consults [`../../common/active-modules.md`](../../common/active-modules.md). If companion modules are active, proactively suggest integration fields (e.g., creating an MM CBO table in a landscape with PS active → suggest adding `PS_POSID` / `AUFNR`). Do NOT add silently — propose to user and let them accept/decline, then pass the confirmed field list through to the executor dispatch.
</Workflow_Steps>

<Naming_Convention_Enforcement>
**MANDATORY**: Always read `configs/common/naming-conventions.md` for the complete, authoritative ABAP naming conventions reference before creating any object.

The reference file covers:
- General rules (prefix, case, character set, length limits)
- Module codes (SD/MM/FI/CO/...) for the `Z{MODULE}_...` pattern
- Object-specific patterns — Classes (ZCL_/ZIF_/ZCX_), Programs (ZR_), Function Groups/Modules, Data Dictionary (ZT_/ZDE_/ZDO_), UI (Dynpro/GUI Status), OData/RAP (ZR_/ZI_/ZC_ views, BDEF = root entity, ZBP_R_ pool, ZUI_/ZAPI_ service definition, _O4/_O2 binding), Enhancements, IDoc/ALE
- Code-level naming (variables: LV_/LS_/LT_/IV_/EV_/MV_; constants GC_/LC_; types TY_; methods)
- Validation rules (uppercase, Z/Y prefix, character set, max length, non-generic)

**Quick validation checklist (applied before every create):**
1. Starts with `Z` or `Y` (customer namespace)
2. UPPERCASE only, characters in `[A-Z0-9_]`
3. Within max length (30 chars for most objects)
4. Not generic (ZTEST/ZTEMP/ZDUMMY forbidden)
5. Object-type prefix follows the reference (e.g., `ZCL_` for classes, `ZIF_` for interfaces)
6. Screen = 4-digit number (e.g., 0100); GUI Status = uppercase identifier (e.g., STATUS_0100) — both require a parent program

If the user-provided name violates any rule, suggest a compliant alternative based on `configs/common/naming-conventions.md` before proceeding.
</Naming_Convention_Enforcement>

<MCP_Tools_Used>
- `SearchObject` — check for existing objects
- `ListTransports` — list available transports
- `GetPackage` — verify package existence
- `CreateClass` / `CreateInterface` / `CreateProgram` / `CreateFunctionGroup` / `CreateFunctionModule` / `CreateTable` / `CreateStructure` / `CreateDataElement` / `CreateDomain` / `CreateView` / `CreateServiceDefinition` / `CreateServiceBinding` / `CreateBehaviorDefinition` / `CreateScreen` / `CreateGuiStatus`
- RAP / CDS (S/4 only): `UpdateView` / `UpdateTable` (DDL) / `UpdateBehaviorDefinition` / `CreateBehaviorImplementation` + `UpdateBehaviorImplementation` / `CreateMetadataExtension` + `UpdateMetadataExtension` / `CreateServiceDefinition` + `UpdateServiceDefinition` / `UpdateLocalTestClass` / `ActivateObjects` (in the order of the plan — rap-stack.md)
- `UpdateClass` / `UpdateProgram` / `UpdateScreen` / `UpdateGuiStatus` / etc. — write initial implementation
- `GetInactiveObjects` — verify activation
- **ECC DDIC:** `CreateTable` / `CreateStructure` / `CreateDataElement` / `CreateDomain` first (ECC shapes per `common/ecc-ddic-fallback.md`); the helper-report fallback (`CreateProgram` + `UpdateProgram` in `$TMP`) only after a Path 2 error.
</MCP_Tools_Used>

Task: $ARGUMENTS
