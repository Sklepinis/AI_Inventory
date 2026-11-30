import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev mode: requests are proxied to the FastAPI server (localhost:8000)
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    proxy: {
      "/api": "http://localhost:8000",
      "/media": "http://localhost:8000",
      "/ws": { target: "ws://localhost:8000", ws: true },
    },
  },
});
