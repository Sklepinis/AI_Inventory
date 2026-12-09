import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev mode: requests are proxied to the FastAPI server (localhost:8000; API_URL overrides, e.g. for e2e tests)
const api = process.env.API_URL ?? "http://localhost:8000";
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    proxy: {
      "/api": api,
      "/media": api,
      "/ws": { target: api.replace(/^http/, "ws"), ws: true },
    },
  },
});
