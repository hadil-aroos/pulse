import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  PulseEvent,
  PulseFile,
  PulseLimit,
  PulseLine,
  PulseLive,
  PulsePrefs,
  PulseSample,
  PulseScreen,
  PulseShot,
  PulseSection,
  PulseTurn,
  PulseUsage,
} from '../types'

// ─── state ──────────────────────────────────────────────────────────────────

const PANE = 'pulse'
const SECTIONS: PulseSection[] = ['screen', 'code', 'activity', 'context', 'usage', 'timer']
const TITLES: Record<PulseSection, string> = {
  screen: 'Live view',
  usage: 'Usage',
  timer: 'Task timer',
  code: 'Live code',
  activity: 'Activity',
  context: 'Context',
}
const PRESETS: { name: string; accent: [string, string, string] }[] = [
  { name: 'Pulse', accent: ['#2EE6C5', '#8B5CF6', '#F07167'] },
  { name: 'Ocean', accent: ['#38BDF8', '#6366F1', '#22D3EE'] },
  { name: 'Ember', accent: ['#FBBF24', '#F97316', '#EF4444'] },
  { name: 'Mono', accent: ['#E5E7EB', '#9CA3AF', '#6B7280'] },
]
const DEFAULT_PREFS: PulsePrefs = {
  accent: PRESETS[0].accent,
  on: { screen: true, code: true, activity: true, context: true, usage: false, timer: false },
  collapsed: { screen: false, code: false, activity: false, context: false, usage: false, timer: false },
  showSettings: false,
}

const samples = atom({ plugin: 'pulse', key: 'samples' } as const, [] as PulseSample[], { shape: 'v1' })
const usage = atom({ plugin: 'pulse', key: 'usage' } as const, { limits: [] } as PulseUsage, { shape: 'v1' })
const files = atom({ plugin: 'pulse', key: 'files' } as const, [] as PulseFile[], { shape: 'v1' })
const live = atom({ plugin: 'pulse', key: 'live' } as const, null as PulseLive | null, { shape: 'v1' })
const events = atom({ plugin: 'pulse', key: 'events' } as const, [] as PulseEvent[], { shape: 'v1' })
const turn = atom({ plugin: 'pulse', key: 'turn' } as const, { now: 0, durations: [] } as PulseTurn, { shape: 'v1' })
const screens = atom({ plugin: 'pulse', key: 'screens' } as const, [] as PulseScreen[], { shape: 'v1' })
const pick = atom({ plugin: 'pulse', key: 'pick' } as const, null as string | null, { shape: 'v1' })
const prefs = atom({ plugin: 'pulse', key: 'prefs' } as const, DEFAULT_PREFS, { shape: 'v1' })

// ─── palette ────────────────────────────────────────────────────────────────

const C = {
  text: '#E6E9EF',
  dim: '#8B93A1',
  faint: '#5B6472',
  card: '#FFFFFF0A',
  border: '#FFFFFF1A',
  root: '#0B0F17D9',
  amber: '#F5B544',
  red: '#F25F5C',
  add: '#3FD69A',
  del: '#F0717A',
}

const WINDOW_MS: Record<string, number> = { five_hour: 5 * 3600e3, seven_day: 7 * 24 * 3600e3 }

// ─── small helpers ──────────────────────────────────────────────────────────

const spaced = (s: string) => s.toUpperCase().split('').join(' ')
const base = (p: string) => p.replace(/\\/g, '/').split('/').pop() || p
const lines = (s: string) => (s === '' ? [] : s.split('\n'))
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
const isHex = (s: string) => /^#[0-9a-fA-F]{6}$/.test(s)

