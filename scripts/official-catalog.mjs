#!/usr/bin/env node
/**
 * Build and verify `official-catalog.v1.json` for cloveric/tarobird-plugins.
 *
 * Enforces exact parity with TaroBird Host's `officialPluginCatalogSchema`
 * (`src/client-protocol/plugin-catalog.ts`), URL allowlist, and minisign
 * verification (`src/hub/minisign.ts`).
 *
 * This CLI never publishes GitHub releases and never holds production signing keys.
 */
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const DEFAULT_REPOSITORY = "cloveric/tarobird-plugins";
const GITHUB_RELEASE_PREFIX = `https://github.com/${DEFAULT_REPOSITORY}/releases/download/`;
const STRICT_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,78}[a-z0-9]$/;
const CONTRIB_ID_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const COMMIT_RE = /^[a-f0-9]{7,64}$/i;
const MAX_SIG_BYTES = 4096;

const ALLOWED_PLATFORMS = new Set(["desktop", "phone"]);
const ALLOWED_RUNTIMES = new Set(["electron", "web-chromium", "native-desktop", "native-mobile", "web"]);
const ALLOWED_ICONS = new Set(["canvas", "notes", "clock", "puzzle", "sparkles", "code"]);
const ALLOWED_CONTRIB_KINDS = new Set(["workbench-item", "side-panel"]);
const ALLOWED_CAPABILITIES = new Set([
  "theme.read",
  "credentials.device",
  "files.export",
  "network.domains",
  "storage.device",
  "clipboard.write",
  "workbench.canvas",
  "chat.draft",
  "canvas.agent",
]);

function assertStrictKeys(obj, allowedKeys, label) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error(`${label} must be a plain object`);
  }
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      throw new Error(`Unrecognized key "${key}" in ${label}`);
    }
  }
}

function assertNonEmptyString(value, maxLen, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLen) {
    throw new Error(`${label} must be a non-empty string (<= ${maxLen} chars)`);
  }
}

export function assertAllowedDownloadUrl(rawUrl, allowedOrigins = new Set()) {
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error(`Invalid download URL: ${rawUrl}`); }
  if (url.username || url.password || url.hash) {
    throw new Error(`Download URL must not embed credentials or hash: ${rawUrl}`);
  }
  if (allowedOrigins.size > 0) {
    if (allowedOrigins.has(url.origin)) return url;
    throw new Error(`Download URL origin not allowed: ${rawUrl}`);
  }
  if (url.protocol !== "https:" || !url.toString().startsWith(GITHUB_RELEASE_PREFIX)) {
    throw new Error(`Download URL outside allowed official release prefix (${GITHUB_RELEASE_PREFIX}): ${rawUrl}`);
  }
  return url;
}

