/**
 * PriceGlance — a glanceable crypto price + alert plugin for the Even G2.
 *
 * Track 03 · Exchanges & Stocks — "Heads Up: Even Realities G2" (DoraHacks).
 *
 * READ:  one pair at a time on the 576x288 green monochrome display —
 *        symbol, live price, 24h change with an up/down arrow.
 *        A tap cycles BTC -> ETH -> BNB -> SOL.
 * WRITE: the wearer can set a one-tap price alert (+5% / -5% from the
 *        current price) with a Yes/No confirm screen. Alerts persist in
 *        localStorage. When a live price crosses its target, the display
 *        switches to a full-screen alert. Alerts are one-shot: firing
 *        clears them, so they never nag twice.
 *
 * Data comes only from the Binance PUBLIC API (read-only market data,
 * no API keys, no account, no funds). Prices refresh every 15 seconds,
 * only while the plugin is open — nothing runs in the background.
 *
 * Interaction uses a single input — the tap — because that is what the
 * glasses reliably deliver. On screens with choices, the highlight
 * rotates on a timer and a tap picks the flashing option. Double-tap
 * exits, as the OS expects. When the Even bridge is absent (plain
 * browser), the same state machine is driven by mouse clicks and the
 * keyboard, and the current screen is mirrored into the page at exactly
 * 576x288, so the whole flow is demoable without hardware.
 */

import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'

type EvenBridge = Awaited<ReturnType<typeof waitForEvenAppBridge>>

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PAIRS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'] as const
type Pair = (typeof PAIRS)[number]

const API_BASES = ['https://api.binance.com', 'https://data-api.binance.vision']
const POLL_MS = 15_000
const ROTATE_MS = 1_800
const ALERT_PCT = 5
const STORAGE_KEY = 'priceglance.alerts.v1'
const CONTAINER_ID = 1
const CONTAINER_NAME = 'main'

// ---------------------------------------------------------------------------
// Types and state
// ---------------------------------------------------------------------------

interface Ticker {
  price: number
  changePct: number
}

interface Alert {
  direction: 'up' | 'down'
  /** Price when the alert was set. */
  basePrice: number
  /** Price that triggers the alert. */
  targetPrice: number
  createdAt: number
}

type Screen =
  | { kind: 'price'; pairIndex: number }
  | { kind: 'alert'; pairIndex: number }
  | { kind: 'confirm'; pairIndex: number; direction: 'up' | 'down'; targetPrice: number }
  | { kind: 'hit'; pair: Pair; alert: Alert; hitPrice: number }

const tickers = new Map<Pair, Ticker>()
const alerts = new Map<Pair, Alert>()
let apiBaseIndex = 0
let fetchFailed = false

let screen: Screen = { kind: 'price', pairIndex: 0 }
/** Index of the currently flashing option on choice screens. */
let highlight = 0
let rotateTimer: number | undefined
let pollTimer: number | undefined

// ---------------------------------------------------------------------------
// Alert persistence (localStorage, with an in-memory fallback)
// ---------------------------------------------------------------------------

function loadAlerts(): void {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, Alert>
    for (const pair of PAIRS) {
      const a = parsed[pair]
      if (a && (a.direction === 'up' || a.direction === 'down')) alerts.set(pair, a)
    }
  } catch {
    /* storage unavailable — alerts live in memory for this session */
  }
}

function saveAlerts(): void {
  try {
    const obj: Record<string, Alert> = {}
    for (const [pair, a] of alerts) obj[pair] = a
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj))
  } catch {
    /* ignore — in-memory copy is already updated */
  }
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function fmtPrice(n: number): string {
  return (
    '$' +
    n.toLocaleString('en-US', {
      minimumFractionDigits: n >= 1000 ? 0 : 2,
      maximumFractionDigits: n >= 1000 ? 0 : 2,
    })
  )
}

function fmtPct(pct: number): string {
  const arrow = pct >= 0 ? '▲' : '▼'
  const sign = pct >= 0 ? '+' : ''
  return `${arrow} ${sign}${pct.toFixed(1)}%`
}

function shortPair(pair: Pair): string {
  return pair.replace('USDT', '')
}

// ---------------------------------------------------------------------------
// Market data — Binance public API only
// ---------------------------------------------------------------------------

