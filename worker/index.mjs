// Cloudflare Worker 進入點：Cron 每分鐘跑一輪；/api/status 唯讀。公網沒有寫入路由。
import services from "../services.json";
import { runRound, buildStatus } from "./core.mjs";

const LIST = services.services;

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runRound(env.DB, LIST, Date.now(), fetch));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (url.pathname !== "/api/status") return new Response("Not Found", { status: 404 });
    try {
      const body = await buildStatus(env.DB, LIST, Date.now());
      return new Response(JSON.stringify(body), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=30",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      // 不把錯誤原文送出去（SPEC §4）；頁面收到 500 會顯示「暫無最新資料」
      return new Response('{"error":"unavailable"}', { status: 500, headers: { "Content-Type": "application/json" } });
    }
  },
};
