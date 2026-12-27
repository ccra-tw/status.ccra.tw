// CCRA 公開服務狀態頁（PLAN 第 2 項：讀 services.json＋incidents/＋/api/status）。
// 所有外部內容一律用 textContent 輸出，不用 innerHTML（SPEC §4）。
"use strict";

const STATE_TEXT = {
  ok: "正常", partial: "部分異常", down: "中斷", maint: "維護中",
  detect: "偵測到異常，確認中", stale: "暫無最新資料", nodata: "無資料"
};
// 30 天格子用的短字（格子很小，念出來也要短）。
const DAY_TEXT = { ok: "正常", partial: "部分異常", down: "中斷", maint: "維護中", detect: "確認中", nodata: "無資料" };
// 每日取最差（SPEC §3、§5-3：維護中不算異常，排在正常之後）。
const RANK = { ok: 0, maint: 1, detect: 2, partial: 3, down: 4 };
const STEPS = [
  ["found", "發現"], ["investigating", "調查"], ["fixing", "處理中"], ["monitoring", "觀察"], ["resolved", "結案"]
];
const STALE_MS = 10 * 60 * 1000;   // SPEC §3-2：超過 10 分鐘算過期
const POLL_MS = 60 * 1000;
const TW = 8 * 3600 * 1000;

// Date → 台灣時間各欄位（不依賴瀏覽器時區）。
function tw(d) {
  const t = new Date(d.getTime() + TW);
  const p = n => String(n).padStart(2, "0");
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), hh: p(t.getUTCHours()), mm: p(t.getUTCMinutes()),
           ymd: t.getUTCFullYear() + "-" + p(t.getUTCMonth() + 1) + "-" + p(t.getUTCDate()) };
}
function parse(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}
// 「12/24 15:40」
function fmt(iso) { const d = parse(iso); if (!d) return ""; const t = tw(d); return t.m + "/" + t.d + " " + t.hh + ":" + t.mm; }
// 「2026-12-24 15:40」
function fmtFull(d) { const t = tw(d); return t.ymd + " " + t.hh + ":" + t.mm; }

function el(tag, attrs, text) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  return e;
}

async function getJSON(path) {
  const r = await fetch(path, { cache: "no-store" });
  if (!r.ok) throw new Error(path + " " + r.status);
  return r.json();
}

// /api/status 檢查格式、新鮮度；不合格回 null（＝全部暫無最新資料）。
function checkApi(api, now) {
  if (!api || typeof api !== "object" || !Array.isArray(api.services)) return null;
  const g = parse(api.generated_at);
  if (!g || now - g.getTime() > STALE_MS || g.getTime() - now > STALE_MS) return null;
  const byId = {};
  for (const s of api.services) {
    if (!s || typeof s.id !== "string") continue;
    const days = {};
    if (Array.isArray(s.days)) for (const x of s.days) {
      if (x && typeof x.date === "string" && (x.status === "ok" || x.status === "detect" || x.status === "nodata")) days[x.date] = x.status;
    }
    byId[s.id] = { status: s.status === "ok" || s.status === "detect" ? s.status : "stale", days };
  }
  return { generated: g, byId };
}

function isOpen(i) { return i.step !== "resolved" && !i.end; }

// 事件檔格式檢查（tests/ 與頁面共用）：回傳錯誤訊息陣列，空陣列＝合格。頁面只顯示合格的事件。
const ISO_TZ = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/;
function validateIncident(i, serviceIds) {
  const e = [];
  if (!i || typeof i !== "object" || Array.isArray(i)) return ["不是 JSON 物件"];
  if (typeof i.title !== "string" || !i.title.trim()) e.push("title 必填");
  if (!serviceIds.includes(i.service)) e.push("service 不在 services.json：" + i.service);
  if (!["partial", "down", "maint"].includes(i.status)) e.push("status 只能是 partial／down／maint");
  if (!STEPS.some(x => x[0] === i.step)) e.push("step 只能是 found／investigating／fixing／monitoring／resolved");
  if (typeof i.start !== "string" || !ISO_TZ.test(i.start)) e.push("start 要是帶時區的 ISO 時間");
  if (i.end !== undefined && (typeof i.end !== "string" || !ISO_TZ.test(i.end))) e.push("end 要是帶時區的 ISO 時間");
  if (ISO_TZ.test(i.start || "") && ISO_TZ.test(i.end || "") && parse(i.end) < parse(i.start)) e.push("end 早於 start");
  if (i.step === "resolved") {
    if (!i.end) e.push("結案要有 end");
    const s = i.summary || {};
    for (const k of ["what", "impact", "prevent"]) if (typeof s[k] !== "string" || !s[k].trim()) e.push("結案要有 summary." + k);
  } else if (i.end) e.push("有 end 就要 step=resolved");
  if (i.updates !== undefined) {
    if (!Array.isArray(i.updates)) e.push("updates 要是陣列");
    else i.updates.forEach((u, k) => {
      if (!u || typeof u.text !== "string" || !ISO_TZ.test(u.at || "") || !STEPS.some(x => x[0] === u.step)) e.push("updates[" + k + "] 要有 at、step、text");
    });
  }
  for (const k of ["example", "test"]) if (i[k] !== undefined && typeof i[k] !== "boolean") e.push(k + " 要是 true／false");
  const allowed = ["title", "service", "status", "step", "start", "end", "todo", "updates", "summary", "example", "test"];
  for (const k of Object.keys(i)) if (!allowed.includes(k)) e.push("不認得的欄位：" + k);
  return e;
}

