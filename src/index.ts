import "dotenv/config";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serveStatic } from "@hono/node-server/serve-static";
import { serve } from "@hono/node-server";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import type { HonoVariables } from "./types.js";
import { migrate } from "./db/migrate.js";
import { authRoutes } from "./routes/auth.js";
import { libraryRoutes } from "./routes/library.js";
import { sessionMiddleware } from "./middleware/session.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === "production";

const app = new Hono<{ Variables: HonoVariables }>();

// CORS
app.use("*", cors({ origin: "*", credentials: true }));

// Health
app.get("/health", (c) => c.json({ ok: true }));

// Auth routes (no session required)
app.route("/auth", authRoutes);

// Protected routes
app.use("/me/*", sessionMiddleware);
app.use("/library/*", sessionMiddleware);
app.route("/", libraryRoutes);

// Service status — which integrations are configured server-side
app.get("/status", sessionMiddleware, async (c) => {
  const appleConfigured = !!(
    process.env.APPLE_TEAM_ID &&
    process.env.APPLE_KEY_ID &&
    (process.env.APPLE_PRIVATE_KEY || process.env.APPLE_PRIVATE_KEY_PATH)
  );
  const discogsToken = !!process.env.DISCOGS_TOKEN;
  return c.json({ appleMusic: appleConfigured, discogsToken });
});

// Session check
app.get("/me", (c) => {
  const user = (c.var as any).user;
  if (!user) return c.json({ user: null });
  return c.json({
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      username: user.username,
      isAdmin: user.isAdmin,
    },
  });
});

// Wipe all user data
app.delete("/me/data", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const { db } = await import("./db/index.js");
  const { releases, watchlistArtists } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.delete(releases).where(eq(releases.userId, userId));
  await db.delete(watchlistArtists).where(eq(watchlistArtists.userId, userId));
  return c.json({ ok: true });
});

// Serve frontend SPA.
// Both src/ (tsx dev) and dist/ (compiled prod) sit one level under the project
// root, where BandRaven.html and br/ live — so the path is the same in both modes.
// (The old dev path resolve(__dirname,"..","..") pointed above the project root,
//  which 404'd every static asset under `npm run dev`.)
const publicDir = resolve(__dirname, "..");
app.use("/br/*", serveStatic({ root: publicDir }));
app.get("/app", (c) => c.redirect("/app.html"));
app.get("/app.html", (c) => {
  const path = resolve(publicDir, "BandRaven.html");
  const html = readFileSync(path, "utf-8");
  return c.html(html);
});
app.get("/", (c) => c.redirect("/app.html"));

// Error handling
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal server error" }, 500);
});

// Start
const PORT = parseInt(process.env.PORT || "3000");

async function start() {
  await migrate();
  serve({ fetch: app.fetch, port: PORT });
  console.log(`BandRaven API listening on port ${PORT}`);
}

start();
