# Source backend (`SAP_SOURCE_BACKEND`)

Referenced by `SKILL.md` and `workflow.md`. Rule: [`../../common/source-backend-rule.md`](../../common/source-backend-rule.md). Experimental.

## Values

- `adt` — default; same as unset. Source is read and written through ADT.
- `odata` — OData only: ADT requests are blocked and a subset of tools uses the OData dispatcher. Only for systems where ADT is banned. A system without SAP Gateway cannot use it.

Any other value is rejected (the MCP server does not fall back to ADT on it).

## Setting `odata`

Never propose `odata` as a fix for a 401 / 403 or another ADT error. Report the error instead. Change it only when the user asks.

1. Show what is lost and what is untested (rule file, "In `odata` mode"): ADT-only tools stop working, and only some write paths have been run on a system.
2. Ask, and stop if any answer does not allow it:
   - Why is ADT not allowed on this system?
   - Who decided it? If the customer blocked ADT on purpose, has the customer approved OData use (who, when)?
   - Does the ban also cover custom OData services or AI agents? If yes or unknown, do not set `odata`.
3. Check the prerequisites: the MCP server is newer than 4.16.0 (older ones ignore this key and keep using ADT), `SAP_RFC_BACKEND` is unset or `odata` (`soap` / `nco` are refused), `SAP_CONNECTION_TYPE` is not `nco` (refused), `SAP_RFC_ODATA_SERVICE_URL` is set, `ZMCP_ADT_SRV` has a system alias in `/IWFND/MAINT_SERVICE`; `SAP_AUTH_TYPE=basic`; SAP side installed per [`../setup/odata-source-install.md`](../setup/odata-source-install.md).
4. Show the answers back and require the user to type `ADT NOT ALLOWED`.
5. Write `SAP_SOURCE_BACKEND=odata` to the profile `sap.env`, and the record to the same profile's `config.json`:

```json
"sourceBackendDecision": {
  "reason": "<why ADT is not allowed>",
  "decidedBy": "<person or role>",
  "approval": "<who approved OData use, or 'not required' with why>",
  "date": "YYYY-MM-DD"
}
```

If either write fails, write neither.

## Returning to `adt`

Set `adt` or comment the line out, after the user confirms that ADT is allowed again. Keep `sourceBackendDecision` and add `"endedOn": "YYYY-MM-DD"`.

While `odata` is set, do not change `SAP_RFC_BACKEND` to `soap` / `nco` or `SAP_CONNECTION_TYPE` to `nco`.

## After a change

Apply it with `ReloadProfile` or restart Claude Code. Then verify with one `SearchObject` for a known customer program. After setting `odata`, also call `GetEnhancementSpot`: it must be refused with a `SAP_SOURCE_BACKEND=odata` message. If it is not, the server is too old and is still sending ADT requests: tell the user.
