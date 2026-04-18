// ============================================================
//  State
// ============================================================
const state = {
  dashboard: null,
  selectedSymbol: null,
  sort: {
    watchlist:   { key: 'symbol', dir: 1 },
    investments: { key: 'symbol', dir: 1 }
  },
  filter: {
    watchlist: { search: '', signal: 'ALL' }
  }
};

// ============================================================
//  Element references
// ============================================================
const elements = {
  monitorStrip:            document.getElementById("monitorStrip"),
  kpiGrid:                 document.getElementById("kpiGrid"),
  generationTime:          document.getElementById("generationTime"),
  refreshButton:           document.getElementById("refreshButton"),
  priceChart:              document.getElementById("priceChart"),
  rsiChart:                document.getElementById("rsiChart"),
  macdChart:               document.getElementById("macdChart"),
  signalDistributionChart: document.getElementById("signalDistributionChart"),
  allocationChart:         document.getElementById("allocationChart"),
  selectedSymbol:          document.getElementById("selectedSymbol"),
  selectedSignalBadge:     document.getElementById("selectedSignalBadge"),
  selectedMeta:            document.getElementById("selectedMeta"),
  selectedReason:          document.getElementById("selectedReason"),
  marketBreadth:           document.getElementById("marketBreadth"),
  alertBanner:             document.getElementById("alertBanner"),
  watchlistTableBody:      document.getElementById("watchlistTableBody"),
  investmentTableBody:     document.getElementById("investmentTableBody"),
  watchlistForm:           document.getElementById("watchlistForm"),
  investmentForm:          document.getElementById("investmentForm"),
  providerForm:            document.getElementById("providerForm"),
  providerModeBadge:       document.getElementById("providerModeBadge"),
  watchlistSearch:         document.getElementById("watchlistSearch"),
  watchlistSymbolInput:    document.querySelector("#watchlistForm [name='symbol']"),
  watchlistAliasInput:     document.querySelector("#watchlistForm [name='alias']"),
  watchlistSectorInput:    document.querySelector("#watchlistForm [name='sector']"),
  watchlistNotesInput:     document.querySelector("#watchlistForm [name='notes']"),
  watchlistIdInput:        document.querySelector("#watchlistForm [name='id']"),
  investmentSymbolInput:   document.querySelector("#investmentForm [name='symbol']"),
  investmentQuantityInput: document.querySelector("#investmentForm [name='quantity']"),
  investmentAverageCostInput: document.querySelector("#investmentForm [name='averageCost']"),
  investmentPurchaseDateInput: document.querySelector("#investmentForm [name='purchaseDate']"),
  investmentTargetInput:   document.querySelector("#investmentForm [name='target']"),
  investmentStopLossInput: document.querySelector("#investmentForm [name='stopLoss']"),
  investmentNotesInput:    document.querySelector("#investmentForm [name='notes']"),
  investmentIdInput:       document.querySelector("#investmentForm [name='id']")
};

// ============================================================
//  Formatting helpers
// ============================================================
function currency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(value || 0);
}

function number(value) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value || 0);
}

function safeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function signalClass(value) {
  const n = String(value || "").toLowerCase();
  if (n.includes("buy"))       return "buy";
  if (n.includes("sell"))      return "sell";
  if (n.includes("bull"))      return "bullish";
  if (n.includes("bear"))      return "bearish";
  if (n.includes("up early"))  return "early-up";
  if (n.includes("down early")) return "early-down";
  if (n.includes("side"))      return "sideways";
  return "neutral";
}

function createBadge(text) {
  return `<span class="badge ${signalClass(text)}">${safeHtml(text)}</span>`;
}

// ============================================================
//  Client-side indicator calculations (for sub-charts)
// ============================================================
function calcEMA(values, period) {
  const k = 2 / (period + 1);
  const result = [];
  let prev = values[0] || 0;
  for (let i = 0; i < values.length; i++) {
    const val = i === 0 ? values[0] : values[i] * k + prev * (1 - k);
    result.push(val);
    prev = val;
  }
  return result;
}

function calcRSI(values, period = 14) {
  if (values.length < period + 1) return values.map(() => 50);
  const out = new Array(values.length).fill(50);
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    gains += Math.max(d, 0);
    losses += Math.max(-d, 0);
  }
  let ag = gains / period, al = losses / period;
  out[period] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    ag = (ag * (period - 1) + Math.max(d, 0)) / period;
    al = (al * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}

function calcMACD(values) {
  const ema12 = calcEMA(values, 12);
  const ema26 = calcEMA(values, 26);
  const line   = values.map((_, i) => ema12[i] - ema26[i]);
  const signal = calcEMA(line, 9);
  const histogram = line.map((v, i) => v - signal[i]);
  return { line, signal, histogram };
}

function calcBollinger(values, period = 20, mult = 2) {
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - period + 1), i + 1);
    const mean = slice.reduce((s, v) => s + v, 0) / slice.length;
    const sd = Math.sqrt(slice.reduce((s, v) => s + (v - mean) ** 2, 0) / slice.length);
    return { upper: mean + sd * mult, mid: mean, lower: mean - sd * mult };
  });
}

// Signal strength: count how many of 3 indicator criteria are bullish
function signalStrength(indicators) {
  let score = 0;
  if (indicators.ema9 > indicators.ema21)          score++;
  if (indicators.rsi  > 50)                        score++;
  if (indicators.macd > indicators.macdSignal)     score++;
  return score; // 0 – 3
}

// ============================================================
//  API helper
// ============================================================
async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

