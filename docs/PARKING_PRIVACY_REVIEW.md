# 大安文山違停試辦：隱私與安全檢視

檢視日期：2026-12-02（台灣時間）  
適用檔案：`supabase/parking_setup.sql`、`scripts/export_parking.js`、`scripts/preflight_parking_privacy.js`

## 已寫入草稿的控制

- 回報表單不收姓名、電話、照片、車牌、門牌、精確座標或自由文字；前端送里代碼、問題類型、看見日期、時段、110 自述及居民所見結果。
- 追蹤碼在瀏覽器以 32 位元組隨機數產生，資料庫只收 SHA-256 雜湊。回報與回訪的來源頻率指紋由伺服器以私有隨機 pepper 加每日日期雜湊；SQL 草稿不保存原始 IP。
- 投稿需符合已啟用里、日期範圍、欄位約束與頻率檢查。第一輪是臺北市大安區、文山區 96 里，要另外執行 `parking_activate_pilot.sql` 才啟用；SQL 對既有村里列更新名稱與戶數時不覆寫 `active` 狀態。
- 底表對匿名角色不授予讀取；審核者讀取欄位明確排除 `client_fp` 和 `track_hash`。`pk_reports_review_queue` 與 `pk_followups_review` 使用 `security_invoker`，並依賴共用 `reviewers` 表及 `public.is_reviewer()`。
- 狀態變更會寫入審核者、時間與前後狀態的稽核列；稽核表僅授予 `service_role` 讀取。回訪只接受核准回報；追蹤碼、回訪狀態、存在與否、期限或重複提交等無效情況使用相同的使用者可見錯誤訊息，且每筆核准回報限一次。達到每日成功回訪上限會回報獨立的限流訊息。
- 發布匯出僅讀取 `pk_monthly_public` 的 `village_id, month, reports`，固定月、至少 5 筆、跨至少 3 個日期、月底後 30 天；發布前另驗欄位白名單、延遲、門檻、歷史列不消失及不被無聲改數。
- `public.json` 目前為空，schemaVersion 2；沒有真實試辦回報。固定月列只追加一次。更正／撤回需人工審閱，撤回月份以 `suppressedPeriods` 持續抑制。

## 尚未解決或未驗證事項

1. **未套用、未經託管環境驗證。** SQL 是草稿；目前沒有確認 Supabase 專案、既有表格結構、共用 reviewer 物件、Postgres 權限、`security_invoker` 支援或 PostgREST 實際回應。套用前須備份現有資料庫並由資料庫擁有者逐段檢視；啟用後須以匿名與審核帳號分別確認讀寫權限。
2. **失敗回訪嘗試沒有持久限流。** 草稿只計算每日成功回訪數。若在同一交易中插入失敗嘗試後再丟出錯誤，Postgres 會回滾該次插入，因此本稿沒有聲稱已持久記錄或節流失敗 RPC。正式開放前應在受控託管環境檢查平台層限流／濫用監控；若不足，另設不含追蹤碼與原始 IP 的獨立限流層。
3. **來源標頭依賴託管代理。** SQL 從請求標頭讀取來源位址並產生每日 pepper 雜湊；需在實際 Supabase 部署確認可信標頭、NAT／代理下行為及 `pgcrypto` 函式位置。若無可信來源標頭，單一來源限流不會生效；全站限制仍在 SQL 草稿中。
4. **資料保存政策（負責人 2026-12-02 核定）。** 試辦停收後 90 天，刪除所有個別回報、回訪和審核稽核紀錄，只留已公開的里級月總數。做法：停收後滿 90 天，由資料庫擁有者在 SQL Editor 貼上 `supabase/parking_purge_after_pilot.sql`（填入停收日）。函式會檢查仍在收件、未滿 90 天、日期錯誤等情況並拒絕；網站訪客、審核者和匯出金鑰都不能呼叫。Supabase 自動備份依方案天數自然過期，不另外下載含個別回報的備份。
5. **自由文字審核備註。** `review_note` 最多 300 字，但資料庫無法判斷備註是否寫入個資。審核者須只用短分類理由、不複製原始敘述；不要匯出或貼到 PR。
6. **小樣本剩餘風險。** 5 筆、3 日期、30 天延遲與僅公開總數比細項穩健，但不能保證在所有外部資訊組合下完全無法推論。公開檔應持續維持總數-only，不增加類型、時段、110 或處理結果維度；任何例外須先做重新識別風險檢視。
7. **前端公開金鑰。** `site.config.json` 內是 Supabase anon public key，供瀏覽器呼叫受 RLS 限制的端點；它不是 service-role secret。不得將 `SUPABASE_SERVICE_ROLE_KEY` 或其他管理秘密加入此專案或交接 ZIP。

## 本輪驗證範圍

以 PGlite 模擬 Supabase 角色實跑 `supabase/tests/parking_rls.test.mjs`（47 項：訪客只能新增、讀不到回報；審核者看不到來源指紋與追蹤雜湊；月彙總只給 service_role；重跑安裝檔不會關掉已啟用的里），加上 `tests/test_parking_privacy.js` 9 項及既有測試全數通過。尚未在託管 Supabase 實跑。
