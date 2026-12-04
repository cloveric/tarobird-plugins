# TaroBird plugins

Optional extensions and standalone downloads for [TaroBird](https://github.com/cloveric/tarobird).

The TaroBird marketplace uses the catalog compiled into the App. The Host downloads large catalog bundles such as Infinite Canvas.

For the standalone tools below, open the release, download the versioned `.html` file from **Assets**, and open the file in a browser. TaroBird 1.7.0 does not list these tools in its marketplace or load standalone HTML from a local folder.

计算器、汇率换算、词典、天气、股票行情、图片压缩和绘画板都可独立使用。打开下方对应的发布页，在 **Assets** 下载带版本号的 `.html`，再用浏览器打开。TaroBird 1.7.0 的插件市场尚无这些工具，开发者模式也暂不支持从本地导入这些 HTML。

## How a file is trusted

For marketplace extensions, TaroBird supports both its built-in catalog and the signed remote official catalog (`official-catalog.v1.json` + `official-catalog.v1.json.sig` under the `official-catalog-v1` release), signed with the TaroBird desktop update minisign key (`catalog:official-v1` + `catalog_version:<N>`). TaroBird verifies the catalog signature before trusting any entry and checks the exact `sizeBytes` and `SHA-256` of every downloaded artifact. See [`catalog/README.md`](catalog/README.md) for the machine-readable catalog specification (`catalog/official-catalog.spec.json`), build/verification tooling (`scripts/official-catalog.mjs`), and maintainer publishing checklist.

Standalone releases also publish their own size and SHA-256 for manual download verification.

## Extensions

| Extension | Release | Runs in |
| --- | --- | --- |
| Infinite Canvas | [`infinite-canvas-v1.0.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/infinite-canvas-v1.0.0) | Desktop App and desktop Chromium browsers |
| Calculator | [`calculator-v1.2.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/calculator-v1.2.0) | Standalone HTML. Works offline in a browser. |
| Currency Converter | [`currency-converter-v1.2.3`](https://github.com/cloveric/tarobird-plugins/releases/tag/currency-converter-v1.2.3) | Standalone HTML. Supports online refresh and offline conversion. |
| Dictionary | [`dictionary-v1.5.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/dictionary-v1.5.0) | Online lookup in a public English dictionary, Microsoft Azure Translator, DeepSeek, or Google Gemini. |
| Weather | [`weather-v1.3.2`](https://github.com/cloveric/tarobird-plugins/releases/tag/weather-v1.3.2) | Standalone HTML. Open-Meteo current conditions and three-day forecast. |
| Stock Quotes | [`a-share-v2.0.1`](https://github.com/cloveric/tarobird-plugins/releases/tag/a-share-v2.0.1) | Standalone HTML. Tencent quotes for five markets, a local watchlist, and two selectable benchmarks. |
| Image Compressor | [`image-compressor-v2.0.1`](https://github.com/cloveric/tarobird-plugins/releases/tag/image-compressor-v2.0.1) | Standalone HTML. Resize by percentage, width and height, or longest edge. Export as JPEG, PNG, WebP, or BMP. |
| Drawing Board | [`drawing-board-v2.1.1`](https://github.com/cloveric/tarobird-plugins/releases/tag/drawing-board-v2.1.1) | Standalone HTML. Textured brushes, layers, shapes, editable projects, and PNG export. |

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
