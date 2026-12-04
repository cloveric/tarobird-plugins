import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildCatalogFromSpec,
  formatTrustedComment,
  importReleaseIntoSpec,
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

test("checked-in official-catalog.v1.json matches official-catalog.spec.json without needing dist/ builds", async () => {
  const built = await buildCatalogFromSpec("catalog/official-catalog.spec.json");
  const committed = JSON.parse(await readFile("catalog/official-catalog.v1.json", "utf8"));
  validateOfficialCatalog(committed);
  assert.deepEqual(committed, built);
});

test("non-empty catalog stays reproducible across clean checkouts (no dist/) and unrelated commits, and enforces exact Host schema parity", async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "tarobird-plugins-catalog-test-"));
  try {
    const calcDist = path.join(tmp, "calc-dist");
    const weatherDist = path.join(tmp, "weather-dist");
    execFileSync(process.execPath, ["calculator/build.mjs", calcDist, "--official"], { stdio: "pipe" });
    execFileSync(process.execPath, ["weather/build.mjs", weatherDist, "--official"], { stdio: "pipe" });

    const specPath = path.join(tmp, "official-catalog.spec.json");
    await writeFile(specPath, JSON.stringify({
      schemaVersion: 1,
      catalogVersion: 1,
      publishedAt: "2026-12-02T12:00:00Z",
      repository: "cloveric/tarobird-plugins",
      entries: [],
    }, null, 2), "utf8");

    // 1. Import built calculator & weather releases into pinned spec (bumps catalogVersion to 2, then 3).
    const importedCalc = await importReleaseIntoSpec({
      specPath,
      slug: "calculator",
      distDir: calcDist,
      releaseTag: "calculator-v1.2.0",
      bumpVersion: true,
      compatibility: {
        minClientVersion: "1.7.0",
        minHostVersion: "1.7.0",
        requiredHostCapabilities: ["plugins.official-catalog.v1"],
        platforms: ["desktop"],
        runtimes: ["electron", "web-chromium"],
      },
    });
    await importReleaseIntoSpec({
      specPath,
      slug: "weather",
      distDir: weatherDist,
      releaseTag: "weather-v1.3.2",
      bumpVersion: true,
      compatibility: {
        minClientVersion: "1.7.0",
        runtimes: ["electron", "web-chromium"],
      },
    });

    const firstBuilt = await buildCatalogFromSpec(specPath);
    assert.equal(firstBuilt.catalogVersion, 3);
    assert.equal(firstBuilt.entries.length, 2);
    assert.equal(firstBuilt.entries[0].manifest.official, true);
    assert.equal(firstBuilt.entries[0].manifest.source.commit, importedCalc.entry.manifest.source.commit);
    assert.equal(
      firstBuilt.entries[0].download.url,
      "https://github.com/cloveric/tarobird-plugins/releases/download/calculator-v1.2.0/calculator-1.2.0.html",
    );

    // 2. Delete all dist/ directories (simulating clean CI checkout before `npm run build`) -> rebuild MUST succeed & match byte-for-byte!
    await rm(calcDist, { recursive: true, force: true });
    await rm(weatherDist, { recursive: true, force: true });
    const cleanCheckoutBuilt = await buildCatalogFromSpec(specPath);
    assert.deepEqual(cleanCheckoutBuilt, firstBuilt);

    // 3. Verify minisign signing (both ED base64 & Ed raw) + replay rejection.
    const kp = createTestKeypair();
    const rawBytes = Buffer.from(`${JSON.stringify(firstBuilt, null, 2)}\n`, "utf8");
    const comment = formatTrustedComment(firstBuilt.catalogVersion);
    const sigB64 = signTestCatalog(rawBytes, kp, comment, "ED", "tauri-b64");
    const sigRaw = signTestCatalog(rawBytes, kp, comment, "Ed", "raw");

    assert.equal(verifyCatalogMinisign(rawBytes, sigB64, kp.encodedPublicKey, 3).algorithm, "ED");
    assert.equal(verifyCatalogMinisign(rawBytes, sigRaw, kp.rawPublicKey, 3).algorithm, "Ed");

    assert.throws(() => verifyCatalogMinisign(Buffer.from(`${rawBytes.toString("utf8")} `), sigB64, kp.encodedPublicKey, 3));
    assert.throws(() => verifyCatalogMinisign(rawBytes, sigB64, createTestKeypair().encodedPublicKey, 3));
    const updaterSig = signTestCatalog(rawBytes, kp, "timestamp:1\tversion:1.7.0\tfile:TaroBird.dmg");
    assert.throws(() => verifyCatalogMinisign(rawBytes, updaterSig, kp.encodedPublicKey, 3), /catalog:official-v1/);

    // 4. Exhaustive Host schema parity negative checks (every rule matches src/client-protocol/plugins.ts & plugin-catalog.ts).
    const badContribId = structuredClone(firstBuilt);
    badContribId.entries[0].manifest.contributions[0].id = "calculator.main";
    assert.throws(() => validateOfficialCatalog(badContribId), /contributions\[0\]\.id invalid/);

    const badRuntime = structuredClone(firstBuilt);
    badRuntime.entries[0].compatibility.runtimes = ["chromium"];
    assert.throws(() => validateOfficialCatalog(badRuntime), /invalid value "chromium"/);

    const extraField = structuredClone(firstBuilt);
    extraField.entries[0].compatibility.unknownFlag = true;
    assert.throws(() => validateOfficialCatalog(extraField), /Unrecognized key "unknownFlag"/);

    const badAttrKey = structuredClone(firstBuilt);
    badAttrKey.entries[0].manifest.attribution = { author: "A", license: "MIT", sourceUrl: "https://example.test" };
    assert.throws(() => validateOfficialCatalog(badAttrKey), /Unrecognized key "sourceUrl"/);

    const validAttr = structuredClone(firstBuilt);
    validAttr.entries[0].manifest.attribution = {
      author: "TaroBird",
      license: "AGPL-3.0-only",
      homepage: "https://github.com/cloveric/tarobird-plugins",
      notice: "Test attribution",
    };
    assert.doesNotThrow(() => validateOfficialCatalog(validAttr));

    const badEntryScheme = structuredClone(firstBuilt);
    badEntryScheme.entries[0].manifest.entry = "https://evil.test/calc.html";
    assert.throws(() => validateOfficialCatalog(badEntryScheme), /safe relative path/);

    const badCommitLen = structuredClone(firstBuilt);
    badCommitLen.entries[0].manifest.source.commit = "a".repeat(41);
    assert.throws(() => validateOfficialCatalog(badCommitLen), /source\.commit/);

    const badDomainLen = structuredClone(firstBuilt);
    badDomainLen.entries[0].manifest.domains = ["a".repeat(161)];
    assert.throws(() => validateOfficialCatalog(badDomainLen), /domains\[\]/);

    const badDescLen = structuredClone(firstBuilt);
    badDescLen.entries[0].manifest.description = "x".repeat(321);
    assert.throws(() => validateOfficialCatalog(badDescLen), /description/);

    const badUrl = structuredClone(firstBuilt);
    badUrl.entries[0].download.url = "https://evil.example.test/calculator-1.2.0.html";
    assert.throws(() => validateOfficialCatalog(badUrl), /outside allowed official release prefix/);

    // Safe integer boundary parity with Host Zod .int(): MAX_SAFE_INTEGER passes, 2^53 is rejected.
    const maxSafe = structuredClone(firstBuilt);
    maxSafe.catalogVersion = Number.MAX_SAFE_INTEGER;
    assert.doesNotThrow(() => validateOfficialCatalog(maxSafe));

    const unsafeInt = structuredClone(firstBuilt);
    unsafeInt.catalogVersion = 9007199254740992;
    assert.throws(() => validateOfficialCatalog(unsafeInt), /positive safe integer/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("CLI executes import-release, build, trusted-comment, and verify cleanly from a path containing spaces", async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "tarobird plugins space test "));
  try {
    const spacedRoot = path.join(tmp, "repo with spaces");
    const spacedScripts = path.join(spacedRoot, "scripts");
    const spacedCatalog = path.join(spacedRoot, "catalog");
    const calcDist = path.join(spacedRoot, "calculator", "dist");
    await mkdir(spacedScripts, { recursive: true });
    await mkdir(spacedCatalog, { recursive: true });
    await copyFile("scripts/official-catalog.mjs", path.join(spacedScripts, "official-catalog.mjs"));
    execFileSync(process.execPath, ["calculator/build.mjs", calcDist, "--official"], { stdio: "pipe" });

    const specPath = path.join(spacedCatalog, "official-catalog.spec.json");
    const outPath = path.join(spacedCatalog, "official-catalog.v1.json");
    const sigPath = path.join(spacedCatalog, "official-catalog.v1.json.sig");
    const pubPath = path.join(spacedCatalog, "update-config.json");
    await writeFile(specPath, JSON.stringify({
      schemaVersion: 1,
      catalogVersion: 1,
      publishedAt: "2026-12-02T12:00:00Z",
      repository: "cloveric/tarobird-plugins",
      entries: [],
    }, null, 2), "utf8");

    const cli = path.join(spacedScripts, "official-catalog.mjs");
    const importOut = JSON.parse(execFileSync(process.execPath, [
      cli, "import-release",
      "--spec", specPath,
      "--slug", "calculator",
      "--release-tag", "calculator-v1.2.0",
      "--bump-version",
    ], { encoding: "utf8" }));
    assert.equal(importOut.ok, true);
    assert.equal(importOut.catalogVersion, 2);

    const buildOut = JSON.parse(execFileSync(process.execPath, [
      cli, "build", "--spec", specPath, "--out", outPath,
    ], { encoding: "utf8" }));
    assert.equal(buildOut.ok, true);
    assert.equal(buildOut.entries, 1);

    const tc = execFileSync(process.execPath, [
      cli, "trusted-comment", "--catalog", outPath,
    ], { encoding: "utf8" }).trim();
    assert.equal(tc, "catalog:official-v1\tcatalog_version:2\tfile:official-catalog.v1.json");

    const kp = createTestKeypair();
    const rawCatalog = await readFile(outPath);
    await writeFile(sigPath, signTestCatalog(rawCatalog, kp, tc, "ED", "raw"), "utf8");
    await writeFile(pubPath, JSON.stringify({ plugins: { updater: { pubkey: kp.encodedPublicKey } } }), "utf8");

    const verifyOut = JSON.parse(execFileSync(process.execPath, [
      cli, "verify", "--catalog", outPath, "--sig", sigPath, "--pubkey-file", pubPath,
    ], { encoding: "utf8" }));
    assert.equal(verifyOut.ok, true);
    assert.equal(verifyOut.catalogVersion, 2);
    assert.equal(verifyOut.signature.algorithm, "ED");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
