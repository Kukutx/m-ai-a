import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The server the dev server sends API calls to (design note §2.5 "Development"). Its PUBLIC_BASE_URL should be
// this dev server's address once the cookie session lands.
const api = process.env.CONSOLE_DEV_API ?? "http://localhost:3000";

export default defineConfig({
  // The permanent path on the server's address (design §9.1): fixed when building.
  base: "/console/",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
    // Hashed file names in one folder: the server answers 404 for a missing one, index.html for any other path.
    assetsDir: "assets",
    // No inline scripts or styles: the page rule is script-src 'self'.
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  server: {
    port: Number(process.env.CONSOLE_DEV_PORT ?? 5173),
    proxy: { "/v1": api, "/auth": api },
  },
});
