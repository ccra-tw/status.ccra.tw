# CCRA 公開服務狀態頁 PLAN v0.3（2026-12-27，依小芯 12/27 審查補 7 點）

（v0.2：2026-12-26 依大沈審查補驗收）

對應 SPEC.md v0.4。檢查人回覆核准這份 PLAN 之前，不改任何程式檔、不建 Cloudflare 資源。
每一項做完停下，照「怎麼驗」驗過、在票上留言，才做下一項。

| # | 做什麼 | 完成條件（怎麼驗） |
|---|---|---|
| 1 | repo ccra-tw/status.ccra.tw 骨架：index.html、services.json（6 項名稱＋公開網址）、incidents/ 範例一筆（標「範例」）、README、REVIEW.md、CLAUDE.md（寫明不放內部資訊）、VERSION（0.1.0）、頁尾版本資訊 | 本機用瀏覽器開 index.html，1280 與 390 兩寬截圖；頁尾看得到版本且與 VERSION 相同；帳密與 IP 掃描 0 筆 |
| 2 | 頁面讀 services.json＋incidents/＋/api/status，畫出四種狀態、五段進度、結案三段、30 天格子、最後更新時間、「暫無最新資料」 | 換假資料各截 1280／390 兩寬：①正常 ②確認中 ③斷更（generated_at 11 分鐘前）→全部灰色暫無最新資料 ④/api/status 回 500 → 同③ ⑤斷更後恢復 → 回到正常 ⑥30 天內有缺值的日子顯示灰色無資料、不塗綠；390 寬無橫向捲動。無障礙：Lighthouse 無障礙 100（兩寬）、只用鍵盤走完全頁、NVDA 實際念一遍（每項服務與 30 天每格都念得出日期＋狀態，含「暫無最新資料」「無資料」） |
| 3 | tests/：事件檔格式檢查、人工事件優先、每日取最差、過期判斷、缺值不塗正常、main 不准有 test: true 事件、輸出跳脫 | `node --test` 全過；故意弄壞一份事件檔、放一份 test: true 到 main 目錄，測試都要失敗；事件標題放 `<img src=x onerror=alert(1)>`，頁面顯示成文字、不執行（DOM 裡沒有 img 元素） |
| 4 | Worker：Cron 每分鐘打 6 個網址（固定 User-Agent），依 SPEC §3-1 判失敗（逾時 10 秒、連線／TLS、5xx、非預期 4xx）與計數；寫 D1（SPEC §3-5）、last_run；/api/status 只回 SPEC §4 白名單欄位 | 判定函式抽成純函式用 node --test 跑序列：①連敗 5 → 確認中 ②連好 3 → 解除 ③失敗 4＋成功 1 → 不告警 ④確認中時連好 2＋失敗 1 → 不解除 ⑤逾時、非預期 404 算失敗，預期 401 不算 ⑥漏跑 5 分鐘計數不變 ⑦人工結案時連敗 ≥5 → 回確認中。另用 wrangler 本機實跑一次①②。白名單：故意讓一個服務 TLS 失敗，/api/status 裡看不到任何錯誤原文、狀態碼或主機名。用量：正式跑滿 24 小時後看 D1 寫入量沒有超過額度（數字貼票上）；各站 WAF 有沒有擋探測也記在票上 |
| 5 | Cloudflare Pages 專案接 GitHub main（正式）與 preview 分支（預覽）；Worker 綁 /api/* 路由 | pages.dev 網址兩寬截圖、/api/status 回 JSON；停掉 Worker Cron 11 分鐘，兩寬看到「暫無最新資料」，恢復後回正常；Lighthouse 無障礙 100（正式網址兩寬）。回滾各實際退一次：頁面在 Pages 後台回上一個部署（或 git revert 推 main）、Worker 用 wrangler rollback 回上一版，退完再前進 |
| 6 | 自訂網域 status.ccra.tw（DNS 請小秘協助） | https://status.ccra.tw 回 200、憑證有效 |
| 7 | 戰情室 dev_projects 加這案、操作說明寫進 README（怎麼發事件、怎麼結案、怎麼回滾）；Zabbix 加 SPEC §3-6 兩個網頁探測 | 戰情室看得到；另一位資訊部同工照 README 在 preview 分支發一筆測試事件，只在預覽網址看得到、正式網址看不到，驗完刪除；Zabbix 探測：停 Worker Cron 11 分鐘時觸發、恢復後解除，TG 有收到 |

需要的權限（做到該項時才申請）：
- 第 4、5 項：Cloudflare 權杖要加 Workers／Pages／KV 編輯（現有權杖只有 DNS），屆時請資訊主任加。
- 第 6 項：DNS 由小秘協助加。

回滾：頁面＝Pages 後台回上一個部署或 git revert 推 main；Worker＝wrangler rollback。寫在 README。

上線前：兩位檢查人驗收通過、留驗收紀錄，才對外公布網址。
上線後出錯：先寫一個會重現的測試再修（tests/ 回歸題）。
