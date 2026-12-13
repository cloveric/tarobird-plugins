import assert from "node:assert/strict";
import test from "node:test";
import { fetchMarketQuotes, fetchQuote, normalizeSymbol } from "./a-share-api.mjs";

function row(symbol, extra = {}) {
  const fields = Array(62).fill("");
  Object.assign(fields, {
    0: "1", 1: "测试证券", 2: symbol.slice(2), 3: "12.34", 4: "12.30", 5: "12.32",
    30: "20261202150204", 31: "0.04", 32: "0.33", 33: "12.43", 34: "12.08",
    35: "12.34/3100/3814239", 36: "3100", 61: "GP-A",
    ...extra,
  });
  return 'v_' + symbol + '="' + fields.join("~") + '";\n';
}

function text(body, charset = "UTF-8") {
  return new Response(body, { headers: { "content-type": "text/html; charset=" + charset } });
}

test("normalizes Shanghai, Shenzhen and current Beijing code ranges", () => {
  assert.equal(normalizeSymbol(" ６００５１９ "), "sh600519");
  assert.equal(normalizeSymbol("SZ000001"), "sz000001");
  assert.equal(normalizeSymbol("000001.SZ"), "sz000001");
  assert.equal(normalizeSymbol("SH: 600519"), "sh600519");
  assert.equal(normalizeSymbol("301308"), "sz301308");
  assert.equal(normalizeSymbol("BJ920011"), "bj920011");
  for (const code of ["sh000001", "sz159915", "sh689009", "001100", "830799", "600519.SZ", "SH600519.SH", "600519,sz000001", "https://example.com"]) {
    assert.equal(normalizeSymbol(code), "", code);
  }
});

test("uses the selected market for ambiguous codes and accepts explicit market notation", () => {
  for (const [value, market, symbol] of [
    ["700", "hk", "hk00700"],
    ["80700.HK", "cn", "hk80700"],
    ["aapl.us", "cn", "usAAPL"],
    ["us:aapl", "cn", "usAAPL"],
    ["USB", "us", "usUSB"],
    ["US:HK123", "cn", "usHK123"],
    ["HK123.US", "hk", "usHK123"],
    ["usHK123", "cn", "usHK123"],
    ["US:SH600519", "cn", ""],
    ["US:BRK-B", "cn", "usBRK.B"],
    ["BRK-B", "us", "usBRK.B"],
    ["7203", "jp", "jp7203"],
    ["２８５Ａ.Ｔ", "cn", "jp285A"],
    ["1A00.T", "cn", "jp1A00"],
    ["000001", "kr", "kr000001"],
    ["00088K.KS", "cn", "kr00088K"],
    ["247540.KQ", "us", "kr247540"],
    ["000001", "cn", "sz000001"],
    ["000000", "kr", ""],
    ["0", "hk", ""],
    ["us.AAPL,usTSLA", "us", ""],
    ["gzN225", "jp", ""],
  ]) assert.equal(normalizeSymbol(value, market), symbol, value);
});

test("GBK responses are decoded as text, preserving source timestamp and yuan amounts", async () => {
  const [prefix, suffix] = row("sh600519", { 1: "NAME" }).split("NAME");
  const gbkName = Buffer.from([0xb9, 0xf3, 0xd6, 0xdd, 0xc3, 0xa9, 0xcc, 0xa8]);
  const payload = Buffer.concat([Buffer.from(prefix, "ascii"), gbkName, Buffer.from(suffix, "ascii")]);
  const response = await fetchQuote("600519", { send: async (url, init) => {
    assert.equal(url, "https://qt.gtimg.cn/q=sh600519");
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.cache, "no-store");
    return text(payload, "GBK");
  } });
  assert.deepEqual(response, { ok: true, data: {
    symbol: "sh600519", code: "600519", market: "sh", name: "贵州茅台", time: "2026-12-02T15:02:04+08:00", currency: "CNY",
    price: 12.34, previousClose: 12.3, open: 12.32, high: 12.43, low: 12.08,
    change: 0.04, changePercent: 0.33, volume: 3100, volumeUnit: "手", turnover: 3814239,
  } });
});

test("validates Tencent's market layouts, currencies and local timestamps", async () => {
  const cases = [
    ["80700.HK", "hk80700", { 0: "100", 2: "80700", 30: "2026/12/02 16:08:19", 36: "4000.0", 37: "291800.42", 63: "GP", 75: "CNY" },
      "CNY", "2026-12-02T16:08:19+08:00", 4000, 291800.42],
    ["BRK-B.US", "usBRK.B", { 0: "200", 2: "BRK.B.N", 30: "2026-07-01 16:04:44", 35: "USD", 36: "1000", 37: "12345", 56: "GP" },
      "USD", "2026-07-01T16:04:44-04:00", 1000, 12345],
    ["AAPL.US", "usAAPL", { 0: "200", 2: "AAPL.OQ", 30: "2026-12-01 16:00:01", 35: "USD", 56: "GP" },
      "USD", "2026-12-01T16:00:01-05:00", 3100, null],
    ["285A.T", "jp285A", { 0: "351", 2: "285A.T", 30: "2026-12-02 14:30:00", 37: "0" },
      "JPY", "2026-12-02T15:30:00+09:00", 3100, null],
    ["247540.KQ", "kr247540", { 0: "352", 2: "247540.KQ", 30: "2026-12-02 14:30:18" },
      "KRW", "2026-12-02T15:30:18+09:00", 3100, null],
  ];
  for (const [value, symbol, fields, currency, time, volume, turnover] of cases) {
    const result = await fetchQuote(value, { send: async url => {
      assert.equal(url, "https://qt.gtimg.cn/q=" + symbol);
      return text(row(symbol, fields));
    } });
    assert.equal(result.ok, true, value);
    assert.deepEqual(result.data, { ...result.data, currency, time, volume, turnover, volumeUnit: "股" });
  }
  const mismatched = await fetchQuote("7203.T", { send: async () =>
    text(row("jp7203", { 0: "351", 2: "7203.KS", 30: "2026-12-02 14:30:00" })) });
  assert.deepEqual(mismatched, { ok: false, error: "invalidResponse" });
});

