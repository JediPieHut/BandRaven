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

// Serve frontend SPA
const publicDir = isProduction ? resolve(__dirname, "..", "public") : resolve(__dirname, "..", "..");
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
