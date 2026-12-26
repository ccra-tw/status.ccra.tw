# CCRA 公開服務狀態頁 PLAN v0.1（2026-12-26）

對應 SPEC.md v0.2。檢查人回覆核准這份 PLAN 之前，不改任何程式檔、不建 Cloudflare 資源。
每一項做完停下，照「怎麼驗」驗過、在票上留言，才做下一項。

| # | 做什麼 | 完成條件（怎麼驗） |
|---|---|---|
| 1 | repo ccra-tw/status.ccra.tw 骨架：index.html、services.json（6 項名稱＋公開網址）、incidents/ 範例一筆（標「範例」）、README、REVIEW.md、CLAUDE.md（寫明不放內部資訊） | 本機用瀏覽器開 index.html，1280 與 390 兩寬截圖；帳密與 IP 掃描 0 筆 |
| 2 | 頁面讀 services.json＋incidents/，畫出四種狀態、五段進度、結案三段、30 天格子 | 換 4 份假資料各截兩寬；390 寬無橫向捲動 |
| 3 | tests/：事件檔格式檢查、「人工事件優先於自動偵測」、「每日取最差」三題 | `node --test` 全過；故意弄壞一份事件檔，測試要失敗 |
| 4 | Worker：Cron 每分鐘打 6 個網址，連 5 次失敗寫 KV「確認中」、連 3 次正常解除；/api/status 唯讀 | 用 wrangler 本機跑，把其中一個網址換成一定失敗的位址，5 分鐘後 /api/status 出現「確認中」、換回 3 分鐘後解除 |
| 5 | Cloudflare Pages 專案接 GitHub main，先用 *.pages.dev 網址上線 | pages.dev 網址兩寬截圖、/api/status 回 JSON |
| 6 | 自訂網域 status.ccra.tw（DNS 請小秘協助） | https://status.ccra.tw 回 200、憑證有效 |
| 7 | 戰情室 dev_projects 加這案、操作說明寫進 README（怎麼發事件、怎麼結案） | 戰情室看得到；另一位資訊部同工照 README 發一筆測試事件成功後刪除 |

需要的權限（做到該項時才申請）：
- 第 4、5 項：Cloudflare 權杖要加 Workers／Pages／KV 編輯（現有權杖只有 DNS），屆時請資訊主任加。
- 第 6 項：DNS 由小秘協助加。

上線前：兩位檢查人驗收通過、留驗收紀錄，才對外公布網址。
上線後出錯：先寫一個會重現的測試再修（tests/ 回歸題）。
