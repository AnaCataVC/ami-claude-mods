# session-share

See how much of your 5-hour and 7-day Claude quota was spent in the current session alongside the total account usage, isolated from nested or parallel sessions.

## Overview

When working across multiple Claude Desktop tabs, CLI terminals, or nested executor sessions, the account-wide usage percentages reported by Claude (`five_hour` and `seven_day`) combine everything your account has consumed. `session-share` attributes quota consumption strictly to the current main session and displays `{session}/{total}%` for each window:

```
✓ 6/10% 5h · 3/25% 7d
```

- First part: quota spent in this session out of the total account consumption for the 5-hour window (`session/total%`) · second part: same for the 7-day window. With only one window reported: `✓ 6/10% 5h`.
- Values between `0%` and `0.5%` display as `<1` so active small turns remain distinct from `0`.
- Alert glyphs reflect combined quota risk (`totalUsed + 0.2 * sessionUsed`), avoiding false alarms when overall usage is low:
  - **Solo session (`session === total`):** `✓` under `75%` · `⚠` `75%–89%` · `✕` `90%+`
  - **Idle session (`session === 0`):** `✓` under `90%` · `⚠` `90%–99%` · `✕` `100%`

## How it works

- **100% Standalone:** Reads `five_hour` and `seven_day` directly from `$.session.usage().rateLimits` and `session.measure`. Requires no other mod (`quota-pace` is not required) and makes no network calls.
- **Isolated from Nested & Parallel Sessions:** Each Claude process runs its own `session-share` ledger and status bar. Quota increases that occur while this session is idle (consumed by another terminal or a nested child session) are not credited to this session.
- **Isolated from In-Process Subagents:** Listens to `turn.start` and `turn.complete` (`e.agentId` and `e.usage`). When in-process subagents (`Agent` tool) run inside the session, quota increments are weighted by token footprint (`TurnUsage`) so only the main session loop (`e.agentId === undefined`) is credited.
- **Window Rollover & `/clear`:** Automatically resets the window baseline when `resetsAt` rolls over to a new window or when `/clear` starts a fresh conversation.
- Outside a subscription, where no rate-limit windows are reported, the mod shows nothing.

## Configuration

Display language follows the repo-wide `CLAUDE_MODS_LANG` setting (`es` for Spanish, English otherwise).

## Tests

```bash
claude plugin test mods/session-share
```
