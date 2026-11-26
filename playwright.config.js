import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  use: {
    baseURL: "http://127.0.0.1:4173",
    browserName: "chromium",
    reducedMotion: "reduce"
  },
  webServer: {
    command: "node tests/server.cjs",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false
  }
});
