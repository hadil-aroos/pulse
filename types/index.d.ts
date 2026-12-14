export type PulseSample = { t: number; five?: number; week?: number }

export type PulseLimit = { kind: string; percentUsed: number; resetsAt?: string }

export type PulseUsage = {
  limits: PulseLimit[]
  ctxTokens?: number
  ctxWindow?: number
  ctxPercent?: number
  /** Points of each window the last finished prompt used. */
  delta?: { five?: number; week?: number }
}

export type PulseLine = { kind: '+' | '-'; text: string }

export type PulseFile = {
  path: string
  added: number
  removed: number
  /** The last lines written or removed in this file. */
  tail: PulseLine[]
  at: number
}

export type PulseLive = { path: string; tool: string; tail: PulseLine[] }

export type PulseEvent = {
  id: string
  tool: string
  label: string
  start: number
  ms?: number
  status: 'run' | 'ok' | 'err'
}

export type PulseTurn = { startedAt?: number; now: number; durations: number[] }

export type PulseShot = { mime: string; data: string; width?: number; height?: number; at: number; tool: string }

export type PulseScreen = {
  id: string
  status: 'run' | 'ok' | 'err'
  ms?: number
  /** Where the work happens: 'Browser pane', 'Chrome', 'Desktop', 'Terminal'. */
  where: string
  /** The site, app or command. */
  detail?: string
  /** What was just done there. */
  action: string
  at: number
  shot?: PulseShot
}

export type PulseSection = 'screen' | 'code' | 'activity' | 'context' | 'usage' | 'timer'

export type PulsePrefs = {
  accent: [string, string, string]
  on: Record<PulseSection, boolean>
  collapsed: Record<PulseSection, boolean>
  showSettings: boolean
}

declare module 'claude-code' {
  interface PluginState {
    pulse: {
      samples: Shaped<PulseSample[]>
      usage: Shaped<PulseUsage>
      files: Shaped<PulseFile[]>
      live: Shaped<PulseLive | null>
      events: Shaped<PulseEvent[]>
      turn: Shaped<PulseTurn>
      prefs: Shaped<PulsePrefs>
      screens: Shaped<PulseScreen[]>
      pick: Shaped<string | null>
    }
  }
}
