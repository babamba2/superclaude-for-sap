# Source backend rule — ADT first

Profile key `SAP_SOURCE_BACKEND` = `adt` (default) | `odata`. **Experimental.**

**Use ADT. Use OData only when ADT is banned on that system.**

| # | Rule |
|---|---|
| 1 | Unset means `adt`: behavior is the same as without this setting. |
| 2 | Only a person sets `odata`, per profile, through `/sc4sap:sap-option`. Never set it on your own. |
| 3 | No automatic switch. A 401 / 403 (or any ADT failure) means stop and report it — switching would bypass a block. |
| 4 | "Banned" is decided by the user or the customer, never inferred by a tool or an agent. |
| 5 | When the customer blocked ADT on purpose, using OData needs the customer's approval, recorded in the profile. |
| 6 | Check first whether the ban also covers custom OData services or AI agents. If it does, do not use OData either. |

## In `odata` mode

- OData only: `SAP_RFC_BACKEND` is unset or `odata`; `soap`, `nco` and `SAP_CONNECTION_TYPE=nco` are refused. A system without SAP Gateway cannot use this mode.
- No ADT or SOAP RFC request is sent. A tool without an OData path is refused — report that and stop; do not look for a workaround (no other client, CLI or direct HTTP call).
- Not read-only: some tools change the system.

**Reads** (run on ECC 7.40 and S/4HANA): programs, includes, function modules and groups, global classes and interfaces, screen list, transports, transaction, DDIC, where-used, dump list, CDS view / metadata extension / service definition, `SearchObject`, and the tools that already used an SAP helper (screens, GUI status, texts). Availability differs by release.

**Writes verified live:**
- Save and activate a program (ECC and S/4HANA); `GetInactiveObjects` lists leftovers.
- Include and function module save / activate; domain create / update; data element create / update; structure, table and table type create; text element, GUI status and screen create (ECC and S/4HANA, local `$TMP` objects only). On ECC `CreateTable` may need `data_class` `USER`.
- Activating an include that already has an active version failed on a test program, alone or with its program (ADT failed the same way). Report it; do not claim it is active.
- S/4HANA only: create / update / activate CDS views (DDLS), metadata extensions (DDLX), service definitions (SRVD) and behavior definitions (BDEF, also read). CDS sources have no pre-save syntax check — a wrong source stays as an inactive version.
- S/4HANA only: create / activate / read service bindings (SRVB); publish / unpublish for OData V4 bindings only (V2 is refused). No update.

**Writes implemented but NOT yet run on a system. Tell the user before using any of them:**
- Every delete.
- Changing an existing screen, GUI status or text element, and bulk text writes.
- Any write that records a transport request (only `$TMP` was run).

**Table rows (`GetSqlQuery`, `GetTableContents`):** refused on S/4HANA. On ECC (`SAP_VERSION=ECC`) they still return rows through the dispatcher `TABLE_READ`, with its limits (single table, no JOIN / GROUP BY; blocklist applies).

**ADT only:** unit test run, behavior definition and service binding reads on ECC, CDS / RAP writes on ECC, service binding update, publish of OData V2 bindings, table / structure update. Creating programs, includes and function modules has no OData path either.

Results differ from ADT: function module source is the stored include (ADT shows an inline signature), line ends are `\n`, search order may differ.

SAP side install: [`../skills/setup/odata-source-install.md`](../skills/setup/odata-source-install.md). Settings: [`../skills/sap-option/source-backend.md`](../skills/sap-option/source-backend.md).
