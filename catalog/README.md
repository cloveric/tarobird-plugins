# Official plugin catalog

TaroBird reads `official-catalog.v1.json` and `official-catalog.v1.json.sig` from the [official-catalog-v1 release](https://github.com/cloveric/tarobird-plugins/releases/tag/official-catalog-v1). The App and Host verify the signature with the existing desktop updater Minisign public key. They also verify the exact size and SHA-256 of each HTML bundle.

The checked-in spec and generated catalog pin the initial reviewed Calculator, Currency Converter and Weather releases. Their public manifests originally declared `official: false`. For those three exact releases, the publisher checks the recorded SHA-256 of the original manifest, the release tag's source commit and the HTML bytes before setting the catalog manifest's official flag. The historical assets stay intact. New releases must declare `official: true` in their own manifests.

## Publish a stable release

Prepare and review the package from the exact commit of its stable tag. For example, the current Calculator builder supports `node calculator/build.mjs /path/to/reviewed-package --official`. The shared standalone builder and the Weather builder accept the same flag. Run the package checks and push the reviewed plugin tag as part of release preparation.

On the maintainer's signing machine, run one command with the package, the ordinary desktop update signing key and its corresponding public configuration:

```sh
npm run release:official -- \
  --publish --tag calculator-v1.2.1 --dist-dir /path/to/reviewed-package \
  --pubkey-file /path/to/update-config.json --secret-key-file /path/to/updater.key
```

Use the tag matching the built manifest. Changing the entry or HTML for a published version requires a new version. The command accepts a desktop standalone plugin with an official repository source and a `tarobird.` or `cloveric.` ID. The default compatibility requires App and Host 1.7.0 or later, the official-catalog Host capability, and Electron or desktop Chromium. A new eligible plugin is added by releasing its package. The seed index does not need a new row.

The command acquires a repository publication lock, reads and verifies the current public catalog, validates the release and merges the new version into the verified entries. It signs and verifies the new catalog locally before uploading. It stages and verifies both catalog files on a draft, then publishes the plugin and checks its public manifest and HTML downloads. Finally it archives the previous catalog release intact, promotes the draft at the existing catalog tag, and reads both canonical public downloads back. Success requires byte equality and a valid signature.

For the initial catalog alone, replace the tag and package options with `--bootstrap`. For a local check, use `--dry-run` with a disposable test key and optional `--out-dir /path/to/new-output`. Dry runs read public source assets and sign locally. They perform no GitHub mutations. A dry run against an existing signed live catalog requires its trusted public key to read that catalog, so tests with unrelated keys use a simulated catalog.

## Retry and recovery

After a signing or draft upload failure, rerun the same command with the same package. The active catalog remains in place. The publisher resumes only its own matching drafts and verifies any already-uploaded files before proceeding. An already-public matching plugin release can be reused. A repeated successful release leaves the catalog version unchanged. Community assets, unrelated drafts and prereleases never enter the catalog implicitly.

The catalog tag must remain editable on GitHub. Its fixed URLs require moving the older release before promoting the staged pair. During that short transition a compatible Host can keep using its last verified catalog. A failed promotion or public readback attempts to restore the prior release and verifies the restored bytes. Archives retain the original pair. If rollback itself fails or the process stops mid-promotion, inspect the active release and archives using the tag and error output. Restore the last verified release to `official-catalog-v1` and verify both public downloads before clearing `official-catalog-publish-lock` and retrying. Never remove that lock while a publisher is running.

Once the signed catalog is live, refresh Marketplace on a compatible desktop. Look for the official mark and the explicit install or update action. Install, enable and update remain user decisions. The historical Calculator and Currency Converter bundles can calculate inside the isolated iframe. Their legacy browser clipboard and local-storage paths remain subject to sandbox restrictions. The published Currency Converter includes dated offline rates and manual conversion.
