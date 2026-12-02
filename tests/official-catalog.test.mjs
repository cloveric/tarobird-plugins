import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildCatalogFromSpec,
  formatTrustedComment,
  validateOfficialCatalog,
  verifyCatalogMinisign,
} from "../scripts/official-catalog.mjs";

function createTestKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const rawPub = spki.subarray(spki.length - 32);
  const keyId = randomBytes(8);
  const pubPayload = Buffer.concat([Buffer.from("Ed", "ascii"), keyId, rawPub]).toString("base64");
  const rawPublicKey = `untrusted comment: test pubkey\n${pubPayload}`;
  const encodedPublicKey = Buffer.from(`${rawPublicKey}\n`, "utf8").toString("base64");
  return { keyId, privateKey, encodedPublicKey, rawPublicKey };
}

function signTestCatalog(data, kp, trustedComment, algorithm = "ED", format = "tauri-b64") {
  const msg = algorithm === "ED" ? createHash("blake2b512").update(data).digest() : data;
  const rawSig = cryptoSign(null, msg, kp.privateKey);
  const globalSig = cryptoSign(null, Buffer.concat([rawSig, Buffer.from(trustedComment, "utf8")]), kp.privateKey);
  const sigLine = Buffer.concat([Buffer.from(algorithm, "ascii"), kp.keyId, rawSig]).toString("base64");
  const text = [
    "untrusted comment: test catalog sig",
    sigLine,
    `trusted comment: ${trustedComment}`,
    globalSig.toString("base64"),
  ].join("\n");
  return format === "raw" ? `${text}\n` : Buffer.from(`${text}\n`, "utf8").toString("base64");
}

test("checked-in official-catalog.v1.json matches official-catalog.spec.json and passes strict Host schema validation", async () => {
  const built = await buildCatalogFromSpec("catalog/official-catalog.spec.json");
  const committed = JSON.parse(await readFile("catalog/official-catalog.v1.json", "utf8"));
  validateOfficialCatalog(committed);
  assert.deepEqual(committed, built);
});

test("builds from real built calculator & weather dist artifacts, signs with a test key, and enforces strict Host schema parity", async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "tarobird-plugins-catalog-test-"));
  try {
    const calcDist = path.join(tmp, "calc-dist");
    const weatherDist = path.join(tmp, "weather-dist");
    execFileSync(process.execPath, ["calculator/build.mjs", calcDist], { stdio: "pipe" });
    execFileSync(process.execPath, ["weather/build.mjs", weatherDist], { stdio: "pipe" });

    const specPath = path.join(tmp, "spec.json");
    await writeFile(specPath, JSON.stringify({
      catalogVersion: 2,
      publishedAt: "2026-12-02T12:00:00Z",
      entries: [
        {
          slug: "calculator",
          distDir: calcDist,
          releaseTag: "calculator-v1.2.0",
          compatibility: {
            minClientVersion: "1.7.0",
            minHostVersion: "1.7.0",
            requiredHostCapabilities: ["plugins.official-catalog.v1"],
            platforms: ["desktop"],
            runtimes: ["electron", "web-chromium"],
          },
        },
        {
          slug: "weather",
          distDir: weatherDist,
          releaseTag: "weather-v1.3.2",
          compatibility: {
            minClientVersion: "1.7.0",
            runtimes: ["electron", "web-chromium"],
          },
        },
      ],
    }, null, 2), "utf8");

    const catalog = await buildCatalogFromSpec(specPath, { repoRoot: process.cwd() });
    assert.equal(catalog.catalogVersion, 2);
    assert.equal(catalog.entries.length, 2);
    assert.equal(catalog.entries[0].manifest.official, true);
    assert.equal(
      catalog.entries[0].download.url,
      "https://github.com/cloveric/tarobird-plugins/releases/download/calculator-v1.2.0/calculator-1.2.0.html",
    );

    const kp = createTestKeypair();
    const rawBytes = Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, "utf8");
    const comment = formatTrustedComment(catalog.catalogVersion);
    const sigB64 = signTestCatalog(rawBytes, kp, comment, "ED", "tauri-b64");
    const sigRaw = signTestCatalog(rawBytes, kp, comment, "Ed", "raw");

    assert.equal(verifyCatalogMinisign(rawBytes, sigB64, kp.encodedPublicKey, 2).algorithm, "ED");
    assert.equal(verifyCatalogMinisign(rawBytes, sigRaw, kp.rawPublicKey, 2).algorithm, "Ed");

    // Tampered payload, wrong key, and updater trusted comment replay are rejected.
    assert.throws(() => verifyCatalogMinisign(Buffer.from(`${rawBytes.toString("utf8")} `), sigB64, kp.encodedPublicKey, 2));
    assert.throws(() => verifyCatalogMinisign(rawBytes, sigB64, createTestKeypair().encodedPublicKey, 2));
    const updaterSig = signTestCatalog(rawBytes, kp, "timestamp:1\tversion:1.7.0\tfile:TaroBird.dmg");
    assert.throws(() => verifyCatalogMinisign(rawBytes, updaterSig, kp.encodedPublicKey, 2), /catalog:official-v1/);

    // Invalid runtime ("chromium" instead of "web-chromium"), unknown fields, and disallowed URLs are rejected!
    const badRuntime = structuredClone(catalog);
    badRuntime.entries[0].compatibility.runtimes = ["chromium"];
    assert.throws(() => validateOfficialCatalog(badRuntime), /invalid value "chromium"/);

    const extraField = structuredClone(catalog);
    extraField.entries[0].compatibility.unknownFlag = true;
    assert.throws(() => validateOfficialCatalog(extraField), /Unrecognized key "unknownFlag"/);

    const badUrl = structuredClone(catalog);
    badUrl.entries[0].download.url = "https://evil.example.test/calculator-1.2.0.html";
    assert.throws(() => validateOfficialCatalog(badUrl), /outside allowed official release prefix/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