function validateManifest(manifest, index) {
  const prefix = `entries[${index}].manifest`;
  assertStrictKeys(manifest, new Set([
    "schemaVersion", "id", "name", "nameZh", "version", "description", "descriptionZh",
    "icon", "source", "attribution", "artifact", "entry", "platforms", "contributions",
    "domains", "capabilities", "requiresHost", "official",
  ]), prefix);
  if (manifest.schemaVersion !== 1) throw new Error(`${prefix}.schemaVersion must be 1`);
  if (manifest.official !== true) throw new Error(`${prefix}.official must be true`);
  if (typeof manifest.id !== "string" || !PLUGIN_ID_RE.test(manifest.id)) {
    throw new Error(`${prefix}.id is invalid: ${manifest.id}`);
  }
  assertNonEmptyString(manifest.name, 80, `${prefix}.name`);
  if (manifest.nameZh !== undefined) assertNonEmptyString(manifest.nameZh, 80, `${prefix}.nameZh`);
  if (typeof manifest.version !== "string" || !STRICT_SEMVER.test(manifest.version)) {
    throw new Error(`${prefix}.version must be stable semver (got ${manifest.version})`);
  }
  assertNonEmptyString(manifest.description, 280, `${prefix}.description`);
  if (manifest.descriptionZh !== undefined) assertNonEmptyString(manifest.descriptionZh, 280, `${prefix}.descriptionZh`);
  if (manifest.icon !== undefined && !ALLOWED_ICONS.has(manifest.icon)) {
    throw new Error(`${prefix}.icon invalid: ${manifest.icon}`);
  }
  assertStrictKeys(manifest.source, new Set(["repository", "commit"]), `${prefix}.source`);
  assertNonEmptyString(manifest.source.repository, 256, `${prefix}.source.repository`);
  if (typeof manifest.source.commit !== "string" || !COMMIT_RE.test(manifest.source.commit)) {
    throw new Error(`${prefix}.source.commit must be a 7-64 char hex commit SHA`);
  }
  if (manifest.attribution !== undefined) {
    assertStrictKeys(manifest.attribution, new Set(["author", "license", "sourceUrl"]), `${prefix}.attribution`);
    assertNonEmptyString(manifest.attribution.author, 120, `${prefix}.attribution.author`);
    assertNonEmptyString(manifest.attribution.license, 80, `${prefix}.attribution.license`);
    if (manifest.attribution.sourceUrl !== undefined) {
      assertNonEmptyString(manifest.attribution.sourceUrl, 512, `${prefix}.attribution.sourceUrl`);
    }
  }
  assertStrictKeys(manifest.artifact, new Set(["sha256", "sizeBytes"]), `${prefix}.artifact`);
  if (typeof manifest.artifact.sha256 !== "string" || !SHA256_HEX.test(manifest.artifact.sha256)) {
    throw new Error(`${prefix}.artifact.sha256 must be 64-char lowercase hex`);
  }
  if (!Number.isInteger(manifest.artifact.sizeBytes) || manifest.artifact.sizeBytes <= 0 || manifest.artifact.sizeBytes > 64 * 1024 * 1024) {
    throw new Error(`${prefix}.artifact.sizeBytes must be a positive integer <= 64 MiB`);
  }
  assertNonEmptyString(manifest.entry, 160, `${prefix}.entry`);
  if (manifest.entry.includes("..") || manifest.entry.startsWith("/")) {
    throw new Error(`${prefix}.entry must be a safe relative path`);
  }
  if (!Array.isArray(manifest.platforms) || manifest.platforms.length < 1 || manifest.platforms.length > 2) {
    throw new Error(`${prefix}.platforms must be a non-empty array of desktop/phone`);
  }
  for (const p of manifest.platforms) {
    if (!ALLOWED_PLATFORMS.has(p)) throw new Error(`${prefix}.platforms contains invalid value: ${p}`);
  }
  if (!Array.isArray(manifest.contributions) || manifest.contributions.length < 1 || manifest.contributions.length > 8) {
    throw new Error(`${prefix}.contributions must contain 1-8 items`);
  }
  for (let j = 0; j < manifest.contributions.length; j++) {
    const c = manifest.contributions[j];
    const cp = `${prefix}.contributions[${j}]`;
    assertStrictKeys(c, new Set(["kind", "id", "title", "titleZh", "icon"]), cp);
    if (!ALLOWED_CONTRIB_KINDS.has(c.kind)) throw new Error(`${cp}.kind invalid: ${c.kind}`);
    if (typeof c.id !== "string" || !CONTRIB_ID_RE.test(c.id)) throw new Error(`${cp}.id invalid: ${c.id}`);
    assertNonEmptyString(c.title, 80, `${cp}.title`);
    if (c.titleZh !== undefined) assertNonEmptyString(c.titleZh, 80, `${cp}.titleZh`);
    if (c.icon !== undefined && !ALLOWED_ICONS.has(c.icon)) throw new Error(`${cp}.icon invalid: ${c.icon}`);
  }
  if (!Array.isArray(manifest.domains) || manifest.domains.length > 32) {
    throw new Error(`${prefix}.domains must be an array (<= 32 items)`);
  }
  for (const d of manifest.domains) assertNonEmptyString(d, 255, `${prefix}.domains[]`);
  if (!Array.isArray(manifest.capabilities) || manifest.capabilities.length > 16) {
    throw new Error(`${prefix}.capabilities must be an array (<= 16 items)`);
  }
  for (const cap of manifest.capabilities) {
    if (!ALLOWED_CAPABILITIES.has(cap)) throw new Error(`${prefix}.capabilities contains invalid value: ${cap}`);
  }
  if (typeof manifest.requiresHost !== "boolean") {
    throw new Error(`${prefix}.requiresHost must be a boolean`);
  }
}

