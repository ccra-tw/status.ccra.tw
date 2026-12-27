// CCRA 公開服務狀態頁（PLAN 第 1 項骨架）。所有外部內容一律用 textContent 輸出，不用 innerHTML。
"use strict";

const STATE_TEXT = {
  ok: "正常", partial: "部分異常", down: "中斷", maint: "維護中",
  detect: "偵測到異常，確認中", stale: "暫無最新資料"
};

// ISO 時間 → 「12/24 15:40」（台灣時間，事件檔一律帶 +08:00）。
function fmt(iso) {
  const m = /^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso || "");
  return m ? Number(m[1]) + "/" + Number(m[2]) + " " + m[3] + ":" + m[4] : "";
}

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

function renderServices(services, states) {
  const ul = document.getElementById("svc");
  ul.replaceChildren();
  for (const s of services) {
    const st = states[s.id] || "stale";
    const li = el("li");
    li.append(el("div", { class: "name" }, s.name));
    li.append(el("div", { class: "url" }, s.url.replace(/^https:\/\//, "").replace(/\/$/, "")));
    li.append(el("span", { class: "state s-" + st }, STATE_TEXT[st]));
    ul.append(li);
  }
}

function renderIncidents(list, services) {
  const box = document.getElementById("inc");
  const shown = list.filter(i => i && i.title);
  if (!shown.length) return;
  box.replaceChildren();
  const nameOf = id => (services.find(s => s.id === id) || {}).name || "";
  for (const i of shown) {
    const d = el("article", { class: "inc" });
    d.append(el("h3", null, i.title));
    const meta = el("p", { class: "meta" });
    meta.append(el("span", { class: "tag" }, STATE_TEXT[i.status] || ""));
    meta.append(el("span", { class: "tag" }, nameOf(i.service)));
    meta.append(document.createTextNode("開始於 " + fmt(i.start) + (i.end ? "・結束於 " + fmt(i.end) : "")));
    d.append(meta);
    if (i.todo) d.append(el("p", null, "目前可以怎麼做：" + i.todo));
    if (Array.isArray(i.updates) && i.updates.length) {
      const ol = el("ol");
      for (const u of i.updates) ol.append(el("li", null, fmt(u.at) + "　" + (u.text || "")));
      d.append(ol);
    }
    box.append(d);
  }
}

async function main() {
  let services = [];
  try { services = (await getJSON("services.json")).services; } catch (e) { services = []; }
  // 第 1 項還沒有 /api/status：所有服務顯示「暫無最新資料」，不顯示正常（SPEC §3-2）。
  renderServices(services, {});
  document.getElementById("updated").textContent = "最後更新時間：暫無最新資料";
  try {
    const idx = await getJSON("incidents/index.json");
    const items = await Promise.all((idx.files || []).map(f => getJSON("incidents/" + encodeURIComponent(f)).catch(() => null)));
    renderIncidents(items, services);
  } catch (e) { /* 沒有事件檔就維持「目前沒有事件」 */ }
  try {
    const r = await fetch("VERSION", { cache: "no-store" });
    const v = r.ok ? (await r.text()).trim() : "";
    document.getElementById("ver").textContent = v ? "版本 " + v : "版本不明";
  } catch (e) { document.getElementById("ver").textContent = "版本不明"; }
}

main();
