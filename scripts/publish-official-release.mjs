import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { formatTrustedComment, validateOfficialCatalog, verifyCatalogMinisign } from "./official-catalog.mjs";

export const repository = "cloveric/tarobird-plugins";
export const catalogTag = "official-catalog-v1";
export const catalogFile = "official-catalog.v1.json";
export const signatureFile = catalogFile + ".sig";
export const downloadUrl = (tag, name) => `https://github.com/${repository}/releases/download/${tag}/${name}`;

const catalogLimit = 2 * 1024 * 1024;
const signatureLimit = 4096;
const manifestLimit = 64 * 1024;
const packageLimit = 64 * 1024 * 1024;
const desktopCompatibility = {
  minClientVersion: "1.7.0",
  minHostVersion: "1.7.0",
  requiredHostCapabilities: ["plugins.official-catalog.v1"],
  platforms: ["desktop"],
  runtimes: ["electron", "web-chromium"],
};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const parse = bytes => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
const same = (a, b) => isDeepStrictEqual(a, b);

function assertStable(release, tag) {
  if (!release || release.tag_name !== tag || release.draft || release.prerelease) {
    throw new Error(`Expected a public stable release at ${tag}. Drafts and prereleases are ineligible.`);
  }
}

async function readPublicPair(remote, tag, publicKey) {
  const [bytes, sig] = await Promise.all([
    remote.readPublic(tag, catalogFile, catalogLimit),
    remote.readPublic(tag, signatureFile, signatureLimit),
  ]);
  const catalog = validateOfficialCatalog(parse(bytes));
  verifyCatalogMinisign(bytes, sig.toString("utf8"), publicKey, catalog.catalogVersion);
  return { bytes, sig, catalog };
}

function verifyBytes(manifest, bytes) {
  if (bytes.length !== manifest.artifact.sizeBytes || digest(bytes) !== manifest.artifact.sha256.toLowerCase()) {
    throw new Error(`HTML size or SHA-256 differs from the manifest for ${manifest.id}`);
  }
}

function entryFor(manifest, policy, tag) {
  if (!manifest || typeof manifest !== "object") throw new Error("Expected a plugin release manifest object.");
  const slug = manifest.id?.split(".").at(-1);
  if (manifest.official !== true) throw new Error("Manifest must declare official: true. Rebuild with --official after review.");
  if (!/^(?:tarobird|cloveric)\.[a-z0-9-]+$/.test(manifest.id) || manifest.source?.repository !== repository) {
    throw new Error("Official publishing requires a TaroBird plugin ID and source from the official plugin repository.");
  }
  if (!same(manifest.platforms, policy?.manifest.platforms ?? desktopCompatibility.platforms) ||
      manifest.requiresHost !== (policy?.manifest.requiresHost ?? false)) {
    throw new Error("Manifest platforms or Host requirements conflict with the reviewed compatibility policy.");
  }
  if (!/^[a-z0-9-]+$/.test(slug) || tag !== `${slug}-v${manifest.version}` ||
      manifest.entry !== `${slug}-${manifest.version}.html`) {
    throw new Error("Manifest entry and release tag must match the plugin slug and stable version.");
  }
  const entry = { manifest, download: { url: downloadUrl(tag, manifest.entry) }, compatibility: policy?.compatibility ?? desktopCompatibility };
  validateOfficialCatalog({ schemaVersion: 1, catalogVersion: 1, repository, publishedAt: "2026-01-01T00:00:00.000Z", entries: [entry] });
  return entry;
}

async function verifyRelease(remote, release, tag, entry, expectedManifestBytes, legacyManifestSha256) {
  assertStable(release, tag);
  const [remoteManifest, html, commit] = await Promise.all([
    remote.readPublic(tag, "manifest.json", manifestLimit),
    remote.readPublic(tag, entry.manifest.entry, packageLimit),
    remote.resolveCommit(tag),
  ]);
  const manifest = parse(remoteManifest);
  if (legacyManifestSha256) {
    if (manifest.official !== false || digest(remoteManifest) !== legacyManifestSha256) {
      throw new Error(`Legacy manifest at ${tag} no longer matches the reviewed bytes.`);
    }
    manifest.official = true;
  }
  if (!same(manifest, entry.manifest) || (expectedManifestBytes && !remoteManifest.equals(expectedManifestBytes))) {
    throw new Error(`Published manifest at ${tag} differs from the release being cataloged.`);
  }
  if (commit.sha !== manifest.source.commit) throw new Error(`Tag ${tag} does not resolve to the manifest source commit.`);
  verifyBytes(entry.manifest, html);
}

