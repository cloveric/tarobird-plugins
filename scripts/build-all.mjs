import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

for (const plugin of ["calculator", "currency-converter", "dictionary", "weather", "a-share"]) {
  const script = fileURLToPath(new URL("../" + plugin + "/build.mjs", import.meta.url));
  execFileSync(process.execPath, [script], { stdio: "inherit" });
}