// ============================================================
//  KPI cards
// ============================================================
function renderKpis(kpis) {
  const cards = [
    { label: "Watchlist",    value: kpis.watchlistCount,        meta: "Tracked symbols",       color: "cyan"  },
    { label: "Investments",  value: kpis.investmentCount,       meta: "Active holdings",        color: "cyan"  },
    { label: "Bullish",      value: kpis.bullishCount,          meta: "Confirmed trends",       color: "green" },
    { label: "Buy Signals",  value: kpis.buyCount,              meta: "Aligned entries",        color: "green" },
    { label: "Avg RSI",      value: kpis.averageRsi,            meta: "Momentum breadth",       color: kpis.averageRsi > 70 ? "red" : kpis.averageRsi < 30 ? "cyan" : "amber" },
    { label: "Portfolio P&L",value: currency(kpis.totalPnl),    meta: `${kpis.totalPnlPercent}% overall`, color: kpis.totalPnl >= 0 ? "green" : "red" }
  ];
  elements.kpiGrid.innerHTML = cards.map(({ label, value, meta, color }) => `
    <article class="kpi kpi--${color}">
      <h3>${label}</h3>
      <strong>${value}</strong>
      <span>${meta}</span>
    </article>
  `).join("");
}

// ============================================================
//  Monitor strip
// ============================================================
function renderMonitors(monitors) {
  elements.monitorStrip.innerHTML = monitors.map((item) => {
    const changeClass = item.snapshot.change >= 0 ? "positive" : "negative";
    const arrow = item.snapshot.change >= 0 ? "↑" : "↓";
    return `
      <article class="monitor-card">
        <p class="eyebrow">${safeHtml(item.type)}</p>
        <h3>${safeHtml(item.label)}</h3>
        <strong>${currency(item.snapshot.price)}</strong>
        <footer>
          <span class="${changeClass}">${arrow} ${Math.abs(item.snapshot.changePercent).toFixed(2)}%</span>
          ${createBadge(item.snapshot.trend)}
        </footer>
      </article>
    `;
  }).join("");
}

// ============================================================
//  Alert banner (BUY / SELL signal summary)
// ============================================================
function renderAlertBanner(watchlist) {
  const buys  = watchlist.filter(w => w.snapshot.signal === "BUY");
  const sells = watchlist.filter(w => w.snapshot.signal === "SELL");
  if (!buys.length && !sells.length) {
    elements.alertBanner.style.display = "none";
    elements.alertBanner.innerHTML = "";
    return;
  }
  elements.alertBanner.style.display = "block";
  const chips = (arr, cls) => arr.map(w =>
    `<span class="alert-chip ${cls}">${safeHtml(w.symbol.split(":").pop())}</span>`
  ).join("");
  elements.alertBanner.innerHTML = `
    <div class="alert-banner">
      ${buys.length  ? `<div class="alert-group"><span class="alert-label">🟢 BUY</span>${chips(buys,  "buy")}</div>` : ""}
      ${sells.length ? `<div class="alert-group"><span class="alert-label">🔴 SELL</span>${chips(sells, "sell")}</div>` : ""}
    </div>
  `;
}

// ============================================================
//  Chart geometry helpers
// ============================================================
function pt(x, y) { return `${x.toFixed(1)},${y.toFixed(1)}`; }