function validateCompatibility(compat, index) {
  if (compat === undefined) return;
  const prefix = `entries[${index}].compatibility`;
  assertStrictKeys(compat, new Set([
    "minClientVersion", "maxClientVersion", "minHostVersion", "maxHostVersion",
    "requiredHostCapabilities", "platforms", "runtimes",
  ]), prefix);
  for (const field of ["minClientVersion", "maxClientVersion", "minHostVersion", "maxHostVersion"]) {
    if (compat[field] !== undefined && (typeof compat[field] !== "string" || !STRICT_SEMVER.test(compat[field]))) {
      throw new Error(`${prefix}.${field} must be stable semver (got ${compat[field]})`);
    }
  }
  if (compat.requiredHostCapabilities !== undefined) {
    if (!Array.isArray(compat.requiredHostCapabilities) || compat.requiredHostCapabilities.length > 16) {
      throw new Error(`${prefix}.requiredHostCapabilities must be an array (<= 16)`);
    }
    for (const c of compat.requiredHostCapabilities) assertNonEmptyString(c, 128, `${prefix}.requiredHostCapabilities[]`);
  }
  if (compat.platforms !== undefined) {
    if (!Array.isArray(compat.platforms) || compat.platforms.length < 1 || compat.platforms.length > 2) {
      throw new Error(`${prefix}.platforms must be a non-empty array of desktop/phone`);
    }
    for (const p of compat.platforms) {
      if (!ALLOWED_PLATFORMS.has(p)) throw new Error(`${prefix}.platforms contains invalid value: ${p}`);
    }
  }
  if (compat.runtimes !== undefined) {
    if (!Array.isArray(compat.runtimes) || compat.runtimes.length < 1 || compat.runtimes.length > 5) {
      throw new Error(`${prefix}.runtimes must contain 1-5 valid runtime values`);
    }
    for (const r of compat.runtimes) {
      if (!ALLOWED_RUNTIMES.has(r)) {
        throw new Error(`${prefix}.runtimes contains invalid value "${r}" (allowed: ${[...ALLOWED_RUNTIMES].join(", ")})`);
      }
    }
  }
}

export function validateOfficialCatalog(catalog, allowedOrigins = new Set()) {
  assertStrictKeys(catalog, new Set([
    "schemaVersion", "catalogVersion", "publishedAt", "repository", "entries",
  ]), "catalog");
  if (catalog.schemaVersion !== 1) throw new Error("catalog.schemaVersion must be 1");
  if (!Number.isInteger(catalog.catalogVersion) || catalog.catalogVersion <= 0) {
    throw new Error("catalog.catalogVersion must be a positive integer");
  }
  assertNonEmptyString(catalog.publishedAt, 64, "catalog.publishedAt");
  if (Number.isNaN(Date.parse(catalog.publishedAt))) {
    throw new Error("catalog.publishedAt must be a valid ISO-8601 timestamp");
  }
  assertNonEmptyString(catalog.repository, 256, "catalog.repository");
  if (!Array.isArray(catalog.entries) || catalog.entries.length > 200) {
    throw new Error("catalog.entries must be an array (<= 200 items)");
  }
  const seen = new Set();
  for (let i = 0; i < catalog.entries.length; i++) {
    const entry = catalog.entries[i];
    assertStrictKeys(entry, new Set(["manifest", "download", "compatibility"]), `entries[${i}]`);
    validateManifest(entry.manifest, i);
    if (seen.has(entry.manifest.id)) {
      throw new Error(`Duplicate plugin ID in catalog: ${entry.manifest.id}`);
    }
    seen.add(entry.manifest.id);
    assertStrictKeys(entry.download, new Set(["url"]), `entries[${i}].download`);
    assertNonEmptyString(entry.download.url, 1024, `entries[${i}].download.url`);
    assertAllowedDownloadUrl(entry.download.url, allowedOrigins);
    validateCompatibility(entry.compatibility, i);
  }
  return catalog;
}

