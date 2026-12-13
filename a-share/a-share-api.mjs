export const QUOTE_DOMAIN = "qt.gtimg.cn";
export const STOCK_MARKETS = Object.freeze({
  cn: { label: "A 股", examples: ["600519", "000001.SZ"], zone: "北京时间" },
  hk: { label: "港股", examples: ["00700", "0700.HK"], zone: "香港时间" },
  us: { label: "美股", examples: ["AAPL", "BRK.B"], zone: "美东时间" },
  jp: { label: "日股", examples: ["7203", "285A.T"], zone: "东京时间" },
  kr: { label: "韩股", examples: ["005930", "247540.KQ"], zone: "首尔时间" },
});
export const DEFAULT_INDICES = Object.freeze(["sh000001", "sz399001"]);
export const MARKET_INDICES = Object.freeze({
  sh000001: { name: "上证指数", market: "cn" },
  sz399001: { name: "深证成指", market: "cn" },
  sh000300: { name: "沪深 300", market: "cn" },
  hkHSI: { name: "恒生指数", market: "hk" },
  hkHSTECH: { name: "恒生科技", market: "hk" },
  hkHSCEI: { name: "恒生国企", market: "hk" },
  "us.INX": { name: "标普 500", market: "us" },
  "us.IXIC": { name: "纳斯达克综合", market: "us" },
  "us.DJI": { name: "道琼斯工业", market: "us" },
  gzN225: { name: "日经 225", market: "jp" },
  gzTPX: { name: "东证指数 TOPIX", market: "jp" },
  gzKS11: { name: "韩国综合 KOSPI", market: "kr" },
  gzKOSDAQ: { name: "韩国 KOSDAQ", market: "kr" },
});
const quoteEndpoint = "https://" + QUOTE_DOMAIN + "/q=";
const maxResponseBytes = 8 * 1024;
const marketBatchSize = 20;
const stockTypes = {
  sh: ["GP-A", "GP-A-KCB"],
  sz: ["GP-A", "GP-A-CYB"],
  bj: ["GP"],
};
const fields = {
  name: 1, code: 2, price: 3, previousClose: 4, open: 5,
  time: 30, change: 31, changePercent: 32, high: 33, low: 34,
  priceVolumeAmount: 35, volume: 36,
};
const fail = error => ({ ok: false, error });

function exchangeFor(code) {
  if (/^(?:600|601|603|605|688)/.test(code)) return "sh";
  if (/^920/.test(code)) return "bj";
  if (/^30\d/.test(code)) return "sz";
  const number = Number(code);
  if (number >= 1 && number <= 4999 && (number < 1001 || number > 1199)) return "sz";
  return "";
}

function normalizeMainlandSymbol(input) {
  const match = /^(?:(sh|sz|bj)[.:]?\s*)?(\d{6})(?:\.(sh|sz|bj))?$/i.exec(input);
  if (!match) return "";
  const [, prefix, code, suffix] = match;
  if (prefix && suffix) return "";
  const market = exchangeFor(code);
  const suppliedMarket = (prefix ?? suffix)?.toLowerCase();
  return market && (!suppliedMarket || suppliedMarket === market) ? market + code : "";
}

function normalizeUSTicker(code) {
  const ticker = code.replace("-", ".");
  return /^[A-Z][A-Z0-9]{0,5}(?:\.[A-Z])?$/.test(ticker) ? "us" + ticker : "";
}

