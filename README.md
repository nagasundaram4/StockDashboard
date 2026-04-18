# Stock Signal Dashboard

JSON-first stock market dashboard for a watchlist and investment tracker. The project uses local JSON files for CRUD and a server-side market adapter for quote resolution, indicator analytics, and signal generation.

## What is included

- Dynamic watchlist and investment tracking stored in `data/watchlist.json` and `data/investments.json`
- CRUD APIs for add, update, and remove actions
- Technical indicator engine:
  - EMA 9 / 21 / 50 / 200
  - RSI 14
  - MACD / signal / histogram
  - Bollinger Bands
  - ADX 14
- Signal intelligence:
  - Buy / Sell / Hold
  - Early bullish and bearish signals
  - Human-readable reason text
- Visual dashboard with:
  - KPI strip
  - Watchlist analytics table
  - Investment performance table
  - Price trend chart
  - Signal distribution and allocation charts

## Run

1. Open a terminal in `C:\Naga\Personal Work\Stock`
2. Run `node server.js`
3. Open `http://localhost:3000`

## Google Finance note

Google does not provide a modern public finance API for apps. The supported Google path is the `GOOGLEFINANCE` function in Google Sheets, so this project ships with a configurable bridge model:

- `mode: "demo"` uses deterministic sample data so the dashboard works immediately
- `mode: "google-sheet-bridge"` expects a custom URL in `config/provider.json`

The bridge URL should return JSON for a symbol in this shape:

```json
{
  "symbol": "NSE:RELIANCE",
  "name": "Reliance Industries",
  "price": 2988.4,
  "changePercent": 1.24,
  "volume": 5432100,
  "marketCap": 20230000000000,
  "high52": 3215,
  "low52": 2220,
  "series": [
    { "date": "2026-01-01", "open": 2902, "high": 2926, "low": 2888, "close": 2911, "volume": 3980000 }
  ]
}
```

For the top market monitor strip, the app also sends a stable `monitor` key when it is available:

```text
?symbol=MCX:GOLD&monitor=gold
```

That lets your bridge return the right row even when your Google Sheet uses custom `GOOGLEFINANCE` symbols for NIFTY, Gold, Silver, or INR.

## Suggested live bridge

If you want live Google Finance-backed data:

1. Build a Google Sheet that uses `GOOGLEFINANCE`
2. Expose the result through Apps Script or a published web endpoint
3. Put that endpoint into `config/provider.json`

This keeps your portfolio storage in JSON while letting live market data come from a Google-supported source.

## Monitor symbol overrides

Top monitor instruments often need custom symbols depending on what `GOOGLEFINANCE` supports in your sheet. You can override those in `config/provider.json`:

```json
"monitorSymbols": {
  "nifty50": "INDEXNSE:NIFTY_50",
  "gold": "MCX:GOLD",
  "silver": "MCX:SILVER",
  "inr": "CURRENCY:USDINR"
}
```

If your sheet uses different formulas, update these values instead of editing the app code.
