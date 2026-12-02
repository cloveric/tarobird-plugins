import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  forbidOnly: Boolean(process.env.CI),
  use: {
    locale: "zh-CN",
    timezoneId: "America/Los_Angeles",
    reducedMotion: "reduce",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "Chromium · narrow and light", use: { browserName: "chromium", viewport: { width: 280, height: 760 }, colorScheme: "light" } },
    { name: "WebKit · narrow and dark", use: { browserName: "webkit", viewport: { width: 320, height: 760 }, colorScheme: "dark" } },
    { name: "Firefox · desktop", use: { browserName: "firefox", headless: process.env.PW_FIREFOX_HEADED !== "1", viewport: { width: 900, height: 800 }, colorScheme: "light" } },
  ],
});