export function normalizeSymbol(value, market = "cn") {
  if (typeof value !== "string" || value.length > 32 || !Object.hasOwn(STOCK_MARKETS, market)) return "";
  const input = value.normalize("NFKC").trim();
  const code = input.toUpperCase();
  if (/^(?:SH|SZ|BJ)[.:]?\s*\d{6}$|^\d{6}\.(?:SH|SZ|BJ)$/.test(code)) return normalizeMainlandSymbol(code);
  const hk = /^(?:HK[.:]?\s*(\d{1,5})|(\d{1,5})\.HK)$/.exec(code);
  if (hk) return normalizeSymbol(hk[1] ?? hk[2], "hk");
  const jp = /^(?:JP[.:]?\s*([1-9][0-9A-Z]\d[0-9A-Z])|([1-9][0-9A-Z]\d[0-9A-Z])\.(?:T|JP))$/.exec(code);
  if (jp) return "jp" + (jp[1] ?? jp[2]);
  const kr = /^(?:KR[.:]?\s*(\d{5}[0-9A-Z])|(\d{5}[0-9A-Z])\.(?:KS|KQ|KR))$/.exec(code);
  if (kr) return normalizeSymbol(kr[1] ?? kr[2], "kr");
  // The canonical Tencent prefix is lowercase. Require a separator for an
  // uppercase US prefix so tickers such as USB keep their full symbol.
  const us = /^us([A-Z][A-Z0-9.-]*)$/.exec(input)
    ?? /^(?:US[.:]\s*([A-Z][A-Z0-9.-]*)|([A-Z][A-Z0-9.-]*)\.(?:US|OQ|N|AM))$/.exec(code);
  // Never parse an already-qualified ticker as a second market selector.
  // For example US:HK123 is a US symbol, not the Hong Kong symbol 00123.
  if (us) return normalizeUSTicker(us[1] ?? us[2]);
  if (market === "hk") return /^\d{1,5}$/.test(code) && Number(code) > 0 ? "hk" + code.padStart(5, "0") : "";
  if (market === "jp") return /^[1-9][0-9A-Z]\d[0-9A-Z]$/.test(code) ? "jp" + code : "";
  if (market === "kr") return /^\d{5}[0-9A-Z]$/.test(code) && code !== "000000" ? "kr" + code : "";
  if (market === "us") return normalizeUSTicker(code);
  return normalizeMainlandSymbol(code);
}

export function marketForSymbol(symbol) {
  if (Object.hasOwn(MARKET_INDICES, symbol)) return MARKET_INDICES[symbol].market;
  const prefix = symbol.slice(0, 2);
  return Object.hasOwn(STOCK_MARKETS, prefix) ? prefix : "cn";
}

function decimal(input) {
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(input)) return null;
  const value = Number(input);
  return Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : null;
}

function price(input) {
  const value = decimal(input);
  return value > 0 ? value : null;
}

const eastCoastOffset = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" });

