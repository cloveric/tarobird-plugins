# Official Plugin Catalog (`official-catalog.v1.json`)

This directory holds the machine-readable source specification (`official-catalog.spec.json`) and generated catalog (`official-catalog.v1.json`) for TaroBird's online official plugin discovery (`cloveric/tarobird#385`).

## Immutable Release Entries

Each entry in `catalog/official-catalog.spec.json` pins the **immutable manifest** (`source.commit`, exact `artifact.sha256`, exact `artifact.sizeBytes`), release tag, download URL, and compatibility bounds of a cut GitHub Release rather than reading mutable local `*/dist/` builds at test time. That ensures:

- Clean checkouts run `npm test` and `npm run verify:catalog` without pre-built `*/dist/` artifacts.
- Subsequent unrelated commits to this repository never drift `source.commit` or break reproducibility of earlier published plugin entries.

## Publishing a Stable Plugin Release to the Official Catalog

TaroBird discovers newly listed official plugins and updates from the **`official-catalog-v1`** GitHub Release in `cloveric/tarobird-plugins`:

- `official-catalog.v1.json`: `https://github.com/cloveric/tarobird-plugins/releases/download/official-catalog-v1/official-catalog.v1.json`
- `official-catalog.v1.json.sig`: `https://github.com/cloveric/tarobird-plugins/releases/download/official-catalog-v1/official-catalog.v1.json.sig`

### Step-by-step Maintainer Checklist

1. **Build, verify, and publish the plugin's stable GitHub Release** from the release commit first (for example `calculator-v1.2.0` containing `calculator-1.2.0.html`):
   ```sh
   npm run check
   ```
2. **Import the immutable release artifact into `catalog/official-catalog.spec.json`** (reads the built `<slug>/dist/manifest.json` + HTML bundle from the release build, verifies exact `sizeBytes` + `SHA-256`, pins its immutable `source.commit`, increments `catalogVersion`, and validates against TaroBird Host's exact schema):
   ```sh
   node scripts/official-catalog.mjs import-release \
     --spec catalog/official-catalog.spec.json \
     --slug calculator \
     --release-tag calculator-v1.2.0 \
     --compat-json '{"minClientVersion":"1.7.0","minHostVersion":"1.7.0","requiredHostCapabilities":["plugins.official-catalog.v1"],"platforms":["desktop"],"runtimes":["electron","web-chromium"]}' \
     --bump-version
   ```
3. **Rebuild and preflight-check `catalog/official-catalog.v1.json`**:
   ```sh
   npm run build:catalog
   npm run verify:catalog
   ```
4. **Sign offline with the TaroBird desktop update minisign key** (the same key used by desktop updates; never commit private keys or run production signing in CI):
   ```sh
   TRUSTED_COMMENT=$(node scripts/official-catalog.mjs trusted-comment --catalog catalog/official-catalog.v1.json)
   minisign -S -s /path/to/tarobird-update.key \
     -m catalog/official-catalog.v1.json \
     -x official-catalog.v1.json.sig \
     -t "$TRUSTED_COMMENT"
   ```
5. **Verify the signature locally** before uploading:
   ```sh
   node scripts/official-catalog.mjs verify \
     --catalog catalog/official-catalog.v1.json \
     --sig official-catalog.v1.json.sig \
     --pubkey-file /path/to/update-config.json
   ```
6. **Upload** `catalog/official-catalog.v1.json` and `official-catalog.v1.json.sig` to the `official-catalog-v1` GitHub Release.

> **Security invariants**: TaroBird verifies the minisign signature and `trusted comment` (`catalog:official-v1` + `catalog_version:<N>`) before trusting any entry, enforces exact `sizeBytes` + `SHA-256` on both Host and Client, never auto-installs/auto-enables/auto-updates, and falls back safely to the last verified or bundled catalog when offline or on signature failure.
