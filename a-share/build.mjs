import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { QUOTE_DOMAIN } from "./a-share-api.mjs";

const base = new URL(".", import.meta.url);
const outputDir = resolve(process.argv[2] ?? fileURLToPath(new URL("dist", base)));
const [template, api, ui] = await Promise.all(
  ["a-share-ui.html", "a-share-api.mjs", "a-share-ui.mjs"].map(name => readFile(new URL(name, base), "utf8")),
);
const marker = "<!-- a-share-script -->";
const apiImport = /^import \{ [^\n]+ \} from "\.\/a-share-api\.mjs";\n/.exec(ui);
if (template.split(marker).length !== 2 || !template.includes("<head>") || !apiImport) {
  throw new Error("Expected the a-share script marker and UI import");
}
const script = "\n" + api.trimEnd() + "\n\n" + ui.slice(apiImport[0].length).trim() + "\n";
if (/<\/script/i.test(script)) throw new Error("The inline a-share script contains a closing script tag");
const scriptHash = createHash("sha256").update(script).digest("base64");
const host = "https://" + QUOTE_DOMAIN;
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; connect-src ${host}; base-uri 'none'; form-action 'none'">`;
const html = template.replace("<head>", "<head>\n  " + csp)
  .replace(marker, () => `<script type="module">${script}</script>`);
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: base, encoding: "utf8" }).trim();
const version = "2.0.1";
const entry = `a-share-${version}.html`;
const manifest = {
  schemaVersion: 1,
  id: "cloveric.a-share",
  name: "Stock Quotes",
  nameZh: "股票行情",
  version,
  description: "Follow Mainland Chinese, Hong Kong, US, Japanese and Korean stocks, with a local watchlist and two selectable indices.",
  descriptionZh: "使用腾讯行情查询 A 股、港股、美股、日股和韩股，支持本地自选和两个可选大盘指数。",
  icon: "puzzle",
  source: { repository: "cloveric/tarobird-plugins", commit: revision },
  artifact: { sha256: createHash("sha256").update(html).digest("hex"), sizeBytes: Buffer.byteLength(html) },
  entry,
  platforms: ["desktop"],
  contributions: [{ kind: "side-panel", id: "a-share", title: "Stock Quotes", titleZh: "股票行情", icon: "puzzle" }],
  domains: [QUOTE_DOMAIN],
  capabilities: ["network.domains", "storage.device"],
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