export async function readReleasePackage(directory, tag, policies) {
  const manifestBytes = await readFile(join(directory, "manifest.json"));
  if (manifestBytes.length > manifestLimit) throw new Error("Manifest exceeds 64 KiB.");
  const manifest = parse(manifestBytes);
  const entry = entryFor(manifest, policies.find(item => item.manifest.id === manifest?.id), tag);
  const htmlPath = join(directory, basename(manifest.entry));
  if ((await stat(htmlPath)).size !== manifest.artifact.sizeBytes) throw new Error("Built HTML size differs from the official manifest.");
  const html = await readFile(htmlPath);
  verifyBytes(manifest, html);
  const files = new Map([["manifest.json", manifestBytes], [manifest.entry, html]]);
  for (const name of ["LICENSE", ...(manifest.id === "tarobird.currency-converter" ? ["ECB_DATA_NOTICE.txt"] : [])]) {
    const bytes = await readFile(join(directory, name));
    if (bytes.length > manifestLimit || bytes.length === 0) throw new Error(`Invalid release notice ${name}`);
    files.set(name, bytes);
  }
  return { tag, entry, files };
}

function compareVersion(a, b) {
  const high = a.split(".").map(BigInt), low = b.split(".").map(BigInt);
  for (let i = 0; i < 3; i++) if (high[i] !== low[i]) return high[i] > low[i] ? 1 : -1;
  return 0;
}

async function prepareCatalog(remote, seed, plugin, previous, commit) {
  const entries = new Map(previous?.catalog.entries.map(entry => [entry.manifest.id, entry]));
  for (const item of seed.entries) {
    if (entries.has(item.manifest.id) || plugin?.entry.manifest.id === item.manifest.id) continue;
    const entry = entryFor(item.manifest, item, item.releaseTag);
    if (entry.download.url !== item.download.url) throw new Error("Seed artifact URL does not match the pinned release tag.");
    await verifyRelease(remote, await remote.get(item.releaseTag), item.releaseTag, entry, undefined, item.legacyManifestSha256);
    entries.set(entry.manifest.id, entry);
  }
  if (plugin) {
    const current = entries.get(plugin.entry.manifest.id);
    const delta = current ? compareVersion(plugin.entry.manifest.version, current.manifest.version) : 1;
    if (delta < 0 || (delta === 0 && !same(current, plugin.entry))) {
      throw new Error("Catalog already contains this version with different metadata or a newer version. Cut a new stable version.");
    }
    entries.set(plugin.entry.manifest.id, plugin.entry);
  }
  const next = [...entries.values()];
  if (previous && same(previous.catalog.entries, next)) return previous;
  if (!next.length) throw new Error("Refusing to publish an empty official catalog.");
  // Stable across retries, even if the plugin release or staged catalog already exists.
  const time = Math.max(Date.parse(previous?.catalog.publishedAt ?? seed.publishedAt) + 1, Date.parse(commit.date));
  const catalog = validateOfficialCatalog({
    schemaVersion: 1,
    catalogVersion: (previous?.catalog.catalogVersion ?? 0) + 1,
    publishedAt: new Date(time).toISOString(),
    repository,
    entries: next,
  });
  const bytes = Buffer.from(JSON.stringify(catalog, null, 2) + "\n");
  if (bytes.length > catalogLimit) throw new Error("The new catalog exceeds the Host's 2 MiB limit.");
  return { catalog, bytes };
}

