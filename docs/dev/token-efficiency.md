# Token efficiency — measured working rules

Internal development note. Measured 2026-12-10 with `claude -p` (CLI 2.1.337) unless noted.
Each condition ran once or twice. Percentages apply to the measured situation, not to total usage.

## Rules adopted (development workflow)

1. **Context ≥ ~300k and more than ~10 steps left (or the topic changes):** write a handoff memo of
   at most 250 words (team rules, changed files, what is left, what not to do) and continue in a new
   session or fresh agent. Fewer steps left: just continue. Do not `/compact` only to save tokens.
2. **Large session and a break coming:** write the memo before the break, while the cache is warm.
   Back after more than 1 hour: start from the memo, do not resume. A memo written after the cache
   expired saves nothing.
3. **Review of one small self-contained piece of code (~100 lines, no repo exploration):** fresh
   Sonnet agent. Pre-commit / SAP-install verifiers and larger reviews are unchanged. Never switch a
   running conversation to a cheaper model (the whole context is written to the cache again).

## Measurements

Costs are USD added by the follow-up work. `total_cost_usd` is cumulative across `--resume`, so
differences were used.

| Experiment | Condition | Result |
|---|---|---|
| Handoff vs continue, 293k, lookup tasks | 5 tasks | continue 0.15 / memo 0.25 |
| | 10 tasks | 0.31 / 0.33 |
| | 15 tasks | 0.46 / 0.40 |
| | 20 tasks | 0.61 / 0.48 (−22%), 20/20 correct both ways |
| Same, 3 tasks | continue / memo / `/compact` | 0.10 / 0.28 / 0.75 |
| Resume after 65 min idle, 293k, 3 tasks | resume / memo written warm | 1.17 / 0.26 (incl. memo), same answers |
| Planted ABAP defects (16), 2 runs per model | Opus / Sonnet | 30/32 both, 0.74 / 0.33; scored by hand |

Resuming a session of about 400k triggered auto-compaction, also on the 1M model.

## Measured and not adopted

| Idea | Finding |
|---|---|
| Pass sources to program-to-spec by file path | cost +22% on 3 programs, some reference detail lost; reverted |
| Text instead of screenshots | browser and image reads are under 2% of tool-result tokens |
| Cap Bash / Read output | upper bound only (12% of Bash above 5k tokens, 19% of Read above 10k); quality not measured |
| Shorten the memory index | −1.7k tokens per request (about 0.5% of an average request); 20/20 lookups both ways |

## Not measured

- Idle resume for sub-agents (5-minute cache).
- Tasks that edit code in the handoff experiments.

## Where the cost goes (45 days of development sessions in this workspace)

Cache read about 73%, cache write about 18%, output about 9% (list-price weighting, not billing).
Requests with more than 400k context carried 61% of the cost.
