import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export async function buildStandalone({
  directory, slug, version, title, titleZh, description, descriptionZh,
  modules, domains = [], capabilities, extras = [], inlineData = "", blobImages = false,
}) {
  const base = new URL(".", directory);
  const args = process.argv.slice(2);
  const official = args.includes("--official");
  const output = resolve(args.find(arg => arg !== "--official") ?? fileURLToPath(new URL("dist", base)));
  const marker = "<!-- standalone-script -->";
  const template = await readFile(new URL("template.html", base), "utf8");
  const scripts = await Promise.all(modules.map(file => readFile(new URL(file, base), "utf8")));
  // Modules are ordered by dependency and use local, single-line imports.
  const source = scripts.map(script => script.replace(/^import \{[^\r\n]+\} from "\.\/[^"\r\n]+";\r?\n|^import snapshot from "\.\/reference-snapshot\.json";\r?\n/gm, "").trim());
  if (!template.includes("<head>") || template.split(marker).length !== 2
    || source.some(script => /^import\s/m.test(script) || /<\/script/i.test(script))
    || /<\/script/i.test(inlineData)) {
    throw new Error("Expected a safe standalone template and local modules");
  }

  const script = "\n" + [inlineData, ...source].filter(Boolean).join("\n\n") + "\n";
  const hash = createHash("sha256").update(script).digest("base64");
  const connect = domains.length ? domains.map(domain => "https://" + domain).join(" ") : "'none'";
  const images = blobImages ? " img-src blob:;" : "";
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline';${images} connect-src ${connect}; base-uri 'none'; form-action 'none'">`;
  const html = template.replace("<head>", "<head>\n  " + csp)
    .replace(marker, () => `<script type="module">${script}</script>`);
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: base, encoding: "utf8" }).trim();
  const entry = `${slug}-${version}.html`;
  const manifest = {
    schemaVersion: 1,
    id: "tarobird." + slug,
    name: title,
    nameZh: titleZh,
    version,
    description,
    descriptionZh,
    icon: "puzzle",
    source: { repository: "cloveric/tarobird-plugins", commit },
    artifact: { sha256: createHash("sha256").update(html).digest("hex"), sizeBytes: Buffer.byteLength(html) },
    entry,
    platforms: ["desktop"],
    contributions: [{ kind: "side-panel", id: slug, title, titleZh, icon: "puzzle" }],
    domains,
    capabilities,
    requiresHost: false,
    official,
  };
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(join(output, entry), html),
    writeFile(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n"),
    ...["LICENSE", ...extras].map(file => copyFile(new URL(file, base), join(output, file))),
  ]);
  console.log(`${entry}: ${manifest.artifact.sizeBytes} bytes, SHA-256 ${manifest.artifact.sha256}`);
}
