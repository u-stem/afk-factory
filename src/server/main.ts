import { serve } from "bun";
import index from "@/client/index.html";

const apiNotFound = () =>
  Response.json({ error: "Not Found" }, { status: 404 });

const server = serve({
  // Bind to loopback only; Bun defaults to 0.0.0.0, which exposes the server to the LAN.
  hostname: "127.0.0.1",

  routes: {
    // Unknown API paths must not fall through to the SPA.
    "/api": apiNotFound,
    "/api/*": apiNotFound,

    // Serve index.html for all unmatched routes.
    "/*": index,
  },

  development: process.env.NODE_ENV !== "production" && {
    // Enable browser hot reloading in development
    hmr: true,

    // Echo console logs from the browser to the server
    console: true,
  },
});

console.log(`🚀 Server running at ${server.url}`);
