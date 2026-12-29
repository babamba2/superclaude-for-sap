#!/usr/bin/env node

/**
 * sc4sap Session Start Hook
 * Injects the SAP development reminder and notepad Priority Context on session start.
 * Adapted from OMC session-start.mjs.
 */

import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { readStdin } from './lib/stdin.mjs';
import { offlineReminder } from './lib/offline-reminder.mjs';

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Plain-chat → skill routing digest; single source is common/skill-router.md.
function skillRouterDigest(root = PLUGIN_ROOT) {
  try {
    const md = readFileSync(join(root, 'common', 'skill-router.md'), 'utf-8');
    const m = md.match(/<!-- skill-router:start -->\r?\n([\s\S]*?)\r?\n<!-- skill-router:end -->/);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

async function main() {
  try {
    const input = await readStdin();
    let data = {};
    try { data = JSON.parse(input); } catch {}

    const directory = data.cwd || data.directory || process.cwd();
    const sessionId = data.session_id || data.sessionId || '';
    const messages = [];

    // Inject SAP development context reminder
    messages.push(`<system-reminder>
[SC4SAP] SuperClaude for SAP is active. SAP development standards enforced:
- Custom objects require Z/Y prefix
- All changes must be assigned to transport requests
- Objects must be activated after creation/modification
- Use MCP ABAP ADT tools for all SAP system interactions
- Follow ABAP Clean Code guidelines
</system-reminder>

---
`);

    // Working rules for every session: adapt to tool results, self-check
    // before an ad hoc SAP write, and no second check on top of a skill's own QA.
    messages.push(`<system-reminder>
[SC4SAP] Working rules:
1. Act on what you observe (ReAct / re-plan): after each tool result check it against what the step assumed. When it breaks a premise — an empty or unexpected result, data from a client other than the intended one, a transport locked by someone else or already released, an object inactive or locked in another request, a failed syntax check or activation, a sub-agent that failed — do not carry on with the old plan: stop that line, say in one sentence what the result changed, and declare the plan again with every step that still remains. Never write to SAP on a premise a result has just contradicted.
2. Self-check before an SAP write (reflection): before creating, changing or activating ABAP source or customizing OUTSIDE a skill that has its own QA/review, check the draft once: syntax check where a tool offers one, the team rules and naming, and the target system / client / TR. Fix what fails and check again, at most 2 rounds; then do the write (under the usual approval), or report what still fails.
3. No double verification: while a skill with its own QA / review / verification phase runs (create-program, create-object, program-test, analyze-code, config-to-document, smartform-from-pdf), that phase IS the check: do not add rule 2 or an extra reviewer agent on top of it.
4. A refusal is an answer: when a hook (evidence guard, tier guard, blocklist) refuses a call inside a skill or an agent, use the way the message names, or stop that step and tell the user what was refused and why. Never reach the same thing another way (own script, temp file, another tool), and never replace a script a skill names with one of your own. A skill step that cannot run as written is reported, not improvised.
</system-reminder>
`);

    const router = skillRouterDigest();
    if (router) messages.push(`<system-reminder>\n${router}\n</system-reminder>\n`);

    const offline = offlineReminder(directory);
    if (offline) messages.push(offline);

    // Check for notepad Priority Context
    const notepadPath = join(directory, '.sc4sap', 'notepad.md');
    if (existsSync(notepadPath)) {
      try {
        const notepadContent = readFileSync(notepadPath, 'utf-8');
        const priorityMatch = notepadContent.match(/## Priority Context\n([\s\S]*?)(?=## |$)/);
        if (priorityMatch && priorityMatch[1].trim()) {
          const cleanContent = priorityMatch[1].trim().replace(/<!--[\s\S]*?-->/g, '').trim();
          if (cleanContent) {
            messages.push(`<notepad-context>
[NOTEPAD - Priority Context]
${cleanContent}
</notepad-context>`);
          }
        }
      } catch {}
    }

    if (messages.length > 0) {
      console.log(JSON.stringify({
        continue: true,
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: messages.join('\n')
        }
      }));
    } else {
      console.log(JSON.stringify({ continue: true, suppressOutput: true }));
    }
  } catch (error) {
    console.log(JSON.stringify({ continue: true, suppressOutput: true }));
  }
}

main();