function parseTime(raw, market) {
  const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(
    /^\d{4}[-/]\d{2}[-/]\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? raw.replace(/[-/ :]/g, "") : raw,
  );
  if (!parts) return "";
  const [, year, month, day, hour, minute, second] = parts;
  const local = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const time = Date.parse(local + "Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== local) return "";
  if (market === "jp" || market === "kr") {
    // Tencent timestamps these two markets in Beijing time.
    return new Date(time + 3_600_000).toISOString().slice(0, 19) + "+09:00";
  }
  if (market !== "us") return local + "+08:00";
  const offset = eastCoastOffset.formatToParts(time + 18_000_000).find(part => part.type === "timeZoneName")?.value;
  if (offset !== "GMT-05:00" && offset !== "GMT-04:00") return "";
  const eastern = local + offset.slice(3);
  return eastCoastOffset.formatToParts(Date.parse(eastern)).find(part => part.type === "timeZoneName")?.value === offset ? eastern : "";
}

const sourceLayouts = {
  cn: { currency: "CNY", type: 61 },
  hk: { id: "100", currency: 75, type: 63 },
  us: { id: "200", currency: 35, type: 56, codeSuffix: /\.(?:OQ|O|N|AM|A|P|K|PK|OB)$/ },
  jp: { id: "351", currency: "JPY", codeSuffix: /\.T$/ },
  kr: { id: "352", currency: "KRW", codeSuffix: /\.(?:KS|KQ)$/ },
};

function readOverseasIndex(data, symbol) {
  const { name, market } = MARKET_INDICES[symbol];
  const time = parseTime(data[2], market);
  const value = price(data[3]);
  if (data[0] !== symbol.slice(2) || data[6] !== "AP" || !time || value === null) return fail("invalidResponse");
  return { ok: true, data: {
    symbol, code: data[0], market: symbol.slice(0, 2), name, time, price: value,
    change: decimal(data[4]), changePercent: decimal(data[5]),
  } };
}

function parseQuote(text, symbol, index = false) {
  const row = text.trim();
  const prefix = "v_" + symbol + '="';
  if (row === 'v_pv_none_match="1";' || row === prefix + '";') return fail("notFound");
  if (!row.startsWith(prefix) || !row.endsWith('";')) return fail("invalidResponse");
  const body = row.slice(prefix.length, -2);
  if (/["\r\n]/.test(body)) return fail("invalidResponse");
  const data = body.split("~");
  if (index && symbol.startsWith("gz")) return readOverseasIndex(data, symbol);
  const code = symbol.slice(2);
  const market = symbol.slice(0, 2);
  const region = marketForSymbol(symbol);
  const layout = sourceLayouts[region];
  const name = data[fields.name]?.trim();
  const time = parseTime(data[fields.time], region);
  const lastPrice = price(data[fields.price]);
  const previousClose = price(data[fields.previousClose]);
  const feedCode = data[fields.code] ?? "";
  const matchesCode = index || !layout.codeSuffix ? feedCode === code
    : layout.codeSuffix.test(feedCode) && feedCode.replace(layout.codeSuffix, "") === code;
  if (!name || name.length > 80 || /[\p{Cc}\p{Bidi_Control}]/u.test(name)
    || !matchesCode || !time || (layout.id && data[0] !== layout.id) || (lastPrice === null && previousClose === null)) {
    return fail("invalidResponse");
  }
  const type = data[layout.type];
  if (layout.type && !type) return fail("invalidResponse");
  if (layout.type && (index ? type !== "ZS" : region === "cn" ? !stockTypes[market].includes(type) : type === "ZS")) return fail("notFound");

  const volume = decimal(data[fields.volume]);
  // The composite field includes the turnover in yuan before the feed rounds it to ten thousands.
  const [,, rawAmount] = data[fields.priceVolumeAmount]?.split("/") ?? [];
  const turnover = decimal(region === "cn" ? rawAmount : region === "hk" || region === "us" ? data[37] : "");
  const feedCurrency = typeof layout.currency === "number" ? data[layout.currency] : layout.currency;
  const currency = /^(?:CNY|HKD|USD|JPY|KRW)$/.test(feedCurrency) ? feedCurrency : "";
  return { ok: true, data: {
    symbol, code, market, name, time, price: lastPrice, previousClose, currency,
    change: decimal(data[fields.change]), changePercent: decimal(data[fields.changePercent]),
    open: price(data[fields.open]), high: price(data[fields.high]), low: price(data[fields.low]),
    volume: Number.isSafeInteger(volume) && volume >= 0 ? volume : null,
    volumeUnit: region !== "cn" || type === "GP-A-KCB" ? "股" : "手",
    turnover: turnover !== null && turnover >= 0 ? turnover : null,
  } };
}

async function readQuote(response, byteLimit) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!/^text\/(?:html|plain)\b/i.test(contentType)
    || !response.body || Number(response.headers.get("content-length")) > byteLimit) return "";
  const encoding = /\bcharset\s*=\s*"?utf-8\b/i.test(contentType) ? "utf-8" : "gb18030";
  const decoder = new TextDecoder(encoding, { fatal: true });
  const reader = response.body.getReader();
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > byteLimit) return "";
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function fetchQuoteText(symbols, { send = fetch, signal } = {}) {
  const url = quoteEndpoint + symbols.join(",");
  const timeout = AbortSignal.timeout(12_000);
  const controller = new AbortController();
  const signals = signal ? [signal, timeout, controller.signal] : [timeout, controller.signal];
  const interruption = () => signal?.aborted ? "cancelled" : timeout.aborted ? "timeout" : undefined;
  try {
    let response;
    try {
      response = await send(url, {
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
        signal: AbortSignal.any(signals),
      });
    } catch {
      return fail(interruption() ?? "network");
    }
    if (response.redirected || (response.url && response.url !== url)) return fail("network");
    if (response.status === 429) return fail("rateLimit");
    if (!response.ok) return fail("service");
    try {
      return { ok: true, text: await readQuote(response, maxResponseBytes * symbols.length) };
    } catch {
      return fail(interruption() ?? "invalidResponse");
    }
  } finally {
    controller.abort();
  }
}

export async function fetchQuote(value, options) {
  const symbol = normalizeSymbol(value, options?.market);
  if (!symbol) return fail("invalidCode");
  const response = await fetchQuoteText([symbol], options);
  return response.ok ? parseQuote(response.text, symbol) : response;
}

export async function fetchMarketQuotes(values, options) {
  const symbols = [...new Set(values.filter(symbol => typeof symbol === "string" && symbol &&
    (Object.hasOwn(MARKET_INDICES, symbol) || normalizeSymbol(symbol) === symbol)))];
  const quotes = new Map();
  for (let offset = 0; offset < symbols.length && !options?.signal?.aborted; offset += marketBatchSize) {
    const batch = symbols.slice(offset, offset + marketBatchSize);
    const response = await fetchQuoteText(batch, options);
    if (!response.ok) continue;
    for (const line of response.text.split(/\r?\n/)) {
      const symbol = /^v_([A-Za-z0-9.]+)=/.exec(line.trim())?.[1];
      if (!batch.includes(symbol) || quotes.has(symbol)) continue;
      const parsed = parseQuote(line, symbol, Object.hasOwn(MARKET_INDICES, symbol));
      if (parsed.ok) quotes.set(symbol, parsed.data);
    }
  }
  return quotes;
}