async function fetchTicker(pair: Pair): Promise<Ticker> {
  let lastError: unknown
  for (let attempt = 0; attempt < API_BASES.length; attempt++) {
    const base = API_BASES[(apiBaseIndex + attempt) % API_BASES.length]
    try {
      const res = await fetch(`${base}/api/v3/ticker/24hr?symbol=${pair}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as { lastPrice: string; priceChangePercent: string }
      apiBaseIndex = (apiBaseIndex + attempt) % API_BASES.length
      return { price: Number(data.lastPrice), changePct: Number(data.priceChangePercent) }
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}

async function refreshPrices(): Promise<void> {
  const results = await Promise.allSettled(PAIRS.map((p) => fetchTicker(p)))
  let anyOk = false
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      tickers.set(PAIRS[i], r.value)
      anyOk = true
    }
  })
  fetchFailed = !anyOk
  if (anyOk) checkAlerts()
  render()
}

function checkAlerts(): void {
  if (screen.kind === 'hit') return
  for (const [pair, alert] of alerts) {
    const t = tickers.get(pair)
    if (!t) continue
    const hit =
      (alert.direction === 'up' && t.price >= alert.targetPrice) ||
      (alert.direction === 'down' && t.price <= alert.targetPrice)
    if (hit) {
      alerts.delete(pair) // one-shot: firing clears the alert
      saveAlerts()
      screen = { kind: 'hit', pair, alert, hitPrice: t.price }
      setRotating(false)
      return
    }
  }
}

// ---------------------------------------------------------------------------
// Screen text — one thing per screen, very few words, big and plain
// ---------------------------------------------------------------------------

function priceScreenText(pairIndex: number): string {
  const pair = PAIRS[pairIndex]
  const t = tickers.get(pair)
  const lines: string[] = [`${shortPair(pair)} / USDT`, '']
  if (t) {
    lines.push(fmtPrice(t.price), `24h  ${fmtPct(t.changePct)}`)
  } else if (fetchFailed) {
    lines.push('No connection', 'Retrying…')
  } else {
    lines.push('Loading…')
  }
  const alert = alerts.get(pair)
  if (alert) {
    lines.push('', `Alert ${alert.direction === 'up' ? '+' : '-'}${ALERT_PCT}% @ ${fmtPrice(alert.targetPrice)}`)
  }
  lines.push('', 'Tap: next · Set alert: keep tapping')
  return lines.join('\n')
}

function choiceLines(title: string[], options: string[]): string {
  const rendered = options.map((opt, i) => (i === highlight ? `> ${opt} <` : `  ${opt}`))
  return [...title, '', ...rendered, '', 'Tap picks the flashing one'].join('\n')
}

function alertScreenText(pairIndex: number): string {
  const pair = PAIRS[pairIndex]
  const existing = alerts.get(pair)
  const status = existing
    ? `Now: ${existing.direction === 'up' ? '+' : '-'}${ALERT_PCT}% @ ${fmtPrice(existing.targetPrice)}`
    : 'Now: no alert set'
  return choiceLines([`SET ALERT · ${shortPair(pair)}`, status], alertOptions())
}

function alertOptions(): string[] {
  return [`+${ALERT_PCT}% up`, `-${ALERT_PCT}% down`, 'Clear alert', 'Done']
}

function confirmScreenText(s: Extract<Screen, { kind: 'confirm' }>): string {
  const pair = PAIRS[s.pairIndex]
  const dirText = s.direction === 'up' ? `+${ALERT_PCT}%` : `-${ALERT_PCT}%`
  return choiceLines(
    [`${shortPair(pair)} alert at ${dirText}`, `Target ${fmtPrice(s.targetPrice)}`, 'Save this alert?'],
    ['YES', 'NO'],
  )
}

function hitScreenText(s: Extract<Screen, { kind: 'hit' }>): string {
  const movePct = ((s.hitPrice - s.alert.basePrice) / s.alert.basePrice) * 100
  return [
    '!! ALERT !!',
    '',
    `${shortPair(s.pair)} ${fmtPct(movePct)}`,
    fmtPrice(s.hitPrice),
    '',
    'Alert cleared.',
    'Tap to dismiss',
  ].join('\n')
}

function currentScreenText(): string {
  switch (screen.kind) {
    case 'price':
      return priceScreenText(screen.pairIndex)
    case 'alert':
      return alertScreenText(screen.pairIndex)
    case 'confirm':
      return confirmScreenText(screen)
    case 'hit':
      return hitScreenText(screen)
  }
}

// ---------------------------------------------------------------------------
// Rendering — glasses text container (when bridged) + DOM mirror (always)
// ---------------------------------------------------------------------------

let bridge: EvenBridge | null = null
const screenEl = document.getElementById('screen')
const modeEl = document.getElementById('mode')

function render(): void {
  const text = currentScreenText()
  if (screenEl) screenEl.textContent = text
  if (bridge) {
    bridge
      .textContainerUpgrade(
        new TextContainerUpgrade({
          containerID: CONTAINER_ID,
          containerName: CONTAINER_NAME,
          content: text,
        }),
      )
      .catch(() => {
        /* a dropped frame is fine — the next render or poll repairs it */
      })
  }
}

/** Start/stop the flashing-highlight rotation for choice screens. */
function setRotating(on: boolean): void {
  if (rotateTimer !== undefined) {
    window.clearInterval(rotateTimer)
    rotateTimer = undefined
  }
  if (on) {
    rotateTimer = window.setInterval(() => {
      const count = screen.kind === 'alert' ? alertOptions().length : screen.kind === 'confirm' ? 2 : 0
      if (count > 0) {
        highlight = (highlight + 1) % count
        render()
      }
    }, ROTATE_MS)
  }
}

function goTo(next: Screen): void {
  screen = next
  highlight = 0
  setRotating(next.kind === 'alert' || next.kind === 'confirm')
  render()
}

// ---------------------------------------------------------------------------
// Input — one state machine for glasses taps, mouse clicks and keys
// ---------------------------------------------------------------------------

function onTap(): void {
  switch (screen.kind) {
    case 'price': {
      // Cycle: price of pair i -> alert screen of pair i -> price of pair i+1.
      goTo({ kind: 'alert', pairIndex: screen.pairIndex })
      return
    }
    case 'alert': {
      const pairIndex = screen.pairIndex
      const pair = PAIRS[pairIndex]
      const choice = alertOptions()[highlight]
      if (choice === 'Done') {
        goTo({ kind: 'price', pairIndex: (pairIndex + 1) % PAIRS.length })
      } else if (choice === 'Clear alert') {
        alerts.delete(pair)
        saveAlerts()
        goTo({ kind: 'price', pairIndex })
      } else {
        const direction: 'up' | 'down' = choice.startsWith('+') ? 'up' : 'down'
        const t = tickers.get(pair)
        if (!t) {
          goTo({ kind: 'price', pairIndex }) // no price yet — cannot set a target
        } else {
          const targetPrice = t.price * (direction === 'up' ? 1 + ALERT_PCT / 100 : 1 - ALERT_PCT / 100)
          goTo({ kind: 'confirm', pairIndex, direction, targetPrice })
        }
      }
      return
    }
    case 'confirm': {
      const { pairIndex, direction, targetPrice } = screen
      const pair = PAIRS[pairIndex]
      if (highlight === 0) {
        const t = tickers.get(pair)
        alerts.set(pair, {
          direction,
          basePrice: t ? t.price : targetPrice,
          targetPrice,
          createdAt: Date.now(),
        })
        saveAlerts()
      }
      goTo({ kind: 'price', pairIndex })
      return
    }
    case 'hit': {
      goTo({ kind: 'price', pairIndex: 0 })
      return
    }
  }
}

function onDoubleTap(): void {
  if (bridge) {
    bridge.shutDownPageContainer(1)
  } else {
    // Browser demo: there is no OS to exit to, so reset to the first pair.
    goTo({ kind: 'price', pairIndex: 0 })
  }
}

// Reads the event type out of one envelope. CLICK_EVENT is 0, and protobuf
// omits zero-value fields on the wire, so a single tap arrives as an
// envelope whose `eventType` is `undefined` — the default must be resolved
// inside the envelope check, never with `??` outside it, or scrolls and
// lifecycle events would be mistaken for taps.
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

function subscribeToGlasses(b: EvenBridge): void {
  const unsubscribe = b.onEvenHubEvent((event) => {
    const sysType = eventTypeOf(event.sysEvent)
    const textType = eventTypeOf(event.textEvent)

    // Exit is a root-level check: it must fire whichever envelope the
    // double-tap arrives in, and it is checked before plain clicks.
    if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
      onDoubleTap()
      return
    }
    if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) {
      onTap()
      return
    }
    if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
      if (pollTimer !== undefined) window.clearInterval(pollTimer)
      setRotating(false)
      unsubscribe()
    }
  })
}

function subscribeToBrowserInput(): void {
  const stage = document.getElementById('stage')
  if (stage) {
    // Debounce so a double-click is not first read as two separate taps.
    let clickTimer: number | undefined
    stage.addEventListener('click', () => {
      if (clickTimer !== undefined) window.clearTimeout(clickTimer)
      clickTimer = window.setTimeout(() => {
        clickTimer = undefined
        onTap()
      }, 260)
    })
    stage.addEventListener('dblclick', () => {
      if (clickTimer !== undefined) {
        window.clearTimeout(clickTimer)
        clickTimer = undefined
      }
      onDoubleTap()
    })
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
      e.preventDefault()
      onTap()
    } else if (e.key === 'Escape') {
      onDoubleTap()
    }
  })
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  loadAlerts()
  render()

  // The bridge only exists inside the Even app. In a plain browser the
  // promise never settles, so race it against a short timeout and fall
  // back to the fully playable browser demo.
  bridge = await Promise.race([
    waitForEvenAppBridge().catch(() => null),
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
  ])

  if (bridge) {
    const container = new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 288,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 4,
      containerID: CONTAINER_ID,
      containerName: CONTAINER_NAME,
      content: currentScreenText(),
      isEventCapture: 1,
    })
    await bridge.createStartUpPageContainer(
      new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [container] }),
    )
    subscribeToGlasses(bridge)
    if (modeEl) modeEl.textContent = 'Connected to the glasses — this page mirrors the display.'
    console.log('[priceglance] ready (glasses)')
  } else {
    subscribeToBrowserInput()
    if (modeEl) modeEl.textContent = 'Browser demo mode — no glasses bridge detected. Everything below still works.'
    console.log('[priceglance] ready (browser demo)')
  }

  await refreshPrices()
  // Poll only while the plugin is open; nothing runs in the background.
  pollTimer = window.setInterval(() => {
    void refreshPrices()
  }, POLL_MS)
}

void main()
