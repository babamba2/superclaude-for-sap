# Common Packages

A customer package whose objects every module uses (audit-field structures, shared utility classes, message and log function modules) belongs to no single module. `/sc4sap:stock-cbo` files it once under the module folder `COMMON`: `<CBO_BASE>/COMMON/<PACKAGE>/`. It is never copied into the module folders.

`<CBO_BASE>` = the active profile's `cbo` folder ([`cbo-graph-lookup.md`](cbo-graph-lookup.md) § How). Only the active profile.

## Rule

**Whoever looks into the inventory of a module's package also looks into the common ones** — whatever the module, and also when the module's own package has no inventory.

```bash
node "<PLUGIN_ROOT>/scripts/graph/cbo-common.mjs" list --base "<CBO_BASE>"     # optional: --type DTEL,STRU
```

One line per reusable object of all common packages (name · type · package · role · purpose → reuse hint), most used first. No SAP call. An agent without Bash gets the lines pasted into its prompt.

- **Priority:** an object of a common package that fits goes before one of the module's own package with the same purpose, and both before a new object. A module object that fits the need better (more specific keys, module logic) stays the choice: name both and say why.
- `COMMON none` → go on without a question. Suggest `/sc4sap:stock-cbo <PACKAGE>` with `Module: COMMON` only when the user mentions a common package.
- `NOT READABLE` → tell the user in one line, go on with the rest.
- An object the user or a company rule switched off or rejected is not proposed again.

## Stocking one

- Module answer `COMMON` (the user may say "common", "cross-module" or "shared"). The decision is the user's: a package name such as `ZCOMMON` only gives the suggestion.
- **Usage counts come from outside.** Inside its own package a common object looks unused. After Step G and before finalize:

  ```bash
  node "<PLUGIN_ROOT>/scripts/graph/cbo-common.mjs" usage --dir "<DIR>" --system "<alias>,<SID>"
  ```

  → `external-usage.json` (per object: number of users in the other stocked packages, their packages and modules). The stocker adds it to `ref_count`.
- Stock the module packages first; a run over several packages does so by itself (`COMMON` comes last). `graphs=0` → say that the ranking counts only the package itself, and that a later run improves it.
- No cross-module gap check: the package serves no single module.

## Consumers

`create-program` (inventory lookup), `create-object` and [`field-typing-rule.md`](field-typing-rule.md) (customer data elements, include structures), `program-to-spec`, `program-to-manual`, module consultants through `sap-stocker`.
