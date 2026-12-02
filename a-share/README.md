# China A-Share Quotes

Download the released HTML file and open it in a browser. Enter a six-digit
A-share ticker such as `600519`, `000001` or `920011`. You can include the
exchange prefix or suffix, for example `SZ000001` or `000001.SZ`. Beijing listings use their current
`920` codes. [Beijing Stock Exchange code conversion table](https://www.bse.cn/service/code_mapping.html)

If you only have the stock name, use the link on the search form to find its
code in Tencent's market center. [Tencent market center](https://stockapp.finance.qq.com/mstats/)

The compact quote card shows the latest available price, change and quote time.
Select **明细** to see previous close, open, high, low, volume and turnover.
Quote times are shown in Beijing time
(UTC+08:00). Use **刷新** to request another snapshot. If a refresh fails, the
last successful result stays visible with its original ticker and timestamp,
including when a lookup for another ticker fails.

Select **加入自选** on a quote to save the stock. Open **自选股** beside the
search area to see current prices and percentage changes, look up a stock,
or remove it. The browser stores the list
locally. Reopen the same HTML file in the same browser profile to find it
again. If storage is disabled, the page reports that the list lasts only for
the current page. The bottom panel shows the Shanghai Composite and Shenzhen
Component indices even before a stock is searched. While the page is visible,
the indices and the open watchlist refresh about every 30 seconds. The panel
also has a manual refresh button. Each quote shows the time supplied by
Tencent. If a quote can't be updated, its previous value and time stay visible
with an update notice.

An individual lookup requests one ticker. The market summary batches symbols
in requests to the same Tencent endpoint. The HTML decodes the
response as text using its declared character encoding and displays only the
selected quote fields. No account or API key is required. Prices and turnover
are in CNY. The volume unit follows Tencent's feed for that board, in lots
(手) or shares (股). [Tencent quote page](https://gu.qq.com/sh600519)

## Build and test

Use Node.js 22 or later. From the repository root, run

```sh
node --test a-share/a-share.test.mjs
node a-share/build.mjs
```

The build puts the HTML, release manifest and code licence in `a-share/dist/`.
The interface was designed by MBP-Neon.
