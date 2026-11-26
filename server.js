import "./src/config/loadEnv.js";
import dns from "node:dns";

// Public DNS is only needed for Atlas SRV lookups. Local MongoDB Community
// is a direct 127.0.0.1 connection and does not use it.
if (process.platform === "win32") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

import app from "./src/app.js";
import { connectDB } from "./src/config/db.js";
import { startSettings } from "./src/services/settings.js";
import { loadPlanCatalog } from "./src/services/planCatalog.js";
import { startHealthJob } from "./src/services/health.js";
import ErrorLog from "./src/models/ErrorLog.js";
import { recordBoot } from "./src/controllers/control/opsController.js";
import { syncRecords } from "./src/services/recordSync.js";

const PORT = process.env.PORT || 5000;

function assertRuntimeSecrets() {
  const secret = process.env.JWT_SECRET || "";
  const weak = new Set([
    "secret",
    "changeme",
    "jwt_secret",
    "your_jwt_secret",
    "password",
    "development",
  ]);
  if (secret.length < 32 || weak.has(secret.toLowerCase())) {
    console.error(
      "[server] JWT_SECRET must be a random value of at least 32 characters. Refusing to start."
    );
    process.exit(1);
  }
}

async function start() {
  assertRuntimeSecrets();
  await connectDB();
  await startSettings();
  await loadPlanCatalog().catch((err) => console.error("[plans] Using the built-in plans:", err.message));
  const server = app.listen(PORT, () => {
    console.log(`[server] MPL API running on http://localhost:${PORT}`);
  });

  const shutdown = (signal) => {
    console.log(`[server] ${signal} received, shutting down gracefully...`);
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  startHealthJob();
  recordBoot().catch(() => {});
  /* Older records get the defaults for fields added since, so the console and the app agree. Only fills gaps.
     In production it never runs on its own: live records change only when someone presses "Sync records now"
     (or RECORD_SYNC_ON_START=true is set). Locally it runs at every start. */
  if (process.env.NODE_ENV !== "production" || process.env.RECORD_SYNC_ON_START === "true") {
    syncRecords({ reason: "startup" }).catch((err) => console.error("[record-sync] failed:", err.message));
  }

  process.on("unhandledRejection", (err) => {
    console.error("[server] Unhandled rejection:", err);
    ErrorLog.create({ kind: "unhandled", message: String(err?.message || err).slice(0, 300), stack: String(err?.stack || "").slice(0, 1500) })
      .catch(() => {})
      .finally(() => server.close(() => process.exit(1)));
  });
}

start();
