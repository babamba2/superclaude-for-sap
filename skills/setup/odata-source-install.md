# OData source backend — SAP side install (optional, experimental)

NOT part of the default setup wizard. Run only when the user asks for `SAP_SOURCE_BACKEND=odata`. Rule: [`../../common/source-backend-rule.md`](../../common/source-backend-rule.md) (ADT first; OData only when ADT is banned).

Scope: reads and writes. Development systems only — never install on QA or production. Reads were run on ECC (ABAP 7.40) and S/4HANA; only some write paths were run (list in the rule file).

## Prerequisites

- MCP server newer than 4.16.0. Older servers ignore `SAP_SOURCE_BACKEND` and keep sending ADT requests: check the version before relying on it.
- `ZMCP_ADT_DISPATCH` (Step 9) and the OData service `ZMCP_ADT_SRV` (Step 9c, [`odata-classes-install.md`](odata-classes-install.md)) work on the system.
- SAP Gateway exists on the system (without it this mode cannot be used), and `ZMCP_ADT_SRV` has a system alias in `/IWFND/MAINT_SERVICE`.
- The profile has `SAP_RFC_BACKEND` unset or `odata` and no `SAP_CONNECTION_TYPE=nco` (`soap` / `nco` are refused), with basic authentication.
- `ZMCP_ADT_TEXTPOOL` works (the write FM calls it).
- `/UI2/CL_JSON` is available.
- No service metadata change: the new action goes through the existing `Dispatch` function import.

## Who installs

- ADT banned: an ABAP developer installs by hand in SE80 / SE37. Do not send ADT requests to install it.
- ADT allowed (for example a trial on your own DEV system): the MCP tools may be used with the backend still `adt`. Ask before each change.

## Steps

Sources are in `abap/`. FMs are not remote-enabled; groups in `$TMP`; activate each.

1. **S/4HANA only** — group `ZMCP_ADT_DDIC` with nine DDIC FMs `ZMCP_ADT_DDIC_<NAME>` (`zmcp_adt_ddic_{tabl,dtel,doma,ttyp,activate,badi,tabl_read,dtel_read,doma_read}_ecc.abap`) and `ZMCP_ADT_DDIC_ROUTE` (`zmcp_adt_ddic_route.abap`). On ECC the DDIC FMs come from Step 9; if `ZMCP_ADT_DDIC_TABL` differs from the repo source, offer to update it.
2. Group `ZMCP_ADT_SRC` with:

| FM | Source | Interface |
|---|---|---|
| `ZMCP_ADT_SOURCE_DIAG` | `zmcp_adt_source_diag.abap` | `IV_PARAMS` → `EV_SUBRC` (I), `EV_MESSAGE`, `EV_RESULT` (STRING) |
| `ZMCP_ADT_SOURCE_WRITE` | `zmcp_adt_source_write_ecc.abap` | same |
| `ZMCP_ADT_SOURCE_WRITE_CDS` (S/4HANA only) | `zmcp_adt_source_write_cds.abap` | same |
| `ZMCP_ADT_SOURCE` | `zmcp_adt_source_ecc.abap` | `IV_ACTION`, `IV_PARAMS` → same three |

3. Read and back up the **live** `ZMCP_ADT_DISPATCH`. If it has no `WHEN 'SOURCE'`, add the two snippets of `zmcp_adt_dispatch_source_branch.abap`; do not replace the live dispatcher. Use a transport if the system asks for one. Activate. A later dispatcher reinstall on S/4HANA drops the branch (`zmcp_adt_dispatch.abap` has none): add it again.
4. Set the profile key through `/sc4sap:sap-option` → [`../sap-option/source-backend.md`](../sap-option/source-backend.md).

## Verify

- `SearchObject` finds a known customer program.
- `GetProgram` returns its source.
- An ADT-only tool (for example `GetEnhancementSpot`) is refused with the `SAP_SOURCE_BACKEND=odata` message.
- Verify with reads only. Try a write only when the user asks, on a Z object of their own.

| Symptom | Cause |
|---|---|
| `Unknown action: SOURCE` | Dispatcher branch missing or not activated |
| Call fails naming `ZMCP_ADT_SOURCE` | FM missing or inactive on this system |
| `No display authorization (S_DEVELOP)` | The user may not display the object (activity 03) |
