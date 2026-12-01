import { serve } from "bun";
import index from "@/client/index.html";

const apiNotFound = () =>
  Response.json({ error: "Not Found" }, { status: 404 });

const server = serve({
  // ループバックだけで待ち受ける。Bun の既定の 0.0.0.0 だと、LAN に公開されてしまう。
  hostname: "127.0.0.1",

  routes: {
    // 未知の API のパスを、SPA の HTML に流さない。
    "/api": apiNotFound,
    "/api/*": apiNotFound,
    "/*": index,
  },

  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
});

console.log(`🚀 Server running at ${server.url}`);