function linePath(points) {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${pt(p[0], p[1])}`).join(" ");
}

function areaPath(points, baseY) {
  if (!points.length) return "";
  return `${linePath(points)} L${points.at(-1)[0].toFixed(1)},${baseY} L${points[0][0].toFixed(1)},${baseY} Z`;
}

function makeScaleX(count, W, P) {
  return (i) => P + (i / Math.max(count - 1, 1)) * (W - P * 2);
}

function makeScaleY(values, H, P) {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = Math.max(max - min, 1);
  return { sy: (v) => H - P - ((v - min) / range) * (H - P * 2), min, max };
}

// ============================================================
//  Price chart — EMA overlay + Bollinger Bands
// ============================================================
function renderPriceChart(snapshot) {
  if (!snapshot) { elements.priceChart.innerHTML = ""; return; }

  const W = 860, H = 240, P = 36;
  const closes = snapshot.series.map(d => d.close);
  const n = closes.length;
  const sx = makeScaleX(n, W, P);

  // Calculate indicator series
  const ema9   = calcEMA(closes, 9);
  const ema21  = calcEMA(closes, 21);
  const ema50  = calcEMA(closes, 50);
  const ema200 = calcEMA(closes, 200);
  const bb = calcBollinger(closes, 20, 2);
  const bbUp  = bb.map(b => b.upper);
  const bbLow = bb.map(b => b.lower);

  // Unified Y scale that includes BB bands
  const allVals = [...closes, ...bbUp, ...bbLow];
  const yMax = Math.max(...allVals);
  const yMin = Math.min(...allVals);
  const range = Math.max(yMax - yMin, 1);
  const sy = (v) => H - P - ((v - yMin) / range) * (H - P * 2);

  const pts = (arr) => arr.map((v, i) => [sx(i), sy(v)]);

  const latest = closes.at(-1);
  const first  = closes[0];
  const accent = latest >= first ? "#3dd598" : "#ff6b6b";

  // Grid
  const grid = [0, 0.25, 0.5, 0.75, 1].map(r => {
    const yPos = P + r * (H - P * 2);
    const val  = yMax - r * (yMax - yMin);
    return `
      <line class="grid-line" x1="${P}" y1="${yPos.toFixed(1)}" x2="${W - P}" y2="${yPos.toFixed(1)}" />
      <text class="chart-label" x="${W - P + 4}" y="${(yPos + 4).toFixed(1)}">${Math.round(val)}</text>`;
  }).join("");

  // Bollinger Band fill + dashed borders
  const bbUpPts  = pts(bbUp);
  const bbLowPts = pts(bbLow);
  const bbFill = `${linePath(bbUpPts)} ${linePath([...bbLowPts].reverse()).replace("M", "L")} Z`;

  // Price line + area
  const pricePts = pts(closes);
  const fill = areaPath(pricePts, H - P);

  // EMA legend entries
  const legendY = H - 10;
  const legendItems = [
    { color: "#63d2ff", label: "EMA9",   x: P },
    { color: "#f6c667", label: "EMA21",  x: P + 52 },
    { color: "#3dd598", label: "EMA50",  x: P + 112 },
    { color: "#ff6b6b", label: "EMA200", x: P + 172 },
    { color: "rgba(99,210,255,0.45)", label: "BB", x: P + 240 }
  ];
  const legend = legendItems.map(({ color, label, x }) => `
    <rect x="${x}" y="${legendY - 4}" width="7" height="3" fill="${color}" rx="1" />
    <text class="chart-label" x="${x + 10}" y="${legendY}">${label}</text>
  `).join("");

  elements.priceChart.innerHTML = `
    ${grid}
    <!-- Bollinger Bands -->
    <path d="${bbFill}" fill="rgba(99,210,255,0.04)" />
    <path d="${linePath(bbUpPts)}"  stroke="rgba(99,210,255,0.3)" stroke-width="1" fill="none" stroke-dasharray="4,3" />
    <path d="${linePath(bbLowPts)}" stroke="rgba(99,210,255,0.3)" stroke-width="1" fill="none" stroke-dasharray="4,3" />
    <!-- Price area + line -->
    <path class="spark-fill" d="${fill}" style="fill:${accent}" />
    <path class="spark-row"  d="${linePath(pricePts)}" style="stroke:${accent}" />
    <!-- EMA lines (back to front: 200 → 50 → 21 → 9) -->
    <path d="${linePath(pts(ema200))}" stroke="#ff6b6b" stroke-width="1.2" fill="none" opacity="0.65" />
    <path d="${linePath(pts(ema50))}"  stroke="#3dd598" stroke-width="1.2" fill="none" opacity="0.72" />
    <path d="${linePath(pts(ema21))}"  stroke="#f6c667" stroke-width="1.3" fill="none" opacity="0.82" />
    <path d="${linePath(pts(ema9))}"   stroke="#63d2ff" stroke-width="1.6" fill="none" opacity="0.92" />
    <!-- Legend -->
    ${legend}
  `;
}

// ============================================================
//  RSI sub-chart
// ============================================================
function renderRsiChart(snapshot) {
  if (!snapshot) { elements.rsiChart.innerHTML = ""; return; }

  const W = 860, H = 90, P = 32;
  const closes    = snapshot.series.map(d => d.close);
  const rsiVals   = calcRSI(closes, 14);
  const n         = rsiVals.length;
  const sx        = makeScaleX(n, W, P);
  const sy        = (v) => (H - P / 2) - (v / 100) * (H - P);
  const pts       = rsiVals.map((v, i) => [sx(i), sy(v)]);
  const current   = rsiVals.at(-1);
  const rsiColor  = current > 70 ? "#ff6b6b" : current < 30 ? "#3dd598" : "#63d2ff";

  const ob = sy(70), os = sy(30), mid = sy(50);

  elements.rsiChart.innerHTML = `
    <rect x="${P}" y="${ob.toFixed(1)}" width="${W - P * 2}" height="${(os - ob).toFixed(1)}" fill="rgba(99,210,255,0.025)" />
    <line class="grid-line" x1="${P}" y1="${ob.toFixed(1)}"  x2="${W - P}" y2="${ob.toFixed(1)}"  stroke-dasharray="3,3" />
    <line class="grid-line" x1="${P}" y1="${mid.toFixed(1)}" x2="${W - P}" y2="${mid.toFixed(1)}" />
    <line class="grid-line" x1="${P}" y1="${os.toFixed(1)}"  x2="${W - P}" y2="${os.toFixed(1)}"  stroke-dasharray="3,3" />
    <text class="chart-label" x="4" y="${(ob  + 4).toFixed(1)}">70</text>
    <text class="chart-label" x="4" y="${(mid + 4).toFixed(1)}">50</text>
    <text class="chart-label" x="4" y="${(os  + 4).toFixed(1)}">30</text>
    <text class="chart-label" x="${W - P + 4}" y="14" style="fill:${rsiColor}">${current.toFixed(1)}</text>
    <path d="${linePath(pts)}" stroke="${rsiColor}" stroke-width="1.5" fill="none" />
  `;
}

// ============================================================
//  MACD histogram sub-chart
// ============================================================
function renderMacdChart(snapshot) {
  if (!snapshot) { elements.macdChart.innerHTML = ""; return; }

  const W = 860, H = 80, P = 32;
  const closes    = snapshot.series.map(d => d.close);
  const { histogram } = calcMACD(closes);
  const n         = histogram.length;
  const sx        = makeScaleX(n, W, P);
  const hMax      = Math.max(...histogram.map(Math.abs), 0.001);
  const midY      = H / 2;
  const sy        = (v) => midY - (v / hMax) * (midY - P / 2);
  const bw        = Math.max((W - P * 2) / n - 0.5, 0.5);

  const bars = histogram.map((v, i) => {
    const x = sx(i) - bw / 2;
    const y = Math.min(sy(v), midY);
    const h = Math.max(Math.abs(sy(v) - midY), 1);
    const color = v >= 0 ? "rgba(61,213,152,0.75)" : "rgba(248,81,73,0.75)";
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}" />`;
  }).join("");

  const current   = histogram.at(-1);
  const curColor  = current >= 0 ? "#3dd598" : "#f85149";

  elements.macdChart.innerHTML = `
    <line class="grid-line" x1="${P}" y1="${midY.toFixed(1)}" x2="${W - P}" y2="${midY.toFixed(1)}" />
    <text class="chart-label" x="${W - P + 4}" y="14" style="fill:${curColor}">${current.toFixed(2)}</text>
    ${bars}
  `;
}

