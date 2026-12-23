import { defineConfig, fontProviders } from "astro/config";
import { loadEnv } from "vite";

const env = loadEnv(process.env.NODE_ENV ?? "production", process.cwd(), "");

/** @param {string} name @param {number[]} weights */
const localFont = (name, weights) => ({
  provider: fontProviders.local(),
  name,
  cssVariable: `--font-${name.toLowerCase()}`,
  fallbacks: ["sans-serif"],
  options: {
    variants: weights.map((weight) => ({
      weight,
      style: "normal",
      src: [`./src/assets/fonts/${name.toLowerCase()}-latin-${weight}-normal.woff2`],
    })),
  },
});

export default defineConfig({
  site: env.SITE_URL || undefined,
  // Lists every script and style in the page by its hash, so the browser refuses anything else.
  security: {
    csp: {
      directives: [
        "default-src 'none'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self'",
        "form-action 'self'",
        "base-uri 'none'",
      ],
    },
  },
  build: { inlineStylesheets: "always" },
  fonts: [
    localFont("Anton", [400]),
    localFont("Oswald", [500, 600]),
    localFont("Poppins", [400, 500, 600]),
  ],
});