// 該事件涵蓋的台灣日期（開始日到結束日；未結束到今天）。
function incDays(i, todayYmd) {
  const s = parse(i.start); if (!s) return [];
  const e = parse(i.end);
  const ts = tw(s);
  const out = []; let d = new Date(Date.UTC(ts.y, ts.m - 1, ts.d));
  const last = e ? tw(e).ymd : todayYmd;
  for (let n = 0; n < 400; n++) {
    const ymd = d.toISOString().slice(0, 10);
    if (ymd > last) break;
    out.push(ymd); d = new Date(d.getTime() + 86400000);
  }
  return out;
}

function worst(a, b) { if (!a) return b; if (!b) return a; return RANK[b] > RANK[a] ? b : a; }

function last30(now) {
  const t = tw(new Date(now)); const base = Date.UTC(t.y, t.m - 1, t.d);
  const out = [];
  for (let k = 29; k >= 0; k--) out.push(new Date(base - k * 86400000).toISOString().slice(0, 10));
  return out;
}

// 單一服務目前狀態：人工事件優先（SPEC §3）；沒有人工事件才看自動偵測；API 不可用就是暫無最新資料。
function serviceState(id, api, incidents) {
  let st = api ? (api.byId[id] ? api.byId[id].status : "stale") : "stale";
  const open = incidents.filter(i => i.service === id && isOpen(i));
  if (open.length) st = open.reduce((w, i) => worst(w, RANK[i.status] !== undefined ? i.status : null), null) || st;
  return st;
}

// 單一服務 30 天每格狀態：有人工事件的那天照人工事件（同日多件取最差）；否則照 API；缺值一律「無資料」，不塗正常。
function dayStates(id, api, incidents, now) {
  const days = last30(now);
  const today = days[days.length - 1];
  const manual = {};
  for (const i of incidents) {
    if (i.service !== id || RANK[i.status] === undefined) continue;
    for (const d of incDays(i, today)) manual[d] = worst(manual[d], i.status);
  }
  return days.map(d => [d, manual[d] || (api && api.byId[id] && api.byId[id].days[d]) || "nodata"]);
}

