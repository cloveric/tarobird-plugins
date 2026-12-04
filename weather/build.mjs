import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WEATHER_DOMAINS } from "./weather-api.mjs";

const base = new URL(".", import.meta.url);
const args = process.argv.slice(2);
const outputDir = resolve(args.find(arg => arg !== "--official") ?? fileURLToPath(new URL("dist", base)));
const [template, api, ui] = await Promise.all(
  ["weather-ui.html", "weather-api.mjs", "weather-ui.mjs"].map(name => readFile(new URL(name, base), "utf8")),
);
const marker = "<!-- weather-script -->";
const apiImport = 'import { findPlaces, loadWeather, normalizeCity } from "./weather-api.mjs";';
if (template.split(marker).length !== 2 || !template.includes("<head>") || !ui.startsWith(apiImport)) {
  throw new Error("Expected the weather script marker and UI import");
}
const script = "\n" + api.trimEnd() + "\n\n" + ui.slice(apiImport.length).trim() + "\n";
if (/<\/script/i.test(script)) throw new Error("The inline weather script contains a closing script tag");
const scriptHash = createHash("sha256").update(script).digest("base64");
const hosts = WEATHER_DOMAINS.map(domain => "https://" + domain).join(" ");
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; connect-src ${hosts}; base-uri 'none'; form-action 'none'">`;
const html = template.replace("<head>", "<head>\n  " + csp)
  .replace(marker, () => `<script type="module">${script}</script>`);
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: base, encoding: "utf8" }).trim();
const version = "1.3.2";
const entry = `weather-${version}.html`;
const manifest = {
  schemaVersion: 1,
  id: "cloveric.weather",
  name: "Weather",
  nameZh: "天气",
  version,
  description: "Look up current conditions and a three-day forecast from Open-Meteo, without an API key.",
  descriptionZh: "直接查询 Open-Meteo 当前天气和未来三天的预报，无需 API Key。",
  icon: "puzzle",
  source: { repository: "cloveric/tarobird-plugins", commit: revision },
  artifact: { sha256: createHash("sha256").update(html).digest("hex"), sizeBytes: Buffer.byteLength(html) },
  entry,
  platforms: ["desktop"],
  contributions: [{ kind: "side-panel", id: "weather", title: "Weather", titleZh: "天气", icon: "puzzle" }],
  domains: WEATHER_DOMAINS,
  capabilities: ["network.domains"],
  requiresHost: false,
  official: args.includes("--official"),
};
await mkdir(outputDir, { recursive: true });
await Promise.all([
  writeFile(join(outputDir, entry), html),
  writeFile(join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n"),
  copyFile(new URL("LICENSE", base), join(outputDir, "LICENSE")),
]);
console.log(`${entry}: ${manifest.artifact.sizeBytes} bytes, SHA-256 ${manifest.artifact.sha256}`);
