import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  use: { baseURL: "http://localhost:4322", launchOptions: { executablePath: process.env.CHROME_PATH } },
  projects: [
    { name: "server", testMatch: "server.spec.ts" },
    { name: "phone", testMatch: "page.spec.ts", use: { ...devices["Pixel 7"] } },
    { name: "tablet", testMatch: "page.spec.ts", use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: "desktop", testMatch: "page.spec.ts", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: "npx astro build --outDir dist-test && npx vite preview --outDir dist-test --port 4322 --strictPort",
    env: { PUBLIC_DEMO: "false" },
    url: "http://localhost:4322",
  },
});
