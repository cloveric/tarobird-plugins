# TaroBird plugins

Optional extensions and standalone downloads for [TaroBird](https://github.com/cloveric/tarobird).

The TaroBird marketplace uses the catalog compiled into the App. The Host downloads large catalog bundles such as Infinite Canvas. Standalone HTML releases can be downloaded and opened directly in a browser.

## How a file is trusted

For marketplace extensions, the App carries the exact size and SHA-256 it accepts. Standalone releases publish their own size and SHA-256 for download verification.

## Extensions

| Extension | Release | Runs in |
| --- | --- | --- |
| Infinite Canvas | [`infinite-canvas-v1.0.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/infinite-canvas-v1.0.0) | Desktop App and desktop Chromium browsers |
| Calculator | [`calculator-v1.2.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/calculator-v1.2.0) | Standalone HTML. Works offline in a browser. |
| Currency Converter | [`currency-converter-v1.2.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/currency-converter-v1.2.0) | Standalone HTML. Supports online refresh and offline conversion. |
| Dictionary | [`dictionary-v1.2.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/dictionary-v1.2.0) | Standalone HTML. Supports DeepSeek and Gemini. |
| Weather | [`weather-v1.2.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/weather-v1.2.0) | Standalone HTML. Current conditions and three-day forecast, with optional DeepSeek summaries. |
| China A-Share Quotes | [`a-share-v1.2.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/a-share-v1.2.0) | Standalone HTML. Shanghai, Shenzhen and Beijing A-share quotes from Tencent. |

## Source and licences

Releases include the applicable licence and source links. Currency Converter includes a dated European Central Bank reference table. See [Calculator](calculator/), [Currency Converter](currency-converter/), [Dictionary](dictionary/), [Weather](weather/) and [China A-Share Quotes](a-share/) for source and build instructions.

## Release checks

With Node.js 22 or later, run the same checks as GitHub Actions.

```sh
npm ci
npx playwright install chromium firefox webkit
npm run check
```

The browser suite opens the packaged HTML files in Chromium, WebKit and
Firefox. It checks keyboard use, narrow layouts, automated accessibility,
provider failures, credential isolation and data freshness. Network fixtures
keep these checks reproducible without credentials or paid API requests.
The package check verifies the source commit, SHA-256, file size, script
integrity and network allowlist.
