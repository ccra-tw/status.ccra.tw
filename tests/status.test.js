// PLAN 第 3 項：node --test tests/
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("../app.js");

const ROOT = path.join(__dirname, "..");
const SERVICES = JSON.parse(fs.readFileSync(path.join(ROOT, "services.json"), "utf8")).services;
const IDS = SERVICES.map(s => s.id);
const INC_DIR = path.join(ROOT, "incidents");

// 固定「現在」：2026-12-27 10:00 台灣時間
const NOW = Date.parse("2026-12-27T02:00:00Z");
const iso = ms => new Date(ms).toISOString();
const MIN = 60000;
function api(over = {}) {
  return Object.assign({
    generated_at: iso(NOW - MIN),
    services: IDS.map(id => ({ id, status: "ok", last_checked: iso(NOW - MIN), days: [{ date: "2026-12-27", status: "ok" }] }))
  }, over);
}

// ── 事件檔 ─────────────────────────────────────────────
const files = fs.readdirSync(INC_DIR).filter(f => f.endsWith(".json") && f !== "index.json");

test("incidents/ 每個事件檔都符合格式", () => {
  for (const f of files) {
    const raw = fs.readFileSync(path.join(INC_DIR, f), "utf8");
    let obj;
    assert.doesNotThrow(() => { obj = JSON.parse(raw); }, f + " 不是合法 JSON");
    assert.deepEqual(A.validateIncident(obj, IDS), [], f);
  }
});

test("incidents/index.json 列的檔與資料夾裡的檔一致", () => {
  const idx = JSON.parse(fs.readFileSync(path.join(INC_DIR, "index.json"), "utf8")).files;
  assert.deepEqual([...idx].sort(), [...files].sort());
});

test("main 的 incidents/ 不准有 test: true（測試事件只放 preview 分支）", { skip: (process.env.CF_PAGES_BRANCH || process.env.GITHUB_REF_NAME) === "preview" }, () => {
  for (const f of files) {
    const obj = JSON.parse(fs.readFileSync(path.join(INC_DIR, f), "utf8"));
    assert.notEqual(obj.test, true, f + " 有 test: true");
  }
});

test("格式檢查擋得下壞檔", () => {
  const good = JSON.parse(fs.readFileSync(path.join(INC_DIR, files[0]), "utf8"));
  const bad = [
    Object.assign({}, good, { title: "" }),
    Object.assign({}, good, { service: "nope" }),
    Object.assign({}, good, { status: "ok" }),
    Object.assign({}, good, { step: "done" }),
    Object.assign({}, good, { start: "2026-12-24 15:40" }),
    Object.assign({}, good, { end: "2026-12-23T00:00:00+08:00" }),
    Object.assign({}, good, { summary: { what: "x", impact: "y" } }),
    Object.assign({}, good, { step: "fixing" }),            // 有 end 卻不是結案
    Object.assign({}, good, { test: "yes" }),
    Object.assign({}, good, { html: "<b>x</b>" }),           // 不認得的欄位
    Object.assign({}, good, { updates: [{ at: "x", step: "found", text: "t" }] }),
    null, []
  ];
  for (const b of bad) assert.ok(A.validateIncident(b, IDS).length > 0, JSON.stringify(b));
});

// ── 過期判斷（SPEC §3-2）────────────────────────────────
test("過期：10 分鐘內算新鮮，超過 10 分鐘、未來超過 10 分鐘、格式錯都回 null", () => {
  assert.ok(A.checkApi(api(), NOW));
  assert.ok(A.checkApi(api({ generated_at: iso(NOW - 10 * MIN) }), NOW));
  assert.equal(A.checkApi(api({ generated_at: iso(NOW - 11 * MIN) }), NOW), null);
  assert.equal(A.checkApi(api({ generated_at: iso(NOW + 11 * MIN) }), NOW), null);
  assert.equal(A.checkApi(api({ generated_at: "昨天" }), NOW), null);
  assert.equal(A.checkApi(api({ services: "x" }), NOW), null);
  assert.equal(A.checkApi(null, NOW), null);
  assert.equal(A.checkApi("<html>", NOW), null);
});

test("過期時所有服務都是「暫無最新資料」，不是正常", () => {
  for (const id of IDS) assert.equal(A.serviceState(id, null, []), "stale");
});

test("API 裡不認得的服務狀態當成暫無最新資料；沒列到的服務也是", () => {
  const a = api(); a.services[0].status = "green"; a.services = a.services.slice(0, 5);
  const c = A.checkApi(a, NOW);
  assert.equal(A.serviceState(IDS[0], c, []), "stale");
  assert.equal(A.serviceState(IDS[5], c, []), "stale");
  assert.equal(A.serviceState(IDS[1], c, []), "ok");
});

