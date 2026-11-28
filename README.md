# PriceGlance

A glanceable crypto price + alert plugin for the **Even Realities G2** smart glasses,
built for **Track 03 · Exchanges & Stocks** of the *Heads Up: Even Realities G2*
hackathon on DoraHacks.

## The problem

Checking a price means pulling out a phone, unlocking it, opening an exchange app and
waiting for it to load — dozens of times a day for anyone who follows a market, and
impossible with your hands full. Exchange apps are also built to keep you scrolling:
charts, feeds, leverage banners. None of that fits on a pair of glasses, and none of it
is what you actually wanted. You wanted one number.

## Who it is for

Retail crypto holders and casual traders who check a handful of pairs (BTC, ETH, BNB,
SOL) through the day and want a simple "tell me when it moves ±5%" without living
inside an exchange app.

## What it does

**Read**

- One pair at a time on the 576×288 green monochrome display: symbol, live price and
  24h change with a ▲/▼ arrow. Nothing else competes for the screen.
- A tap cycles through BTC → ETH → BNB → SOL.
- Prices refresh every 15 seconds, only while the plugin is open. Nothing runs in the
  background.

**Write** (the part that makes it an app, not a widget)

- From any pair, keep tapping to reach its **Set Alert** screen.
- Pick **+5% up** or **−5% down** — choices flash one at a time and a tap selects the
  flashing one, so the whole flow needs a single input (the tap).
- A **Yes/No confirm screen** shows the exact target price before anything is saved.
- Alerts persist in `localStorage`, so they survive closing and reopening the plugin.
- On every refresh, all alerts are checked against live prices. When one crosses its
  target, the display switches to a full-screen **ALERT** screen with the pair, the
  actual move and the price. Alerts are one-shot — firing clears them, so they never
  nag twice. A tap dismisses the alert screen.
- You can also clear an alert manually from the same Set Alert screen.

## How it works

```
Binance public API  ──fetch every 15s──▶  PriceGlance (WebView on the phone)
                                              │  renders one text container
                                              ▼
                                        Even G2 display (576×288)
                                              ▲
                       tap / double-tap ──────┘  via the Even Hub SDK bridge
```

- **Stack:** TypeScript + Vite, `@evenrealities/even_hub_sdk`, one full-screen text
  container, one state machine. No framework, no backend, no build-time secrets.
- **Data:** Binance public REST API, `GET /api/v3/ticker/24hr?symbol=BTCUSDT`
  (tries `api.binance.com` first, falls back to the public data mirror
  `data-api.binance.vision`). Read-only market data.
- **Input model:** only `CLICK_EVENT` and `DOUBLE_CLICK_EVENT` are used — the two
  events every G2 input path (temple touchpad, R1 ring, simulator) delivers.
  Double-tap exits from any screen, checked before clicks, as the OS expects.
- **Browser demo mode:** if the Even bridge is not present (plain browser), the same
  state machine runs against a 576×288 mirror of the display in the page, driven by
  mouse clicks and the keyboard (Space / Enter / → = tap, Esc = back). The full flow —
  including setting and confirming an alert — is demoable with no hardware.

## Safety

- **No API keys, no account, no funds.** PriceGlance only *reads* public market data.
  It cannot trade, withdraw or touch a wallet, and it never asks for credentials.
- **Not financial advice.** Prices are shown as-is from the exchange; the app footer
  and this README say so plainly.
- Alerts are stored only on the user's own device (localStorage).

## Setup

```bash
# from the official template
npx degit even-realities/evenhub-templates/minimal priceglance
cd priceglance
npm install

# add PriceGlance: replace src/main.ts, index.html and app.json with this
# project's versions, and put icon.png in public/

npm run dev          # companion page + display mirror on http://localhost:5173
npm run simulate     # open the Even Hub simulator against the dev server
npm run build        # type-check + production build into dist/
npm run pack         # build + package dist/ into an .ehpk with app.json
```

`app.json` declares a single permission — `network` — whitelisted to the two Binance
hosts above. The icon (`public/icon.png`) is a 24×24 greyscale chart-arrow glyph drawn
for this project.

## What pre-existed vs. what is new

- **Pre-existing:** the official `evenhub-templates/minimal` scaffold (Vite +
  TypeScript + SDK wiring) and the `@evenrealities/even_hub_sdk` itself.
- **New for this hackathon (100% original):** the entire PriceGlance application —
  state machine, screens, alert logic and persistence, Binance data layer, the
  browser demo mode and display mirror, the companion page, the icon, and all copy.

## License

MIT.