function renderServices(services, api, incidents, now) {
  const ul = document.getElementById("svc");
  ul.replaceChildren();
  for (const s of services) {
    const st = serviceState(s.id, api, incidents);
    const li = el("li");
    li.append(el("h3", { class: "name" }, s.name));
    li.append(el("div", { class: "url" }, s.url.replace(/^https:\/\//, "").replace(/\/$/, "")));
    li.append(el("p", { class: "state s-" + st }, STATE_TEXT[st]));

    const ol = el("ol", { class: "days", "aria-label": s.name + " 過去 30 天" });
    for (const [d, ds] of dayStates(s.id, api, incidents, now)) {
      const label = Number(d.slice(5, 7)) + "/" + Number(d.slice(8, 10)) + " " + DAY_TEXT[ds];
      const c = el("li", { class: "d d-" + ds, title: label });
      c.append(el("span", { class: "vh" }, label));
      ol.append(c);
    }
    li.append(ol);
    const cap = el("p", { class: "days-cap", "aria-hidden": "true" });
    cap.append(el("span", null, "30 天前"), el("span", null, "今天"));
    li.append(cap);
    ul.append(li);
  }
}

function renderIncidents(list, services) {
  const box = document.getElementById("inc");
  box.replaceChildren();
  if (!list.length) { box.append(el("p", null, "目前沒有事件。")); return; }
  const nameOf = id => (services.find(s => s.id === id) || {}).name || "";
  // 進行中的在前，其餘依開始時間新到舊。
  const sorted = list.slice().sort((a, b) => (isOpen(b) - isOpen(a)) || String(b.start).localeCompare(String(a.start)));
  sorted.forEach((i, n) => {
    const d = el("article", { class: "inc" + (isOpen(i) ? " open" : " done") });
    d.append(el("h3", null, i.title));
    const meta = el("p", { class: "meta" });
    meta.append(el("span", { class: "tag" }, STATE_TEXT[i.status] || ""));
    meta.append(el("span", { class: "tag" }, nameOf(i.service)));
    meta.append(document.createTextNode("開始於 " + fmt(i.start) + (i.end ? "・結束於 " + fmt(i.end) : "")));
    d.append(meta);

    // 五段進度
    const cur = STEPS.findIndex(x => x[0] === i.step);
    const steps = el("ol", { class: "steps", "aria-label": "處理進度" });
    STEPS.forEach((x, k) => {
      const a = { class: "st" + (k < cur ? " past" : k === cur ? " cur" : "") };
      if (k === cur) a["aria-current"] = "step";
      steps.append(el("li", a, x[1]));
    });
    d.append(steps);

    if (i.todo && isOpen(i)) d.append(el("p", { class: "todo" }, "目前可以怎麼做：" + i.todo));

    // 結案三段
    if (!isOpen(i) && i.summary && typeof i.summary === "object") {
      const dl = el("dl", { class: "sum" });
      for (const [k, t] of [["what", "發生什麼"], ["impact", "影響"], ["prevent", "之後怎麼防"]]) {
        if (i.summary[k]) { dl.append(el("dt", null, t)); dl.append(el("dd", null, i.summary[k])); }
      }
      d.append(dl);
    }

    // 更新紀錄：button 展開／收合（SPEC §3-3）
    if (Array.isArray(i.updates) && i.updates.length) {
      const id = "upd-" + n;
      const btn = el("button", { type: "button", class: "more", "aria-expanded": "false", "aria-controls": id }, "看更新紀錄（" + i.updates.length + " 則）");
      const ol = el("ol", { id, class: "upd", hidden: "" });
      for (const u of i.updates) {
        const step = (STEPS.find(x => x[0] === u.step) || [])[1];
        ol.append(el("li", null, fmt(u.at) + "　" + (step ? "〔" + step + "〕" : "") + (u.text || "")));
      }
      btn.addEventListener("click", () => {
        const openNow = btn.getAttribute("aria-expanded") === "true";
        btn.setAttribute("aria-expanded", openNow ? "false" : "true");
        btn.textContent = (openNow ? "看更新紀錄（" : "收合更新紀錄（") + i.updates.length + " 則）";
        if (openNow) ol.setAttribute("hidden", ""); else ol.removeAttribute("hidden");
      });
      d.append(btn); d.append(ol);
    }
    box.append(d);
  });
}

let SERVICES = [], INCIDENTS = [];

async function refresh() {
  const now = Date.now();
  let api = null;
  try { api = checkApi(await getJSON("/api/status"), now); } catch (e) { api = null; }
  renderServices(SERVICES, api, INCIDENTS, now);
  const up = document.getElementById("updated");
  up.textContent = api ? "最後更新時間：" + fmtFull(api.generated) + "（台灣時間）" : "最後更新時間：暫無最新資料";
  document.body.dataset.api = api ? "fresh" : "stale";
}

async function main() {
  try { SERVICES = (await getJSON("services.json")).services || []; } catch (e) { SERVICES = []; }
  try {
    const idx = await getJSON("incidents/index.json");
    const items = await Promise.all((idx.files || []).map(f => getJSON("incidents/" + encodeURIComponent(f)).catch(() => null)));
    const ids = SERVICES.map(s => s.id);
    INCIDENTS = items.filter(i => validateIncident(i, ids).length === 0);
  } catch (e) { INCIDENTS = []; }
  renderIncidents(INCIDENTS, SERVICES);
  await refresh();
  setInterval(refresh, POLL_MS);
  try {
    const r = await fetch("VERSION", { cache: "no-store" });
    const v = r.ok ? (await r.text()).trim() : "";
    document.getElementById("ver").textContent = v ? "版本 " + v : "版本不明";
  } catch (e) { document.getElementById("ver").textContent = "版本不明"; }
}

// 瀏覽器裡跑頁面；node --test 時只匯出純函式（tests/）。
if (typeof document !== "undefined") main();
if (typeof module !== "undefined") {
  module.exports = { checkApi, isOpen, incDays, worst, last30, serviceState, dayStates, validateIncident, fmt, STALE_MS };
}
