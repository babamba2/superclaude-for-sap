#!/usr/bin/env node

/**
 * SessionStart Hook: Project Memory Detection
 * Auto-detects project environment and injects SAP-specific context.
 * Adapted from OMC project-memory-session.mjs.
 *
 * Reads project memory from .sc4sap/project-memory.json if available.
 *
 * Registered with matcher "*", so it also runs after compaction (source
 * "compact") — that is how project memory survives a compact. PreCompact
 * cannot inject context (it accepts only a top-level `decision`).
 *
 * Also injects team rules: every `.sc4sap/rules/*.md` in the project
 * (naming conventions, forbidden tables, TR rules, client rules — short
 * files the team shares through git), joined in file-name order. Because it
 * rides the same SessionStart "*" registration, the rules come back after a
 * compact too.
 */

import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { readStdin } from './lib/stdin.mjs';

// Cap on the injected team-rules text. Rules are meant to be short; this
// keeps a stray large file from eating the context window on every session
// start and every compact (~12k chars is roughly 3k tokens).
const RULES_MAX_CHARS = 12000;

const RULES_HEADER = "Team rules (shared through git). Follow them; the user's explicit instruction wins.";

// Read .sc4sap/rules/*.md in file-name order. No folder -> ''. A file that
// cannot be read is skipped.
function readTeamRules(directory) {
  const dir = join(directory, '.sc4sap', 'rules');
  let names;
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isFile() && e.name.toLowerCase().endsWith('.md'))
      .map(e => e.name)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  } catch {
    return '';
  }
  const sections = [];
  for (const name of names) {
    try {
      const raw = readFileSync(join(dir, name), 'utf-8');
      const body = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).trim(); // drop a BOM
      if (body) sections.push(`### .sc4sap/rules/${name}\n\n${body}`);
    } catch {
      // unreadable file: ignore and keep going
    }
  }
  if (!sections.length) return '';
  let text = sections.join('\n\n');
  if (text.length > RULES_MAX_CHARS) {
    text = `${text.slice(0, RULES_MAX_CHARS).trimEnd()}\n\n[truncated: team rules exceed ${RULES_MAX_CHARS} characters — the rest was cut]`;
  }
  return `${RULES_HEADER}\n\n${text}`;
}

// Read JSON file safely
function readJsonFile(path) {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return null;
  }
}

// Format project memory for context injection
function formatProjectMemory(memory) {
  if (!memory) return '';
  const parts = [];

  if (memory.techStack?.languages?.length) {
    parts.push(`Languages: ${memory.techStack.languages.join(', ')}`);
  }
  if (memory.techStack?.frameworks?.length) {
    parts.push(`Frameworks: ${memory.techStack.frameworks.join(', ')}`);
  }
  if (memory.sapModules?.length) {
    parts.push(`SAP Modules: ${memory.sapModules.join(', ')}`);
  }
  if (memory.recentTransports?.length) {
    parts.push(`Recent Transports: ${memory.recentTransports.slice(0, 5).join(', ')}`);
  }
  if (memory.recentObjects?.length) {
    parts.push(`Recent Objects: ${memory.recentObjects.slice(0, 10).map(o => o.name).join(', ')}`);
  }
  if (memory.userDirectives?.length) {
    parts.push(`User Directives:\n${memory.userDirectives.map(d => `  - ${d}`).join('\n')}`);
  }
  if (memory.customNotes?.length) {
    parts.push(`Notes:\n${memory.customNotes.map(n => `  - ${n}`).join('\n')}`);
  }

  return parts.join('\n');
}

async function main() {
  try {
    const input = await readStdin();
    let data = {};
    try { data = JSON.parse(input); } catch {}

    const directory = data.cwd || data.directory || process.cwd();

    // Load project memory
    const memoryPath = join(directory, '.sc4sap', 'project-memory.json');
    const memory = readJsonFile(memoryPath);
    const summary = formatProjectMemory(memory);
    const rules = readTeamRules(directory);

    if (!summary && !rules) {
      console.log(JSON.stringify({ continue: true, suppressOutput: true }));
      return;
    }

    const blocks = [];
    if (summary) {
      blocks.push(`<project-memory-context>\n\n[PROJECT MEMORY]\n\n${summary}\n\n</project-memory-context>`);
    }
    if (rules) {
      blocks.push(`<team-rules>\n\n${rules}\n\n</team-rules>`);
    }

    console.log(JSON.stringify({
      continue: true,
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: `${blocks.join('\n\n')}\n\n---\n`
      }
    }));
  } catch (error) {
    console.log(JSON.stringify({ continue: true, suppressOutput: true }));
  }
}

main();
