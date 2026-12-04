import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign as signBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { catalogFile, catalogTag, downloadUrl, publishOfficialRelease, readReleasePackage, signatureFile } from "../scripts/publish-official-release.mjs";
import { verifyCatalogMinisign } from "../scripts/official-catalog.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const encode = value => Buffer.from(JSON.stringify(value));
const date = "2026-12-04T00:00:00.000Z";
const calculatorTag = "calculator-v1.2.0";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "official-release-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const releases = new Map();
  const commits = new Map([["main", { sha: "a".repeat(40), date }]]);
  let lastId = 0;
  const remote = {
    mutations: [],
    get: tag => releases.get(tag),
    hasArchive: () => [...releases.keys()].some(tag => tag.startsWith(catalogTag + "-archive-")),
    resolveCommit: tag => commits.get(tag),
    assertDraft(release, files) {
      if (!release.managed) throw new Error("Unmanaged draft");
      assert.deepEqual(files, release.files);
    },
    readPublic(tag, name, limit) {
      remote.onRead?.(tag, name);
      const release = releases.get(tag);
      const bytes = release?.files.get(name);
      assert.ok(!release?.draft && bytes && bytes.length <= limit, "missing or oversized public asset");
      return bytes;
    },
    stage(tag, _target, files) {
      remote.mutations.push(["stage", tag]);
      remote.onStage?.(tag);
      if (releases.has(tag)) {
        const known = releases.get(tag);
        remote.assertDraft(known, files);
        return known;
      }
      const release = { id: ++lastId, tag_name: tag, draft: true, prerelease: false, managed: true, files };
      releases.set(tag, release);
      return release;
    },
    move(id, tag, draft) {
      remote.mutations.push(["move", tag]);
      const before = [...releases.values()].find(release => release.id === id);
      assert.ok(before && (!releases.has(tag) || releases.get(tag).id === id));
      releases.delete(before.tag_name);
      releases.set(tag, { ...before, tag_name: tag, draft });
    },
    retryRead: read => read(),
  };
  const { publicKey: key, privateKey } = generateKeyPairSync("ed25519");
  const keyID = randomBytes(8);
  const publicKey = "untrusted comment: disposable test key\n" +
    Buffer.concat([Buffer.from("Ed"), keyID, key.export({ format: "der", type: "spki" }).subarray(-32)]).toString("base64");
  function sign(bytes, comment) {
    const raw = signBytes(null, createHash("blake2b512").update(bytes).digest(), privateKey);
    const global = signBytes(null, Buffer.concat([raw, Buffer.from(comment)]), privateKey);
    return Buffer.from(`untrusted comment: disposable test signature\n${Buffer.concat([Buffer.from("ED"), keyID, raw]).toString("base64")}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`);
  }

  const seed = { publishedAt: date, entries: [] };
  for (const [slug, tag] of [["calculator", calculatorTag], ["currency-converter", "currency-converter-v1.2.3"]]) {
    const folder = join(root, slug);
    execFileSync(process.execPath, [`${slug}/build.mjs`, folder]);
    const raw = await readFile(join(folder, "manifest.json"));
    const manifest = JSON.parse(raw);
    const html = await readFile(join(folder, manifest.entry));
    commits.set(tag, { sha: manifest.source.commit, date });
    releases.set(tag, { id: ++lastId, tag_name: tag, draft: false, prerelease: false, files: new Map([["manifest.json", raw], [manifest.entry, html]]) });
    seed.entries.push({
      releaseTag: tag, legacyManifestSha256: sha(raw), manifest: { ...manifest, official: true },
      download: { url: downloadUrl(tag, manifest.entry) },
      compatibility: { minClientVersion: "1.7.0", minHostVersion: "1.7.0", platforms: ["desktop"], runtimes: ["electron", "web-chromium"] },
    });
  }
  const options = { remote, seed, publicKey, sign };
  async function newerCalculator() {
    const tag = "calculator-v1.2.1";
    const folder = join(root, "calculator");
    const source = seed.entries[0].manifest;
    const entry = "calculator-1.2.1.html";
    const html = Buffer.concat([await readFile(join(folder, source.entry)), Buffer.from("\n<!-- Updated release -->\n")]);
    const manifest = { ...source, version: "1.2.1", entry, artifact: { sha256: sha(html), sizeBytes: html.length } };
    commits.set(tag, { sha: manifest.source.commit, date });
    await writeFile(join(folder, "manifest.json"), encode(manifest));
    await writeFile(join(folder, entry), html);
    return readReleasePackage(folder, tag, seed.entries);
  }
  return { options, remote, releases, newerCalculator, root };
}