function fmtDur(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`
  const hr = Math.floor(m / 60)
  if (hr < 48) return `${hr}h ${String(m % 60).padStart(2, "0")}m`
  return `${Math.floor(hr / 24)}d ${hr % 24}h`
}

function fmtTokens(n?: number): string {
  if (n === undefined) return '—'
  return n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n)
}

/** Reads one JSON string field out of a tool call's partial arguments. */
function partialField(json: string, key: string): string | undefined {
  const at = json.lastIndexOf(`"${key}"`)
  if (at < 0) return undefined
  let i = json.indexOf(':', at + key.length + 2)
  if (i < 0) return undefined
  i++
  while (i < json.length && /\s/.test(json[i])) i++
  if (json[i] !== '"') return undefined
  i++
  let out = ''
  while (i < json.length) {
    const ch = json[i]
    if (ch === '"') return out
    if (ch === '\\') {
      const nx = json[i + 1]
      if (nx === undefined) return out
      if (nx === 'u') {
        const hex = json.slice(i + 2, i + 6)
        if (hex.length < 4) return out
        out += String.fromCharCode(parseInt(hex, 16))
        i += 6
        continue
      }
      out += nx === 'n' ? '\n' : nx === 't' ? '\t' : nx === 'r' ? '' : nx
      i += 2
      continue
    }
    out += ch
    i++
  }
  return out
}

/** Lines changed between two texts once the common head and tail are set aside. */
function diffCount(a: string, b: string): { added: number; removed: number; tail: PulseLine[] } {
  const x = lines(a)
  const y = lines(b)
  let s = 0
  while (s < x.length && s < y.length && x[s] === y[s]) s++
  let e = 0
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++
  const gone = x.slice(s, x.length - e)
  const came = y.slice(s, y.length - e)
  return {
    added: came.length,
    removed: gone.length,
    tail: [
      ...gone.slice(-3).map(text => ({ kind: '-' as const, text })),
      ...came.slice(-10).map(text => ({ kind: '+' as const, text })),
    ],
  }
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

function editOf(tool: string, inp: Record<string, unknown>) {
  const str = (k: string) => (typeof inp[k] === 'string' ? (inp[k] as string) : '')
  const path = str('file_path') || str('notebook_path')
  if (tool === 'Write') return { path, ...diffCount('', str('content')) }
  if (tool === 'NotebookEdit') return { path, ...diffCount('', str('new_source')) }
  if (tool === 'MultiEdit' && Array.isArray(inp.edits)) {
    let added = 0
    let removed = 0
    let tail: PulseLine[] = []
    for (const ed of inp.edits as { old_string?: string; new_string?: string }[]) {
      const d = diffCount(ed.old_string ?? '', ed.new_string ?? '')
      added += d.added
      removed += d.removed
      tail = d.tail
    }
    return { path, added, removed, tail }
  }
  return { path, ...diffCount(str('old_string'), str('new_string')) }
}

function category(tool: string): { icon: string; kind: string } {
  if (/Browser|chrome|WebFetch/i.test(tool)) return { icon: '◎', kind: 'browser' }
  if (EDIT_TOOLS.has(tool)) return { icon: '✎', kind: 'edit' }
  if (tool === 'Read' || tool === 'NotebookRead') return { icon: '◇', kind: 'read' }
  if (tool === 'Bash' || tool === 'PowerShell') return { icon: '❯', kind: 'bash' }
  if (/^(Grep|Glob|WebSearch|ToolSearch)$/.test(tool)) return { icon: '⌕', kind: 'search' }
  if (tool === 'Agent' || tool === 'Task') return { icon: '◆', kind: 'agent' }
  return { icon: '•', kind: 'other' }
}

function labelOf(tool: string, inp: Record<string, unknown>): string {
  const s = (k: string) => (typeof inp[k] === 'string' ? (inp[k] as string) : undefined)
  const path = s('file_path') ?? s('notebook_path')
  if (path) return base(path)
  const v = s('command') ?? s('pattern') ?? s('query') ?? s('url') ?? s('description') ?? s('action') ?? s('skill')
  const short = tool.startsWith('mcp__') ? tool.split('__').slice(-1)[0] : tool
  return v ? `${short} · ${v.replace(/\s+/g, ' ')}` : short
}

/** How a window is pacing: points per ms so far, and whether it reaches 100 before reset. */
function pace(l: PulseLimit, now: number) {
  const len = WINDOW_MS[l.kind]
  if (!len || !l.resetsAt) return { level: 'ok' as const }
  const reset = Date.parse(l.resetsAt)
  const left = Math.max(0, reset - now)
  const elapsed = len - left
  if (elapsed < len * 0.05 || l.percentUsed <= 0) return { level: 'ok' as const, left }
  const rate = l.percentUsed / elapsed
  const projected = l.percentUsed + rate * left
  const hitIn = l.percentUsed >= 100 ? 0 : (100 - l.percentUsed) / rate
  const level = projected >= 100 ? ('red' as const) : projected >= 85 ? ('amber' as const) : ('ok' as const)
  return { level, left, projected, hitIn }
}


// ─── live view ──────────────────────────────────────────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Decodes the first bytes of base64 text, enough to read an image's size. */
function b64Head(s: string, bytes: number): number[] {
  const out: number[] = []
  let buf = 0
  let bits = 0
  for (let i = 0; i < s.length && out.length < bytes; i++) {
    const v = B64.indexOf(s[i])
    if (v < 0) continue
    buf = (buf << 6) | v
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buf >> bits) & 0xff)
    }
  }
  return out
}

function imageSize(mime: string, data: string): { width?: number; height?: number } {
  if (mime === 'image/png') {
    const b = b64Head(data, 24)
    const u = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
    return b.length >= 24 ? { width: u(16), height: u(20) } : {}
  }
  if (mime === 'image/jpeg') {
    const b = b64Head(data, 65536)
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] }
      }
      i += 2 + ((b[i + 2] << 8) | b[i + 3])
    }
  }
  return {}
}

/** Finds the last image block in a tool's answer, in the API's or MCP's spelling. */
function findImage(v: unknown, depth = 0): { mime: string; data: string } | undefined {
  if (!v || typeof v !== 'object' || depth > 6) return undefined
  if (Array.isArray(v)) {
    for (let i = Math.min(v.length, 60) - 1; i >= 0; i--) {
      const hit = findImage(v[i], depth + 1)
      if (hit) return hit
    }
    return undefined
  }
  const o = v as Record<string, unknown>
  if (o.type === 'image') {
    const src = o.source as Record<string, unknown> | undefined
    if (src && typeof src.data === 'string') return { mime: String(src.media_type ?? 'image/png'), data: src.data }
    if (typeof o.data === 'string') return { mime: String(o.mimeType ?? o.media_type ?? 'image/png'), data: o.data }
  }
  for (const k of Object.keys(o)) {
    const hit = findImage(o[k], depth + 1)
    if (hit) return hit
  }
  return undefined
}

const host = (u: string) => {
  const m = /^[a-z]+:\/\/([^/?#]+)/i.exec(u)
  return m ? m[1].replace(/^www\./, '') : u
}

/** Where a tool works and what it did, for the live view; undefined for tools that see nothing. */
function placeOf(tool: string, inp: Record<string, unknown>): { where: string; detail?: string; action: string } | undefined {
  if (Array.isArray(inp.actions) && inp.actions.length) {
    const steps = inp.actions as { name?: string; input?: Record<string, unknown> }[]
    const nav = [...steps].reverse().find(a => a?.input && typeof a.input.url === 'string')
    const last = steps[steps.length - 1]
    const inner = placeOf(tool.replace(/browser_batch$/, String(last?.name ?? 'step')), { ...(last?.input ?? {}), url: nav?.input?.url })
    if (inner) return { ...inner, action: `${steps.length} steps · last ${inner.action}` }
  }
  const s = (k: string) => (typeof inp[k] === 'string' ? (inp[k] as string) : undefined)
  const act = tool.split('__').pop() ?? tool
  const action = [s('action') ?? act, s('text') && s('action') === 'type' ? `"${s('text')!.slice(0, 40)}"` : s('url') ? host(s('url')!) : s('query') ?? s('app') ?? '']
    .filter(Boolean)
    .join(' · ')
  if (/Claude_Browser/.test(tool)) return { where: 'Browser pane', detail: s('url') ? host(s('url')!) : undefined, action }
  if (/claude-in-chrome/.test(tool)) return { where: 'Chrome', detail: s('url') ? host(s('url')!) : undefined, action }
  if (/computer-use/.test(tool)) return { where: 'Desktop', detail: s('app') ?? s('application') ?? s('name'), action }
  if (tool === 'WebFetch') return { where: 'Web', detail: s('url') ? host(s('url')!) : undefined, action: 'fetch page' }
  if (tool === 'WebSearch') return { where: 'Web search', detail: s('query'), action: 'search' }
  if (tool === 'Bash' || tool === 'PowerShell') return { where: tool === 'Bash' ? 'Terminal (bash)' : 'Terminal (PowerShell)', detail: (s('command') ?? '').split('\n')[0].slice(0, 80), action: s('description') ?? 'run command' }
  return undefined
}

// ─── svg drawings ───────────────────────────────────────────────────────────

const MOTION = `@media (prefers-reduced-motion: reduce){*{animation:none!important;stroke-dashoffset:0!important;opacity:1!important}}`

function smoothPath(pts: [number, number][], h: number): string {
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    const cy = (v: number) => Math.min(h, Math.max(0, v))
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, cy(p1[1] + (p2[1] - p0[1]) / 6)]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, cy(p2[1] - (p3[1] - p1[1]) / 6)]
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return d
}

function usageChart(list: PulseSample[], accent: string[], now: number, anim: boolean): string {
  const W = 300
  const H = 92
  const pad = 4
  const t1 = now
  const t0 = Math.min(t1 - 3600e3, Math.max(list[0]?.t ?? t1, t1 - 24 * 3600e3))
  const visible = list.filter(s => s.t >= t0)
  const X = (t: number) => ((t - t0) / (t1 - t0)) * W
  const Y = (p: number) => H - pad - (Math.min(p, 105) / 105) * (H - 2 * pad)
  const series = (k: 'five' | 'week') =>
    visible.filter(s => s[k] !== undefined).map(s => [X(s.t), Y(s[k] as number)] as [number, number])
  const five = series('five')
  const week = series('week')
  const grid = [25, 50, 75]
    .map(p => `<line x1="0" x2="${W}" y1="${Y(p).toFixed(1)}" y2="${Y(p).toFixed(1)}" stroke="#ffffff" stroke-opacity=".06"/>`)
    .join('')
  const limit = `<line x1="0" x2="${W}" y1="${Y(100).toFixed(1)}" y2="${Y(100).toFixed(1)}" stroke="${accent[2]}" stroke-opacity=".55" stroke-dasharray="2 3"/>`
  let body = ''
  if (five.length) {
    const d = smoothPath(five, H)
    const last = five[five.length - 1]
    body += `<path d="${d} L${last[0].toFixed(1)},${H} L${five[0][0].toFixed(1)},${H} Z" fill="url(#pa)" class="${anim ? 'fa' : ''}"/>`
    body += `<path d="${d}" fill="none" stroke="url(#pl)" stroke-width="2" stroke-linecap="round" pathLength="1000" class="${anim ? 'ln' : ''}"/>`
    body += `<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.6" fill="${accent[0]}"><title>5-hour: ${visible[visible.length - 1].five}%</title></circle>`
  }
  if (week.length) {
    const d = smoothPath(week, H)
    const last = week[week.length - 1]
    body += `<path d="${d}" fill="none" stroke="${accent[1]}" stroke-opacity=".9" stroke-width="1.4" stroke-dasharray="4 3" class="${anim ? 'fa' : ''}"/>`
    body += `<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2" fill="${accent[1]}"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="none">
<defs>
<linearGradient id="pl" x1="0" x2="1"><stop offset="0" stop-color="${accent[0]}"/><stop offset=".6" stop-color="${accent[1]}"/><stop offset="1" stop-color="${accent[2]}"/></linearGradient>
<linearGradient id="pa" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${accent[0]}" stop-opacity=".28"/><stop offset="1" stop-color="${accent[1]}" stop-opacity="0"/></linearGradient>
<style>.ln{stroke-dasharray:1000;stroke-dashoffset:1000;animation:d 0.9s cubic-bezier(.2,.7,.2,1) forwards}.fa{opacity:0;animation:f .9s ease-out .15s forwards}@keyframes d{to{stroke-dashoffset:0}}@keyframes f{to{opacity:1}}${MOTION}</style>
</defs>${grid}${limit}${body}</svg>`
}

