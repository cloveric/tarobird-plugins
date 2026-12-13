import { buildStandalone } from "../scripts/build-standalone.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "calculator",
  version: "1.4.0",
  icon: "calculator",
  title: "Calculator",
  titleZh: "计算器",
  description: "Calculate offline with exact arithmetic and reuse up to ten recent expressions during the session.",
  descriptionZh: "离线精确计算，支持括号、百分比、键盘输入和本次会话最近 10 条算式。",
  modules: ["calculator.mjs", "messages.mjs", "controller.mjs", "app.mjs"],
  capabilities: ["clipboard.write"],
});
