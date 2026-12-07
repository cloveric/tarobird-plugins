import { buildStandalone } from "../scripts/build-standalone.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "calculator",
  version: "1.3.0",
  icon: "calculator",
  title: "Calculator",
  titleZh: "计算器",
  description: "Offline calculator with exact arithmetic, parentheses, percentages and keyboard input.",
  descriptionZh: "离线计算器，支持精确计算、括号、百分比和键盘输入。",
  modules: ["calculator.mjs", "messages.mjs", "controller.mjs", "app.mjs"],
  capabilities: ["clipboard.write"],
});
