import { expect, test } from 'claude-code/testing'
import type { SessionRateLimit, TurnUsage } from 'claude-code'

import { formatPercent, langFrom, statusLine, windowSeverity } from './messages'
import {
  applyRateLimits,
  emptyLedger,
  FIVE_HOUR_WINDOW,
  recordTurnComplete,
  recordTurnStart,
  SEVEN_DAY_WINDOW,
  snapshotFromLedger,
  type WindowShare,
} from './share'

const limits = (five: number, seven: number, resetsAt = '2026-11-30T00:00:00Z'): SessionRateLimit[] => [
  { kind: FIVE_HOUR_WINDOW, percentUsed: five, resetsAt },
  { kind: SEVEN_DAY_WINDOW, percentUsed: seven, resetsAt },
]

const makeUsage = (input: number, output: number): TurnUsage => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  model: 'claude-sonnet-4-6',
})

test('tracks 5h and 7d quota points spent in the current main session', async () => {
  // Start session when 5h is at 20% and 7d is at 40%
  let ledger = applyRateLimits(null, limits(20, 40), true)
  let snap = snapshotFromLedger(ledger, limits(20, 40))
  expect(snap.fiveHour?.sessionUsed).toBe(0)
  expect(snap.fiveHour?.totalUsed).toBe(20)
  expect(snap.sevenDay?.sessionUsed).toBe(0)
  expect(snap.sevenDay?.totalUsed).toBe(40)

  // Main session runs a turn and consumes +10% on 5h (now 30%) and +5% on 7d (now 45%)
  ledger = recordTurnStart(ledger, undefined)
  ledger = recordTurnComplete(ledger, undefined, makeUsage(2000, 1000))
  ledger = applyRateLimits(ledger, limits(30, 45), false)

  snap = snapshotFromLedger(ledger, limits(30, 45))
  expect(snap.fiveHour?.sessionUsed).toBe(10)
  expect(snap.fiveHour?.totalUsed).toBe(30)
  expect(snap.sevenDay?.sessionUsed).toBe(5)
  expect(snap.sevenDay?.totalUsed).toBe(45)
})

test('ignores quota consumed by nested or parallel sessions while this session is idle', async () => {
  // Session starts at 10% (5h) and 20% (7d)
  let ledger = applyRateLimits(null, limits(10, 20), true)

  // Another nested/parallel session consumes +15% on 5h and +10% on 7d while this session has no active main turn
  ledger = applyRateLimits(ledger, limits(25, 30), false)
  let snap = snapshotFromLedger(ledger, limits(25, 30))
  expect(snap.fiveHour?.sessionUsed).toBe(0)
  expect(snap.fiveHour?.totalUsed).toBe(25)
  expect(snap.sevenDay?.sessionUsed).toBe(0)
  expect(snap.sevenDay?.totalUsed).toBe(30)

  // Now this session runs its own turn and consumes +25% on 5h (total 50%) and +10% on 7d (total 40%)
  ledger = recordTurnStart(ledger, undefined)
  ledger = applyRateLimits(ledger, limits(50, 40), false)
  snap = snapshotFromLedger(ledger, limits(50, 40))
  expect(snap.fiveHour?.sessionUsed).toBe(25)
  expect(snap.fiveHour?.totalUsed).toBe(50)
  expect(snap.sevenDay?.sessionUsed).toBe(10)
  expect(snap.sevenDay?.totalUsed).toBe(40)
})

test('excludes in-process subagent token weight from the main session share', async () => {
  let ledger = applyRateLimits(null, limits(10, 20), true)

  // Main turn uses 1000 tokens; subagent uses 3000 tokens (main ratio = 25%)
  ledger = recordTurnStart(ledger, undefined)
  ledger = recordTurnComplete(ledger, 'agent-sub-1', makeUsage(2000, 1000))
  ledger = recordTurnComplete(ledger, undefined, makeUsage(500, 500))

  // Total 5h increases by +20 points (from 10% to 30%); main session is credited 25% of 20 = 5 points
  ledger = applyRateLimits(ledger, limits(30, 28), false)
  const snap = snapshotFromLedger(ledger, limits(30, 28))
  expect(snap.fiveHour?.sessionUsed).toBe(5)
  expect(snap.fiveHour?.totalUsed).toBe(30)
})

test('resets window baseline when resetsAt rolls over', async () => {
  let ledger = applyRateLimits(null, limits(80, 50, '2026-11-25T10:00:00Z'), true)
  ledger = recordTurnStart(ledger, undefined)
  ledger = applyRateLimits(ledger, limits(90, 55, '2026-11-25T10:00:00Z'), false)

  // Window resets with new timestamp and lower percentUsed during an active turn
  ledger = recordTurnStart(ledger, undefined)
  ledger = applyRateLimits(ledger, limits(6, 6, '2026-11-25T15:00:00Z'), false)
  const snap = snapshotFromLedger(ledger, limits(6, 6, '2026-11-25T15:00:00Z'))
  expect(snap.fiveHour?.sessionUsed).toBe(6)
  expect(snap.fiveHour?.totalUsed).toBe(6)
  expect(snap.sevenDay?.sessionUsed).toBe(6)
  expect(snap.sevenDay?.totalUsed).toBe(6)
})