// ============================================================
//  Mini sparkline for table rows
// ============================================================
function renderSparkline(series) {
  if (!series || series.length < 2) {
    return `<svg viewBox="0 0 56 22" class="sparkline"></svg>`;
  }
  const closes = series.slice(-30).map(d => d.close);
  const n      = closes.length;
  const min    = Math.min(...closes);
  const max    = Math.max(...closes);
  const range  = Math.max(max - min, 1);
  const pts    = closes.map((v, i) => [
    (i / (n - 1)) * 56,
    20 - ((v - min) / range) * 18
  ]);
  const color  = closes.at(-1) >= closes[0] ? "#3dd598" : "#ff6b6b";
  return `
    <svg viewBox="0 0 56 22" class="sparkline">
      <path d="${linePath(pts)}" stroke="${color}" stroke-width="1.5" fill="none" />
    </svg>
  `;
}

// ============================================================
//  Signal strength meter
// ============================================================
function renderStrengthMeter(score, signal) {
  const color = signal === "BUY" ? "#3dd598" : signal === "SELL" ? "#ff6b6b" : "#f6c667";
  const bars  = [1, 2, 3].map(n => `
    <span class="strength-bar${n <= score ? " active" : ""}"
          style="${n <= score ? `background:${color}` : ""}"></span>
  `).join("");
  return `<div class="strength-meter" title="${score}/3 indicators aligned">${bars}</div>`;
}

// ============================================================
//  Signal distribution + allocation charts
// ============================================================
function renderSignalDistribution(watchlist) {
  const buy  = watchlist.filter(w => w.snapshot.signal === "BUY").length;
  const hold = watchlist.filter(w => w.snapshot.signal === "HOLD").length;
  const sell = watchlist.filter(w => w.snapshot.signal === "SELL").length;
  const total = Math.max(buy + hold + sell, 1);
  const bars  = [
    { label: "BUY",  value: buy,  color: "#3dd598" },
    { label: "HOLD", value: hold, color: "#f6c667" },
    { label: "SELL", value: sell, color: "#ff6b6b" }
  ];
  elements.signalDistributionChart.innerHTML = bars.map((item, i) => {
    const h = (item.value / total) * 140;
    const x = 38 + i * 76;
    const y = 176 - h;
    return `
      <rect x="${x}" y="${y.toFixed(1)}" width="40" height="${h.toFixed(1)}" rx="10" fill="${item.color}" opacity="0.88" />
      <text class="chart-label" x="${x + 7}" y="198">${item.label}</text>
      <text class="chart-label" x="${x + 13}" y="${(y - 8).toFixed(1)}">${item.value}</text>
    `;
  }).join("");
}

function renderAllocation(investments) {
  const total = investments.reduce((s, i) => s + i.marketValue, 0) || 1;
  let offset  = 0;
  const R     = 74;
  const C     = 2 * Math.PI * R;
  const palette = ["#63d2ff", "#3dd598", "#f6c667", "#ff6b6b", "#9a7cff"];
  const rings = investments.slice(0, 5).map((item, i) => {
    const ratio = item.marketValue / total;
    const dash  = ratio * C;
    const color = palette[i % palette.length];
    const ring  = `<circle cx="120" cy="110" r="${R}" fill="none" stroke="${color}" stroke-width="24"
      stroke-dasharray="${dash.toFixed(2)} ${(C - dash).toFixed(2)}"
      stroke-dashoffset="${(-offset).toFixed(2)}" />`;
    offset += dash;
    return ring;
  }).join("");
  const legend = investments.slice(0, 5).map((item, i) => `
    <text class="chart-label" x="204" y="${56 + i * 26}" fill="${palette[i % palette.length]}">
      ${item.symbol.split(":").pop()} ${Math.round((item.marketValue / total) * 100)}%
    </text>
  `).join("");
  elements.allocationChart.innerHTML = `
    <circle cx="120" cy="110" r="${R}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="24" />
    ${rings}
    <text class="chart-label" x="94" y="106">Portfolio</text>
    <text class="chart-label" x="103" y="122">${currency(total)}</text>
    ${legend}
  `;
}

// ============================================================
//  Market breadth
// ============================================================
function renderBreadth(data) {
  const rows = [
    ["Average ADX",  data.kpis.averageAdx],
    ["Average RSI",  data.kpis.averageRsi],
    ["Bearish trends", data.kpis.bearishCount],
    ["Sell signals", data.kpis.sellCount],
    ["Market value", currency(data.kpis.totalMarketValue)]
  ];
  elements.marketBreadth.innerHTML = rows.map(([label, value]) => `
    <div class="breadth-row">
      <span>${label}</span>
      <strong>${value}</strong>
    </div>
  `).join("");
}

