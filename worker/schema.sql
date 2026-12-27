-- D1 結構（SPEC §3-5）。只存計數與狀態值，不存錯誤原文、狀態碼、回應時間（SPEC §4）。
CREATE TABLE IF NOT EXISTS current (
  id           TEXT PRIMARY KEY,   -- 服務代號（services.json 的 id）
  fails        INTEGER NOT NULL DEFAULT 0,
  oks          INTEGER NOT NULL DEFAULT 0,
  detect       INTEGER NOT NULL DEFAULT 0,  -- 1＝確認中
  last_checked TEXT                -- ISO 時間
);

CREATE TABLE IF NOT EXISTS daily (
  id     TEXT NOT NULL,
  date   TEXT NOT NULL,            -- 台灣日期 YYYY-MM-DD
  worst  TEXT NOT NULL,            -- ok／detect
  rounds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (id, date)
);

CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,              -- last_run／generated_at／last_date
  v TEXT
);
