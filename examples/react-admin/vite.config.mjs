import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { devToken } from "./dev-token.mjs";

export default defineConfig({
  plugins: [react(), devToken()],
});
