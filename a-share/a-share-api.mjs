export const QUOTE_DOMAIN = "qt.gtimg.cn";
export const MARKET_INDICES = Object.freeze({ sh000001: "上证指数", sz399001: "深证成指" });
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
  priceVolumeAmount: 35, volume: 36, stockType: 61,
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

export function normalizeSymbol(value) {
  if (typeof value !== "string" || value.length > 32) return "";
  const match = /^(?:(sh|sz|bj)[.:]?\s*)?(\d{6})(?:\.(sh|sz|bj))?$/i.exec(value.normalize("NFKC").trim());
  if (!match) return "";
  const [, prefix, code, suffix] = match;
  if (prefix && suffix) return "";
  const market = exchangeFor(code);
  const suppliedMarket = (prefix ?? suffix)?.toLowerCase();
  return market && (!suppliedMarket || suppliedMarket === market) ? market + code : "";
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

function parseTime(raw) {
  const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(raw);
  if (!parts) return "";
  const [, year, month, day, hour, minute, second] = parts;
  const local = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const time = Date.parse(local + "Z");
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== local) return "";
  return local + "+08:00";
}

function parseQuote(text, symbol, index = false) {
  const row = text.trim();
  const prefix = "v_" + symbol + '="';
  if (row === 'v_pv_none_match="1";' || row === prefix + '";') return fail("notFound");
  if (!row.startsWith(prefix) || !row.endsWith('";')) return fail("invalidResponse");
  const body = row.slice(prefix.length, -2);
  if (/["\r\n]/.test(body)) return fail("invalidResponse");
  const data = body.split("~");
  const code = symbol.slice(2);
  const market = symbol.slice(0, 2);
  const name = data[fields.name]?.trim();
  const time = parseTime(data[fields.time]);
  const lastPrice = price(data[fields.price]);
  const previousClose = price(data[fields.previousClose]);
  if (!name || name.length > 80 || /[\p{Cc}\p{Bidi_Control}]/u.test(name)
    || data[fields.code] !== code || !time || (lastPrice === null && previousClose === null)) {
    return fail("invalidResponse");
  }
  const type = data[fields.stockType];
  if (!type) return fail("invalidResponse");
  if (index ? type !== "ZS" : !stockTypes[market].includes(type)) return fail("notFound");

  const volume = decimal(data[fields.volume]);
  // The composite field includes the turnover in yuan before the feed rounds it to ten thousands.
  const [,, rawAmount] = data[fields.priceVolumeAmount]?.split("/") ?? [];
  const turnover = decimal(rawAmount);
  return { ok: true, data: {
    symbol, code, market, name, time, price: lastPrice, previousClose,
    change: decimal(data[fields.change]), changePercent: decimal(data[fields.changePercent]),
    open: price(data[fields.open]), high: price(data[fields.high]), low: price(data[fields.low]),
    volume: Number.isSafeInteger(volume) && volume >= 0 ? volume : null,
    volumeUnit: type === "GP-A-KCB" ? "股" : "手",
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
  const symbol = normalizeSymbol(value);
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
      const symbol = /^v_([a-z]{2}\d{6})=/.exec(line.trim())?.[1];
      if (!batch.includes(symbol) || quotes.has(symbol)) continue;
      const parsed = parseQuote(line, symbol, Object.hasOwn(MARKET_INDICES, symbol));
      if (parsed.ok) quotes.set(symbol, parsed.data);
    }
  }
  return quotes;
}
