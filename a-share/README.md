# Stock Quotes

Download [the released HTML](https://github.com/cloveric/tarobird-plugins/releases/tag/a-share-v2.2.0) and open it in a browser. Choose a market
and enter a ticker. An explicit exchange suffix also selects a market.

| Market | Example inputs | Quote time |
| --- | --- | --- |
| Mainland China | `600519`, `000001.SZ`, `920011.BJ` | Beijing |
| Hong Kong | `00700`, `0700.HK` | Hong Kong |
| United States | `AAPL`, `BRK.B`, `MSFT.US` | US Eastern |
| Japan | `7203`, `285A.T` | Tokyo |
| South Korea | `005930`, `247540.KQ` | Seoul |

The compact quote card shows the latest available price, its currency,
change, and quote time. Quotes come from Tencent, require no login or API key,
and may be delayed. The app shows a delay notice on Japanese and Korean
quotes. **明细** expands open, high, low, previous close, volume, and turnover
when the source supplies them. After a valid price is displayed, a failed
refresh or a snapshot missing the latest price leaves the previous quote
visible with its original timestamp.

Select **加入自选** to follow stocks from different markets in one list.
With two or more saved stocks, filter by name, ticker, or exchange. Filtering
runs locally and leaves the saved list unchanged. Press Escape to clear it.
The bottom panel lets you choose any two supported indices, including
Shanghai Composite, Shenzhen Component, Hang Seng, S&P 500, Nikkei 225,
TOPIX, KOSPI and KOSDAQ. It starts with Shanghai and Shenzhen. While the
page is visible, the selected indices and expanded watchlist refresh about
every 30 seconds. Manual refresh also updates a collapsed watchlist.
In TaroBird, the watchlist and index choices are saved in the plugin's
device storage and restored when you reopen it. The standalone HTML keeps
these settings in browser storage for the same local file path and profile.

The market summary batches symbols on the same
[Tencent Quotes](https://stockapp.finance.qq.com/mstats/?id=indices) endpoint.
It decodes and validates the response as text. Tickers absent from the
provider's feed are reported as unavailable.

## Build and test

Use Node.js 22 or later. From the repository root, run

```sh
node --test a-share/a-share.test.mjs
node a-share/build.mjs
```

The build puts the HTML, release manifest and code licence in `a-share/dist/`.
The interface was designed by MBP-Neon.
