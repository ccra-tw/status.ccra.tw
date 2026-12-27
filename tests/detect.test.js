// PLAN 第 4 項：自動偵測判定序列（SPEC §3-1）。執行：node --test
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const d = require("../worker/detect.js");
const app = require("../app.js");

const OK = { status: 200 };
const BAD = { status: 503 };
const EXPECT = [200, 301, 302];

function run(seq, state = d.initState()) {
  for (const ok of seq) state = d.step(state, ok);
  return state;
}

test("① 連敗 5 → 確認中；連敗 4 還不是", () => {
  assert.strictEqual(run([false, false, false, false]).detect, false);
  assert.strictEqual(run([false, false, false, false, false]).detect, true);
});

test("② 確認中時連好 3 → 解除；連好 2 還不解除", () => {
  const s = run([false, false, false, false, false]);
  assert.strictEqual(run([true, true], s).detect, true);
  assert.strictEqual(run([true, true, true], s).detect, false);
});

test("③ 失敗 4＋成功 1 → 不告警、連敗歸零", () => {
  const s = run([false, false, false, false, true]);
  assert.strictEqual(s.detect, false);
  assert.strictEqual(s.fails, 0);
  assert.strictEqual(run([false, false, false, false], s).detect, false);
});

test("④ 確認中時連好 2＋失敗 1 → 不解除、連好歸零", () => {
  const s = run([false, false, false, false, false, true, true, false]);
  assert.strictEqual(s.detect, true);
  assert.strictEqual(s.oks, 0);
  assert.strictEqual(run([true, true], s).detect, true);
});

test("⑤ 逾時、連線錯誤、5xx、非預期 404 算失敗；預期 401 不算", () => {
  assert.strictEqual(d.isSuccess({ timeout: true }, EXPECT), false);
  assert.strictEqual(d.isSuccess({ error: true }, EXPECT), false);
  assert.strictEqual(d.isSuccess(BAD, EXPECT), false);
  assert.strictEqual(d.isSuccess({ status: 404 }, EXPECT), false);
  assert.strictEqual(d.isSuccess({ status: 401 }, EXPECT), false);
  assert.strictEqual(d.isSuccess({ status: 401 }, [200, 401, 403]), true);
  assert.strictEqual(d.isSuccess(OK, EXPECT), true);
  assert.strictEqual(d.isSuccess({ status: 302 }, EXPECT), true);
  assert.strictEqual(d.isSuccess(null, EXPECT), false);
});

test("⑥ 漏跑 5 分鐘：判為漏跑，計數不變", () => {
  const t0 = Date.parse("2026-12-27T03:00:00Z");
  assert.strictEqual(d.missed(t0, t0 + 60000), false);
  assert.strictEqual(d.missed(t0, t0 + 5 * 60000), true);
  const before = run([false, false, false]);
  // 漏跑期間沒有任何 step；恢復後下一次失敗接著算第 4、5 次
  const after = run([false, false], before);
  assert.strictEqual(after.fails, 5);
  assert.strictEqual(after.detect, true);
});

test("⑦ 人工事件結案時探測仍連敗 ≥5 → 頁面回到確認中", () => {
  const det = run([false, false, false, false, false, false]);
  assert.strictEqual(d.publicStatus(det), "detect");
  const now = Date.parse("2026-12-27T03:00:00Z");
  const api = app.checkApi(d.toApi(new Date(now).toISOString(), [
    { id: "ccra-web", status: d.publicStatus(det), last_checked: new Date(now).toISOString(), days: [] },
  ]), now);
  const open = [{ title: "t", service: "ccra-web", status: "down", step: "fixing", start: "2026-12-27T10:00+08:00" }];
  const closed = [{ ...open[0], step: "resolved", end: "2026-12-27T10:30+08:00" }];
  assert.strictEqual(app.serviceState("ccra-web", api, open), "down");
  assert.strictEqual(app.serviceState("ccra-web", api, closed), "detect");
});

test("白名單：/api/status 只有 SPEC §4 欄位，錯誤原文、狀態碼、主機名都不會出現", () => {
  const out = d.toApi("2026-12-27T03:00:00Z", [{
    id: "case-1919", status: "detect", last_checked: "2026-12-27T03:00:00Z",
    error: "TLS handshake failed: host internal-web01", code: 525, latency: 9999,
    server: "Microsoft-IIS/10.0", location: "https://internal/",
    days: [{ date: "2026-12-27", status: "detect", reason: "525 from internal-web01" }, { date: "2026-12-26", status: "weird" }],
  }]);
  const text = JSON.stringify(out);
  for (const bad of ["TLS", "internal", "525", "9999", "IIS", "reason", "latency", "weird"]) assert.ok(!text.includes(bad), bad);
  assert.deepStrictEqual(Object.keys(out), ["generated_at", "services"]);
  assert.deepStrictEqual(Object.keys(out.services[0]), ["id", "status", "last_checked", "days"]);
  assert.deepStrictEqual(Object.keys(out.services[0].days[0]), ["date", "status"]);
  assert.strictEqual(out.services[0].days[1].status, "nodata");
});