function ring(pct: number, accent: string[], anim: boolean): string {
  const r = 15
  const c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(100, pct))
  const col = v >= 90 ? C.red : v >= 75 ? C.amber : 'url(#rg)'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40">
<defs><linearGradient id="rg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${accent[0]}"/><stop offset="1" stop-color="${accent[1]}"/></linearGradient>
<style>.a{animation:r .8s cubic-bezier(.2,.7,.2,1)}@keyframes r{from{stroke-dashoffset:${c.toFixed(2)}}}${MOTION}</style></defs>
<circle cx="20" cy="20" r="${r}" fill="none" stroke="#ffffff" stroke-opacity=".08" stroke-width="4"/>
<circle class="${anim ? 'a' : ''}" cx="20" cy="20" r="${r}" fill="none" stroke="${col}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - v / 100)).toFixed(2)}" transform="rotate(-90 20 20)"/>
</svg>`
}

function sparkline(ds: number[], accent: string[]): string {
  const W = 120
  const H = 26
  const max = Math.max(...ds, 1)
  const pts = ds.map((d, i) => [ds.length === 1 ? W / 2 : 3 + (i / (ds.length - 1)) * (W - 6), H - 3 - (d / max) * (H - 6)] as [number, number])
  const last = pts[pts.length - 1]
  const dots = pts
    .map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === pts.length - 1 ? 2.6 : 1.4}" fill="${i === pts.length - 1 ? accent[2] : accent[0]}" fill-opacity="${i === pts.length - 1 ? 1 : 0.7}"><title>${esc(fmtDur(ds[i]))}</title></circle>`)
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<defs><linearGradient id="sg" x1="0" x2="1"><stop offset="0" stop-color="${accent[0]}"/><stop offset="1" stop-color="${accent[1]}"/></linearGradient></defs>
${pts.length > 1 ? `<path d="${smoothPath(pts, H)}" fill="none" stroke="url(#sg)" stroke-width="1.5" stroke-linecap="round"/>` : ''}${dots}
${last ? '' : ''}</svg>`
}

function bar(pct: number, accent: string[], level: string, anim: boolean): string {
  const v = Math.max(0, Math.min(100, pct))
  const fill = level === 'red' ? C.red : level === 'amber' ? C.amber : 'url(#bg)'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 4" width="100%" height="4" preserveAspectRatio="none">
<defs><linearGradient id="bg" x1="0" x2="1"><stop offset="0" stop-color="${accent[0]}"/><stop offset="1" stop-color="${accent[1]}"/></linearGradient>
<style>.b{transform-origin:0 0;animation:g .7s cubic-bezier(.2,.7,.2,1)}@keyframes g{from{transform:scaleX(0)}}${MOTION}</style></defs>
<rect width="100" height="4" rx="2" fill="#ffffff" fill-opacity=".08"/><rect class="${anim ? 'b' : ''}" width="${v}" height="4" rx="2" fill="${fill}"/></svg>`
}

