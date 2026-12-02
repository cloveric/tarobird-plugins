# TaroBird plugins

Published files of optional extensions for [TaroBird](https://github.com/cloveric/tarobird).

This repository holds release files only. The App can install extensions from its plugin marketplace at the owner's request. The Host downloads large optional bundles such as Infinite Canvas, while the App carries lightweight bundles such as Calculator and Currency Converter. Some release files also run independently.

## How a file is trusted

The App carries the exact size and SHA-256 of each extension file it offers. A downloaded file that does not match is refused and is neither saved nor run. Replacing a file in this repository therefore does not change what an installed App accepts.

## Extensions

| Extension | Release | Runs in |
| --- | --- | --- |
| Infinite Canvas | [`infinite-canvas-v1.0.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/infinite-canvas-v1.0.0) | Desktop App and desktop Chromium browsers |
| Calculator | [`calculator-v1.0.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/calculator-v1.0.0) | TaroBird desktop builds with the Calculator entry. Standalone HTML runs offline in a browser. |
| Currency Converter | [`currency-converter-v1.0.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/currency-converter-v1.0.0) | TaroBird desktop builds with the Currency Converter entry. Standalone HTML supports online refresh and offline conversion. |

## Source and licences

The build recipes, patches and pinned upstream versions are in the main repository, under `integrations/`. Releases include the applicable licence and third-party notices for bundled dependencies. Currency Converter includes a dated reference rate table from the European Central Bank.
