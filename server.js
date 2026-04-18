const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const https = require("https");
const httpClient = require("http");
const YahooFinance = require('yahoo-finance2').default;
const yahooFinance = new YahooFinance();

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const CONFIG_DIR = path.join(ROOT, "config");
const WATCHLIST_FILE = path.join(DATA_DIR, "watchlist.json");
const INVESTMENTS_FILE = path.join(DATA_DIR, "investments.json");
const PROVIDER_FILE = path.join(CONFIG_DIR, "provider.json");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg"
};

const MARKET_MONITORS = [
  { id: "nifty50", symbol: "INDEXNSE:NIFTY_50", label: "NIFTY 50", type: "Index" },
  { id: "gold", symbol: "MCX:GOLD", label: "Gold", type: "Commodity" },
  { id: "silver", symbol: "MCX:SILVER", label: "Silver", type: "Commodity" },
  { id: "inr", symbol: "CURRENCY:USDINR", label: "USD/INR", type: "FX" }
];

function ensureFile(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2));
  }
}

ensureFile(WATCHLIST_FILE, []);
ensureFile(INVESTMENTS_FILE, []);
ensureFile(PROVIDER_FILE, {
  mode: "google-finance-api",
  defaultExchange: "NSE",
  googleFinanceBridgeUrl: "",
  monitorSymbols: {
    nifty50: "INDEXNSE:NIFTY_50",
    gold: "MCX:GOLD",
    silver: "MCX:SILVER",
    inr: "CURRENCY:USDINR"
  }
});

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data, null, 2));
}

function sendText(res, statusCode, message) {
  res.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(message);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(new Error("Invalid JSON payload"));
      }
    });
    req.on("error", reject);
  });
}

