import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Tests need no Tailwind: the console's build config is not loaded here.
export default defineConfig({ plugins: [react()], test: { environment: "happy-dom", globals: true } });