function decodeStrictBase64(value, label) {
  if (typeof value !== "string" || !value || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error(`Invalid base64 for ${label}`);
  }
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) throw new Error(`Non-canonical base64 for ${label}`);
  return bytes;
}

function decodeUtf8(bytes, label) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error(`Invalid UTF-8 for ${label}`); }
}

export function verifyCatalogMinisign(data, sigInput, pubkeyInput, expectedCatalogVersion) {
  const pubTrimmed = pubkeyInput.trim();
  if (!pubTrimmed || pubTrimmed.length > MAX_SIG_BYTES) throw new Error("Invalid minisign public key");
  const pubText = pubTrimmed.startsWith("untrusted comment:")
    ? pubTrimmed
    : decodeUtf8(decodeStrictBase64(pubTrimmed, "public key"), "public key").trim();
  const pubLines = pubText.split(/\r?\n/);
  if (pubLines.length !== 2 || !pubLines[0].startsWith("untrusted comment:")) throw new Error("Invalid minisign public key format");
  const pubBytes = decodeStrictBase64(pubLines[1], "public key payload");
  if (pubBytes.length !== 42 || pubBytes.subarray(0, 2).toString("ascii") !== "Ed") throw new Error("Unsupported minisign public key algorithm");
  const keyId = Buffer.from(pubBytes.subarray(2, 10));
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pubBytes.subarray(10)]),
    format: "der",
    type: "spki",
  });

  const sigTrimmed = sigInput.trim();
  if (!sigTrimmed || sigTrimmed.length > MAX_SIG_BYTES) throw new Error("Invalid minisign signature");
  const sigText = sigTrimmed.startsWith("untrusted comment:")
    ? sigTrimmed
    : decodeUtf8(decodeStrictBase64(sigTrimmed, "signature"), "signature");
  const lines = sigText.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines.length !== 4 || !lines[0].startsWith("untrusted comment:") || !lines[2].startsWith("trusted comment: ")) {
    throw new Error("Invalid minisign signature format");
  }
  const sigBytes = decodeStrictBase64(lines[1], "signature payload");
  const globalSig = decodeStrictBase64(lines[3], "global signature");
  const alg = sigBytes.subarray(0, 2).toString("ascii");
  if (sigBytes.length !== 74 || globalSig.length !== 64 || (alg !== "Ed" && alg !== "ED")) {
    throw new Error("Unsupported minisign signature algorithm or length");
  }
  if (!sigBytes.subarray(2, 10).equals(keyId)) throw new Error("Signature key ID does not match public key");
  const rawSig = sigBytes.subarray(10);
  const trustedComment = lines[2].slice("trusted comment: ".length);
  const msg = alg === "ED" ? createHash("blake2b512").update(data).digest() : data;
  if (!cryptoVerify(null, msg, key, rawSig)) throw new Error("Catalog minisign signature verification failed");
  if (!cryptoVerify(null, Buffer.concat([rawSig, Buffer.from(trustedComment, "utf8")]), key, globalSig)) {
    throw new Error("Catalog trusted comment global signature verification failed");
  }
  const fields = new Map();
  for (const token of trustedComment.split("\t")) {
    const colon = token.indexOf(":");
    if (colon <= 0) continue;
    const k = token.slice(0, colon);
    const v = token.slice(colon + 1);
    const arr = fields.get(k) ?? [];
    arr.push(v);
    fields.set(k, arr);
  }
  const cat = fields.get("catalog");
  const ver = fields.get("catalog_version");
  if (!cat || cat.length !== 1 || cat[0] !== "official-v1") {
    throw new Error("Trusted comment must bind exactly one catalog:official-v1 field");
  }
  if (!ver || ver.length !== 1 || ver[0] !== String(expectedCatalogVersion)) {
    throw new Error(`Trusted comment catalog_version does not match catalogVersion ${expectedCatalogVersion}`);
  }
  return { algorithm: alg, keyIdHex: keyId.toString("hex"), trustedComment };
}