// ============================================================
//  Selected stock detail + charts
// ============================================================
function renderSelected(data) {
  const row = data.watchlist.find(w => w.symbol === state.selectedSymbol) || data.watchlist[0];
  if (!row) {
    elements.selectedSymbol.textContent = "No symbol selected";
    elements.selectedSignalBadge.className = "badge neutral";
    elements.selectedSignalBadge.textContent = "N/A";
    elements.selectedMeta.innerHTML = "";
    elements.selectedReason.textContent = "Add symbols to your watchlist to start analysis.";
    elements.priceChart.innerHTML = "";
    elements.rsiChart.innerHTML   = "";
    elements.macdChart.innerHTML  = "";
    return;
  }
  state.selectedSymbol = row.symbol;
  const { snapshot } = row;
  const score = signalStrength(snapshot.indicators);

  elements.selectedSymbol.textContent = `${row.alias || snapshot.name} — ${row.symbol}`;
  elements.selectedSignalBadge.className   = `badge ${signalClass(snapshot.signal)}`;
  elements.selectedSignalBadge.textContent = snapshot.signal;
  elements.selectedReason.textContent = snapshot.reason;

  elements.selectedMeta.innerHTML = `
    <div class="pro-grid">
      <div class="stat-group">
        <span class="eyebrow">Price</span>
        <strong>${currency(snapshot.price)}</strong>
        <span class="${snapshot.change >= 0 ? 'positive' : 'negative'}">
          ${snapshot.change >= 0 ? '↑' : '↓'} ${Math.abs(snapshot.changePercent).toFixed(2)}%
        </span>
      </div>
      <div class="stat-group">
        <span class="eyebrow">Signal Strength</span>
        ${renderStrengthMeter(score, snapshot.signal)}
        <span class="muted" style="font-size:0.7rem">${score}/3 aligned</span>
      </div>
      <div class="stat-group">
        <span class="eyebrow">Trend</span>
        ${createBadge(snapshot.trend)}
        <span class="muted" style="font-size:0.7rem;margin-top:4px">${snapshot.earlySignal}</span>
      </div>
      <div class="stat-group">
        <span class="eyebrow">RSI (14)</span>
        <strong class="${snapshot.indicators.rsi > 70 ? 'negative' : snapshot.indicators.rsi < 30 ? 'positive' : ''}">
          ${number(snapshot.indicators.rsi)}
        </strong>
        <span class="muted" style="font-size:0.7rem">
          ${snapshot.indicators.rsi > 70 ? 'Overbought' : snapshot.indicators.rsi < 30 ? 'Oversold' : 'Neutral zone'}
        </span>
      </div>
      <div class="stat-group">
        <span class="eyebrow">P/E Ratio</span>
        <strong class="${snapshot.peRatio > 25 ? 'negative' : 'positive'}">
          ${snapshot.peRatio > 0 ? snapshot.peRatio.toFixed(2) : "N/A"}
        </strong>
      </div>
      <div class="stat-group">
        <span class="eyebrow">Market Cap</span>
        <strong>${(snapshot.marketCap / 1e9).toFixed(2)}B</strong>
      </div>
    </div>
    <div class="indicator-strip">
      <div class="ind-chip"><span class="eyebrow">EMA 9</span>  <strong>${number(snapshot.indicators.ema9)}</strong></div>
      <div class="ind-chip"><span class="eyebrow">EMA 21</span> <strong>${number(snapshot.indicators.ema21)}</strong></div>
      <div class="ind-chip"><span class="eyebrow">EMA 50</span> <strong>${number(snapshot.indicators.ema50)}</strong></div>
      <div class="ind-chip"><span class="eyebrow">EMA 200</span><strong>${number(snapshot.indicators.ema200)}</strong></div>
      <div class="ind-chip">
        <span class="eyebrow">MACD Hist</span>
        <strong class="${snapshot.indicators.macdHistogram >= 0 ? 'positive' : 'negative'}">
          ${number(snapshot.indicators.macdHistogram)}
        </strong>
      </div>
      <div class="ind-chip"><span class="eyebrow">BB Upper</span><strong>${number(snapshot.indicators.bbUpper)}</strong></div>
      <div class="ind-chip"><span class="eyebrow">BB Lower</span><strong>${number(snapshot.indicators.bbLower)}</strong></div>
      <div class="ind-chip">
        <span class="eyebrow">ADX</span>
        <strong class="${snapshot.indicators.adx > 25 ? 'positive' : ''}">${number(snapshot.indicators.adx)}</strong>
      </div>
    </div>
  `;

  renderPriceChart(snapshot);
  renderRsiChart(snapshot);
  renderMacdChart(snapshot);
}

// ============================================================
//  Watchlist filtering + sorting
// ============================================================
function getFilteredWatchlist(watchlist) {
  const { search, signal } = state.filter.watchlist;
  return watchlist.filter(item => {
    const matchSearch = !search ||
      item.symbol.toLowerCase().includes(search.toLowerCase()) ||
      (item.alias || "").toLowerCase().includes(search.toLowerCase());
    const matchSignal = signal === "ALL" || item.snapshot.signal === signal;
    return matchSearch && matchSignal;
  });
}

