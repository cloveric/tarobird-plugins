import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { githubPublisher, withPublishLock } from "./github-official-release.mjs";
import { catalogFile, publishOfficialRelease, readReleasePackage, signatureFile } from "./publish-official-release.mjs";

const { values } = parseArgs({ options: {
  "bootstrap": { type: "boolean" },
  "tag": { type: "string" },
  "dist-dir": { type: "string" },
  "dry-run": { type: "boolean" },
  "publish": { type: "boolean" },
  "pubkey-file": { type: "string" },
  "secret-key-file": { type: "string" },
  "out-dir": { type: "string" },
} });

if (Boolean(values["dry-run"]) === Boolean(values.publish) ||
    !values["pubkey-file"] || !values["secret-key-file"] ||
    (values.bootstrap ? values.tag || values["dist-dir"] : !values.tag || !values["dist-dir"]) ||
    (values["out-dir"] && !values["dry-run"])) {
  throw new Error("Use exactly one of --dry-run or --publish, and --bootstrap or --tag <stable-tag> --dist-dir <package>. Supply --pubkey-file and --secret-key-file. --out-dir is optional for a dry run.");
}

const pubkeyText = (await readFile(values["pubkey-file"], "utf8")).trim();
const config = pubkeyText.startsWith("{") ? JSON.parse(pubkeyText) : undefined;
const publicKey = config ? config.plugins?.updater?.pubkey ?? config.updater?.pubkey : pubkeyText;
if (typeof publicKey !== "string" || !publicKey) throw new Error("The configured desktop updater public key is missing.");
const seed = JSON.parse(await readFile(new URL("../catalog/official-catalog.spec.json", import.meta.url), "utf8"));
const remote = githubPublisher();
const plugin = values.bootstrap ? undefined : await readReleasePackage(values["dist-dir"], values.tag, seed.entries);
const sign = async (bytes, comment) => {
  const directory = await mkdtemp(join(tmpdir(), "tarobird-official-sign-"));
  try {
    const manifest = join(directory, catalogFile), signature = join(directory, signatureFile);
    await writeFile(manifest, bytes, { mode: 0o600 });
    const result = spawnSync("minisign", ["-S", "-s", resolve(values["secret-key-file"]), "-m", manifest, "-x", signature, "-t", comment], { stdio: "inherit" });
    if (result.status !== 0) throw new Error("Minisign catalog signing failed before any release upload.");
    return readFile(signature);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const run = () => publishOfficialRelease({ remote, seed, plugin, publicKey, sign, dryRun: values["dry-run"] });
const result = values.publish ? await withPublishLock(run) : await run();
if (values["out-dir"] && result.bytes) {
  await mkdir(values["out-dir"]);
  await Promise.all([
    writeFile(join(values["out-dir"], catalogFile), result.bytes, { mode: 0o600 }),
    writeFile(join(values["out-dir"], signatureFile), result.sig, { mode: 0o600 }),
  ]);
}
console.log(JSON.stringify({
  mode: values.publish ? "publish" : "dry-run",
  changed: result.changed,
  catalogVersion: result.catalog.catalogVersion,
  entries: result.catalog.entries.map(entry => `${entry.manifest.id}@${entry.manifest.version}`),
}, null, 2));
