# TaroBird plugins

Optional extensions and standalone downloads for [TaroBird](https://github.com/cloveric/tarobird).

The TaroBird marketplace discovers the seven tools through a signed catalog. Infinite Canvas ships through TaroBird's separate Workbench extension release.

For standalone use, open the release, download the versioned `.html` file from **Assets**, and open it in a browser.

计算器、汇率换算、词典、天气、股票行情、图片压缩和绘画板都可独立使用。打开下方对应的发布页，在 **Assets** 下载带版本号的 `.html`，再用浏览器打开。TaroBird 插件市场通过签名目录提供这些工具。

The seven tool panels use the current TaroBird language (Simplified Chinese, English, or Japanese). The standalone HTML files use the browser language.

七款工具插件的界面跟随 TaroBird 主语言，支持简体中文、英语和日语。独立版 HTML 跟随浏览器语言。

## How a file is trusted

For marketplace extensions, TaroBird supports both its built-in catalog and the signed remote official catalog (`official-catalog.v1.json` + `official-catalog.v1.json.sig` under the `official-catalog-v1` release), signed with the TaroBird desktop update minisign key (`catalog:official-v1` + `catalog_version:<N>`). TaroBird verifies the catalog signature before trusting any entry and checks the exact `sizeBytes` and `SHA-256` of every downloaded artifact. See [`catalog/README.md`](catalog/README.md) for the machine-readable catalog specification (`catalog/official-catalog.spec.json`), build/verification tooling (`scripts/official-catalog.mjs`), and maintainer publishing checklist.

Standalone releases also publish their own size and SHA-256 for manual download verification.

## Extensions

| Extension | Release | Runs in |
| --- | --- | --- |
| Infinite Canvas | [`infinite-canvas-v1.0.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/infinite-canvas-v1.0.0) | Desktop App and desktop Chromium browsers |
| Calculator | [`calculator-v1.3.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/calculator-v1.3.0) | Standalone HTML. Works offline in a browser. |
| Currency Converter | [`currency-converter-v1.3.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/currency-converter-v1.3.0) | Standalone HTML. Supports online refresh and offline conversion. |
| Dictionary | [`dictionary-v1.6.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/dictionary-v1.6.0) | Online lookup in a public English dictionary, Microsoft Azure Translator, DeepSeek, or Google Gemini. |
| Weather | [`weather-v1.8.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/weather-v1.8.0) | Open-Meteo forecasts with city shortcuts and hourly charts. |
| Stock Quotes | [`a-share-v2.1.1`](https://github.com/cloveric/tarobird-plugins/releases/tag/a-share-v2.1.1) | Tencent quotes for five markets, with a watchlist and two benchmarks saved on this device. |
| Image Compressor | [`image-compressor-v2.1.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/image-compressor-v2.1.0) | Standalone HTML. Resize by percentage, width and height, or longest edge. Export as JPEG, PNG, WebP, or BMP. |
| Drawing Board | [`drawing-board-v2.2.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/drawing-board-v2.2.0) | Standalone HTML. Textured brushes, layers, shapes, editable projects, and PNG export. |

## Source and licences

Releases include the applicable licence and source links. Currency Converter includes a dated European Central Bank reference table. See [Calculator](calculator/), [Currency Converter](currency-converter/), [Dictionary](dictionary/), [Weather](weather/), [Stock Quotes](a-share/), [Image Compressor](image-compressor/), and [Drawing Board](drawing-board/) for source and build instructions.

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