function renderWatchlist(data) {
  const filtered = getFilteredWatchlist(data.watchlist);
  const sorted   = [...filtered].sort((a, b) => {
    const { key, dir } = state.sort.watchlist;
    let va, vb;
    if (key === 'symbol') { va = a.symbol; vb = b.symbol; }
    else if (key === 'price')  { va = a.snapshot.price;           vb = b.snapshot.price; }
    else if (key === 'change') { va = a.snapshot.changePercent;   vb = b.snapshot.changePercent; }
    else if (key === 'rsi')    { va = a.snapshot.indicators.rsi;  vb = b.snapshot.indicators.rsi; }
    else if (key === 'adx')    { va = a.snapshot.indicators.adx;  vb = b.snapshot.indicators.adx; }
    if (typeof va === 'string') return va.localeCompare(vb) * dir;
    return (va - vb) * dir;
  });

  const countEl = document.getElementById("watchlistCount");
  if (countEl) countEl.textContent = `${sorted.length} / ${data.watchlist.length}`;

  elements.watchlistTableBody.innerHTML = sorted.map((item) => {
    const { snapshot } = item;
    const score    = signalStrength(snapshot.indicators);
    const rowClass = snapshot.signal === "BUY" ? "row-buy" : snapshot.signal === "SELL" ? "row-sell" : "";
    return `
      <tr class="${rowClass}" data-symbol="${safeHtml(item.symbol)}">
        <td>
          <div class="symbol-cell">
            ${renderSparkline(snapshot.series)}
            <div>
              <strong>${safeHtml(item.symbol.split(":").pop())}</strong><br />
              <span class="muted" style="font-size:0.75rem">${safeHtml(item.alias || snapshot.name)}</span>
            </div>
          </div>
        </td>
        <td>${currency(snapshot.price)}</td>
        <td class="${snapshot.change >= 0 ? 'positive' : 'negative'}">
          ${snapshot.change >= 0 ? '↑' : '↓'} ${Math.abs(snapshot.changePercent).toFixed(2)}%
        </td>
        <td>${createBadge(snapshot.trend)}</td>
        <td>${createBadge(snapshot.signal)}</td>
        <td>${createBadge(snapshot.earlySignal)}</td>
        <td>${renderStrengthMeter(score, snapshot.signal)}</td>
        <td class="${snapshot.indicators.rsi > 70 ? 'negative' : snapshot.indicators.rsi < 30 ? 'positive' : ''}">
          ${number(snapshot.indicators.rsi)}
        </td>
        <td class="${snapshot.indicators.adx > 25 ? 'positive' : 'muted'}">
          ${number(snapshot.indicators.adx)}
        </td>
        <td class="reason-cell muted">${safeHtml(snapshot.reason)}</td>
        <td>
          <div class="actions">
            <button class="row-button" data-action="inspect" data-symbol="${safeHtml(item.symbol)}">Inspect</button>
            <button class="row-button" data-action="edit-watchlist" data-id="${safeHtml(item.id)}">Edit</button>
            <button class="row-button danger" data-action="delete-watchlist" data-id="${safeHtml(item.id)}">✕</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

// ============================================================
//  Investment table
// ============================================================
function renderInvestments(data) {
  const sorted = [...data.investments].sort((a, b) => {
    const { key, dir } = state.sort.investments;
    let va, vb;
    if (key === 'symbol')    { va = a.symbol;      vb = b.symbol; }
    else if (key === 'invested') { va = a.invested;     vb = b.invested; }
    else if (key === 'value')    { va = a.marketValue;  vb = b.marketValue; }
    else if (key === 'pnl')      { va = a.pnl;          vb = b.pnl; }
    if (typeof va === 'string') return va.localeCompare(vb) * dir;
    return (va - vb) * dir;
  });

  elements.investmentTableBody.innerHTML = sorted.map((item) => {
    const rowClass = item.pnl >= 0 ? "row-buy" : "row-sell";
    return `
      <tr class="${rowClass}">
        <td>
          <div class="symbol-cell">
            ${renderSparkline(item.snapshot.series)}
            <div>
              <strong>${safeHtml(item.symbol.split(":").pop())}</strong><br />
              <span class="muted" style="font-size:0.75rem">${safeHtml(item.snapshot.name)}</span>
            </div>
          </div>
        </td>
        <td>${number(item.quantity)}</td>
        <td>${currency(item.averageCost)}</td>
        <td>${currency(item.snapshot.price)}</td>
        <td>${currency(item.invested)}</td>
        <td>${currency(item.marketValue)}</td>
        <td class="${item.pnl >= 0 ? 'positive' : 'negative'}">
          ${currency(item.pnl)}
          <span style="opacity:0.65;font-size:0.78rem">(${item.pnlPercent}%)</span>
        </td>
        <td>${currency(item.target)} / ${currency(item.stopLoss)}</td>
        <td>
          <div class="actions">
            <button class="row-button" data-action="edit-investment" data-id="${safeHtml(item.id)}">Edit</button>
            <button class="row-button danger" data-action="delete-investment" data-id="${safeHtml(item.id)}">✕</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

// ============================================================
//  Provider form
// ============================================================
function fillProviderForm(provider) {
  elements.providerForm.mode.value = provider.mode;
  elements.providerForm.defaultExchange.value = provider.defaultExchange || "NSE";
  elements.providerForm.googleFinanceBridgeUrl.value = provider.googleFinanceBridgeUrl || "";
  elements.providerModeBadge.textContent = provider.mode === "google-finance-api" ? "Live API" : "Google Bridge";
  elements.providerModeBadge.className   = "badge early-up";
}

// ============================================================
//  Row actions
// ============================================================
function bindRowActions() {
  elements.watchlistTableBody.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      const { action, id, symbol } = e.currentTarget.dataset;
      if (action === "inspect") {
        state.selectedSymbol = symbol;
        renderSelected(state.dashboard);
        document.getElementById("overview").scrollIntoView({ behavior: "smooth" });
      }
      if (action === "edit-watchlist") {
        const row = state.dashboard.watchlist.find(w => w.id === id);
        if (!row) return;
        elements.watchlistIdInput.value     = row.id;
        elements.watchlistSymbolInput.value = row.symbol;
        elements.watchlistAliasInput.value  = row.alias  || "";
        elements.watchlistSectorInput.value = row.sector || "";
        elements.watchlistNotesInput.value  = row.notes  || "";
      }
      if (action === "delete-watchlist") {
        await api(`/api/watchlist/${id}`, { method: "DELETE" });
        await loadDashboard();
      }
    });
  });

  elements.investmentTableBody.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      const { action, id } = e.currentTarget.dataset;
      if (action === "edit-investment") {
        const row = state.dashboard.investments.find(w => w.id === id);
        if (!row) return;
        elements.investmentIdInput.value           = row.id;
        elements.investmentSymbolInput.value       = row.symbol;
        elements.investmentQuantityInput.value     = row.quantity;
        elements.investmentAverageCostInput.value  = row.averageCost;
        elements.investmentPurchaseDateInput.value = row.purchaseDate;
        elements.investmentTargetInput.value       = row.target;
        elements.investmentStopLossInput.value     = row.stopLoss;
        elements.investmentNotesInput.value        = row.notes || "";
      }
      if (action === "delete-investment") {
        const row = state.dashboard.investments.find(w => w.id === id);
        if (!row) return;
        showDeleteModal(row);
      }
    });
  });
}