test("bootstraps reviewed release bytes, then publishes and reads back an update once", async t => {
  const f = await fixture(t);
  const dry = await publishOfficialRelease({ ...f.options, dryRun: true });
  assert.deepEqual(f.remote.mutations, []);
  assert.deepEqual(dry.catalog.entries.map(entry => [entry.manifest.id, entry.manifest.official]), [
    ["tarobird.calculator", true], ["tarobird.currency-converter", true],
  ]);
  verifyCatalogMinisign(dry.bytes, dry.sig.toString("utf8"), f.options.publicKey, 1);

  await publishOfficialRelease(f.options);
  const activeFirst = f.releases.get(catalogTag);
  const plugin = await f.newerCalculator();
  const update = await publishOfficialRelease({ ...f.options, plugin });
  assert.equal(update.catalog.catalogVersion, 2);
  assert.deepEqual(update.catalog.entries.map(entry => entry.manifest.version), ["1.2.1", "1.2.3"]);
  assert.equal(f.releases.get(plugin.tag).draft, false);
  const active = f.releases.get(catalogTag);
  const firstArchive = [...f.releases.values()].find(release => release.id === activeFirst.id);
  assert.deepEqual(firstArchive.files, activeFirst.files);
  verifyCatalogMinisign(active.files.get(catalogFile), active.files.get(signatureFile).toString("utf8"), f.options.publicKey, 2);

  const count = f.remote.mutations.length;
  const retry = await publishOfficialRelease({ ...f.options, plugin });
  assert.equal(retry.changed, false);
  assert.equal(f.remote.mutations.length, count);
});

test("rejects unofficial, incompatible, tampered, draft and preview inputs", async t => {
  const f = await fixture(t);
  const dist = join(f.root, "calculator");
  const manifestFile = join(dist, "manifest.json");
  await assert.rejects(readReleasePackage(dist, calculatorTag, f.options.seed.entries), /declare official: true/);
  const plugin = await f.newerCalculator();
  const manifest = plugin.entry.manifest;
  await writeFile(manifestFile, encode({ ...manifest, platforms: ["phone"] }));
  await assert.rejects(readReleasePackage(dist, plugin.tag, f.options.seed.entries), /compatibility policy/);
  await writeFile(manifestFile, encode(manifest));
  const html = await readFile(join(dist, manifest.entry));
  await writeFile(join(dist, manifest.entry), Buffer.alloc(html.length));
  await assert.rejects(readReleasePackage(dist, plugin.tag, f.options.seed.entries), /SHA-256/);

  const legacy = f.releases.get(calculatorTag);
  legacy.draft = true;
  await assert.rejects(publishOfficialRelease(f.options), /public stable release/);
  legacy.draft = false;
  legacy.prerelease = true;
  await assert.rejects(publishOfficialRelease(f.options), /public stable release/);
  legacy.prerelease = false;
  legacy.files.set("manifest.json", encode(manifest));
  await assert.rejects(publishOfficialRelease(f.options), /Legacy manifest/);
  f.releases.set(plugin.tag, { tag_name: plugin.tag, draft: true, prerelease: false });
  await assert.rejects(publishOfficialRelease({ ...f.options, plugin }), /Unmanaged draft/);
  assert.deepEqual(f.remote.mutations, []);
});

test("a newly reviewed desktop package can be listed without editing the bootstrap index", async t => {
  const f = await fixture(t);
  const seed = { ...f.options.seed, entries: [f.options.seed.entries[1]] };
  const built = await f.newerCalculator();
  const plugin = await readReleasePackage(join(f.root, "calculator"), built.tag, seed.entries);
  assert.deepEqual(plugin.entry.compatibility.platforms, ["desktop"]);
  const published = await publishOfficialRelease({ ...f.options, seed, plugin });
  assert.deepEqual(published.catalog.entries.map(entry => entry.manifest.id), ["tarobird.currency-converter", "tarobird.calculator"]);
});

test("signing, upload, and readback failures preserve the previous pair and permit a retry", async t => {
  const f = await fixture(t);
  await publishOfficialRelease(f.options);
  const previous = f.releases.get(catalogTag);
  const plugin = await f.newerCalculator();
  const request = { ...f.options, plugin };
  const count = f.remote.mutations.length;
  await assert.rejects(publishOfficialRelease({ ...request, sign: () => { throw new Error("fixture signing failure"); } }), /signing failure/);
  assert.equal(f.remote.mutations.length, count);
  f.remote.onStage = tag => { if (tag === plugin.tag) throw new Error("fixture upload failure"); };
  await assert.rejects(publishOfficialRelease(request), /upload failure/);
  assert.deepEqual(f.releases.get(catalogTag), previous);
  delete f.remote.onStage;

  f.remote.onRead = tag => {
    if (tag === catalogTag && f.releases.get(tag).id !== previous.id) throw new Error("fixture public read failure");
  };
  await assert.rejects(publishOfficialRelease(request), /previous catalog state was restored/);
  assert.deepEqual(f.releases.get(catalogTag), previous);
  delete f.remote.onRead;
  const retried = await publishOfficialRelease(request);
  assert.equal(retried.catalog.catalogVersion, 2);
  assert.equal(retried.catalog.entries.length, 2);
  assert.equal([...f.releases.values()].filter(release => release.tag_name === plugin.tag).length, 1);
});