async function promoteCatalog(remote, previousRelease, previous, staged, next, publicKey) {
  const backupTag = previous && `${catalogTag}-archive-${previous.catalog.catalogVersion}-${digest(previous.bytes).slice(0, 12)}`;
  const candidateTag = staged.tag_name;
  const active = await remote.get(catalogTag);
  if (active?.id !== previousRelease?.id) throw new Error("Active catalog changed during preparation. Retry against the new catalog.");
  if (backupTag && await remote.get(backupTag)) throw new Error(`Catalog archive ${backupTag} already exists. Resolve the interrupted promotion before retrying.`);
  try {
    if (previousRelease) await remote.move(previousRelease.id, backupTag, false);
    await remote.move(staged.id, catalogTag, false);
    const published = await remote.retryRead(() => readPublicPair(remote, catalogTag, publicKey));
    if (!published.bytes.equals(next.bytes) || !published.sig.equals(next.sig)) {
      throw new Error("Public catalog or signature did not match the staged bytes.");
    }
  } catch (error) {
    try {
      const current = await remote.get(catalogTag);
      if (current?.id === staged.id) await remote.move(staged.id, candidateTag, true);
      else if (current && current.id !== previousRelease?.id) throw new Error("Unrecognized active release during rollback.");
      if (previousRelease && current?.id !== previousRelease.id) await remote.move(previousRelease.id, catalogTag, false);
      if (previous) {
        const restored = await remote.retryRead(() => readPublicPair(remote, catalogTag, publicKey));
        if (!restored.bytes.equals(previous.bytes) || !restored.sig.equals(previous.sig)) throw new Error("Restored bytes differ from the previous verified catalog.");
      }
    } catch (rollback) {
      const failure = new AggregateError([error, rollback], `Promotion and rollback failed. Inspect the active catalog and archive ${backupTag ?? "(first publication)"}.`);
      failure.recoveryRequired = true;
      throw failure;
    }
    throw new Error("Catalog promotion/readback failed. The previous catalog state was restored.", { cause: error });
  }
}

export async function publishOfficialRelease({ remote, seed, plugin, publicKey, sign, dryRun }) {
  const previousRelease = await remote.get(catalogTag);
  if (previousRelease) assertStable(previousRelease, catalogTag);
  else if (await remote.hasArchive()) throw new Error("The active catalog is missing but an archive exists. Restore it before retrying.");
  const previous = previousRelease ? await readPublicPair(remote, catalogTag, publicKey) : undefined;
  const commit = await remote.resolveCommit(plugin?.tag ?? "main");
  if (plugin && commit.sha !== plugin.entry.manifest.source.commit) throw new Error("Push the reviewed version tag pointing to the package source commit before publishing.");
  const existing = plugin && await remote.get(plugin.tag);
  if (existing?.prerelease) throw new Error("A prerelease cannot be promoted to the official catalog by this command.");
  if (existing?.draft) remote.assertDraft(existing, plugin.files);
  if (existing && !existing.draft) await verifyRelease(remote, existing, plugin.tag, plugin.entry, plugin.files.get("manifest.json"));

  const next = await prepareCatalog(remote, seed, plugin, previous, commit);
  if (next === previous && (!plugin || (existing && !existing.draft))) return { catalog: next.catalog, changed: false };
  if (next !== previous && previousRelease?.immutable) throw new Error("The catalog release is immutable. Its fixed download URLs cannot be promoted.");
  if (next !== previous) {
    next.sig = await sign(next.bytes, formatTrustedComment(next.catalog.catalogVersion));
    verifyCatalogMinisign(next.bytes, next.sig.toString("utf8"), publicKey, next.catalog.catalogVersion);
  }
  if (dryRun) return { catalog: next.catalog, bytes: next.bytes, sig: next.sig, changed: true };

  let stagedCatalog;
  if (next !== previous) {
    const stageTag = `${catalogTag}-candidate-${next.catalog.catalogVersion}-${digest(next.bytes).slice(0, 12)}`;
    stagedCatalog = await remote.stage(stageTag, commit.sha, new Map([[catalogFile, next.bytes], [signatureFile, next.sig]]));
  }
  if (plugin && (!existing || existing.draft)) {
    const stagedPlugin = await remote.stage(plugin.tag, commit.sha, plugin.files);
    await remote.move(stagedPlugin.id, plugin.tag, false);
    await remote.retryRead(async () => verifyRelease(remote, await remote.get(plugin.tag), plugin.tag, plugin.entry, plugin.files.get("manifest.json")));
  }
  if (stagedCatalog) await promoteCatalog(remote, previousRelease, previous, stagedCatalog, next, publicKey);
  return { catalog: next.catalog, changed: true };
}
