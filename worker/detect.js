// 自動偵測的判定（純函式，不碰網路與資料庫）。規則見 SPEC §3-1。
"use strict";

const FAIL_LIMIT = 5;      // 連敗 5 → 確認中
const RECOVER_LIMIT = 3;   // 確認中時連好 3 → 解除
const TIMEOUT_MS = 10000;  // 單次探測逾時
const GAP_MS = 3 * 60000;  // 兩輪間隔超過 3 分鐘＝漏跑

// 單次探測結果 → true（成功）／false（失敗）
// probe: { timeout: bool, error: bool, status: number }
function isSuccess(probe, expect) {
  if (!probe || probe.timeout || probe.error) return false;
  const s = probe.status;
  if (!Number.isInteger(s)) return false;
  if (s >= 500) return false;
  if (expect.includes(s)) return true;
  return s >= 200 && s < 400;           // 不在預期清單的 4xx 算失敗；其他 2xx／3xx 視為成功
}

// 初始狀態
function initState() {
  return { fails: 0, oks: 0, detect: false };
}

// 依一次探測更新計數。漏跑的那幾分鐘本來就沒有探測，不需補算，
// 所以這裡只處理實際發生的這一次；計數維持原值往下累加。
function step(state, ok) {
  const s = { ...state };
  if (ok) {
    s.fails = 0;
    s.oks += 1;
    if (s.detect && s.oks >= RECOVER_LIMIT) { s.detect = false; s.oks = 0; }
  } else {
    s.oks = 0;
    s.fails += 1;
    if (!s.detect && s.fails >= FAIL_LIMIT) s.detect = true;
  }
  return s;
}

// 兩輪之間是否漏跑（供記錄與 daily 計數用；不影響連敗／連好）
function missed(lastRunMs, nowMs) {
  return lastRunMs != null && nowMs - lastRunMs > GAP_MS;
}

// 對外狀態：只回 SPEC §4 白名單的值
function publicStatus(state) {
  return state.detect ? "detect" : "ok";
}

const DAY_VALUES = new Set(["ok", "detect", "nodata"]);

// /api/status 輸出：只挑白名單欄位，其他一律丟掉
function toApi(generatedAt, rows) {
  return {
    generated_at: generatedAt,
    services: rows.map(r => ({
      id: String(r.id),
      status: r.status === "detect" ? "detect" : "ok",
      last_checked: r.last_checked,
      days: (r.days || []).map(d => ({ date: String(d.date), status: DAY_VALUES.has(d.status) ? d.status : "nodata" })),
    })),
  };
}

module.exports = { isSuccess, initState, step, missed, publicStatus, toApi, FAIL_LIMIT, RECOVER_LIMIT, TIMEOUT_MS, GAP_MS };
