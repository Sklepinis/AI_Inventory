import { defineConfig } from "@playwright/test";
import path from "node:path";

/**
 * Browser tests: a fresh backend (own SQLite file, test accounts only) on :8010 and the
 * website on :5180, driven through the installed Microsoft Edge (no browser download).
 *   npm run e2e
 */
const py = path.join(".venv", process.platform === "win32" ? "Scripts" : "bin", "python");

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  timeout: 60_000,
  workers: 1, // the tests build on each other (owner -> organization -> admin -> user)
  reporter: [["list"]],
  use: { baseURL: "http://localhost:5180", channel: "msedge", trace: "retain-on-failure", viewport: { width: 1400, height: 900 } },
  webServer: [
    {
      cwd: "../backend",
      command: `${py} -c "import os; [os.remove(f) for f in ('e2e.db',) if os.path.exists(f)]" && ${py} -m uvicorn app.main:app --port 8010`,
      url: "http://localhost:8010/api/health",
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        DATABASE_URL: "sqlite:///./e2e.db", UPLOAD_DIR: "e2e_uploads", PRELOAD_MODEL: "false",
        SECRET_KEY: "e2e-only-secret-key-0123456789abcdef0123456789",
        ADMIN_EMAIL: "owner@example.com", ADMIN_PASSWORD: "owner-e2e-pass",
      },
    },
    {
      command: "npx vite --port 5180 --strictPort",
      url: "http://localhost:5180",
      reuseExistingServer: false,
      timeout: 60_000,
      env: { API_URL: "http://localhost:8010" },
    },
  ],
});
