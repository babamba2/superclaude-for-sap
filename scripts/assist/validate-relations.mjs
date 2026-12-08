#!/usr/bin/env node
// Validate relation files for the assist impact graph.
//
// Usage: node scripts/assist/validate-relations.mjs [configs/relations/supply.json ...]
//        (no argument = every configs/relations/*.json; none present = exit 0)
//   --profile <file>   also validate the plugin files merged with this profile relation file
//
// Exit 0 = valid, 1 = errors (printed one per line), 2 = bad arguments.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalogs } from './catalog.mjs';
import { combineDomains, indexActions, mergeRelations, validateRelations } from './relations.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RELATIONS_DIR = join(ROOT, 'configs', 'relations');

export function relationFiles(dir = RELATIONS_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => join(dir, f));
}

const readJson = (f) => JSON.parse(readFileSync(f, 'utf-8'));

function main(argv) {
  const args = argv.slice(2);
  let profile = null;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--profile') {
      if (!args[i + 1]) { console.error('--profile needs a file'); return 2; }
      profile = args[++i];
    } else if (args[i].startsWith('--')) {
      console.error(`unknown option ${args[i]}`);
      return 2;
    } else files.push(args[i]);
  }
  const targets = files.length ? files : relationFiles();
  const actions = indexActions(loadCatalogs());
  let bad = 0;
  for (const f of targets) {
    let model;
    try { model = readJson(f); } catch (e) { console.error(`${f}: not readable JSON (${e.message})`); bad++; continue; }
    let errs = validateRelations(model, actions);
    if (profile) {
      let p;
      try { p = readJson(profile); } catch (e) { console.error(`${profile}: not readable JSON (${e.message})`); return 2; }
      const merged = mergeRelations(model, p, (m) => validateRelations(m, actions));
      for (const d of merged.dropped) console.error(`${profile}: dropped ${d.kind} ${d.id}: ${d.reason}`);
      errs = validateRelations(merged.model, actions);
    }
    for (const e of errs) console.error(`${f}: ${e}`);
    bad += errs.length;
  }
  // all domains together must combine (shared entities / context agree) and stay valid
  if (targets.length > 1) {
    let models = null;
    try { models = targets.map(readJson); } catch { /* an unreadable file was reported above */ }
    if (models) {
      const { model, errors } = combineDomains(models);
      for (const e of errors) console.error(`combined: ${e}`);
      bad += errors.length;
      if (!errors.length) {
        for (const e of validateRelations(model, actions)) { console.error(`combined: ${e}`); bad++; }
        if (profile) {
          const merged = mergeRelations(model, readJson(profile), (m) => validateRelations(m, actions));
          for (const d of merged.dropped) console.error(`${profile}: dropped ${d.kind} ${d.id}: ${d.reason}`);
          for (const e of validateRelations(merged.model, actions)) { console.error(`combined+profile: ${e}`); bad++; }
        }
      }
    }
  }
  console.log(bad ? `${bad} error(s)` : `${targets.length} relation file(s) valid`);
  return bad ? 1 : 0;
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/assist/validate-relations.mjs')) process.exit(main(process.argv));
