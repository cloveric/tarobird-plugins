# TaroBird plugins

Published files of optional extensions for [TaroBird](https://github.com/cloveric/tarobird).

This repository holds release files only. A TaroBird Host downloads a file from here when its owner installs an extension from the plugin marketplace in the App. Nothing here is installed unless the owner asks for it, and nothing here is an App or Host update.

## How a file is trusted

The App carries the exact size and SHA-256 of each extension file it offers. A downloaded file that does not match is refused and is neither saved nor run. Replacing a file in this repository therefore does not change what an installed App accepts.

## Extensions

| Extension | Release | Runs in |
| --- | --- | --- |
| Infinite Canvas | [`infinite-canvas-v1.0.0`](https://github.com/cloveric/tarobird-plugins/releases/tag/infinite-canvas-v1.0.0) | Desktop App and desktop Chromium browsers |

## Source and licences

The build recipes, patches and pinned upstream versions are in the main repository, under `integrations/`. Each release here includes the upstream licence and a `THIRD_PARTY_NOTICES.txt` for the bundled dependencies; the same notices are shown inside the installed extension.
