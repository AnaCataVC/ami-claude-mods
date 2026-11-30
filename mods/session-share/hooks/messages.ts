import type { SessionShareSnapshot, WindowShare } from './share'

export type Language = 'en' | 'es'

// Only an exact `es` (after trim and lowercase) selects Spanish; anything else is English.
export function langFrom(raw: string | undefined | null): Language {
  return raw?.trim().toLowerCase() === 'es' ? 'es' : 'en'
}

export function formatPercent(value: number): string {
  if (value <= 0) return '0'
  if (value < 0.5) return '<1'
  return String(Math.round(value))
}

function pair(w: WindowShare): string {
  return `${formatPercent(w.sessionUsed)}/${formatPercent(w.totalUsed)}%`
}

const TEXT = {
  en: {
    both: (five: WindowShare, seven: WindowShare) => `${pair(five)} 5h · ${pair(seven)} 7d`,
    fiveOnly: (five: WindowShare) => `${pair(five)} 5h`,
    sevenOnly: (seven: WindowShare) => `${pair(seven)} 7d`,
  },
  es: {
    both: (five: WindowShare, seven: WindowShare) => `${pair(five)} 5h · ${pair(seven)} 7d`,
    fiveOnly: (five: WindowShare) => `${pair(five)} 5h`,
    sevenOnly: (seven: WindowShare) => `${pair(seven)} 7d`,
  },
} as const

// Weighted risk: totalUsed + 0.2 * sessionUsed, scaled by 5 to avoid float drift.
// Solo (session === total): warn at 75%, high at 90%. Idle (session === 0): warn at 90%, high at 100%.
const WARN_RISK_X5 = 450
const HIGH_RISK_X5 = 540

type Severity = 0 | 1 | 2
const GLYPHS: readonly ['✓', '⚠', '✕'] = ['✓', '⚠', '✕']

export function windowSeverity(w: WindowShare): Severity {
  if (w.totalUsed >= 100) return 2
  const scaledRisk = w.totalUsed * 5 + w.sessionUsed
  if (scaledRisk >= HIGH_RISK_X5) return 2
  if (scaledRisk >= WARN_RISK_X5) return 1
  return 0
}

/**
 * Formats the status line within the 32-character limit of docs/ui-guidelines.md.
 * Shows session vs. total account quota consumption (5h and 7d) for this session.
 */
export function statusLine(snapshot: SessionShareSnapshot, language: Language): string | undefined {
  const { fiveHour, sevenDay } = snapshot
  if (!fiveHour && !sevenDay) return undefined

  const t = TEXT[language]
  if (fiveHour && sevenDay) {
    const severity = Math.max(windowSeverity(fiveHour), windowSeverity(sevenDay)) as Severity
    return `${GLYPHS[severity]} ${t.both(fiveHour, sevenDay)}`
  }

  if (fiveHour) {
    return `${GLYPHS[windowSeverity(fiveHour)]} ${t.fiveOnly(fiveHour)}`
  }

  const seven = sevenDay!
  return `${GLYPHS[windowSeverity(seven)]} ${t.sevenOnly(seven)}`
}
