# Official Plugin Catalog (`official-catalog.v1.json`)

This directory holds the machine-readable source specification (`official-catalog.spec.json`) and generated catalog (`official-catalog.v1.json`) for TaroBird's online official plugin discovery (`cloveric/tarobird#385`).

## Publishing a Stable Plugin Release to the Official Catalog

TaroBird discovers newly listed official plugins and updates from the **`official-catalog-v1`** GitHub Release in `cloveric/tarobird-plugins`:

- `official-catalog.v1.json`: `https://github.com/cloveric/tarobird-plugins/releases/download/official-catalog-v1/official-catalog.v1.json`
- `official-catalog.v1.json.sig`: `https://github.com/cloveric/tarobird-plugins/releases/download/official-catalog-v1/official-catalog.v1.json.sig`

### Step-by-step Maintainer Checklist

1. **Build, verify, and publish the plugin's stable GitHub Release** first (for example `calculator-v1.2.0` containing `calculator-1.2.0.html`).
   ```sh
   npm run check
   ```
2. **Promote or update the entry in `catalog/official-catalog.spec.json`**:
   - Increment `catalogVersion` monotonically (TaroBird Hosts reject rollbacks).
   - Add or update the plugin entry with `slug`, `releaseTag`, and explicit `compatibility` bounds (`minClientVersion`, `minHostVersion`, `requiredHostCapabilities`, `platforms`, `runtimes`: `"electron"`, `"web-chromium"`, `"native-desktop"`, `"native-mobile"`, `"web"`).
3. **Rebuild and preflight-check `catalog/official-catalog.v1.json`**:
   ```sh
   npm run build:catalog
   npm run verify:catalog
   ```
   `build:catalog` reads each built `<slug>/dist/manifest.json` and HTML artifact, verifies exact `sizeBytes` and `SHA-256`, and validates the entire catalog against the same strict schema and download URL prefix enforced by the TaroBird Host.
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
