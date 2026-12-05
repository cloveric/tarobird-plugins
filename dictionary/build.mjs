import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DICTIONARY_DOMAINS } from "./dictionary.mjs";

const base = new URL(".", import.meta.url);
const outputDir = resolve(process.argv[2] ?? fileURLToPath(new URL("dist", base)));
const [template, source] = await Promise.all([
  readFile(new URL("dictionary-ui.html", base), "utf8"),
  readFile(new URL("dictionary.mjs", base), "utf8"),
]);
const marker = "<!-- dictionary-script -->";
if (template.split(marker).length !== 2 || !template.includes("<head>") || /<\/script/i.test(source)) {
  throw new Error("Expected one inline script marker and a script safe to embed");
}
const hosts = DICTIONARY_DOMAINS.map(domain => "https://" + domain).join(" ");
const script = "\n" + source.trimEnd() + "\n";
const scriptHash = createHash("sha256").update(script).digest("base64");
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; connect-src ${hosts}; base-uri 'none'; form-action 'none'">`;
const html = template.replace("<head>", "<head>\n  " + csp)
  .replace(marker, () => `<script type="module">${script}</script>`);
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: base, encoding: "utf8" }).trim();
const version = "1.5.1";
const entry = `dictionary-${version}.html`;
const manifest = {
  schemaVersion: 1,
  id: "cloveric.dictionary",
  name: "Dictionary",
  nameZh: "词典",
  version,
  description: "Look up public English entries without a key, or select Microsoft Translator, DeepSeek, or Google Gemini.",
  descriptionZh: "免密钥查询公共英英词条，支持微软英汉词典、DeepSeek 和 Google Gemini。",
  icon: "dictionary",
  source: { repository: "cloveric/tarobird-plugins", commit: revision },
  artifact: { sha256: createHash("sha256").update(html).digest("hex"), sizeBytes: Buffer.byteLength(html) },
  entry,
  platforms: ["desktop"],
  contributions: [{ kind: "side-panel", id: "dictionary", title: "Dictionary", titleZh: "词典", icon: "dictionary" }],
  domains: DICTIONARY_DOMAINS,
  capabilities: ["clipboard.write", "network.domains"],
  requiresHost: false,
  official: false,
};
await mkdir(outputDir, { recursive: true });
await Promise.all([
  writeFile(join(outputDir, entry), html),
  writeFile(join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n"),
  copyFile(new URL("LICENSE", base), join(outputDir, "LICENSE")),
]);
console.log(`${entry}: ${manifest.artifact.sizeBytes} bytes, SHA-256 ${manifest.artifact.sha256}`);
