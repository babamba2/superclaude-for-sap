import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

function sessionStartContext(): string {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'session-start.mjs')], {
    input: JSON.stringify({ cwd: tmpdir() }),
    encoding: 'utf8',
  });
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
}

describe('working rules in the SessionStart reminder', () => {
  const ctx = sessionStartContext();

  it('injects the re-plan, self-check and no-double-verification rules', () => {
    expect(ctx).toContain('[SC4SAP] Working rules:');
    expect(ctx).toContain('Act on what you observe (ReAct / re-plan)');
    expect(ctx).toContain('Never write to SAP on a premise a result has just contradicted.');
    expect(ctx).toContain('Self-check before an SAP write (reflection)');
    expect(ctx).toContain('at most 2 rounds');
    expect(ctx).toContain('No double verification');
    expect(ctx).toContain('A refusal is an answer');
    expect(ctx).toContain('Never reach the same thing another way');
  });

  it('names only skills that exist as having their own QA phase', () => {
    const m = ctx.match(/No double verification: while a skill [^(]*\(([^)]+)\)/);
    expect(m).not.toBeNull();
    const skills = m![1].split(',').map((s) => s.trim());
    expect(skills.length).toBeGreaterThan(0);
    for (const s of skills) expect(existsSync(join(ROOT, 'skills', s, 'SKILL.md')), s).toBe(true);
  });
});
