#!/usr/bin/env node
/**
 * PreToolUse hook: refuses SAP table reads that fail before they reach SAP and tells the model the call to make
 * instead (scripts/lib/sap-read-check.mjs). A help, not a guard: any error or unclear input lets the call go on,
 * and the process always ends with exit 0 and one JSON object.
 */

import { readProblem } from '../lib/sap-read-check.mjs';
import { readStdin } from '../lib/stdin.mjs';

const NAMESPACES = ['mcp__plugin_sc4sap_sap__', 'mcp__mcp-abap-adt__'];

/**
 * The refusal for one hook payload.
 * @param {{tool_name?: string, tool_input?: object, cwd?: string}} payload
 * @returns {string} '' = the call may go on (also when it cannot be judged)
 */
export function readRefusal(payload) {
  try {
    const name = String(payload?.tool_name || '');
    const ns = NAMESPACES.find((n) => name.startsWith(n));
    if (!ns) return '';
    const why = readProblem(name.slice(ns.length), payload.tool_input, payload.cwd || process.cwd());
    return why && `sc4sap: SAP was not called, because this read fails or is likely to fail. ${why}`;
  } catch {
    return '';
  }
}

async function main() {
  let reason = '';
  if (process.env.DISABLE_SC4SAP !== '1') {
    try {
      reason = readRefusal(JSON.parse(await readStdin()));
    } catch {
      // nothing to judge
    }
  }
  console.log(
    JSON.stringify(
      reason
        ? { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
        : { continue: true, suppressOutput: true },
    ),
  );
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/hooks/sap-read-check.mjs')) main();