test('formats session/total% status line within 32 chars and handles <1% values', async () => {
  expect(langFrom('es')).toBe('es')
  expect(langFrom('EN')).toBe('en')
  expect(statusLine({}, 'en')).toBeUndefined()

  expect(formatPercent(0)).toBe('0')
  expect(formatPercent(0.4)).toBe('<1')
  expect(formatPercent(0.5)).toBe('1')

  let ledger = applyRateLimits(emptyLedger(), limits(20, 40), true)
  ledger = recordTurnStart(ledger, undefined)
  ledger = applyRateLimits(ledger, limits(40, 50), false)
  const snap = snapshotFromLedger(ledger, limits(40, 50))

  // Low overall utilization (20/40% 5h, 10/50% 7d) stays OK (✓)
  const lineEn = statusLine(snap, 'en')
  const lineEs = statusLine(snap, 'es')
  expect(lineEn).toBe('✓ 20/40% 5h · 10/50% 7d')
  expect(lineEs).toBe('✓ 20/40% 5h · 10/50% 7d')
  expect((lineEn ?? '').length).toBeLessThanOrEqual(32)

  // Single window formatting
  const onlyFive = statusLine({ fiveHour: snap.fiveHour }, 'es')
  expect(onlyFive).toBe('✓ 20/40% 5h')

  const onlySeven = statusLine({ sevenDay: snap.sevenDay }, 'en')
  expect(onlySeven).toBe('✓ 10/50% 7d')

  // Sub-0.5% session activity renders as <1
  const subOne = statusLine(
    {
      fiveHour: { kind: FIVE_HOUR_WINDOW, sessionUsed: 0.4, totalUsed: 5 },
      sevenDay: { kind: SEVEN_DAY_WINDOW, sessionUsed: 0.2, totalUsed: 0.4 },
    },
    'en',
  )
  expect(subOne).toBe('✓ <1/5% 5h · <1/<1% 7d')

  // Worst-case 100/100% stays under 32 characters
  const maxLine = statusLine(
    {
      fiveHour: { kind: FIVE_HOUR_WINDOW, sessionUsed: 100, totalUsed: 100 },
      sevenDay: { kind: SEVEN_DAY_WINDOW, sessionUsed: 100, totalUsed: 100 },
    },
    'en',
  )
  expect(maxLine).toBe('✕ 100/100% 5h · 100/100% 7d')
  expect((maxLine ?? '').length).toBeLessThanOrEqual(32)
})

test('evaluates alert glyph from weighted session and total quota risk', async () => {
  const five = (sessionUsed: number, totalUsed: number): WindowShare => ({
    kind: FIVE_HOUR_WINDOW,
    sessionUsed,
    totalUsed,
  })

  // Low total utilization stays ✓ even if this session did most of the work
  expect(windowSeverity(five(6, 10))).toBe(0)
  expect(windowSeverity(five(50, 50))).toBe(0)

  // Solo session breakpoints: 75% -> ⚠, 90% -> ✕
  expect(windowSeverity(five(74, 74))).toBe(0)
  expect(windowSeverity(five(75, 75))).toBe(1)
  expect(windowSeverity(five(89, 89))).toBe(1)
  expect(windowSeverity(five(90, 90))).toBe(2)

  // Idle session breakpoints: 90% -> ⚠, 100% -> ✕
  expect(windowSeverity(five(0, 85))).toBe(0)
  expect(windowSeverity(five(0, 90))).toBe(1)
  expect(windowSeverity(five(10, 98))).toBe(1)
  expect(windowSeverity(five(0, 100))).toBe(2)

  // Heavy mixed usage
  expect(windowSeverity(five(40, 82))).toBe(1)
  expect(windowSeverity(five(50, 98))).toBe(2)

  // Status line uses the worst severity across reported windows
  expect(
    statusLine(
      {
        fiveHour: five(6, 10),
        sevenDay: { kind: SEVEN_DAY_WINDOW, sessionUsed: 40, totalUsed: 82 },
      },
      'en',
    ),
  ).toBe('⚠ 6/10% 5h · 40/82% 7d')

  expect(
    statusLine(
      {
        fiveHour: five(50, 98),
        sevenDay: { kind: SEVEN_DAY_WINDOW, sessionUsed: 5, totalUsed: 30 },
      },
      'en',
    ),
  ).toBe('✕ 50/98% 5h · 5/30% 7d')
})
