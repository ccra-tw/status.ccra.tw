# CCRA 公開服務狀態頁 PLAN v0.2（2026-12-26，依大沈 12/26 審查補驗收）

對應 SPEC.md v0.3。檢查人回覆核准這份 PLAN 之前，不改任何程式檔、不建 Cloudflare 資源。
每一項做完停下，照「怎麼驗」驗過、在票上留言，才做下一項。

| # | 做什麼 | 完成條件（怎麼驗） |
|---|---|---|
| 1 | repo ccra-tw/status.ccra.tw 骨架：index.html、services.json（6 項名稱＋公開網址）、incidents/ 範例一筆（標「範例」）、README、REVIEW.md、CLAUDE.md（寫明不放內部資訊） | 本機用瀏覽器開 index.html，1280 與 390 兩寬截圖；帳密與 IP 掃描 0 筆 |
| 2 | 頁面讀 services.json＋incidents/＋/api/status，畫出四種狀態、五段進度、結案三段、30 天格子、最後更新時間、「暫無最新資料」 | 換假資料各截 1280／390 兩寬：①正常 ②確認中 ③斷更（generated_at 11 分鐘前）→全部灰色暫無最新資料 ④/api/status 回 500 → 同③ ⑤斷更後恢復 → 回到正常 ⑥30 天內有缺值的日子顯示灰色無資料、不塗綠；390 寬無橫向捲動 |
| 3 | tests/：事件檔格式檢查、人工事件優先、每日取最差、過期判斷、缺值不塗正常、main 不准有 test: true 事件 | `node --test` 全過；故意弄壞一份事件檔、放一份 test: true 到 main 目錄，測試都要失敗 |
| 4 | Worker：Cron 每分鐘打 6 個網址，依 SPEC §3-1 判失敗（逾時 10 秒、連線／TLS、5xx、非預期 4xx）與計數；寫 KV、last_run；/api/status 唯讀含 generated_at、last_checked | 判定函式抽成純函式用 node --test 跑序列：①連敗 5 → 確認中 ②連好 3 → 解除 ③失敗 4＋成功 1 → 不告警 ④確認中時連好 2＋失敗 1 → 不解除 ⑤逾時、非預期 404 算失敗，預期 401 不算 ⑥漏跑 5 分鐘計數不變 ⑦人工結案時連敗 ≥5 → 回確認中。另用 wrangler 本機實跑一次①② |
| 5 | Cloudflare Pages 專案接 GitHub main（正式）與 preview 分支（預覽）；Worker 綁 /api/* 路由 | pages.dev 網址兩寬截圖、/api/status 回 JSON；停掉 Worker Cron 11 分鐘，兩寬看到「暫無最新資料」，恢復後回正常 |
| 6 | 自訂網域 status.ccra.tw（DNS 請小秘協助） | https://status.ccra.tw 回 200、憑證有效 |
| 7 | 戰情室 dev_projects 加這案、操作說明寫進 README（怎麼發事件、怎麼結案） | 戰情室看得到；另一位資訊部同工照 README 在 preview 分支發一筆測試事件，只在預覽網址看得到、正式網址看不到，驗完刪除 |

需要的權限（做到該項時才申請）：
- 第 4、5 項：Cloudflare 權杖要加 Workers／Pages／KV 編輯（現有權杖只有 DNS），屆時請資訊主任加。
- 第 6 項：DNS 由小秘協助加。

上線前：兩位檢查人驗收通過、留驗收紀錄，才對外公布網址。
上線後出錯：先寫一個會重現的測試再修（tests/ 回歸題）。
