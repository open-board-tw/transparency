# 土城里級試辦：交接與啟用說明

更新日期：2026-12-02（台灣時間）

## 目前狀態

- 已有 47 個土城行政里界與里名的靜態底圖。使用者選里時，瀏覽器只送出 `TC-####` 代碼，不送座標。
- `supabase/tucheng_setup.sql` 是供資料庫擁有者檢視後自行執行的草稿，尚未套用至 Supabase。里級資料表命名為 `tc_villages`，回報以 `village_id` 關聯。
- 依負責人 2026-12-02 的選擇，以永富里（`TC-0038`，官方統計 2,270 戶）作為第一個試辦里。設定檔把 47 里都建成停用；資料保存政策與審核者確定後，另外執行 `supabase/tucheng_activate_pilot.sql` 才開放永富里。尚未執行 SQL，所以網站目前不接受回報。
- `tucheng/data/public.json` 起始為空資料。沒有真實且通過審核的回報，不會顯示試辦數字。
- 網站不收照片、車牌、門牌、精確座標、姓名、電話或自由文字。追蹤碼由瀏覽器產生，資料庫只保存 SHA-256 雜湊。

## 資料來源與核對

- 新北市政府民政局，[新北市里界圖資](https://data.ntpc.gov.tw/datasets/8bbd1aca-752c-4df0-b515-1cfd88b36274)：47 個行政里，原始座標轉為 EPSG:4326；代碼依官方里界代碼排序暫編為 `TC-0001` 至 `TC-0047`。資料集採政府資料開放授權條款第 1 版；下載及查詢日期 2026-12-01。
- 新北市政府民政局，[新北市各里人數排行榜（新版）](https://data.ntpc.gov.tw/datasets/5333CCA8-F9A7-446F-9B9A-92FEDE2FE04E)及[官方里級統計頁](https://www.ca.ntpc.gov.tw/home.jsp?id=89bf7bf4d44b18e0)：頁面顯示民國 115 年 10 月資料。核對 47 個土城里名後，戶數最少為祖田里 636 戶，最多為日和里 5,179 戶；47 個里均超過 30 戶。
- 新北市政府民政局，[新北市門牌位置數值資料](https://data.ntpc.gov.tw/datasets/d7b568ab-3819-40c8-a6e7-a6b199443101)：盤點土城資料共 112,245 筆原始列、22,065 組座標。門牌資料可能因不同樓層重複，原始列數和座標數都不是戶數；本版不以這些數字作為戶數或公開單位依據。
- 正式交通違規檢舉入口：[新北市政府警察局交通違規檢舉系統](https://tvrs.ntpd.gov.tw/)，查詢日期 2026-12-01。本頁不是報案或檢舉入口；需要警方即時到場或有人身安全疑慮時，頁面引導直接撥 110。新北市警察局[官方資訊列有緊急報案 110](https://www.police.ntpc.gov.tw/cp-3-6678-1.html)，查詢日期 2026-12-01。法規參考：[道路交通管理處罰條例](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=K0040012)，查詢日期 2026-12-01。

## 公開規則

- 公開單位：一個行政里。地圖可見全部里界，只有資料庫中 `active=true` 的里可以選來投稿。
- 固定月份彙總；該月已結束至少 30 天、至少 5 筆核准回報且分布在至少 3 個日期，才列入候選。公開檔只含里代碼、月份與總回報數。
- GitHub Actions 每週檢查一次 `tc_monthly_public`，每個里／月份只追加一次到 `tucheng/data/public.json`，並開 PR；人工審閱及合併 PR 後才會公開。已發布月份不會被匯出器自動改寫。
- 原始回報不匯出。審核者在 Supabase 將回報標成 `approved` 或 `rejected`；只有核准資料參與公開摘要。
- 公開頁呈現居民回報數，不做里別排名，也不代表違規或警方處理的法律認定。

## 安全檢視與剩餘事項

- SQL 草稿已加入伺服器 pepper 加鹽的每日來源指紋、審核欄位最小權限、狀態稽核紀錄、回訪錯誤訊息一致化、僅核准回報可回訪，以及發布前隱私預檢。細節及限制見 [`TUCHENG_PRIVACY_REVIEW.md`](TUCHENG_PRIVACY_REVIEW.md)。
- 這些是程式與文件層面的控制，尚未套用或在託管 Supabase 驗證。尤其需確認共用 `reviewers`／`public.is_reviewer()`、`security_invoker` 支援、可信來源標頭及平台限流。
- 失敗回訪 RPC 嘗試沒有持久計數或限流；目前草稿只限制每日成功回訪數。資料保存政策已核定：停收 90 天後以 `supabase/tucheng_purge_after_pilot.sql` 刪除個別資料，只留已公開月總數。
- 以 PGlite 模擬 Supabase 角色實跑 `supabase/tests/tucheng_rls.test.mjs`（47 項：訪客只能新增、讀不到回報；審核者看不到來源指紋與追蹤雜湊；月彙總只給 service_role；重跑安裝檔不會關掉已啟用的里），加上 `tests/test_tucheng_privacy.js` 9 項及既有測試全數通過。尚未在託管 Supabase 實跑。

## 後續研究與資料準備

- 官方資料盤點與研究限制整理於 [`docs/TUCHENG_DATA_GAP_MEMO.md`](TUCHENG_DATA_GAP_MEMO.md)：現有公開交通取締統計可作全市背景，尚不足以直接建立永富里基線。官方熱點圖已人工查看，但頁面未顯示期間、類別、數值圖例、更新時間或下載控制，因此目前只作視覺背景。
- 去識別彙總資料的資訊公開申請已整理為 [`docs/TUCHENG_INFORMATION_REQUEST_DRAFT.md`](TUCHENG_INFORMATION_REQUEST_DRAFT.md)，目前仍是未送出的草稿。申請人資料需由本人在政府官方管道填寫。
- 八週觀察方案見 [`docs/TUCHENG_EIGHT_WEEK_EVALUATION.md`](TUCHENG_EIGHT_WEEK_EVALUATION.md)，評估流程可行性，不宣稱政策或警方績效因果成效。
- 可直接照週期執行的 [`docs/TUCHENG_EIGHT_WEEK_EXECUTION.md`](TUCHENG_EIGHT_WEEK_EXECUTION.md) 已補上 W0 啟動閘門、週節奏、指標定義、暫停與結束方式；W1 只從正式開放當週起算。
- **發布規則已收斂為固定月份總量。** SQL 草稿及匯出器只發布達門檻的里級月份總數，不再輸出問題類型、時段、110 或處理結果細項；每個里／月份只追加一次。啟用前仍需確認資料更正或撤回時的人工處理方式；SQL 尚未套用，沒有真實資料公開。

## 啟用前由負責人處理

1. 檢視 `supabase/tucheng_setup.sql`，確認共用 reviewers 表和 `public.is_reviewer()` 已存在，再由資料庫擁有者自行貼到 Supabase SQL Editor 執行。執行後 47 個候選里都是停用，網站還不收件。
2. 照 [`TUCHENG_LAUNCH_CHECKLIST.md`](TUCHENG_LAUNCH_CHECKLIST.md) 貼上 `supabase/tucheng_activate_pilot.sql` 開放永富里，並確認只有永富里為 `active=true`。要停收時把同一行改成 `false` 再執行。
3. 確認 GitHub Actions 已有 `SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY` Secrets。金鑰只留在 GitHub Secrets，不貼到網站或對話。
4. 在 Actions 手動執行或等每週排程；排程為每週一台灣時間 02:00。確認匯出 PR 只修改 `tucheng/data/public.json`，再由人審閱合併。

資料表尚未建好或試辦里未啟用時，地圖仍可看，但投稿表不會開放。資料庫 SQL 沒有由本次工作代為執行，GitHub Actions 也尚未觸發。