// ============================================================
//  Render all
// ============================================================
function renderAll(data) {
  state.dashboard = data;
  renderAlertBanner(data.watchlist);
  renderMonitors(data.monitors || []);
  renderKpis(data.kpis);
  renderSignalDistribution(data.watchlist);
  renderAllocation(data.investments);
  renderBreadth(data);
  renderWatchlist(data);
  renderInvestments(data);
  renderSelected(data);
  fillProviderForm(data.provider);
  elements.generationTime.textContent = `Updated ${new Date(data.generatedAt).toLocaleString("en-IN")}`;
  bindRowActions();
}

// ============================================================
//  Load dashboard
// ============================================================
async function loadDashboard() {
  elements.refreshButton.disabled    = true;
  elements.refreshButton.textContent = "↻ Loading…";
  try {
    const data = await api("/api/dashboard");
    renderAll(data);
  } finally {
    elements.refreshButton.disabled    = false;
    elements.refreshButton.textContent = "↻ Refresh";
  }
}

// ============================================================
//  Form submissions
// ============================================================
async function submitWatchlist(event) {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(elements.watchlistForm).entries());
  const method  = payload.id ? "PUT"  : "POST";
  const url     = payload.id ? `/api/watchlist/${payload.id}` : "/api/watchlist";
  await api(url, { method, body: JSON.stringify(payload) });
  elements.watchlistForm.reset();
  await loadDashboard();
}

async function submitInvestment(event) {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(elements.investmentForm).entries());
  const method  = payload.id ? "PUT"  : "POST";
  const url     = payload.id ? `/api/investments/${payload.id}` : "/api/investments";
  const result  = await api(url, { method, body: JSON.stringify(payload) });
  elements.investmentForm.reset();
  if (result.merged) {
    showToast(
      `${result.symbol.split(":").pop()} merged — new qty ${result.quantity} @ avg ₹${result.averageCost.toFixed(2)}`,
      "success"
    );
  }
  await loadDashboard();
}

async function submitProvider(event) {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(elements.providerForm).entries());
  await api("/api/provider", { method: "PUT", body: JSON.stringify(payload) });
  await loadDashboard();
}

async function autoResolveSymbol(input, aliasField) {
  const symbol = input.value.trim();
  if (!symbol) return;
  try {
    const snapshot = await api("/api/watchlist/resolve", {
      method: "POST",
      body: JSON.stringify({ symbol })
    });
    input.value = snapshot.symbol;
    if (aliasField && !aliasField.value.trim()) aliasField.value = snapshot.name;
    state.selectedSymbol = snapshot.symbol;
  } catch (err) {
    console.error(err);
  }
}

// ============================================================
//  Bind all events
// ============================================================
function bindForms() {
  elements.refreshButton.addEventListener("click", loadDashboard);
  elements.watchlistForm.addEventListener("submit", submitWatchlist);
  elements.investmentForm.addEventListener("submit", submitInvestment);
  elements.providerForm.addEventListener("submit", submitProvider);

  // Signal filter buttons
  document.querySelectorAll("[data-signal-filter]").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-signal-filter]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      state.filter.watchlist.signal = btn.dataset.signalFilter;
      if (state.dashboard) renderWatchlist(state.dashboard);
    });
  });

  // Search bar
  if (elements.watchlistSearch) {
    elements.watchlistSearch.addEventListener("input", () => {
      state.filter.watchlist.search = elements.watchlistSearch.value;
      if (state.dashboard) renderWatchlist(state.dashboard);
    });
  }

  // Sortable column headers
  document.querySelectorAll("th[data-sort]").forEach(th => {
    th.style.cursor = "pointer";
    th.addEventListener("click", () => {
      const sectionId = th.closest("section")?.id;
      const sortObj   = sectionId === "investments" ? state.sort.investments : state.sort.watchlist;
      const key       = th.dataset.sort;
      sortObj.dir     = sortObj.key === key ? sortObj.dir * -1 : 1;
      sortObj.key     = key;
      document.querySelectorAll("th[data-sort]").forEach(t => {
        t.textContent = t.textContent.replace(/ [▲▼]/, "");
      });
      th.textContent += sortObj.dir === 1 ? " ▲" : " ▼";
      if (sectionId === "investments") renderInvestments(state.dashboard);
      else renderWatchlist(state.dashboard);
    });
  });

  // Auto-resolve symbol on blur
  elements.watchlistSymbolInput.addEventListener("blur", () =>
    autoResolveSymbol(elements.watchlistSymbolInput, elements.watchlistAliasInput)
  );
  elements.investmentSymbolInput.addEventListener("blur", () =>
    autoResolveSymbol(elements.investmentSymbolInput, null)
  );

  // Active nav link on scroll
  const navLinks = document.querySelectorAll(".nav a");
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        navLinks.forEach(a => {
          a.classList.toggle("active", a.getAttribute("href") === `#${entry.target.id}`);
        });
      }
    });
  }, { rootMargin: "-30% 0px -60% 0px" });
  document.querySelectorAll("section[id], header[id]").forEach(s => observer.observe(s));
}

