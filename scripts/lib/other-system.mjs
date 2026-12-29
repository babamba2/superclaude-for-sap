// Reads of another SAP system over an SM59 destination: production may be behind it, so the user is asked.
// Shared by the PreToolUse permission-approver (never auto-approved) and sap-batch.mjs (never run in a batch).

/**
 * The call reads another system, or may. GetTcodeUsage without a destination goes to the SAP_USAGE_RFCDEST of the
 * profile; only "" and "LOCAL" keep it on the connected system. For other tools LOCAL is a destination name.
 */
export function readsOtherSystem(tool, args) {
  const d = args?.destination;
  if (tool === 'GetTcodeUsage') return d === undefined || d === null || !['', 'LOCAL'].includes(String(d).trim().toUpperCase());
  return d !== undefined && d !== null && String(d).trim() !== '';
}