export function formatTrustedComment(catalogVersion) {
  return `catalog:official-v1\tcatalog_version:${catalogVersion}\tfile:official-catalog.v1.json`;
}

export async function buildCatalogFromSpec(specPath, options = {}) {
  const allowedOrigins = new Set((options.allowOrigins ?? []).map((o) => new URL(o).origin));
  const resolvedSpec = path.resolve(specPath);
  const specDir = path.dirname(resolvedSpec);
  const repoRoot = path.resolve(options.repoRoot ?? path.resolve(specDir, ".."));
  const spec = JSON.parse(await readFile(resolvedSpec, "utf8"));
  const entries = [];

  for (const rawEntry of spec.entries ?? []) {
    let manifest;
    let downloadUrl = rawEntry.download?.url;

    if (rawEntry.slug) {
      const distDir = rawEntry.distDir
        ? path.resolve(specDir, rawEntry.distDir)
        : path.join(repoRoot, rawEntry.slug, "dist");
      const distManifest = JSON.parse(await readFile(path.join(distDir, "manifest.json"), "utf8"));
      const bundleBytes = await readFile(path.join(distDir, distManifest.entry));
      const sha256 = createHash("sha256").update(bundleBytes).digest("hex");
      const sizeBytes = bundleBytes.byteLength;
      if (distManifest.artifact?.sha256 !== sha256 || distManifest.artifact?.sizeBytes !== sizeBytes) {
        throw new Error(`Dist artifact digest/size mismatch for slug ${rawEntry.slug}`);
      }
      manifest = {
        ...distManifest,
        ...(rawEntry.manifestOverrides ?? {}),
        artifact: { sha256, sizeBytes },
        official: true,
      };
      if (!downloadUrl) {
        const tag = rawEntry.releaseTag ?? `${rawEntry.slug}-v${manifest.version}`;
        downloadUrl = `${GITHUB_RELEASE_PREFIX}${tag}/${manifest.entry}`;
      }
    } else {
      manifest = { ...rawEntry.manifest, official: true };
      if (rawEntry.bundleFile) {
        const bytes = await readFile(path.resolve(specDir, rawEntry.bundleFile));
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const sizeBytes = bytes.byteLength;
        if (manifest.artifact?.sha256 && manifest.artifact.sha256.toLowerCase() !== sha256) {
          throw new Error(`Bundle SHA-256 mismatch for ${manifest.id}`);
        }
        if (manifest.artifact?.sizeBytes && manifest.artifact.sizeBytes !== sizeBytes) {
          throw new Error(`Bundle sizeBytes mismatch for ${manifest.id}`);
        }
        manifest.artifact = { sha256, sizeBytes };
      }
    }

    entries.push({
      manifest,
      download: { url: downloadUrl },
      ...(rawEntry.compatibility ? { compatibility: rawEntry.compatibility } : {}),
    });
  }

  const catalog = {
    schemaVersion: 1,
    catalogVersion: spec.catalogVersion,
    publishedAt: spec.publishedAt ?? new Date().toISOString(),
    repository: spec.repository ?? DEFAULT_REPOSITORY,
    entries,
  };
  validateOfficialCatalog(catalog, allowedOrigins);
  return catalog;
}