// ============================================================
//  Delete modal (partial or full quantity removal)
// ============================================================
function showDeleteModal(row) {
  // Remove any existing modal
  const old = document.getElementById("deleteModal");
  if (old) old.remove();

  const ticker  = row.symbol.split(":").pop();
  const maxQty  = row.quantity;

  const modal = document.createElement("div");
  modal.id = "deleteModal";
  modal.className = "modal-overlay";
  modal.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <div>
          <p class="eyebrow">Investment Tracker</p>
          <h3>Remove <span style="color:#63d2ff">${safeHtml(ticker)}</span> shares</h3>
        </div>
        <button class="modal-close" id="modalClose">✕</button>
      </div>
      <p class="modal-sub">You currently hold <strong>${maxQty}</strong> shares at avg ₹${row.averageCost.toFixed(2)}.</p>

      <div class="modal-options">
        <!-- Option A: Delete all -->
        <label class="modal-option" id="optAll">
          <input type="radio" name="deleteMode" value="all" checked />
          <div class="modal-option-body">
            <strong>Delete entire position</strong>
            <span>Remove all ${maxQty} shares from tracker</span>
          </div>
        </label>

        <!-- Option B: Partial quantity -->
        <label class="modal-option" id="optPartial">
          <input type="radio" name="deleteMode" value="partial" />
          <div class="modal-option-body">
            <strong>Remove specific quantity</strong>
            <span>Keep the rest in your portfolio</span>
          </div>
        </label>
      </div>

      <!-- Qty input (shown only for partial) -->
      <div class="modal-qty-row" id="modalQtyRow" style="display:none">
        <label class="modal-qty-label">Shares to remove</label>
        <div class="modal-qty-controls">
          <button type="button" id="qtyMinus">−</button>
          <input type="number" id="modalQtyInput" value="1" min="1" max="${maxQty - 1}" step="1" />
          <button type="button" id="qtyPlus">+</button>
        </div>
        <p class="modal-qty-preview" id="qtyPreview">Remaining: ${maxQty - 1} shares</p>
      </div>

      <div class="modal-actions">
        <button class="modal-cancel" id="modalCancel">Cancel</button>
        <button class="modal-confirm danger" id="modalConfirm">Confirm Delete</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  // Wire up radio toggle
  const radios   = modal.querySelectorAll("input[name='deleteMode']");
  const qtyRow   = modal.querySelector("#modalQtyRow");
  const qtyInput = modal.querySelector("#modalQtyInput");
  const preview  = modal.querySelector("#qtyPreview");
  const confirm  = modal.querySelector("#modalConfirm");

  function updatePreview() {
    const v = Math.min(Math.max(Number(qtyInput.value) || 1, 1), maxQty - 1);
    qtyInput.value = v;
    preview.textContent = `Remaining: ${maxQty - v} share${maxQty - v !== 1 ? "s" : ""}`;
  }

  radios.forEach(r => r.addEventListener("change", () => {
    const isPartial = modal.querySelector("input[name='deleteMode']:checked").value === "partial";
    qtyRow.style.display = isPartial ? "block" : "none";
    confirm.textContent  = isPartial ? `Remove ${qtyInput.value} Shares` : "Delete All Shares";
  }));

  qtyInput.addEventListener("input", () => {
    updatePreview();
    confirm.textContent = `Remove ${qtyInput.value} Shares`;
  });

  modal.querySelector("#qtyMinus").addEventListener("click", () => {
    qtyInput.value = Math.max((Number(qtyInput.value) || 1) - 1, 1);
    updatePreview();
    confirm.textContent = `Remove ${qtyInput.value} Shares`;
  });

  modal.querySelector("#qtyPlus").addEventListener("click", () => {
    qtyInput.value = Math.min((Number(qtyInput.value) || 1) + 1, maxQty - 1);
    updatePreview();
    confirm.textContent = `Remove ${qtyInput.value} Shares`;
  });

  // Close handlers
  const closeModal = () => modal.remove();
  modal.querySelector("#modalClose").addEventListener("click", closeModal);
  modal.querySelector("#modalCancel").addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

  // Confirm handler
  confirm.addEventListener("click", async () => {
    const mode = modal.querySelector("input[name='deleteMode']:checked").value;
    const qty  = Number(qtyInput.value) || 1;

    confirm.disabled    = true;
    confirm.textContent = "Deleting…";

    try {
      if (mode === "all") {
        // Full removal — standard DELETE
        await api(`/api/investments/${row.id}`, { method: "DELETE" });
        showToast(`${ticker} position fully removed.`, "success");
      } else {
        // Partial removal — use PUT to update quantity to the remainder
        const remaining = maxQty - qty;
        await api(`/api/investments/${row.id}`, {
          method: "PUT",
          body: JSON.stringify({ quantity: remaining })
        });
        showToast(`${qty} share${qty !== 1 ? "s" : ""} of ${ticker} removed. ${remaining} remaining.`, "success");
      }
      closeModal();
      await loadDashboard();
    } catch (err) {
      showToast(`Error: ${err.message}`, "error");
      confirm.disabled    = false;
      confirm.textContent = mode === "all" ? "Delete All Shares" : `Remove ${qty} Shares`;
    }
  });

  // Focus the modal
  requestAnimationFrame(() => modal.classList.add("modal-overlay--visible"));
}

// ============================================================
//  Toast notification
// ============================================================
function showToast(message, type = "success") {
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.className = `toast toast--${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  // Animate in
  requestAnimationFrame(() => toast.classList.add("toast--visible"));

  // Auto-dismiss after 4 s
  setTimeout(() => {
    toast.classList.remove("toast--visible");
    toast.addEventListener("transitionend", () => toast.remove(), { once: true });
  }, 4000);
}

// ============================================================
//  Boot
// ============================================================
bindForms();
loadDashboard();