// ── 人工事件優先（SPEC §3）─────────────────────────────
const inc = (o) => Object.assign({ title: "t", service: IDS[0], status: "partial", step: "fixing", start: "2026-12-27T08:00:00+08:00" }, o);

test("人工事件優先：進行中的人工事件蓋過自動偵測", () => {
  const c = A.checkApi(api(), NOW);
  assert.equal(A.serviceState(IDS[0], c, [inc({ status: "maint" })]), "maint");
  const d = api(); d.services[0].status = "detect";
  assert.equal(A.serviceState(IDS[0], A.checkApi(d, NOW), [inc({ status: "partial" })]), "partial");
  // API 過期時人工事件照常顯示
  assert.equal(A.serviceState(IDS[0], null, [inc({ status: "down" })]), "down");
});

test("結案的人工事件不再覆蓋，回到自動偵測（連敗中就是確認中）", () => {
  const d = api(); d.services[0].status = "detect";
  const closed = inc({ step: "resolved", end: "2026-12-27T09:00:00+08:00" });
  assert.equal(A.serviceState(IDS[0], A.checkApi(d, NOW), [closed]), "detect");
});

test("同一服務兩件進行中取最差", () => {
  const c = A.checkApi(api(), NOW);
  assert.equal(A.serviceState(IDS[0], c, [inc({ status: "maint" }), inc({ status: "down" })]), "down");
});

// ── 每日取最差、缺值不塗正常（SPEC §3、§3-2）──────────────
test("30 天：從 29 天前到今天，共 30 格", () => {
  const d = A.last30(NOW);
  assert.equal(d.length, 30);
  assert.equal(d[29], "2026-12-27");
  assert.equal(d[0], "2026-11-28");
});

test("缺值的日子是無資料，不塗正常；API 的 nodata 照樣是無資料", () => {
  const a = api(); a.services[0].days = [{ date: "2026-12-27", status: "ok" }, { date: "2026-12-25", status: "nodata" }];
  const m = Object.fromEntries(A.dayStates(IDS[0], A.checkApi(a, NOW), [], NOW));
  assert.equal(m["2026-12-27"], "ok");
  assert.equal(m["2026-12-26"], "nodata");
  assert.equal(m["2026-12-25"], "nodata");
  const stale = A.dayStates(IDS[0], null, [], NOW);
  assert.ok(stale.every(([, s]) => s === "nodata"));
});

test("有人工事件的日子照人工事件，同日取最差；維護中排在正常之後", () => {
  const evs = [
    inc({ status: "maint", start: "2026-12-20T10:00:00+08:00", end: "2026-12-21T02:00:00+08:00", step: "resolved", summary: { what: "a", impact: "b", prevent: "c" } }),
    inc({ status: "down", start: "2026-12-21T09:00:00+08:00", end: "2026-12-21T10:00:00+08:00", step: "resolved", summary: { what: "a", impact: "b", prevent: "c" } })
  ];
  const m = Object.fromEntries(A.dayStates(IDS[0], A.checkApi(api(), NOW), evs, NOW));
  assert.equal(m["2026-12-20"], "maint");
  assert.equal(m["2026-12-21"], "down");
  assert.equal(m["2026-12-22"], "nodata");
  assert.equal(A.worst("ok", "maint"), "maint");
  assert.equal(A.worst("maint", "detect"), "detect");
  assert.equal(A.worst("down", "partial"), "down");
});

test("進行中的人工事件一路算到今天；日期照台灣時間切", () => {
  const m = Object.fromEntries(A.dayStates(IDS[0], null, [inc({ start: "2026-12-25T23:30:00+08:00" })], NOW));
  assert.equal(m["2026-12-24"], "nodata");
  assert.equal(m["2026-12-25"], "partial");
  assert.equal(m["2026-12-27"], "partial");
  // UTC 12/25 16:30 ＝ 台灣 12/26 00:30
  const m2 = Object.fromEntries(A.dayStates(IDS[0], null, [inc({ start: "2026-12-25T16:30:00Z" })], NOW));
  assert.equal(m2["2026-12-25"], "nodata");
  assert.equal(m2["2026-12-26"], "partial");
});

// ── 輸出跳脫（SPEC §4）────────────────────────────────
test("app.js 不用 innerHTML／outerHTML／insertAdjacentHTML／document.write／eval", () => {
  const src = fs.readFileSync(path.join(ROOT, "app.js"), "utf8").replace(/\/\/.*$/gm, "");
  for (const bad of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"]) {
    assert.ok(!src.includes(bad), "app.js 出現 " + bad);
  }
});

test("index.html 沒有行內 script、也沒有 on* 事件屬性", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), "有行內 script");
  assert.ok(!/\son[a-z]+\s*=/i.test(html), "有 on* 屬性");
});
