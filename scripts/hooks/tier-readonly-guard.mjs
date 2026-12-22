#!/usr/bin/env node
/**
 * sc4sap PreToolUse hook — Tier Readonly Guard
 *
 * Blocks mutation / code-execution MCP tool calls when the currently active
 * SAP profile is QA or PRD. Layer 1 of the two-layer defense (MCP server is
 * Layer 2).
 *
 * Resolution:
 *   1. Walk up from cwd to find `.sc4sap/active-profile.txt`.
 *   2. If found, read `$SC4SAP_HOME_DIR/profiles/<alias>/sap.env` (falls back
 *      to `~/.sc4sap/profiles/<alias>/sap.env`) and extract `SAP_TIER`.
 *   3. If no pointer is found, fall back to `<projectDir>/.sc4sap/sap.env`
 *      (legacy single-profile mode) and extract `SAP_TIER` (default DEV).
 *
 * Block matrix (Strict) — same as MCP server readonlyGuard:
 *   PRD: Create_, Update_, Delete_, Patch_, Write_, Activate_,
 *        RunUnitTest, RunClass, RuntimeRun{Program,Class}WithProfiling,
 *        RuntimeCreateProfilerTraceParameters,
 *        RenderSmartForm, RenderAdobeForm (they run the form's code),
 *        GetStandardText (reads SO10 text by name)
 *   QA:  same as PRD except RunUnitTest and CreateProgramVariant (test input values, no object) are allowed
 *   DEV: nothing blocked.
 *
 * Known unguarded vector (tracked separately, deliberately NOT blocked here):
 *   RuntimeCallDispatch invokes an arbitrary ZMCP_ADT_DISPATCH action, and the
 *   action name is a runtime argument — so write actions (SSF_UPLOAD, …) cannot
 *   be told apart from read actions (SSF_EXISTS, CUA_FETCH, …) by tool name
 *   alone. Blocking it outright would also remove its read uses on QA/PRD.
 *
 * Failure mode: fails OPEN on any parse/IO error. MCP server L2 guard still
 * enforces, so missing hook = slower UX but not unsafe.
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// Every registered tool matching these prefixes mutates SAP. `Patch`, `Write`
// and `Activate` match exactly one tool each today (PatchGuiStatus,
// WriteTextElementsBulk, ActivateObjects) and are prefixes rather than literals
// so a future sibling is covered on the day it ships, not the day someone
// notices. Note `Create` does NOT match `RuntimeCreate…` — startsWith, not
// substring — so runtime tools stay in RUNTIME_EXEC below.
const MUTATION_PREFIXES = ['Create', 'Update', 'Delete', 'Patch', 'Write', 'Activate'];
const RUNTIME_EXEC = new Set([
  'RunUnitTest',
  'RuntimeRunProgramWithProfiling',
  'RuntimeRunClassWithProfiling',
  // Runs a console class (IF_OO_ADT_CLASSRUN) and returns its output.
  'RunClass',
  // Sets up a server-side profiler trace. Grouped with the runs it configures:
  // those are already blocked on QA/PRD, so nothing usable is lost by blocking
  // the setup call too.
  'RuntimeCreateProfilerTraceParameters',
  // Run a form's generated function module (its own program lines / context
  // coding included) to get the printed output: SAP-side guards limit them to
  // development clients, and here they stay off QA / PRD profiles too.
  'RenderSmartForm',
  'RenderAdobeForm',
]);
const QA_ALLOW = new Set(['RunUnitTest', 'CreateProgramVariant']);
// Read tools that stay on development profiles: they read free text by name
// (SO10 standard texts can carry business wording). Same set as the MCP
// server's DEV_ONLY_READ_TOOLS.
const DEV_ONLY_READ = new Set(['GetStandardText']);

function sc4sapHome() {
  return process.env.SC4SAP_HOME_DIR || join(homedir(), '.sc4sap');
}

function walkUpForProject(start) {
  // SC4SAP_WORKSPACE_DIR set → that folder is the project, no walk-up (shared pointer, user request 2026-12-08).
  const o = (process.env.SC4SAP_WORKSPACE_DIR || '').trim();
  if (o) return resolve(o);
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, '.sc4sap'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}

function readActiveAlias(projectDir) {
  const p = join(projectDir, '.sc4sap', 'active-profile.txt');
  if (!existsSync(p)) return null;
  try {
    const a = readFileSync(p, 'utf8').trim();
    return a.length > 0 ? a : null;
  } catch {
    return null;
  }
}

function parseDotenvTier(envFilePath) {
  if (!existsSync(envFilePath)) return null;
  try {
    const raw = readFileSync(envFilePath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (key !== 'SAP_TIER') continue;
      const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      const v = value.trim().toUpperCase();
      if (v === 'DEV' || v === 'QA' || v === 'PRD') return v;
      // Set but unknown (QAS, PROD, typo): fail closed to the most restricted tier. An empty value
      // counts as unset (DEV, the documented default).
      return v === '' ? 'DEV' : 'PRD';
    }
  } catch {
    return null;
  }
  return null;
}

function resolveTier(projectDir) {
  const alias = readActiveAlias(projectDir);
  if (alias) {
    const envPath = join(sc4sapHome(), 'profiles', alias, 'sap.env');
    const tier = parseDotenvTier(envPath);
    return { alias, tier: tier ?? 'DEV', source: envPath, legacy: false };
  }
  const legacy = join(projectDir, '.sc4sap', 'sap.env');
  const tier = parseDotenvTier(legacy);
  return { alias: null, tier: tier ?? 'DEV', source: legacy, legacy: true };
}

function shortToolName(toolName) {
  // MCP tools are delivered as `mcp__<server>__<tool>` in Claude Code.
  const parts = String(toolName || '').split('__');
  return parts[parts.length - 1] || '';
}

function isMutation(name) {
  return MUTATION_PREFIXES.some((p) => name.startsWith(p));
}

function checkAllowed(toolName, tier) {
  if (tier === 'DEV') return null;
  if (toolName === 'ReloadProfile') return null;

  if (tier === 'QA' && QA_ALLOW.has(toolName)) return null;
  if (isMutation(toolName)) {
    return `${toolName} mutates SAP objects; only DEV profiles may mutate.`;
  }
  if (RUNTIME_EXEC.has(toolName)) {
    return `${toolName} executes ABAP code on the server and is blocked on ${tier} profiles.`;
  }
  if (DEV_ONLY_READ.has(toolName)) {
    return `${toolName} reads free text by name and is allowed on DEV profiles only.`;
  }
  return null;
}

function readStdin() {
  return new Promise((done) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => done(data));
    process.stdin.on('error', () => done(data));
    setTimeout(() => done(data), 1500).unref?.();
  });
}

async function main() {
  const raw = await readStdin();
  if (!raw) process.exit(0);

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  const toolNameRaw = payload.tool_name || payload.toolName || '';
  const tool = shortToolName(toolNameRaw);
  if (!tool) process.exit(0);

  // Only SAP ADT mutation / runtime tools are in scope. Bail on anything else.
  if (
    !isMutation(tool) &&
    !RUNTIME_EXEC.has(tool) &&
    !DEV_ONLY_READ.has(tool) &&
    tool !== 'ReloadProfile'
  ) {
    process.exit(0);
  }

  const projectDir = walkUpForProject(process.cwd());
  let ctx;
  try {
    ctx = resolveTier(projectDir);
  } catch {
    process.exit(0);
  }

  const reason = checkAllowed(tool, ctx.tier);
  if (!reason) process.exit(0);

  const aliasLabel = ctx.alias ?? '(legacy)';
  const message =
    `sc4sap tier-readonly-guard — DENIED\n` +
    `  tool:    ${tool}\n` +
    `  profile: ${aliasLabel}\n` +
    `  tier:    ${ctx.tier}\n` +
    `  reason:  ${reason}\n\n` +
    `Switch to a DEV profile via /sc4sap:sap-option, then retry.\n` +
    `(This check is backed by the MCP server-side guard — bypassing this hook does not bypass enforcement.)`;

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: message,
      },
    }),
  );
  process.exit(0);
}

main();
