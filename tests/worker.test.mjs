// Worker 主流程測試：用 node:sqlite 執行真的 schema.sql，模擬 D1 介面。
import test from "node:test";
import assert from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { runRound, buildStatus, dayStatus, probeOne, USER_AGENT } from "../worker/core.mjs";

const SCHEMA = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");
const SERVICES = JSON.parse(readFileSync(new URL("../services.json", import.meta.url), "utf8")).services;

// D1 介面的最小模擬：prepare().bind().run()/all()/first()、batch()
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  const conv = sql => sql.replace(/\?(\d+)/g, "?$1");
  function stmt(sql, args = []) {
    return {
      bind: (...a) => stmt(sql, a),
      async run() { db.prepare(conv(sql)).run(...args); return { success: true }; },
      async all() { return { results: db.prepare(conv(sql)).all(...args) }; },
      async first() { return db.prepare(conv(sql)).get(...args) ?? null; },
      _exec() { db.prepare(conv(sql)).run(...args); },
    };
  }
  return {
    raw: db,
    prepare: sql => stmt(sql),
    async batch(list) {
      db.exec("BEGIN");
      try { list.forEach(s => s._exec()); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
}

// 依網址決定回應的假 fetcher
function fetcher(map) {
  return async (url, opt) => {
    fetcher.last = opt;
    const f = map[url] ?? map["*"];
    if (f === "tls") { const e = new Error("TLS handshake failed for host internal-name.example"); e.name = "TypeError"; throw e; }
    if (f === "timeout") { const e = new Error("timed out"); e.name = "TimeoutError"; throw e; }
    return { status: f };
  };
}

const T0 = Date.parse("2026-12-27T02:00:00Z");   // 台灣 10:00
const MIN = 60000;
const target = SERVICES[0];

async function rounds(db, n, startMs, map) {
  for (let i = 0; i < n; i++) await runRound(db, SERVICES, startMs + i * MIN, fetcher(map));
  return startMs + n * MIN;
}

test("① wrangler 等價：連敗 5 → 確認中（第 4 次還是正常）", async () => {
  const db = fakeD1();
  let t = await rounds(db, 4, T0, { [target.url]: 503, "*": 200 });
  let s = await buildStatus(db, SERVICES, t);
  assert.equal(s.services[0].status, "ok");
  t = await rounds(db, 1, t, { [target.url]: 503, "*": 200 });
  s = await buildStatus(db, SERVICES, t);
  assert.equal(s.services[0].status, "detect");
  assert.equal(s.services[1].status, "ok");
});

test("② 確認中後連好 3 → 解除（連好 2 還在確認中）", async () => {
  const db = fakeD1();
  let t = await rounds(db, 5, T0, { [target.url]: 503, "*": 200 });
  t = await rounds(db, 2, t, { "*": 200 });
  assert.equal((await buildStatus(db, SERVICES, t)).services[0].status, "detect");
  t = await rounds(db, 1, t, { "*": 200 });
  assert.equal((await buildStatus(db, SERVICES, t)).services[0].status, "ok");
});

test("白名單：TLS 失敗時 /api/status 看不到錯誤原文、狀態碼、主機名", async () => {
  const db = fakeD1();
  const t = await rounds(db, 6, T0, { [target.url]: "tls", [SERVICES[1].url]: 404, "*": 200 });
  const out = JSON.stringify(await buildStatus(db, SERVICES, t));
  for (const bad of ["TLS", "handshake", "internal-name", "TypeError", "404", "503", "http", "url", "error", "reason"]) {
    assert.ok(!out.includes(bad), "輸出含 " + bad);
  }
  const s = JSON.parse(out);
  assert.deepEqual(Object.keys(s).sort(), ["generated_at", "services"]);
  assert.deepEqual(Object.keys(s.services[0]).sort(), ["days", "id", "last_checked", "status"]);
  assert.equal(s.services[0].status, "detect");
  assert.equal(s.services[1].status, "detect");   // 非預期 404 算失敗
});

test("D1 也不存錯誤原文或狀態碼", async () => {
  const db = fakeD1();
  await rounds(db, 2, T0, { [target.url]: "tls", "*": 200 });
  const dump = JSON.stringify([
    db.raw.prepare("SELECT * FROM current").all(),
    db.raw.prepare("SELECT * FROM daily").all(),
    db.raw.prepare("SELECT * FROM meta").all(),
  ]);
  for (const bad of ["TLS", "internal-name", "200", "503"]) assert.ok(!dump.includes(bad), "D1 含 " + bad);
});

test("逾時算失敗、預期 401 不算失敗", async () => {
  const db = fakeD1();
  const svc = SERVICES.find(s => s.expect.includes(401));
  const t = await rounds(db, 5, T0, { [target.url]: "timeout", [svc.url]: 401, "*": 200 });
  const s = await buildStatus(db, SERVICES, t);
  assert.equal(s.services[0].status, "detect");
  assert.equal(s.services.find(x => x.id === svc.id).status, "ok");
});

test("固定 User-Agent、不跟轉址", async () => {
  const f = fetcher({ "*": 301 });
  const r = await probeOne(f, "https://example.org/");
  assert.equal(r.status, 301);
  assert.equal(fetcher.last.headers["User-Agent"], USER_AGENT);
  assert.equal(fetcher.last.redirect, "manual");
});

test("daily：同日取最差、輪數累加；確認中解除後當天仍記 detect", async () => {
  const db = fakeD1();
  let t = await rounds(db, 5, T0, { [target.url]: 503, "*": 200 });
  t = await rounds(db, 3, t, { "*": 200 });
  const row = db.raw.prepare("SELECT worst, rounds FROM daily WHERE id = ?").get(target.id);
  assert.equal(row.worst, "detect");
  assert.equal(row.rounds, 8);
  const other = db.raw.prepare("SELECT worst FROM daily WHERE id = ?").get(SERVICES[1].id);
  assert.equal(other.worst, "ok");
});

test("30 天格子：紀錄不到一半＝無資料；今天以到現在的分鐘數當分母", () => {
  const now = Date.parse("2026-12-27T04:00:00Z");     // 台灣 12:00 → 今天已過 721 分
  assert.equal(dayStatus({ worst: "ok", rounds: 361 }, "2026-12-27", "2026-12-27", now), "ok");
  assert.equal(dayStatus({ worst: "ok", rounds: 360 }, "2026-12-27", "2026-12-27", now), "nodata");
  assert.equal(dayStatus({ worst: "ok", rounds: 719 }, "2026-12-26", "2026-12-27", now), "nodata");
  assert.equal(dayStatus({ worst: "detect", rounds: 720 }, "2026-12-26", "2026-12-27", now), "detect");
  assert.equal(dayStatus(undefined, "2026-12-25", "2026-12-27", now), "nodata");
});

test("days 30 格、最後一格是台灣今天；沒資料的日子是 nodata", async () => {
  const db = fakeD1();
  const t = await rounds(db, 3, Date.parse("2026-12-26T16:00:00Z"), { "*": 200 });  // 台灣 12/27 00:00 起
  const s = await buildStatus(db, SERVICES, t);
  const days = s.services[0].days;
  assert.equal(days.length, 30);
  assert.equal(days[29].date, "2026-12-27");
  assert.equal(days[29].status, "ok");
  assert.equal(days[28].status, "nodata");
});

test("每天第一輪刪 90 天前的 daily", async () => {
  const db = fakeD1();
  db.raw.prepare("INSERT INTO daily VALUES (?, ?, 'ok', 1440)").run(target.id, "2026-09-27");
  db.raw.prepare("INSERT INTO daily VALUES (?, ?, 'ok', 1440)").run(target.id, "2026-09-28");
  await rounds(db, 1, T0, { "*": 200 });
  const dates = db.raw.prepare("SELECT date FROM daily WHERE id = ? ORDER BY date").all(target.id).map(r => r.date);
  assert.deepEqual(dates, ["2026-09-28", "2026-12-27"]);
});

test("漏跑：間隔 5 分鐘不影響連敗計數", async () => {
  const db = fakeD1();
  let t = await rounds(db, 3, T0, { [target.url]: 503, "*": 200 });
  const r = await runRound(db, SERVICES, t + 5 * MIN, fetcher({ [target.url]: 503, "*": 200 }));
  assert.equal(r.gap, true);
  const c = db.raw.prepare("SELECT fails, detect FROM current WHERE id = ?").get(target.id);
  assert.equal(c.fails, 4);
  assert.equal(c.detect, 0);
});