test("uses shares for STAR Market and remembers zero is different from missing", async () => {
  const response = await fetchQuote("688981", { send: async () => text(row("sh688981", {
    5: "0.00", 33: "", 34: "0.00", 31: "0.00", 32: "0.00", 35: "12.34/0/0", 36: "0", 61: "GP-A-KCB",
  })) });
  assert.equal(response.ok, true);
  const { volume, volumeUnit, turnover, open, high, low, change, changePercent } = response.data;
  assert.deepEqual({ volume, volumeUnit, turnover, open, high, low, change, changePercent },
    { volume: 0, volumeUnit: "股", turnover: 0, open: null, high: null, low: null, change: 0, changePercent: 0 });
  const beijing = await fetchQuote("920011", { send: async () => text(row("bj920011", { 61: "GP" })) });
  assert.equal(beijing.data.volumeUnit, "手");
});

test("rejects missing, non-stock, mismatched, executable and oversized responses", async () => {
  const lookup = data => fetchQuote("600519", { send: async () => text(data) });
  assert.deepEqual(await lookup('v_pv_none_match="1";'), { ok: false, error: "notFound" });
  assert.deepEqual(await lookup(row("sh600519", { 61: "ZS" })), { ok: false, error: "notFound" });
  for (const bad of [
    row("sh600520"), row("sh600519", { 2: "600520" }), row("sh600519", { 30: "20260230150204" }),
    row("sh600519") + 'alert("no");', row("sh600519", { 1: "a".repeat(9000) }),
  ]) assert.deepEqual(await lookup(bad), { ok: false, error: "invalidResponse" });
});

test("rejects invalid inputs before fetch and surfaces network errors", async () => {
  assert.deepEqual(await fetchQuote("sh000001", { send: () => assert.fail("invalid code must never send") }), {
    ok: false, error: "invalidCode",
  });
  const response = await fetchQuote("600519", { send: async () => new Response(null, { status: 429 }) });
  assert.deepEqual(response, { ok: false, error: "rateLimit" });
  const controller = new AbortController();
  controller.abort();
  const cancelled = await fetchQuote("600519", { signal: controller.signal, send: async (_, { signal }) => signal.throwIfAborted() });
  assert.deepEqual(cancelled, { ok: false, error: "cancelled" });
});

test("market batches keep correctly typed indices distinct from stocks and tolerate partial responses", async () => {
  const result = await fetchMarketQuotes(["sh000001", "sz399001", "sz000001", "sz000001", "sz000002", "sz000001,sh600519"], {
    send: async url => {
      assert.equal(url, "https://qt.gtimg.cn/q=sh000001,sz399001,sz000001,sz000002");
      return text(row("sh000001", { 1: "上证指数", 61: "ZS" }) + row("sz399001", { 61: "GP-A" })
        + row("sz000001", { 1: "平安银行" }) + row("sh600519") + 'v_pv_none_match="1";');
    },
  });
  assert.deepEqual([...result.keys()], ["sh000001", "sz000001"]);
  assert.equal(result.get("sh000001").name, "上证指数");
  assert.equal(result.get("sz000001").name, "平安银行");
});

test("one batch handles different index formats and a mixed-market watchlist", async () => {
  const quotes = await fetchMarketQuotes(["gzN225", "gzKS11", "hkHSI", "us.INX", "usAAPL"], { send: async url => {
    assert.equal(url, "https://qt.gtimg.cn/q=gzN225,gzKS11,hkHSI,us.INX,usAAPL");
    return text([
      'v_gzN225="N225~日经225指数~2026-12-02 14:30:01~60632.51~276.66~0.46~AP~";',
      'v_gzKS11="N225~错误行情~2026-12-02 14:32:50~5348.86~64.28~1.22~AP~";',
      row("hkHSI", { 0: "100", 2: "HSI", 30: "2026/12/02 17:01:07", 63: "ZS", 75: "HKD" }),
      row("us.INX", { 0: "200", 2: ".INX", 30: "2026-12-01 16:50:35", 35: "USD", 56: "ZS" }),
      row("usAAPL", { 0: "200", 2: "AAPL.OQ", 30: "2026-12-01 16:00:01", 35: "USD", 56: "GP" }),
    ].join("\n"));
  } });
  assert.deepEqual([...quotes.keys()], ["gzN225", "hkHSI", "us.INX", "usAAPL"]);
  assert.equal(quotes.get("gzN225").time, "2026-12-02T15:30:01+09:00");
  assert.equal(quotes.get("gzN225").price, 60632.51);
});
