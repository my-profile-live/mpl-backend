/* Origins that may call the API from a browser. Shared by CORS and by the control center's CSRF check. */

/* Static allow-list — always allowed regardless of env */
const STATIC_ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:3000",
  "https://mpl-frontend-liart.vercel.app",
];

if (process.env.NODE_ENV !== "production") {
  STATIC_ALLOWED_ORIGINS.push("http://10.231.40.193:5173");
}

/* Also read from env — comma-separated list, e.g.
   CLIENT_URL="https://app.example.com,https://staging.example.com" */
const ENV_ALLOWED_ORIGINS = (process.env.CLIENT_URL || "")
  .split(",")
  .map((s) => s.trim().replace(/\/$/, ""))    // strip trailing slash
  .filter(Boolean);

export const ALLOWED_ORIGINS = [
  ...new Set([...STATIC_ALLOWED_ORIGINS, ...ENV_ALLOWED_ORIGINS]),
];


/** Same rule the CORS middleware applies: the allow-list, plus preview hosts outside production. */
export function isAllowedOrigin(origin) {
  if (!origin) return true;
  const clean = String(origin).replace(/\/$/, "");
  if (ALLOWED_ORIGINS.includes(clean)) return true;
  return (
    process.env.NODE_ENV !== "production" &&
    (/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(clean) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(clean))
  );
}
