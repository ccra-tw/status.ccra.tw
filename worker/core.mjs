// Worker 主流程（不綁 Cloudflare 執行環境）：一輪探測＋寫 D1、讀 D1 組 /api/status。
// db 只用 D1 的 prepare().bind().run()/all()/first() 與 batch()，測試時以 node:sqlite 包一層代替。
import detect from "./detect.js";

export const USER_AGENT = "CCRA-StatusProbe/0.3.0";
const KEEP_DAYS = 90;
const SHOW_DAYS = 30;
const DAY_MIN = 1440;

// 台灣日期 YYYY-MM-DD
export function twDate(ms) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
}
function addDays(dateStr, n) {
  const t = Date.parse(dateStr + "T00:00:00Z") + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
// 今天台灣時間已經過了幾分鐘（分母用）
function minutesIntoTwDay(ms) {
  const tw = ms + 8 * 3600000;
  return Math.floor((tw % 86400000) / 60000) + 1;
}

// 打一個網址，只回判定需要的三個值；錯誤原文不往外傳
export async function probeOne(fetcher, url) {
  try {
    const r = await fetcher(url, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(detect.TIMEOUT_MS),
    });
    return { timeout: false, error: false, status: r.status };
  } catch (e) {
    const name = e && e.name;
    return { timeout: name === "TimeoutError" || name === "AbortError", error: true, status: null };
  }
}

// 一輪：services 逐一探測 → 更新 current、daily、meta
export async function runRound(db, services, nowMs, fetcher) {
  const nowIso = new Date(nowMs).toISOString();
  const today = twDate(nowMs);

  const metaRows = (await db.prepare("SELECT k, v FROM meta").all()).results || [];
  const meta = Object.fromEntries(metaRows.map(r => [r.k, r.v]));
  const lastRunMs = meta.last_run ? Date.parse(meta.last_run) : null;
  const gap = detect.missed(lastRunMs, nowMs);

  const curRows = (await db.prepare("SELECT id, fails, oks, detect FROM current").all()).results || [];
  const cur = Object.fromEntries(curRows.map(r => [r.id, { fails: r.fails, oks: r.oks, detect: !!r.detect }]));

  const probes = await Promise.all(services.map(s => probeOne(fetcher, s.url)));

  const stmts = [];
  services.forEach((s, i) => {
    const ok = detect.isSuccess(probes[i], s.expect);
    const st = detect.step(cur[s.id] || detect.initState(), ok);
    const status = detect.publicStatus(st);
    stmts.push(db.prepare(
      "INSERT INTO current (id, fails, oks, detect, last_checked) VALUES (?1, ?2, ?3, ?4, ?5) " +
      "ON CONFLICT(id) DO UPDATE SET fails=?2, oks=?3, detect=?4, last_checked=?5"
    ).bind(s.id, st.fails, st.oks, st.detect ? 1 : 0, nowIso));
    stmts.push(db.prepare(
      "INSERT INTO daily (id, date, worst, rounds) VALUES (?1, ?2, ?3, 1) " +
      "ON CONFLICT(id, date) DO UPDATE SET rounds = rounds + 1, " +
      "worst = CASE WHEN daily.worst = 'detect' OR ?3 = 'detect' THEN 'detect' ELSE 'ok' END"
    ).bind(s.id, today, status));
  });

  if (meta.last_date !== today) {
    stmts.push(db.prepare("DELETE FROM daily WHERE date < ?1").bind(addDays(today, -KEEP_DAYS)));
  }
  for (const [k, v] of [["last_run", nowIso], ["generated_at", nowIso], ["last_date", today]]) {
    stmts.push(db.prepare("INSERT INTO meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v=?2").bind(k, v));
  }
  await db.batch(stmts);
  return { gap, count: services.length };
}

// 某一天的顯示狀態：紀錄不到一半＝nodata（今天以到現在為止的分鐘數當分母）
export function dayStatus(row, dateStr, today, nowMs) {
  if (!row) return "nodata";
  const denom = dateStr === today ? minutesIntoTwDay(nowMs) : DAY_MIN;
  if (row.rounds * 2 < denom) return "nodata";
  return row.worst === "detect" ? "detect" : "ok";
}

// /api/status：只經 detect.toApi 白名單輸出
export async function buildStatus(db, services, nowMs) {
  const today = twDate(nowMs);
  const from = addDays(today, -(SHOW_DAYS - 1));
  const gen = await db.prepare("SELECT v FROM meta WHERE k = 'generated_at'").first();
  const curRows = (await db.prepare("SELECT id, detect, last_checked FROM current").all()).results || [];
  const cur = Object.fromEntries(curRows.map(r => [r.id, r]));
  const dRows = (await db.prepare("SELECT id, date, worst, rounds FROM daily WHERE date >= ?1").bind(from).all()).results || [];
  const byKey = new Map(dRows.map(r => [r.id + "|" + r.date, r]));

  const rows = services.map(s => {
    const c = cur[s.id];
    const days = [];
    for (let i = SHOW_DAYS - 1; i >= 0; i--) {
      const ds = addDays(today, -i);
      days.push({ date: ds, status: dayStatus(byKey.get(s.id + "|" + ds), ds, today, nowMs) });
    }
    return { id: s.id, status: c && c.detect ? "detect" : "ok", last_checked: c ? c.last_checked : null, days };
  });
  return detect.toApi(gen ? gen.v : null, rows);
}