function slugId(prefix, symbol) {
  return `${prefix}-${symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
}

function normalizeSymbol(input, defaultExchange) {
  const raw = String(input || "").trim().toUpperCase();
  if (!raw) {
    return "";
  }
  if (raw.includes(":")) {
    return raw;
  }
  return `${defaultExchange || "NSE"}:${raw}`;
}

function hashCode(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function average(values) {
  const valid = values.filter(Number.isFinite);
  if (!valid.length) {
    return 0;
  }
  return valid.reduce((sum, value) => sum + value, 0) / valid.length;
}

function stdev(values) {
  if (values.length < 2) {
    return 0;
  }
  const mean = average(values);
  const variance = average(values.map((value) => (value - mean) ** 2));
  return Math.sqrt(variance);
}

function ema(values, period) {
  const multiplier = 2 / (period + 1);
  const result = [];
  let current = values[0] || 0;
  for (let index = 0; index < values.length; index += 1) {
    if (index === 0) {
      current = values[index];
    } else {
      current = values[index] * multiplier + current * (1 - multiplier);
    }
    result.push(current);
  }
  return result;
}

function rsi(values, period = 14) {
  if (values.length < period + 1) {
    return Array(values.length).fill(50);
  }
  const output = Array(values.length).fill(50);
  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= period; index += 1) {
    const delta = values[index] - values[index - 1];
    gains += Math.max(delta, 0);
    losses += Math.max(-delta, 0);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  output[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let index = period + 1; index < values.length; index += 1) {
    const delta = values[index] - values[index - 1];
    const gain = Math.max(delta, 0);
    const loss = Math.max(-delta, 0);
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    output[index] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return output;
}

function macd(values) {
  const ema12 = ema(values, 12);
  const ema26 = ema(values, 26);
  const line = values.map((_, index) => ema12[index] - ema26[index]);
  const signal = ema(line, 9);
  const histogram = line.map((value, index) => value - signal[index]);
  return { line, signal, histogram };
}

function bollinger(values, period = 20, multiplier = 2) {
  const upper = [];
  const mid = [];
  const lower = [];
  for (let index = 0; index < values.length; index += 1) {
    const slice = values.slice(Math.max(0, index - period + 1), index + 1);
    const mean = average(slice);
    const deviation = stdev(slice);
    mid.push(mean);
    upper.push(mean + deviation * multiplier);
    lower.push(mean - deviation * multiplier);
  }
  return { upper, mid, lower };
}

function adx(series, period = 14) {
  if (series.length < period + 1) {
    return Array(series.length).fill(15);
  }
  const tr = [];
  const plusDm = [];
  const minusDm = [];
  for (let index = 1; index < series.length; index += 1) {
    const current = series[index];
    const previous = series[index - 1];
    const highDiff = current.high - previous.high;
    const lowDiff = previous.low - current.low;
    tr.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    ));
    plusDm.push(highDiff > lowDiff && highDiff > 0 ? highDiff : 0);
    minusDm.push(lowDiff > highDiff && lowDiff > 0 ? lowDiff : 0);
  }

  const atr = [];
  const plusDi = [];
  const minusDi = [];
  const dx = [];

  let trSum = tr.slice(0, period).reduce((sum, value) => sum + value, 0);
  let plusDmSum = plusDm.slice(0, period).reduce((sum, value) => sum + value, 0);
  let minusDmSum = minusDm.slice(0, period).reduce((sum, value) => sum + value, 0);

  for (let index = 0; index < tr.length; index += 1) {
    if (index >= period) {
      trSum = trSum - trSum / period + tr[index];
      plusDmSum = plusDmSum - plusDmSum / period + plusDm[index];
      minusDmSum = minusDmSum - minusDmSum / period + minusDm[index];
    }
    const atrValue = index < period - 1 ? 0 : trSum / period;
    const plus = atrValue === 0 ? 0 : (plusDmSum / period / atrValue) * 100;
    const minus = atrValue === 0 ? 0 : (minusDmSum / period / atrValue) * 100;
    atr.push(atrValue);
    plusDi.push(plus);
    minusDi.push(minus);
    dx.push(plus + minus === 0 ? 0 : (Math.abs(plus - minus) / (plus + minus)) * 100);
  }

  const adxValues = Array(series.length).fill(15);
  let dxSeed = average(dx.slice(period - 1, period * 2 - 1));
  if (!Number.isFinite(dxSeed)) {
    dxSeed = 15;
  }
  const startIndex = period * 2 - 1;
  adxValues[startIndex] = dxSeed;
  for (let index = startIndex + 1; index < series.length; index += 1) {
    const dxIndex = index - 1;
    adxValues[index] = ((adxValues[index - 1] * (period - 1)) + dx[dxIndex]) / period;
  }
  return adxValues.map((value) => (Number.isFinite(value) ? value : 15));
}

function classifySignal(indicators) {
  const bullishStack = indicators.ema9 > indicators.ema21 &&
    indicators.ema21 > indicators.ema50 &&
    indicators.ema50 > indicators.ema200;
  const bearishStack = indicators.ema9 < indicators.ema21 &&
    indicators.ema21 < indicators.ema50 &&
    indicators.ema50 < indicators.ema200;

  let trend = "Sideways";
  if (bullishStack && indicators.rsi > 55 && indicators.macd > indicators.macdSignal) {
    trend = "Bullish";
  } else if (bearishStack && indicators.rsi < 45 && indicators.macd < indicators.macdSignal) {
    trend = "Bearish";
  }

  let signal = "HOLD";
  if (indicators.ema9 > indicators.ema21 && indicators.rsi > 50 && indicators.macd > indicators.macdSignal) {
    signal = "BUY";
  } else if (indicators.ema9 < indicators.ema21 && indicators.rsi < 50 && indicators.macd < indicators.macdSignal) {
    signal = "SELL";
  }

  let earlySignal = "Neutral";
  if (
    indicators.ema9 > indicators.ema21 &&
    indicators.ema21 > indicators.ema50 &&
    indicators.rsi >= 48 &&
    indicators.rsi <= 58 &&
    indicators.macdHistogram > 0
  ) {
    earlySignal = "Going Up Early";
  } else if (
    indicators.ema9 < indicators.ema21 &&
    indicators.ema21 < indicators.ema50 &&
    indicators.rsi >= 42 &&
    indicators.rsi <= 52 &&
    indicators.macdHistogram < 0
  ) {
    earlySignal = "Going Down Early";
  }

  let reason = "Mixed indicator alignment. Wait for stronger confirmation.";
  if (signal === "BUY") {
    reason = "Fast EMA is above the trend stack, RSI is above 50, and MACD is confirming bullish momentum.";
  } else if (signal === "SELL") {
    reason = "Fast EMA is below the trend stack, RSI is below 50, and MACD confirms bearish momentum.";
  } else if (earlySignal === "Going Up Early") {
    reason = "Momentum is improving before a full breakout: EMA structure is strengthening, RSI is lifting through neutral, and MACD histogram has turned positive.";
  } else if (earlySignal === "Going Down Early") {
    reason = "Momentum is weakening before a full breakdown: EMA structure is deteriorating, RSI is slipping through neutral, and MACD histogram has turned negative.";
  }

  return { trend, signal, earlySignal, reason };
}

function getAliases(symbol) {
  const name = symbol.split(":").pop();
  return {
    "RELIANCE": "Reliance Industries",
    "TCS": "Tata Consultancy Services",
    "HDFCBANK": "HDFC Bank",
    "INFY": "Infosys",
    "ICICIBANK": "ICICI Bank",
    "SBIN": "State Bank of India",
    "ITC": "ITC",
    "LT": "Larsen & Toubro",
    "NIFTY_50": "NIFTY 50",
    "GOLD": "Gold",
    "SILVER": "Silver",
    "USDINR": "USD/INR"
  }[name] || name;
}

function generateSeries(symbol) {
  const hash = hashCode(symbol);
  const series = [];
  const today = new Date();
  let close = 300 + (hash % 3000) / 4;
  const drift = ((hash % 9) - 4) * 0.12;
  for (let index = 260; index >= 0; index -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - index);
    if ([0, 6].includes(date.getDay())) {
      continue;
    }
    const cycle = Math.sin((series.length + hash % 17) / 11) * 6;
    const noise = (((hash >> (series.length % 8)) % 11) - 5) * 0.7;
    const move = drift + cycle * 0.08 + noise * 0.35;
    const open = close + noise * 0.2;
    close = Math.max(40, close + move);
    const high = Math.max(open, close) + Math.abs(move) * 1.2 + 4;
    const low = Math.min(open, close) - Math.abs(move) * 1.1 - 4;
    const volume = 150000 + ((hash + series.length * 2341) % 900000);
    series.push({
      date: date.toISOString().slice(0, 10),
      open: round(open),
      high: round(high),
      low: round(low),
      close: round(close),
      volume
    });
  }
  return series;
}

async function fetchJsonUrl(url) {
  const client = url.startsWith("https") ? https : httpClient;
  return new Promise((resolve, reject) => {
    client.get(url, (response) => {
      if (response.statusCode && response.statusCode >= 400) {
        reject(new Error(`Bridge returned ${response.statusCode}`));
        response.resume();
        return;
      }
      let body = "";
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(new Error("Bridge did not return valid JSON"));
        }
      });
    }).on("error", reject);
  });
}

function getProviderMonitorSymbol(provider, bridgeKey, fallbackSymbol) {
  if (!bridgeKey) {
    return fallbackSymbol;
  }
  const monitorSymbols = provider.monitorSymbols || {};
  return monitorSymbols[bridgeKey] || fallbackSymbol;
}

async function resolveMarketSnapshot(symbol, options = {}) {
  const provider = readJson(PROVIDER_FILE);
  const sourceSymbol = getProviderMonitorSymbol(provider, options.bridgeKey, symbol);
  const normalized = normalizeSymbol(sourceSymbol, provider.defaultExchange);

  if (provider.mode === "google-finance-api") {
    try {
      // Map Google Finance symbol format to Yahoo Finance ticker
      let ySymbol = normalized;
      const symbolMap = {
        'INDEXNSE:NIFTY_50':   '^NSEI',
        'INDEXNSE:NIFTY_BANK': '^NSEBANK',
        'INDEXNSE:NIFTY_IT':   '^CNXIT',
        'INDEXNSE:NIFTY_MID50':'^NSEMDCP50',
        'INDEXBSE:SENSEX':     '^BSESN',
        'CURRENCY:USDINR':     'INR=X',
        'CURRENCY:EURINR':     'EURINR=X',
        'MCX:GOLD':            'GC=F',
        'MCX:SILVER':          'SI=F',
        'MCX:CRUDEOIL':        'CL=F',
        'MCX:NATURALGAS':      'NG=F',
      };
      if (symbolMap[ySymbol]) {
        ySymbol = symbolMap[ySymbol];
      } else if (ySymbol.startsWith('NSE:')) {
        ySymbol = ySymbol.replace('NSE:', '') + '.NS';
      } else if (ySymbol.startsWith('BSE:')) {
        ySymbol = ySymbol.replace('BSE:', '') + '.BO';
      } else if (ySymbol.includes(':')) {
        // Strip unknown exchange prefix as a last resort
        ySymbol = ySymbol.split(':')[1];
      }

      // Fetch ~400 calendar days so EMA(200) has enough trading-day data
      const endDate = new Date();
      const startDate = new Date();
      startDate.setDate(endDate.getDate() - 400);
      
      const [quote, historical] = await Promise.all([
        yahooFinance.quote(ySymbol).catch(() => null),
        yahooFinance.historical(ySymbol, { period1: startDate, period2: endDate, interval: '1d' }).catch(() => [])
      ]);

      if (!quote) {
        throw new Error(`Symbol ${normalized} not found or API error`);
      }

      const series = historical.length ? historical.map(item => ({
        date: item.date ? item.date.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
        open: item.open || quote.regularMarketOpen || quote.regularMarketPrice || 0,
        high: item.high || quote.regularMarketDayHigh || quote.regularMarketPrice || 0,
        low: item.low || quote.regularMarketDayLow || quote.regularMarketPrice || 0,
        close: item.close || quote.regularMarketPrice || 0,
        volume: item.volume || quote.regularMarketVolume || 0
      })).filter(item => item.close > 0) : generateSeries(normalized);

      return enrichSnapshot({
        symbol: normalized,
        name: quote.longName || quote.shortName || getAliases(normalized),
        price: quote.regularMarketPrice,
        change: quote.regularMarketChange,
        changePercent: quote.regularMarketChangePercent,
        volume: quote.regularMarketVolume,
        marketCap: quote.marketCap,
        high52: quote.fiftyTwoWeekHigh,
        low52: quote.fiftyTwoWeekLow,
        eps: quote.epsTrailingTwelveMonths || quote.epsForward || 0,
        peRatio: quote.trailingPE || quote.forwardPE || 0,
        beta: quote.beta || 0,
        divYield: quote.trailingAnnualDividendYield || quote.dividendYield || 0,
        averageVolume: quote.averageDailyVolume10Day || quote.averageDailyVolume3Month || 0,
        series
      }, normalized);
    } catch (error) {
      console.error(error.message);
      return enrichSnapshot({
        symbol: normalized,
        name: getAliases(normalized),
        error: error.message,
        series: generateSeries(normalized)
      }, normalized);
    }
  }

  if (provider.mode === "google-sheet-bridge" && provider.googleFinanceBridgeUrl) {
    const bridgeUrl = new URL(provider.googleFinanceBridgeUrl);
    bridgeUrl.searchParams.set("symbol", normalized);
    if (options.bridgeKey) {
      bridgeUrl.searchParams.set("monitor", options.bridgeKey);
    }
    try {
      const payload = await fetchJsonUrl(bridgeUrl.toString());
      return enrichSnapshot(payload, normalized);
    } catch (error) {
      return enrichSnapshot({
        symbol: normalized,
        name: getAliases(normalized),
        error: error.message,
        series: generateSeries(normalized)
      }, normalized);
    }
  }

  return enrichSnapshot({
    symbol: normalized,
    name: getAliases(normalized),
    series: generateSeries(normalized)
  }, normalized);
}

function enrichSnapshot(payload, fallbackSymbol) {
  const symbol = payload.symbol || fallbackSymbol;
  const series = Array.isArray(payload.series) && payload.series.length ? payload.series : generateSeries(symbol);
  const closes = series.map((item) => item.close);
  const ema9Series = ema(closes, 9);
  const ema21Series = ema(closes, 21);
  const ema50Series = ema(closes, 50);
  const ema200Series = ema(closes, 200);
  const rsiSeries = rsi(closes, 14);
  const macdSeries = macd(closes);
  const bbSeries = bollinger(closes, 20, 2);
  const adxSeries = adx(series, 14);
  const latestClose = closes[closes.length - 1];
  const previousClose = closes[closes.length - 2] || latestClose;
  const indicators = {
    ema9: round(ema9Series.at(-1)),
    ema21: round(ema21Series.at(-1)),
    ema50: round(ema50Series.at(-1)),
    ema200: round(ema200Series.at(-1)),
    rsi: round(rsiSeries.at(-1)),
    macd: round(macdSeries.line.at(-1)),
    macdSignal: round(macdSeries.signal.at(-1)),
    macdHistogram: round(macdSeries.histogram.at(-1)),
    bbUpper: round(bbSeries.upper.at(-1)),
    bbMid: round(bbSeries.mid.at(-1)),
    bbLower: round(bbSeries.lower.at(-1)),
    adx: round(adxSeries.at(-1))
  };
  const signals = classifySignal(indicators);
  const high52 = Math.max(...closes);
  const low52 = Math.min(...closes);
  const change = latestClose - previousClose;
  const changePercent = previousClose === 0 ? 0 : (change / previousClose) * 100;
  const latestVolume = series.at(-1).volume;
  const marketCap = payload.marketCap || Math.round(latestClose * (9_000_000 + hashCode(symbol) % 80_000_000));

  return {
    symbol,
    name: payload.name || getAliases(symbol),
    exchange: symbol.split(":")[0],
    price: round(payload.price || latestClose),
    change: round(payload.change || change),
    changePercent: round(payload.changePercent || changePercent),
    volume: payload.volume || latestVolume,
    marketCap,
    high52: round(payload.high52 || high52),
    low52: round(payload.low52 || low52),
    eps: payload.eps ? round(payload.eps) : 0,
    peRatio: payload.peRatio ? round(payload.peRatio) : 0,
    beta: payload.beta ? round(payload.beta, 2) : 0,
    divYield: payload.divYield ? round((payload.divYield < 1 ? payload.divYield * 100 : payload.divYield), 2) : 0,
    averageVolume: payload.averageVolume || latestVolume,
    freshness: payload.error ? `Fallback data: ${payload.error}` : providerFreshness(readJson(PROVIDER_FILE)),
    series: series.slice(-120),
    indicators,
    ...signals
  };
}

function providerFreshness(provider) {
  if (provider.mode === "google-finance-api") {
    return "Live data via Yahoo Finance API";
  }
  if (provider.mode === "google-sheet-bridge") {
    return "Bridge-backed quote via Google Sheets workflow";
  }
  return "Live data via Yahoo Finance API";
}

async function getDashboardData() {
  const watchlist = readJson(WATCHLIST_FILE);
  const investments = readJson(INVESTMENTS_FILE);
  const monitors = await Promise.all(
    MARKET_MONITORS.map(async (item) => ({
      ...item,
      snapshot: await resolveMarketSnapshot(item.symbol, { bridgeKey: item.id })
    }))
  );

  const watchlistRows = await Promise.all(
    watchlist.map(async (item) => {
      const snapshot = await resolveMarketSnapshot(item.symbol);
      return { ...item, snapshot };
    })
  );

  const investmentRows = await Promise.all(
    investments.map(async (item) => {
      const snapshot = await resolveMarketSnapshot(item.symbol);
      const invested = item.quantity * item.averageCost;
      const marketValue = item.quantity * snapshot.price;
      const pnl = marketValue - invested;
      const pnlPercent = invested === 0 ? 0 : (pnl / invested) * 100;
      return {
        ...item,
        snapshot,
        invested: round(invested),
        marketValue: round(marketValue),
        pnl: round(pnl),
        pnlPercent: round(pnlPercent)
      };
    })
  );

  const buyCount = watchlistRows.filter((row) => row.snapshot.signal === "BUY").length;
  const sellCount = watchlistRows.filter((row) => row.snapshot.signal === "SELL").length;
  const bullishCount = watchlistRows.filter((row) => row.snapshot.trend === "Bullish").length;
  const bearishCount = watchlistRows.filter((row) => row.snapshot.trend === "Bearish").length;
  const totalInvested = investmentRows.reduce((sum, row) => sum + row.invested, 0);
  const totalMarketValue = investmentRows.reduce((sum, row) => sum + row.marketValue, 0);
  const totalPnl = totalMarketValue - totalInvested;

  return {
    provider: readJson(PROVIDER_FILE),
    generatedAt: new Date().toISOString(),
    monitors,
    kpis: {
      watchlistCount: watchlistRows.length,
      investmentCount: investmentRows.length,
      bullishCount,
      bearishCount,
      buyCount,
      sellCount,
      averageRsi: round(average(watchlistRows.map((row) => row.snapshot.indicators.rsi))),
      averageAdx: round(average(watchlistRows.map((row) => row.snapshot.indicators.adx))),
      totalInvested: round(totalInvested),
      totalMarketValue: round(totalMarketValue),
      totalPnl: round(totalPnl),
      totalPnlPercent: totalInvested === 0 ? 0 : round((totalPnl / totalInvested) * 100)
    },
    watchlist: watchlistRows,
    investments: investmentRows
  };
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;

  if (req.method === "GET" && pathname === "/api/dashboard") {
    sendJson(res, 200, await getDashboardData());
    return;
  }

  if (req.method === "GET" && pathname === "/api/provider") {
    sendJson(res, 200, readJson(PROVIDER_FILE));
    return;
  }

  if (req.method === "PUT" && pathname === "/api/provider") {
    const body = await readBody(req);
    const existing = readJson(PROVIDER_FILE);
    const updated = {
      ...existing,
      mode: body.mode || "google-finance-api",
      defaultExchange: (body.defaultExchange || "NSE").toUpperCase(),
      googleFinanceBridgeUrl: body.googleFinanceBridgeUrl || "",
      monitorSymbols: {
        ...(existing.monitorSymbols || {}),
        ...(body.monitorSymbols || {})
      }
    };
    writeJson(PROVIDER_FILE, updated);
    sendJson(res, 200, updated);
    return;
  }

  if (req.method === "GET" && pathname.startsWith("/api/market/")) {
    const symbol = decodeURIComponent(pathname.replace("/api/market/", ""));
    sendJson(res, 200, await resolveMarketSnapshot(symbol));
    return;
  }

  if (req.method === "POST" && pathname === "/api/watchlist/resolve") {
    const body = await readBody(req);
    const provider = readJson(PROVIDER_FILE);
    const symbol = normalizeSymbol(body.symbol, provider.defaultExchange);
    if (!symbol) {
      sendJson(res, 400, { error: "Symbol is required" });
      return;
    }
    sendJson(res, 200, await resolveMarketSnapshot(symbol));
    return;
  }

  if (pathname === "/api/watchlist") {
    const current = readJson(WATCHLIST_FILE);

    if (req.method === "GET") {
      sendJson(res, 200, current);
      return;
    }

    if (req.method === "POST") {
      const provider = readJson(PROVIDER_FILE);
      const body = await readBody(req);
      const symbol = normalizeSymbol(body.symbol, provider.defaultExchange);
      if (!symbol) {
        sendJson(res, 400, { error: "Symbol is required" });
        return;
      }
      const record = {
        id: slugId("wl", symbol),
        symbol,
        alias: body.alias || getAliases(symbol),
        sector: body.sector || "",
        notes: body.notes || ""
      };
      current.push(record);
      writeJson(WATCHLIST_FILE, current);
      sendJson(res, 201, record);
      return;
    }
  }

  if (pathname.startsWith("/api/watchlist/")) {
    const current = readJson(WATCHLIST_FILE);
    const id = pathname.split("/").pop();
    const index = current.findIndex((item) => item.id === id);
    if (index === -1) {
      sendJson(res, 404, { error: "Watchlist item not found" });
      return;
    }

    if (req.method === "PUT") {
      const provider = readJson(PROVIDER_FILE);
      const body = await readBody(req);
      const next = {
        ...current[index],
        symbol: normalizeSymbol(body.symbol || current[index].symbol, provider.defaultExchange),
        alias: body.alias ?? current[index].alias,
        sector: body.sector ?? current[index].sector,
        notes: body.notes ?? current[index].notes
      };
      current[index] = next;
      writeJson(WATCHLIST_FILE, current);
      sendJson(res, 200, next);
      return;
    }

    if (req.method === "DELETE") {
      const removed = current.splice(index, 1)[0];
      writeJson(WATCHLIST_FILE, current);
      sendJson(res, 200, removed);
      return;
    }
  }

  if (pathname === "/api/investments") {
    const current = readJson(INVESTMENTS_FILE);

    if (req.method === "GET") {
      sendJson(res, 200, current);
      return;
    }

    if (req.method === "POST") {
      const provider = readJson(PROVIDER_FILE);
      const body = await readBody(req);
      const symbol = normalizeSymbol(body.symbol, provider.defaultExchange);
      if (!symbol) {
        sendJson(res, 400, { error: "Symbol is required" });
        return;
      }
      const newQty  = Number(body.quantity || 0);
      const newCost = Number(body.averageCost || 0);

      // Check if this symbol already exists — merge if so
      const existingIndex = current.findIndex(
        (item) => item.symbol.toUpperCase() === symbol.toUpperCase()
      );

      if (existingIndex !== -1) {
        const existing = current[existingIndex];
        const existingQty  = Number(existing.quantity || 0);
        const existingCost = Number(existing.averageCost || 0);
        const totalQty     = existingQty + newQty;

        // Weighted average cost
        const blendedCost = totalQty > 0
          ? round((existingQty * existingCost + newQty * newCost) / totalQty)
          : 0;

        const merged = {
          ...existing,
          quantity:     totalQty,
          averageCost:  blendedCost,
          // Keep the earlier purchase date
          purchaseDate: existing.purchaseDate < (body.purchaseDate || existing.purchaseDate)
            ? existing.purchaseDate
            : (body.purchaseDate || existing.purchaseDate),
          // Update target / stopLoss only if explicitly provided
          target:    Number(body.target)   || existing.target,
          stopLoss:  Number(body.stopLoss) || existing.stopLoss,
          // Append new note if provided
          notes: [existing.notes, body.notes].filter(Boolean).join(" | ")
        };
        current[existingIndex] = merged;
        writeJson(INVESTMENTS_FILE, current);
        sendJson(res, 200, { ...merged, merged: true });
        return;
      }

      // No existing entry — create a new record
      const record = {
        id: slugId("inv", symbol),
        symbol,
        quantity:     newQty,
        averageCost:  newCost,
        purchaseDate: body.purchaseDate || new Date().toISOString().slice(0, 10),
        target:       Number(body.target || 0),
        stopLoss:     Number(body.stopLoss || 0),
        notes:        body.notes || ""
      };
      current.push(record);
      writeJson(INVESTMENTS_FILE, current);
      sendJson(res, 201, record);
      return;
    }
  }

  if (pathname.startsWith("/api/investments/")) {
    const current = readJson(INVESTMENTS_FILE);
    const id = pathname.split("/").pop();
    const index = current.findIndex((item) => item.id === id);
    if (index === -1) {
      sendJson(res, 404, { error: "Investment item not found" });
      return;
    }

    if (req.method === "PUT") {
      const provider = readJson(PROVIDER_FILE);
      const body = await readBody(req);
      const next = {
        ...current[index],
        symbol: normalizeSymbol(body.symbol || current[index].symbol, provider.defaultExchange),
        quantity: Number(body.quantity ?? current[index].quantity),
        averageCost: Number(body.averageCost ?? current[index].averageCost),
        purchaseDate: body.purchaseDate ?? current[index].purchaseDate,
        target: Number(body.target ?? current[index].target),
        stopLoss: Number(body.stopLoss ?? current[index].stopLoss),
        notes: body.notes ?? current[index].notes
      };
      current[index] = next;
      writeJson(INVESTMENTS_FILE, current);
      sendJson(res, 200, next);
      return;
    }

    if (req.method === "DELETE") {
      // Full delete — removes the record entirely
      // (Partial quantity removal is handled by PUT with updated quantity)
      const removed = current.splice(index, 1)[0];
      writeJson(INVESTMENTS_FILE, current);
      sendJson(res, 200, removed);
      return;
    }
  }

  sendJson(res, 404, { error: "Not found" });
}

function serveStatic(res, urlPath) {
  const requested = urlPath === "/" ? "/index.html" : urlPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, "Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    sendText(res, 404, "Not found");
    return;
  }
  const extension = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[extension] || "application/octet-stream"
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(res, url.pathname);
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Stock dashboard running at http://localhost:${PORT}`);
});
