/**
 * HR data — one switch per connection profile: `MCP_HR_DATA` in sap.env (block | allow).
 *
 * block is the default, also for a missing file, a missing key or any other value: HR tables are refused on
 * every blocklist profile, `off` included. allow (set by the user, never by an agent) makes only the HR
 * category step aside. The same switch is read by the MCP server and sent to ZMCP_ADT_DISPATCH (allow_hr).
 */

import { readDotenv, resolveSapEnvPath } from './profile-resolve.mjs';

const HR_CATEGORY = /^HR\b/i;

/** Whether the active profile of this folder opens HR data; any read problem counts as blocked. */
export function hrDataAllowed(projectDir) {
  try {
    const hit = resolveSapEnvPath(projectDir);
    return String((hit && readDotenv(hit.path)?.MCP_HR_DATA) ?? '').trim().toLowerCase() === 'allow';
  } catch {
    return false;
  }
}

/** SAP's HR tables by name, as one deny rule (narrower than PA*: PAYR and PARTNER are no HR tables). */
export function hrRules() {
  return {
    exact: new Map(),
    patterns: [{
      re: /^(?:P[AB]\d{4}|PD9\w*|T526|HRP\w*|HRT\w*|PCL\w*|CATS\w*|TEVEN|PTEX\w*|PTREQ\w*)$/i,
      category: 'HR / Payroll / Personnel',
      tier: 'minimal',
      action: 'deny',
      why: 'Employee data; only the user opens it (profile setting MCP_HR_DATA=allow)',
      description: '',
    }],
  };
}

/** A parsed blocklist without its HR category. */
export function withoutHr({ exact, patterns }) {
  return {
    exact: new Map([...exact].filter(([, m]) => !HR_CATEGORY.test(m.category))),
    patterns: patterns.filter((p) => !HR_CATEGORY.test(p.category)),
  };
}