// ─── the mod ────────────────────────────────────────────────────────────────

let ticker: { cancel: () => void } | undefined
const drawn = new Map<string, string>()
/** True when a drawing's value differs from what was last drawn: only then does it animate. */
function changed(key: string, v: string): boolean {
  const was = drawn.get(key)
  drawn.set(key, v)
  return was !== v
}
let lastIdleTick = 0
let baseline: { five?: number; week?: number } | undefined

// Usage figures: pushed after each turn and whenever a window moves a point.
async function takeUsage($: EngineInterface, u: { rateLimits: PulseLimit[]; context: { tokens?: number; window: number; percent?: number } }) {
  const now = Date.now()
  const five = u.rateLimits.find(l => l.kind === 'five_hour')?.percentUsed
  const week = u.rateLimits.find(l => l.kind === 'seven_day')?.percentUsed
  await update($, usage, prev => ({
    limits: u.rateLimits.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt })),
    ctxTokens: u.context.tokens,
    ctxWindow: u.context.window,
    ctxPercent: u.context.percent,
    delta: baseline
      ? {
          five: five !== undefined && baseline.five !== undefined ? Math.max(0, five - baseline.five) : undefined,
          week: week !== undefined && baseline.week !== undefined ? Math.max(0, week - baseline.week) : undefined,
        }
      : prev?.delta,
  }))
  if (five === undefined && week === undefined) return
  const next = await update($, samples, list => {
    const prior = list ?? []
    const last = prior[prior.length - 1]
    if (last && last.five === five && last.week === week && now - last.t < 10 * 60e3) return prior
    return [...prior.filter(s => now - s.t < 8 * 24 * 3600e3), { t: now, five, week }].slice(-400)
  })
  void next
  await $.store.set('samples', await read($, samples))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const ran = await next(e)
    await $.command.register({ name: 'pulse', description: 'Open the Pulse panel' })
    const storedPrefs = (await $.store.get('prefs')) as PulsePrefs | undefined
    if (storedPrefs && Array.isArray(storedPrefs.accent)) {
      await update($, prefs, () => ({
        ...DEFAULT_PREFS,
        ...storedPrefs,
        on: { ...DEFAULT_PREFS.on, ...storedPrefs.on },
        collapsed: { ...DEFAULT_PREFS.collapsed, ...storedPrefs.collapsed },
      }))
    }
    const storedSamples = (await $.store.get('samples')) as PulseSample[] | undefined
    if (Array.isArray(storedSamples) && (await read($, samples)).length === 0) {
      await update($, samples, () => storedSamples)
    }
    try {
      await takeUsage($, await $.session.usage())
    } catch {}
    await update($, turn, t => ({ ...(t ?? { durations: [] }), now: Date.now() }))

    ticker?.cancel()
    ticker = $.clock.every(1000, () => {
      void (async () => {
        const t = await read($, turn)
        const now = Date.now()
        if (t.startedAt === undefined && now - lastIdleTick < 30e3) return
        lastIdleTick = now
        await update($, turn, x => ({ ...x, now }))
      })()
    })
    void $.ui.open({ id: PANE, title: 'Pulse' })

    return ran
  })

  on('command.run', { command: 'pulse' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Pulse', focus: true })

    return { text: 'Pulse opened.' }
  })

  on('session.measure', async ($, e, next) => {
    try {
      await takeUsage($, e)
    } catch {}

    return next(e)
  })

  // Task timer: the main loop's turns only.
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) {
      const u = await read($, usage)
      baseline = {
        five: u.limits.find(l => l.kind === 'five_hour')?.percentUsed,
        week: u.limits.find(l => l.kind === 'seven_day')?.percentUsed,
      }
      const now = Date.now()
      await update($, turn, t => ({ ...t, startedAt: now, now }))
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId) {
      const now = Date.now()
      await update($, turn, t =>
        t.startedAt === undefined
          ? t
          : { startedAt: undefined, now, durations: [...t.durations, now - t.startedAt].slice(-10) },
      )
      await update($, live, () => null)
    }

    return ran
  })

  // Live code feed: read the edit tools' arguments as the model streams them.
  on('turn.step', async function* ($, e, next) {
    const bufs = new Map<number, { name: string; json: string }>()
    let lastPush = 0
    let writing = false
    const push = (b: { name: string; json: string }, force = false) => {
      const now = Date.now()
      if (writing || (!force && now - lastPush < 120)) return
      lastPush = now
      const path = partialField(b.json, 'file_path') ?? partialField(b.json, 'notebook_path')
      if (!path) return
      const removed =
        b.name === 'Edit' || b.name === 'MultiEdit' ? lines(partialField(b.json, 'old_string') ?? '').slice(-3) : []
      const added = lines(
        partialField(b.json, b.name === 'Write' ? 'content' : b.name === 'NotebookEdit' ? 'new_source' : 'new_string') ?? '',
      ).slice(-12)
      writing = true
      void update($, live, () => ({
        path,
        tool: b.name,
        tail: [
          ...removed.map(text => ({ kind: '-' as const, text })),
          ...added.map(text => ({ kind: '+' as const, text })),
        ],
      })).finally(() => {
        writing = false
      })
    }
    const stream = next(e)
    while (true) {
      const r = await stream.next()
      if (r.done) return r.value
      try {
        const c = r.value
        if (c.kind === 'tool') bufs.set(c.index, { name: c.name, json: '' })
        else if (c.kind === 'input') {
          const b = bufs.get(c.index)
          if (b && EDIT_TOOLS.has(b.name)) {
            b.json += c.json
            push(b)
          }
        }
      } catch {}
      yield r.value
    }
  })

  // Activity timeline, and the file tally once an edit lands.
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const inp = e as unknown as Record<string, unknown>
    const id = e.tool_use_id
    const start = Date.now()
    await update($, events, list =>
      [...(list ?? []), { id, tool, label: labelOf(tool, inp), start, status: 'run' as const }].slice(-40),
    )
    const place = placeOf(tool, inp)
    if (place) {
      await update($, screens, list => {
        const prior = list ?? []
        const last = prior[prior.length - 1]
        const detail = place.detail ?? (last && last.where === place.where ? last.detail : undefined)
        return [...prior, { id, ...place, detail, at: start, status: 'run' as const }].slice(-24)
      })
    }
    const ran = await next(e)
    const ok = ran.deny === undefined && ran.isError !== true
    const ms = Date.now() - start
    if (place) {
      let shot: PulseShot | undefined
      let url: string | undefined
      try {
        const img = ok ? findImage(ran) : undefined
        if (img) shot = { ...img, ...imageSize(img.mime, img.data), at: Date.now(), tool }
        const txt = JSON.stringify((ran as { text?: unknown }).text ?? '')
        const m = /Executed on tabId[\s\S]*?\(\\?"(https?:[^"\\]+)\\?"\)/.exec(txt) ?? /\(\\?"(https?:[^"\\]+)\\?"\)/.exec(txt)
        if (m) url = m[1]
      } catch {}
      await update($, screens, list => {
        let withShots = 0
        return [...list]
          .reverse()
          .map(x => {
            const y = x.id === id ? { ...x, ms, status: ok ? ('ok' as const) : ('err' as const), shot: shot ?? x.shot, detail: url ? host(url) : x.detail } : x
            if (!y.shot) return y
            withShots++
            return withShots > 8 ? { ...y, shot: undefined } : y
          })
          .reverse()
      })
    }
    await update($, events, list =>
      list.map(x => (x.id === id ? { ...x, ms, status: ok ? ('ok' as const) : ('err' as const) } : x)),
    )
    if (ok && EDIT_TOOLS.has(tool)) {
      const d = editOf(tool, inp)
      if (d.path) {
        await update($, files, list => {
          const prev = (list ?? []).find(f => f.path === d.path)
          const merged: PulseFile = {
            path: d.path,
            added: (prev?.added ?? 0) + d.added,
            removed: (prev?.removed ?? 0) + d.removed,
            tail: d.tail.length ? d.tail : (prev?.tail ?? []),
            at: Date.now(),
          }
          return [merged, ...(list ?? []).filter(f => f.path !== d.path)].slice(0, 8)
        })
      }
      await update($, live, l => (l && l.path === d.path ? null : l))
    }

    return ran
  })

  // ─── drawing ──────────────────────────────────────────────────────────────

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e) as any
    const { Box, Text, Button, Code, Markdown, Input } = els
    const Svg = els.Svg as any
    const p = await read($, prefs)
    const A = p.accent
    const u = await read($, usage)
    const t = await read($, turn)
    const now = Math.max(t.now, Date.now())

    const setPrefs = (fn: (x: PulsePrefs) => PulsePrefs) => {
      void (async () => {
        await update($, prefs, x => fn(x ?? DEFAULT_PREFS))
        await $.store.set('prefs', await read($, prefs))
      })()
    }

    const pic = (source: string, alt: string, w?: number, ht?: number, interactive?: boolean) =>
      Svg ? <Svg source={source} alt={alt} width={w} height={ht} isInteractive={interactive} /> : null

    const card = (key: PulseSection, right: any, body: () => any) => {
      const shut = p.collapsed[key]
      return (
        <Box
          key={`card-${key}`}
          flexDirection="column"
          borderStyle="round"
          borderColor={C.border}
          backgroundColor={C.card}
          paddingX={1}
          gap={shut ? 0 : 'xs'}
        >
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Button
              key={`fold-${key}`}
              plain
              label={`${shut ? 'Expand' : 'Collapse'} ${TITLES[key]}`}
              onPress={() => setPrefs(x => ({ ...x, collapsed: { ...x.collapsed, [key]: !x.collapsed[key] } }))}
            >
              <Text size="caption" weight="semibold" color={C.dim}>
                {shut ? '▸' : '▾'} {spaced(TITLES[key])}
              </Text>
            </Button>
            {right}
          </Box>
          {shut ? null : body()}
        </Box>
      )
    }

    const sections: any[] = []

    // 0. live view
    if (p.on.screen) {
      const hist = await read($, screens)
      const picked = await read($, pick)
      const cols = Math.max(10, Math.min(255, ((e.props as any)?.bodyColumns ?? 40) - 6))
      const whereIcon = (w: string) => (/Browser|Chrome|Web/.test(w) ? '◎' : /Desktop/.test(w) ? '▣' : /Terminal/.test(w) ? '❯' : '•')
      const shotView = (sc: PulseScreen, sh: PulseShot) => {
        const ratio = sh.width && sh.height ? sh.height / sh.width : 0.62
        const rows = Math.max(4, Math.min(60, Math.round(cols * ratio * 0.5)))
        const alt = `Screen from ${sc.where}${sc.detail ? `, ${sc.detail}` : ''}`
        if (sh.mime === 'image/png' && sh.data.length < 2.6e6 && els.Image) {
          return <els.Image key={`shot-${sc.id}`} source={{ png: sh.data }} columns={cols} rows={rows} alt={alt} />
        }
        const w = sh.width ?? 1280
        const ih = sh.height ?? Math.round(w * ratio)
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${ih}" width="100%"><image href="data:${sh.mime};base64,${sh.data}" width="${w}" height="${ih}"/></svg>`
        if (svg.length <= 131072 && Svg) return <Svg source={svg} alt={alt} />
        return (
          <Text size="caption" color={C.faint}>
            Screen captured ({Math.round((sh.data.length * 3) / 4 / 1024)} KB {sh.mime.replace('image/', '')}) is too large to draw here.
          </Text>
        )
      }
      const latest = hist[hist.length - 1]
      const sel = (picked ? hist.find(x => x.id === picked) : undefined) ?? latest
      const selAt = sel ? hist.indexOf(sel) : -1
      // The picture for the chosen step: its own, else the last one taken before it.
      const seen = sel ? hist.slice(0, selAt + 1).reverse().find(x => x.shot) : undefined
      const isLive = !picked || picked === latest?.id
      sections.push(
        card(
          'screen',
          latest && latest.status === 'run' ? (
            <Text size="caption" color={A[0]}>● live</Text>
          ) : latest ? (
            <Text size="caption" color={C.faint}>{fmtDur(now - latest.at)} ago</Text>
          ) : null,
          () =>
            !sel ? (
              <Text size="footnote" color={C.dim}>
                When I use the browser, your desktop or a terminal, what I see and where shows up here.
              </Text>
            ) : (
              <Box flexDirection="column" gap="xs">
                <Box flexDirection="row" justifyContent="space-between">
                  <Box flexDirection="row" gap="xs" flexShrink={1}>
                    <Text size="footnote" weight="semibold" color={C.text}>{whereIcon(sel.where)} {sel.where}</Text>
                    {sel.detail ? <Text size="footnote" mono color={A[0]} wrap="truncate-end">{sel.detail}</Text> : null}
                  </Box>
                  {!isLive ? (
                    <Button key="to-live" plain label="Back to live" onPress={() => void update($, pick, () => null)}>
                      <Text size="caption" color={A[1]}>↻ live</Text>
                    </Button>
                  ) : null}
                </Box>
                <Text size="caption" color={C.dim} wrap="truncate-end">↳ {sel.action}</Text>
                {seen?.shot ? shotView(seen, seen.shot) : null}
                {seen?.shot ? (
                  <Text size="caption" color={C.faint}>
                    {seen.id === sel.id ? "what I saw" : "last screen before this step"} · {fmtDur(now - seen.shot.at)} ago
                  </Text>
                ) : null}
                {hist.length > 1 ? (
                  <Box flexDirection="column" marginTop="xs">
                    <Text size="caption" weight="semibold" color={C.faint}>{spaced('History')}</Text>
                    {hist
                      .slice(-10)
                      .reverse()
                      .map((x, i, arr) => {
                        const isSel = x.id === sel.id
                        const col = x.status === 'run' ? A[0] : x.status === 'err' ? C.red : isSel ? C.text : C.dim
                        return (
                          <Button key={`h-${x.id}`} plain label={`Show ${x.where} ${x.action}`} onPress={() => void update($, pick, () => (x.id === latest?.id ? null : x.id))}>
                            <Box flexDirection="row" gap="xs">
                              <Box flexDirection="column" alignItems="center" width={2}>
                                <Text mono color={isSel ? A[1] : col}>{x.status === 'err' ? '✕' : whereIcon(x.where)}</Text>
                                {i < arr.length - 1 ? <Text mono color={C.faint}>│</Text> : null}
                              </Box>
                              <Box flexDirection="row" justifyContent="space-between" flexGrow={1}>
                                <Text size="footnote" color={col} wrap="truncate-end">
                                  {x.where}{x.detail ? ` · ${x.detail}` : ''} — {x.action}{x.shot ? '  ▣' : ''}
                                </Text>
                                <Text size="caption" mono tabular color={C.faint}>
                                  {x.status === 'run' ? 'now' : `${fmtDur(now - x.at)}`}
                                </Text>
                              </Box>
                            </Box>
                          </Button>
                        )
                      })}
                  </Box>
                ) : null}
              </Box>
            ),
        ),
      )
    }

    // 1. usage
    if (p.on.usage) {
      const list = await read($, samples)
      const fiveL = u.limits.find(l => l.kind === 'five_hour')
      const weekL = u.limits.find(l => l.kind === 'seven_day')
      const rows = [fiveL, weekL, ...u.limits.filter(l => l.kind !== 'five_hour' && l.kind !== 'seven_day')].filter(
        (l): l is PulseLimit => !!l,
      )
      const worst = rows.map(l => pace(l, now).level).reduce((a, b) => (a === 'red' || b === 'red' ? 'red' : a === 'amber' || b === 'amber' ? 'amber' : 'ok'), 'ok' as string)
      const d = u.delta
      const deltaTxt =
        d && (d.five !== undefined || d.week !== undefined)
          ? `last prompt +${(d.five ?? 0).toFixed(1)}% · +${(d.week ?? 0).toFixed(1)}% wk`
          : undefined
      sections.push(
        card(
          'usage',
          worst !== 'ok' ? (
            <Text size="caption" color={worst === 'red' ? C.red : C.amber}>
              {worst === 'red' ? '● over pace' : '● near pace'}
            </Text>
          ) : null,
          () =>
            rows.length === 0 ? (
              <Text size="footnote" color={C.dim}>
                No plan reading yet. Figures arrive with the first reply on a subscription plan.
              </Text>
            ) : (
              <Box flexDirection="column" gap="xs">
                {pic(usageChart(list, A, now, changed('chart', `${list.length}:${A.join()}`)), `Plan usage over time: 5-hour ${fiveL?.percentUsed ?? '—'}%, weekly ${weekL?.percentUsed ?? '—'}%`, undefined, 92, true)}
                <Box flexDirection="row" gap="sm">
                  <Text size="caption" color={A[0]}>━ 5-hour</Text>
                  <Text size="caption" color={A[1]}>┅ weekly</Text>
                  <Text size="caption" color={C.faint}>
                    {list.length > 1 ? `${list.length} readings` : 'collecting readings'}
                  </Text>
                </Box>
                {rows.map(l => {
                  const pc = pace(l, now)
                  const name = l.kind === 'five_hour' ? '5-hour' : l.kind === 'seven_day' ? 'Weekly' : l.kind.replace(/_/g, ' ')
                  const col = pc.level === 'red' ? C.red : pc.level === 'amber' ? C.amber : C.text
                  return (
                    <Box key={`lim-${l.kind}`} flexDirection="column">
                      <Box flexDirection="row" justifyContent="space-between">
                        <Text size="footnote" color={C.dim}>{name}</Text>
                        <Text size="footnote" mono tabular color={col}>
                          {l.percentUsed.toFixed(l.percentUsed % 1 ? 1 : 0)}%
                          <Text color={C.faint}>{pc.left !== undefined ? `  resets ${fmtDur(pc.left)}` : ''}</Text>
                        </Text>
                      </Box>
                      {pic(bar(l.percentUsed, A, pc.level, changed(`bar-${l.kind}`, `${l.percentUsed}:${pc.level}`)), `${name} ${l.percentUsed}% used`, undefined, 4)}
                      {pc.level !== 'ok' && pc.hitIn !== undefined ? (
                        <Text size="caption" color={col}>
                          On pace for {Math.round(pc.projected ?? 0)}% · limit in ~{fmtDur(pc.hitIn)}
                        </Text>
                      ) : null}
                    </Box>
                  )
                })}
                {deltaTxt ? (
                  <Text size="caption" mono color={C.dim}>
                    Δ {deltaTxt}
                  </Text>
                ) : null}
              </Box>
            ),
        ),
      )
    }

    // 2. live code
    if (p.on.code) {
      const fl = await read($, files)
      const lv = await read($, live)
      const tot = fl.reduce((a, f) => [a[0] + f.added, a[1] + f.removed], [0, 0])
      const link = (path: string) => {
        const fwd = path.replace(/\\/g, '/')
        return <Markdown key={`md-${path}`} text={`[${base(path).replace(/[[\]]/g, '')}](<${fwd}>)`} />
      }
      const codeOf = (path: string, tail: PulseLine[], keyp: string) => {
        const plus = tail.filter(x => x.kind === '+').map(x => x.text)
        const minus = tail.filter(x => x.kind === '-').map(x => x.text)
        return (
          <Box key={keyp} flexDirection="column">
            {minus.map((m, i) => (
              <Text key={`${keyp}-m${i}`} mono size="caption" color={C.del} wrap="truncate-end">
                − {m}
              </Text>
            ))}
            {plus.length ? <Code source={plus.join('\n')} path={path} wrap="truncate-end" /> : null}
          </Box>
        )
      }
      sections.push(
        card(
          'code',
          fl.length ? (
            <Text size="caption" mono>
              <Text color={C.add}>+{tot[0]}</Text> <Text color={C.del}>−{tot[1]}</Text>
            </Text>
          ) : null,
          () =>
            !lv && fl.length === 0 ? (
              <Text size="footnote" color={C.dim}>
                Nothing edited yet. Lines appear here as they are written.
              </Text>
            ) : (
              <Box flexDirection="column" gap="xs">
                {lv ? (
                  <Box flexDirection="column">
                    <Box flexDirection="row" justifyContent="space-between">
                      {link(lv.path)}
                      <Text size="caption" color={A[0]}>● writing</Text>
                    </Box>
                    {codeOf(lv.path, lv.tail, 'live')}
                  </Box>
                ) : null}
                {fl.map((f, i) => (
                  <Box key={`f-${f.path}`} flexDirection="column">
                    <Box flexDirection="row" justifyContent="space-between">
                      {link(f.path)}
                      <Text size="caption" mono>
                        <Text color={C.add}>+{f.added}</Text> <Text color={C.del}>−{f.removed}</Text>
                      </Text>
                    </Box>
                    {i === 0 && !lv && f.tail.length ? codeOf(f.path, f.tail, `tail-${i}`) : null}
                  </Box>
                ))}
              </Box>
            ),
        ),
      )
    }

    // 3. activity
    if (p.on.activity) {
      const ev = await read($, events)
      const failed = ev.filter(x => x.status === 'err').length
      sections.push(
        card(
          'activity',
          ev.length ? (
            <Text size="caption" mono color={C.faint}>
              {ev.length}
              {failed ? <Text color={C.red}> · {failed} failed</Text> : null}
            </Text>
          ) : null,
          () =>
            ev.length === 0 ? (
              <Text size="footnote" color={C.dim}>
                Tool calls appear here as they run.
              </Text>
            ) : (
              <Box flexDirection="column">
                {ev
                  .slice(-12)
                  .reverse()
                  .map((x, i, arr) => {
                    const cat = category(x.tool)
                    const col = x.status === 'run' ? A[0] : x.status === 'err' ? C.red : C.dim
                    return (
                      <Box key={`ev-${x.id}`} flexDirection="row" gap="xs">
                        <Box flexDirection="column" alignItems="center" width={2}>
                          <Text mono color={col}>{x.status === 'err' ? '✕' : cat.icon}</Text>
                          {i < arr.length - 1 ? <Text mono color={C.faint}>│</Text> : null}
                        </Box>
                        <Box flexDirection="row" justifyContent="space-between" flexGrow={1}>
                          <Text size="footnote" color={x.status === 'run' ? C.text : C.dim} wrap="truncate-end">
                            {x.label}
                          </Text>
                          <Text size="caption" mono tabular color={col}>
                            {x.status === 'run' ? 'running' : fmtDur(x.ms ?? 0)}
                          </Text>
                        </Box>
                      </Box>
                    )
                  })}
              </Box>
            ),
        ),
      )
    }

    // 4. context
    if (p.on.context) {
      const pct = u.ctxPercent
      sections.push(
        card('context', null, () => (
          <Box flexDirection="row" gap="sm" alignItems="center">
            {pct !== undefined ? pic(ring(pct, A, changed('ring', String(pct))), `Context ${pct}% full`, 40, 40) : null}
            <Box flexDirection="column">
              <Text mono tabular color={pct !== undefined && pct >= 90 ? C.red : pct !== undefined && pct >= 75 ? C.amber : C.text}>
                {pct !== undefined ? `${pct}%` : '—'}
              </Text>
              <Text size="caption" mono color={C.dim}>
                {fmtTokens(u.ctxTokens)} / {fmtTokens(u.ctxWindow)} tokens
              </Text>
            </Box>
          </Box>
        )),
      )
    }

    // 5. timer
    if (p.on.timer) {
      const running = t.startedAt !== undefined
      const elapsed = running ? now - (t.startedAt as number) : t.durations[t.durations.length - 1]
      sections.push(
        card(
          'timer',
          running ? <Text size="caption" color={A[0]}>● running</Text> : null,
          () => (
            <Box flexDirection="row" justifyContent="space-between" alignItems="center">
              <Box flexDirection="column">
                <Text mono tabular size="heading" color={running ? C.text : C.dim}>
                  {elapsed !== undefined ? fmtDur(elapsed) : '—'}
                </Text>
                <Text size="caption" color={C.faint}>
                  {running ? 'this prompt' : elapsed !== undefined ? 'last prompt' : 'no prompt timed yet'}
                </Text>
              </Box>
              {t.durations.length ? pic(sparkline(t.durations, A), `Last ${t.durations.length} prompt durations`, 120, 26, true) : null}
            </Box>
          ),
        ),
      )
    }

    // settings
    const settings = p.showSettings ? (
      <Box key="settings" flexDirection="column" borderStyle="round" borderColor={A[1]} backgroundColor={C.card} paddingX={1} gap="xs">
        <Text size="caption" weight="semibold" color={C.dim}>{spaced('Sections')}</Text>
        <Box flexDirection="row" flexWrap="wrap" gap="xs">
          {SECTIONS.map(s => (
            <Button key={`on-${s}`} plain onPress={() => setPrefs(x => ({ ...x, on: { ...x.on, [s]: !x.on[s] } }))}>
              <Text size="footnote" color={p.on[s] ? A[0] : C.faint}>
                {p.on[s] ? '◉' : '○'} {TITLES[s]}
              </Text>
            </Button>
          ))}
        </Box>
        <Text size="caption" weight="semibold" color={C.dim}>{spaced('Accent')}</Text>
        <Box flexDirection="row" flexWrap="wrap" gap="xs">
          {PRESETS.map(pr => (
            <Button key={`pr-${pr.name}`} plain onPress={() => setPrefs(x => ({ ...x, accent: pr.accent }))}>
              <Text size="footnote">
                <Text color={pr.accent[0]}>●</Text>
                <Text color={pr.accent[1]}>●</Text>
                <Text color={pr.accent[2]}>●</Text> <Text color={pr.accent.join() === A.join() ? C.text : C.dim}>{pr.name}</Text>
              </Text>
            </Button>
          ))}
        </Box>
        <Input
          key="accent-hex"
          label="Custom accent (three hex colours)"
          placeholder="#2EE6C5, #8B5CF6, #F07167"
          value={A.join(', ')}
          submitLabel="Apply"
          onSubmit={(v: string) => {
            const parts = v.split(/[\s,]+/).filter(Boolean).map(s => (s.startsWith('#') ? s : `#${s}`))
            if (parts.length === 3 && parts.every(isHex)) setPrefs(x => ({ ...x, accent: parts as [string, string, string] }))
            else $.ui.toast('Pulse: give three hex colours, like #2EE6C5, #8B5CF6, #F07167')
          }}
        />
      </Box>
    ) : null

    return (
      <Box flexDirection="column" backgroundColor={C.root} padding={1} gap="sm">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text weight="semibold" color={C.text}>
            <Text color={A[0]}>◆</Text> Pulse
          </Text>
          <Button key="gear" plain label="Pulse settings" onPress={() => setPrefs(x => ({ ...x, showSettings: !x.showSettings }))}>
            <Text size="footnote" color={p.showSettings ? A[1] : C.dim}>
              {p.showSettings ? 'Done' : '⚙ Tweak'}
            </Text>
          </Button>
        </Box>
        {settings}
        <Box flexDirection="column" gap="sm" overflowY="scroll">
          {sections.length ? sections : <Text size="footnote" color={C.dim}>All sections are off. Turn some on under Tweak.</Text>}
        </Box>
      </Box>
    )
  })
}
