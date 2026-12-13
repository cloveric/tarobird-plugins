import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = new URL("../", import.meta.url);
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
const artifactRoot = process.argv[2] ? resolve(process.argv[2]) : undefined;

for (const slug of ["calculator", "currency-converter", "dictionary", "weather", "a-share", "image-compressor", "drawing-board"]) {
  const folder = artifactRoot ? join(artifactRoot, slug) : fileURLToPath(new URL(slug + "/dist/", repo));
  const manifest = JSON.parse(await readFile(join(folder, "manifest.json"), "utf8"));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.entry, slug + "-" + manifest.version + ".html");
  assert.deepEqual(manifest.source, { repository: "cloveric/tarobird-plugins", commit });

  const bytes = await readFile(join(folder, manifest.entry));
  assert.equal(bytes.length, manifest.artifact.sizeBytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), manifest.artifact.sha256);
  const html = bytes.toString("utf8");
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/i);
  assert.ok(policy, "Missing CSP in " + manifest.entry);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0][1], ' type="module"');
  assert.ok(html.indexOf(policy[0]) < scripts[0].index, "CSP must precede the script");
  const directives = new Map(policy[1].split(";").map(directive => {
    const [name, ...values] = directive.trim().split(/ +/);
    return [name, values];
  }));
  const scriptHash = createHash("sha256").update(scripts[0][2]).digest("base64");
  assert.deepEqual(directives.get("script-src"), ["'sha256-" + scriptHash + "'"]);
  assert.deepEqual(directives.get("connect-src"), manifest.domains.length
    ? manifest.domains.map(domain => "https://" + domain) : ["'none'"]);
  if (slug === "image-compressor" || slug === "drawing-board") {
    assert.deepEqual(manifest.domains, []);
  }
  if (slug === "image-compressor") {
    assert.deepEqual(directives.get("img-src"), ["blob:"]);
  }
  for (const name of ["default-src", "base-uri", "form-action"]) {
    assert.deepEqual(directives.get(name), ["'none'"]);
  }
  assert.equal(manifest.capabilities.includes("network.domains"), manifest.domains.length > 0);
  assert.match(await readFile(join(folder, "LICENSE"), "utf8"), /GNU AFFERO GENERAL PUBLIC LICENSE/);
  if (slug === "currency-converter") {
    const notice = await readFile(join(folder, "ECB_DATA_NOTICE.txt"), "utf8");
    assert.match(notice, /European Central Bank/);
    const snapshot = JSON.parse(await readFile(new URL("currency-converter/reference-snapshot.json", repo), "utf8"));
    assert.ok(notice.includes(snapshot.date), "The ECB data notice must match the bundled observation date");
  }
  console.log("Verified " + manifest.entry + " from " + commit.slice(0, 8));
}
