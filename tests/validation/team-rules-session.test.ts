import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// SessionStart hook (matcher "*", so it also runs with source "compact"):
// .sc4sap/rules/*.md is injected as team rules next to the project memory.
const SCRIPT = join(__dirname, '..', '..', 'scripts', 'project-memory-session.mjs');
const HEADER = "Team rules (shared through git). Follow them; the user's explicit instruction wins.";

let project: string;

const run = (source = 'startup') => {
  const r = spawnSync(process.execPath, [SCRIPT], {
    cwd: project,
    input: JSON.stringify({ cwd: project, hook_event_name: 'SessionStart', source }),
    encoding: 'utf8',
  });
  expect(r.status).toBe(0);
  return JSON.parse(r.stdout.trim());
};
const context = (out: any): string => out.hookSpecificOutput?.additionalContext ?? '';
const rulesDir = () => join(project, '.sc4sap', 'rules');
const rule = (name: string, body: string) => {
  mkdirSync(rulesDir(), { recursive: true });
  writeFileSync(join(rulesDir(), name), body);
};

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'sc4sap-rules-'));
});
afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

describe('team rules injection', () => {
  it('prints nothing when there is no rules folder', () => {
    const out = run();
    expect(out).toEqual({ continue: true, suppressOutput: true });
  });

  it('prints nothing when the rules folder has no .md files', () => {
    mkdirSync(rulesDir(), { recursive: true });
    writeFileSync(join(rulesDir(), 'notes.txt'), 'not a rule');
    expect(run()).toEqual({ continue: true, suppressOutput: true });
  });

  it('joins rule files in file-name order, each under its own heading', () => {
    rule('20-tables.md', 'Never read PA0008.');
    rule('10-naming.md', 'Programs start with ZHT_.');
    rule('30-transport.md', 'One TR per change ticket.');
    rule('ignore.txt', 'not markdown');
    const ctx = context(run());
    expect(ctx).toContain('<team-rules>');
    expect(ctx).toContain(HEADER);
    const a = ctx.indexOf('### .sc4sap/rules/10-naming.md');
    const b = ctx.indexOf('### .sc4sap/rules/20-tables.md');
    const c = ctx.indexOf('### .sc4sap/rules/30-transport.md');
    expect(a).toBeGreaterThan(ctx.indexOf(HEADER));
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(ctx).toContain('Programs start with ZHT_.');
    expect(ctx).not.toContain('not markdown');
    expect(ctx).not.toContain('truncated');
  });

  it('cuts the rules at the size cap and says so', () => {
    rule('a.md', 'A'.repeat(8000));
    rule('b.md', 'B'.repeat(8000));
    const ctx = context(run());
    expect(ctx).toContain('[truncated: team rules exceed 12000 characters');
    expect(ctx).toContain('### .sc4sap/rules/b.md');
    const rulesPart = ctx.slice(ctx.indexOf('<team-rules>'), ctx.indexOf('</team-rules>'));
    expect(rulesPart.length).toBeLessThan(12000 + 400);
  });

  it('re-injects the same rules after a compact', () => {
    rule('10-naming.md', 'Programs start with ZHT_.');
    const startup = context(run('startup'));
    const compact = run('compact');
    expect(compact.hookSpecificOutput.hookEventName).toBe('SessionStart');
    expect(context(compact)).toBe(startup);
    expect(context(compact)).toContain('Programs start with ZHT_.');
  });

  it('keeps project memory and adds the rules after it', () => {
    mkdirSync(join(project, '.sc4sap'), { recursive: true });
    writeFileSync(join(project, '.sc4sap', 'project-memory.json'), JSON.stringify({ sapModules: ['MM'] }));
    rule('10-naming.md', 'Programs start with ZHT_.');
    const ctx = context(run());
    expect(ctx).toContain('SAP Modules: MM');
    expect(ctx.indexOf('</project-memory-context>')).toBeLessThan(ctx.indexOf('<team-rules>'));
  });
});