function usage() {
  console.error(`Usage:
  node scripts/official-catalog.mjs build --spec <spec.json> --out <official-catalog.v1.json> [--allow-origin <origin>]
  node scripts/official-catalog.mjs verify --catalog <official-catalog.v1.json> [--sig <official-catalog.v1.json.sig> (--pubkey <key> | --pubkey-file <file>)] [--allow-origin <origin>]
  node scripts/official-catalog.mjs trusted-comment --catalog <official-catalog.v1.json>`);
  process.exit(1);
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { allowOrigins: [] };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const next = rest[i + 1];
    if (flag === "--spec") { opts.spec = next; i++; }
    else if (flag === "--out") { opts.out = next; i++; }
    else if (flag === "--catalog") { opts.catalog = next; i++; }
    else if (flag === "--sig") { opts.sig = next; i++; }
    else if (flag === "--pubkey") { opts.pubkey = next; i++; }
    else if (flag === "--pubkey-file") { opts.pubkeyFile = next; i++; }
    else if (flag === "--allow-origin") { opts.allowOrigins.push(next); i++; }
    else usage();
  }
  return { command, opts };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { command, opts } = parseArgs(process.argv.slice(2));
  if (command === "build") {
    if (!opts.spec || !opts.out) usage();
    const catalog = await buildCatalogFromSpec(opts.spec, { allowOrigins: opts.allowOrigins });
    await writeFile(path.resolve(opts.out), `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({
      ok: true,
      out: path.resolve(opts.out),
      catalogVersion: catalog.catalogVersion,
      entries: catalog.entries.length,
      trustedComment: formatTrustedComment(catalog.catalogVersion),
    }, null, 2));
  } else if (command === "verify") {
    if (!opts.catalog) usage();
    const allowedOrigins = new Set(opts.allowOrigins.map((o) => new URL(o).origin));
    const rawCatalog = await readFile(path.resolve(opts.catalog));
    const catalog = validateOfficialCatalog(JSON.parse(decodeUtf8(rawCatalog, "catalog")), allowedOrigins);
    let signature;
    if (opts.sig) {
      let pubkey = opts.pubkey ?? process.env.TAROBOT_UPDATE_PUBLIC_KEY ?? process.env.TAROCUB_UPDATE_PUBLIC_KEY;
      if (opts.pubkeyFile) {
        const rawFile = (await readFile(path.resolve(opts.pubkeyFile), "utf8")).trim();
        if (rawFile.startsWith("{")) {
          const parsed = JSON.parse(rawFile);
          pubkey = parsed?.updater?.pubkey ?? parsed?.plugins?.updater?.pubkey;
        } else {
          pubkey = rawFile;
        }
      }
      if (!pubkey) throw new Error("Missing --pubkey, --pubkey-file, or TAROBOT_UPDATE_PUBLIC_KEY");
      const sigText = await readFile(path.resolve(opts.sig), "utf8");
      signature = verifyCatalogMinisign(rawCatalog, sigText, pubkey, catalog.catalogVersion);
    }
    console.log(JSON.stringify({
      ok: true,
      catalogVersion: catalog.catalogVersion,
      entries: catalog.entries.length,
      ...(signature ? { signature } : {}),
    }, null, 2));
  } else if (command === "trusted-comment") {
    if (!opts.catalog) usage();
    const rawCatalog = JSON.parse(await readFile(path.resolve(opts.catalog), "utf8"));
    validateOfficialCatalog(rawCatalog);
    console.log(formatTrustedComment(rawCatalog.catalogVersion));
  } else {
    usage();
  }
}
