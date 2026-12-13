# 版本演進紀錄（CHANGELOG）

## v25.1.0（2026-12-12）
- **版本與快取同步升級（25.0.0 → 25.1.0）**：`package.json`、`api/summary.json` 與 `api/cases/YC-2026-001.json` 版本號同步升至 `25.1.0`；`sw.js` 快取名稱（`CACHE_NAME`）更新為 `yc-ledger-v25-1`，並同步更新 `tests/test_pwa_and_build.js` 相關版本斷言與 `HEALTH_REPORT.md`。
- **違停追蹤板回訪表單**：WO-1030 原本要做的修正（抽出 `connectFollowForm()`、未設定資料庫時提前提示）已由 PR #8 的 v4.1 提交併入 `parking/parking.js`，本版不再改動該檔。
- **雜湊清單**：同步重算 `SHA256SUMS.txt`。
- **文件**：`docs/PARKING_PILOT.md` 補上臺北市違停受理與拖吊流程查證結果（WO-1032）。

## 違停通報後追蹤板：擴大為全台村里（未啟用，2026-12-11）
- **範圍**：全台 22 縣市、368 個鄉鎮市區、7,781 個村里（負責人 2026-12-11 決定）。村里主檔改由 `supabase/parking_villages_seed.sql` 匯入，全部預設停用；`parking_activate_pilot.sql` 改為全台開放。戶數只要求不是負數（全台有 4 個村里不到 30 戶）。
- **未滿 300 戶的村里**：照常收件，公開時只併入同鄉鎮市區的「小村里合計」（8 碼代碼），且至少 2 個村里、合計 300 戶以上才公開；不輸出鄉鎮市區全區總數，無法相減推回單一村里。公開檔改為 schemaVersion 3，欄位 `village_id` 改名 `area_id`，匯出前檢查以 `parking/data/areas.json` 核對代碼。
- **網站**：縣市 → 鄉鎮市區 → 村里三層選單；選了鄉鎮市區才查詢該區開放中的村里並載入該縣市村里界（內政部國土測繪中心 2026-08 版，經 pdmaptw 簡化）；顯示所選縣市警察局的正式檢舉連結（22 縣市逐一確認）；選到小村里時說明公開方式。
- **資料**：戶政司 115 年 10 月村里戶數全 7,781 筆；名稱用村里界資料的標準字形（戶政司資料的罕用字是私人造字）。產生工具 `scripts/build_parking_areas.js`。
- **預審**：改為只列出可疑回報，其餘給整批核准 SQL（以讀到的最大編號為上限）。
- **測試**：PGlite 權限測試 51 項、隱私預檢 12 項，既有測試全數通過。尚未在託管 Supabase 實跑。

## 違停通報後追蹤板：大安文山試辦準備（未啟用，2026-12-03）
- **試辦區**：臺北市大安區、文山區 96 里（內政部村里界圖＋戶政司 115 年 10 月戶數）。原先準備的新北土城永富里版暫停，檔案另行存檔。
- **可多區共用的資料表**：`pk_` 開頭、內政部 11 碼村里代碼；安裝 SQL 預設所有里停用，由 `supabase/parking_activate_pilot.sql` 開放兩區。
- **公開規則**：里級固定月總數，至少 5 筆、跨 3 個日期、月底後 30 天；每個里／月只發布一次，每週由工作流程開 PR、人工合併。
- **防灌水與審核**：伺服器私鑰＋IP＋日期雜湊的頻率限制；審核佇列看不到來源指紋與追蹤雜湊；Claude 每週一唯讀預審、負責人核准（`docs/PARKING_WEEKLY_PRECHECK.md`）。
- **資料保存**：停收 90 天後執行 `supabase/parking_purge_after_pilot.sql`，只留已公開月總數。
- **網站**：選里改用依行政區分組的選單（手機叫出原生選擇器），地圖只是輔助；觸控裝置不再殘留滑鼠懸停樣式；送出後捲到追蹤碼；錯誤訊息顯示資料庫回傳的原因。匯出改用與黃牌相同的 `sb_secret_` 金鑰處理。
- **測試**：PGlite 權限測試 47 項、隱私預檢 9 項，既有測試全數通過。尚未在託管 Supabase 實跑。

## 免帳號回報與商家更正（2026-11-29）
- **投稿頁分三種**：投稿新案件、回報最新狀況、商家更正（`submit.html?kind=follow_up|correction&case=編號`），都不需要帳號。案件頁的兩個按鈕改連這裡，不再要求 GitHub 帳號。
- **商家更正**清楚分成三類：已經改善、內容有事實錯誤、補充說明或回應；必附佐證網址，審核者用私密聯絡方式確認身分。公開後以「商家澄清」標示加到時間軸，原紀錄不刪。
- **資料庫端檢查與防灌水**（`supabase/migrations/20261129000002_…`）：依種類檢查必要欄位；同一來源每小時 5 件、每天 20 件，全站每小時 300 件；來源只存「IP＋當天日期」雜湊。投稿頁另有隱藏欄位陷阱與 4 秒最短填寫時間。
- **匯出流程**：核准的回報加一筆「民眾查看」並更新最近查看日與狀態；核准的更正加一筆「商家澄清」。重跑不重複收錄，含個資或案件不存在會擋下。
- 修正投稿頁隱藏區塊仍顯示的版面問題。測試：投稿管線 18 項、RLS 39 項。

## 網站改版：簡化閱讀版首頁（2026-11-29）
- **新首頁 `index.html`**：依簡化樣稿重做，一欄閱讀、黑白灰加一個黃色（只標「勸導後未變」）。案件列表一行一件，常駐搜尋框（不分全半形、臺台），分類分頁，「篩選與排序」選單收進主管機關、年份、排序、表格模式。
- **量大時仍好讀**：案件達 10 件起顯示三個結果數字兼篩選（已改善或下架／未變／超過 30 天沒人查看）、依最近有進展按月分組、一次 20 件「顯示更多」；研究者可切換表格並下載目前篩選結果 CSV（防公式注入）。
- **案件頁**像一篇文章：基本資料、頁面與規格對照、政府回覆摘錄、分層時間軸（政府回覆／政府處分／民眾查看／商家澄清）、修訂紀錄、「不是違法認定」提示，下載與引用收成一個選單。另有「關於與編輯原則」頁。
- **舊版完整功能搬到 `tools.html`（工具頁）**：程式未改，單元與 E2E 測試改指向工具頁；SW 快取、校驗清單、預檢與 HTML 稽核同時涵蓋兩頁。
- 新增 `tests/test_reader.js`（9 項）。新首頁零外部 JS、零外部字型，CSP 只允許同源連線。

## v25.1（未發版修補，2026-11-28）
- **修復：點開任何案件詳情頁即當機**。`todayStr()` 被 10 處呼叫卻從未定義，`openDetailModal()` 拋出 ReferenceError，導致詳情頁、時間軸接力實測表單、正式處分補登、證據包／簡報／FOIA／統計 CSV／私密庫備份等功能全部無法使用。單元測試以 `vm` 沙盒逐函式測試，故未察覺。
- **修復：「經過天數」凍結**。`REAL_TODAY` 寫死 `'2026-11-25'`，改為使用者本地時區當日。
- **修復：一鍵清除篩選未清空搜尋框**。`bindClearFiltersBtn` 引用不存在的 `search-input`／`filter-agency`／`sort-select`，改為實際的 `input-search`／`select-agency`／`select-sort`。
- **修復：E2E 測試從未真正跑過**。`e2e_chromium_test.py` 把測試腳本插在「第一個」`</body>`，但那是單案簡報模板字串裡的 `</body>`，整段 JS 因此語法錯誤，結果必為 `NO_E2E_RESULT_IN_DOM`；改插在最後一個 `</body>`，並修正 E2E-12 的搜尋框 id。
- **新增回歸防線**：E2E-15（全程無未捕捉 JS 錯誤）、P137（`todayStr` 已定義且日期不寫死）、P138（`getElementById` 字面 id 必須存在於頁面）、P139（E2E 注入點正確）；P130／P136 改為比對 E2E 實際項數，不再寫死數字。
- 測試：**379 / 379** 通過；E2E 首次於真實 Chromium 實跑 **15 / 15** 通過。版號、SW 快取鍵、資料檔與案件雜湊皆未變更。

- **v15.0**：新增篩選案件批次公民簡報 Markdown 匯出、時間軸事實分層篩選器、歷史不可變快照歸檔工具（`scripts/snapshot_archive.js`）與 **250 項全量自動化測試**。
- **v14.0**：新增 GitHub Release 自動打包工作流（`release.yml`）、跨版本歷史資料無損遷移器（`scripts/migrate_ledger.js`）、手機觸控友善樣式與零外掛狀態分布條（236 項全量測試）。
- **v13.0**：新增 JSON Schema Draft 2020-12 契約檔（`schema/public_ledger.schema.json`）、`computeLedgerSyncDiff()` 本機／遠端同步差異分析、LINE／Threads 280 字內中立短版分享（`buildShortShareText`）與 224 項全量自動化測試。
- **v12.0**：遠端同步正式接通無損時間軸合併與全形案號去重、新增 `README.en.md`、`HEALTH_REPORT.md` 與協作視窗 4 步驟上線檢查表（212 項測試）。
- **v11.0**：模組化拆檔與位元一致重組（`scripts/modularize.js`）、CSV 雙格式匯入、商家更正 Issue 自動併入時間軸、前後端 NFKC 全形個資防護與模糊安全測試套件（200 項測試）。
- **v10.0**：詳情頁宣稱 vs 規格文字差異檢視、RFC-4180 CSV 解析器、高對比無障礙模式、居留證與 Luhn 信用卡號防漏、獨立 HTML 安全掃描與商家更正 Issue 模板（180 項測試）。
- **v8.0–v9.0**：500 案效能壓測（63–65 ms）、Wayback 一鍵存檔與覆蓋率、`DATA_DICTIONARY.md`、NDJSON 匯出、`npm run preflight` 與共用電腦兩段式清空私密庫。
- **v5.0–v7.0**：單案可列印簡報 HTML、本機自我健康檢查、`api/summary.json`、`LICENSE`/`CONTRIBUTING`/`SECURITY`、台灣異體字檢索、政資法申請書、全車種 3-3 機車車牌防漏與嚴格 CSP。
- **v2.0–v4.0**：徹底移除所有外部 JS CDN（預編譯 Tailwind＋37 圖示內嵌 SVG）、Web Crypto SHA-256 證據包、PWA 離線快取、並排比較、公民導覽與 Atom 1.0 訂閱源。
## v25.0.0 (2026-11-28)
- **集中化品牌與站點設定檔（`site.config.json`）**：建立單一品牌與站點中繼資料來源（含名稱、副標、英文名、公開網址與授權），正式接通 `generate_feed.js`、`generate_seo_files.js`、`build_dist.js`（35 檔校驗碼）與 `preflight_deploy.js`（25 路徑零個資預檢），方便後續一鍵完成更名與品牌同步。
- **全庫 SHA-256 加密證據包匯出與驗證器（`buildLedgerEvidenceBundle` / `verifyLedgerEvidenceBundle` + `#btn-export-ledger-bundle`）**：於熱點統計面板新增「匯出全庫證據包」按鈕，針對全體去個資公開案件產出 `yc-ledger-bundle-v1` 規範 JSON 與 64 碼 SHA-256 指紋，並提供防竄改驗證函式。
- **Atom 訂閱源網址注入防禦（`scripts/generate_feed.js`）**：新增 `sanitizeFeedBase()` 清除 `siteUrl` 控制字元／換行並拒絕非 `http(s)://` 協定。
- **自動化測試與 E2E 擴充至 376 項＋14 項 Chromium E2E**：新增 `T181`–`T184`、`P131`–`P136`、`F35`–`F36` 與 `E2E-14`。

## v24.0.0 (2026-11-28)
- **前端公開 NDJSON 與並排比較 CSV 匯出（`#btn-export-ndjson` / `#btn-export-compare-csv`）**：新增瀏覽器端 `buildPublicNdjson()`（強制排除 `privateVault`，支援 pandas／DuckDB／jq 串流分析）與 `buildComparisonCsv()`（含 UTF-8 BOM、公式注入防禦與中立免責聲明），直接接通熱點統計面板與並排比較視窗。
- **NDJSON 腳本縱深防禦（`scripts/export_ndjson.js`）**：強化 `toNdjson()` 防禦性濾除 `null`/非物件並強制剝除 `privateVault`，杜絕未正規化陣列流入 `public_ledger.ndjson`。
- **SEO 產生器網址注入防禦（`scripts/generate_seo_files.js`）**：新增 `sanitizeSiteBase()` 清除 `siteUrl` 中之換行／控制字元並拒絕非 `http(s)://` 協定，防止 `robots.txt` 指令注入與 `sitemap.xml` 畸形網址。
- **自動化測試與 E2E 擴充至 364 項＋13 項 Chromium E2E**：新增 `T177`–`T180`、`P125`–`P130`、`F33`–`F34` 與 `E2E-13`。

## v23.0.0 (2026-11-28)
- **一鍵清除全部篩選條件（`#btn-clear-filters` + `countActiveFilters`）**：於主工具列新增「清除篩選」按鈕，可一次重設領域、狀態、機關、關鍵字、關注清單、正式處分與排序條件而不影響本機案件資料，並以非阻塞提示回報清除項數。
- **歷史不可抹除 CI 阻斷閘門（`scripts/diff_snapshots.js --fail-on-disappearance` → `npm run snapshot:guard`）**：當歷史快照中的既有公開案件異常消失時以非零結束碼（`SNAPSHOT_DISAPPEARANCE_ALERT`）阻斷管線，並正式掛載進 `.github/workflows/ci-test.yml` 與 `release.yml`。
- **舊檔無損遷移器契約強化（`scripts/migrate_ledger.js`）**：升級遷移邏輯以全面符合 v22.0+ Schema 契約，自動將無佐證之 `penalized` 降級回 `advisory_only`、正規化無效 `domain`/`verifyStatus` 列舉值、修剪 `letterNo` 空白並依日期決定性排序 `timeline`。
- **自動化測試與 E2E 覆蓋擴充至 352 項＋12 項 Chromium E2E**：新增 `T173`–`T176`、`P119`–`P124`、`F31`–`F32` 與 `E2E-12`（驗證 `#btn-clear-filters` 重設篩選狀態）。

## v22.0.0 (2026-11-28)
- **關注清單專屬簡報一鍵匯出介面（`#btn-export-watchlist-md`）**：正式將 `buildWatchlistBriefingMd()` 接通熱點統計面板工具列，提供「匯出關注簡報 MD」按鈕；若關注清單為空則以非阻塞中立提示（Toast）引導，不產出空白檔案。
- **CLI 結構契約驗證深化（`scripts/verify_ledger_integrity.js`）**：補齊 `verifyStatus` 列舉值、`officialEnforcement.status` 列舉值、`timeline[]` 單筆 ISO 日期與非空備註、以及 `revisions[]` 稽核紀錄結構檢查，與 `schema/public_ledger.schema.json` 完全對齊。
- **靜態單案 API 殘留清理與跨檔版本／雜湊一致性預檢**：`scripts/generate_api_index.js` 新增 `pruneStaleCaseFiles()` 自動清除已移除案件之殘留 `api/cases/*.json`；`scripts/preflight_deploy.js` 補齊 `api/summary.json` 版號對齊、`api/cases/<id>.json` 單案 64 碼 SHA-256 與零 `privateVault` 驗證，以及 `sw.js` 快取鍵（`yc-ledger-v22-0`）對齊檢核。
- **E2E 與全量測試擴充至 340 項＋11 項 Chromium E2E**：新增 `T169`–`T172`、`P113`–`P118`、`F29`–`F30` 與 `E2E-11`（驗證 `#btn-export-watchlist-md` 與 `#btn-filter-penalized`）。

## v21.0.0 (2026-11-28)
- **JSON Schema Draft 2020-12 嚴格契約強化**：於 `schema/public_ledger.schema.json` 明確加入 `not: { required: ["privateVault"] }`，並補齊 `timeline`、`revisions` 與 `crossPlatformLinks` 陣列元素之結構定義。
- **正規化腳本強化（`scripts/normalize_ledger.js`）**：新增正式處分雙重佐證防呆降級（未附字號或非公開 `https://` 網址之 `penalized` 自動降級回 `advisory_only`）與時間軸依日期決定性排序。
- **關注清單專屬簡報匯出（`buildWatchlistBriefingMd`）**：支援僅針對本機關注清單案件產出含中立免責聲明與統計摘要的 Markdown 簡報。
- **中英文 README 全面對齊 v21.0**：更新 `README.md` 與 `README.en.md` 之架構說明、328 項自動化測試數據與完整維護指令集。

## v20.0.0 (2026-11-28)
- **三條 CI/CD 工作流全量閘門對齊**：升級 `.github/workflows/ci-test.yml` 與 `release.yml`，統一執行 `npm run check:all`、`preflight`、`audit:html`、`modular:verify` 與 `snapshot:diff`（並排除 `*/__pycache__/*`），讓 Push/PR、Issue 自動同步與 Tag 發版三條管線 100% 一致。
- **URL Hash 分享篩選完整狀態同步**：`serializeFiltersToHash` 與 `parseFiltersFromHash` 補齊 `penalized=1`（僅看正式處分）與 `sort=`（含 `last_checked` 最近實測日排序）雙向編解碼，並於還原時同步更新介面控制項與呼叫 `renderCases()`。
- **Atom 1.0 訂閱源對接單案 JSON API**：`scripts/generate_feed.js` 為每筆 `<entry>` 補齊 `<category term="consumer|traffic|noise" />` 與 `<link rel="alternate" type="application/json" href=".../api/cases/<id>.json" />`，方便新聞閱讀器與 civic-tech 機器人直接串接。

## v19.0.0 (2026-11-28)
- **修復前端搜尋臺／台異體字與全形不對稱漏洞**：於 `getFilteredCases()` 將案件比對字串全面接通 `normalizeSearchText()`，確保查詢「台北／115」可對稱命中含「臺北／１１５」之案件紀錄。
- **新增「正式處分」獨立快速篩選與「最近實測日」排序**：工具列新增 `#btn-filter-penalized`（附即時件數徽章 `#penalized-count-badge`）隔離具官方處分字號與公開網址之案件，排序選單新增 `last_checked`（最近實測日）。
- **SEO Sitemap 與 Service Worker 全端點對齊**：`scripts/generate_seo_files.js` 補齊 `public_ledger.ndjson`、`schema/public_ledger.schema.json`、`snapshots/index.json` 與所有 `api/cases/<id>.json` 並實作 XML 跳脫防禦；`sw.js`（`yc-ledger-v19-0`）將上述全部動態資料端點納入 Network-First 策略。

## v18.0.0 (2026-11-28)
- **靜態單案 API 端點與完整公開目錄（`scripts/generate_api_index.js`）**：`api/summary.json` 改採動態同步 `package.json` 版本、補齊 7 大機器可讀端點（含 `ndjson`/`schema`/`snapshots`/`healthReport`）與 `caseEndpoints` 索引，並自動產出 `api/cases/<id>.json`（排除 `privateVault` 並附 64 碼 SHA-256）。
- **上線前跨檔一致性預檢（`scripts/preflight_deploy.js`）**：自動比對 `public_ledger.json`、`public_ledger.ndjson`、`api/summary.json` 與所有 `api/cases/*.json` 之筆數、雜湊與零個資狀態，防堵衍生產物漂移。
- **無障礙快捷鍵手冊與 E2E 覆蓋擴充**：於說明視窗（`#modal-guide`）新增第 6 節鍵盤快捷鍵一覽（`/`、`N`、`V`、`?`、`Esc`）；`tests/e2e_chromium_test.py` 擴充至 10 項真實 DOM 互動測試（新增 `E2E-09` 時間軸分層切換與 `E2E-10` `?`/`Esc` 快捷鍵驗證）。

## v17.0.0 (2026-11-28)
- **歷史快照差異比對與消失警示工具（`scripts/diff_snapshots.js`）**：支援比對任意兩個歷史快照或最新快照與現行 `public_ledger.json`，自動偵測新增案件、異常移除／消失警示、狀態變更、正式處分升級與時間軸增長，支援 `--json` 與 `--markdown` 輸出（`npm run snapshot:diff`）。
- **修復 CI 全形公文字號去重漏洞**：於 `scripts/parse_issues_to_ledger.js` 的 `normalizeLetterNo()` 補齊 `.normalize('NFKC')`，確保全形文號（如 `公競字第１１５００１６２５６號`）於 GitHub Issue 自動同步與商家更正併案時與前端及 CLI 稽核 100% 一致。
- **HTML 安全掃描器深化（`scripts/audit_html_security.js`）**：新增 CSP 關鍵指令（`default-src 'self'`、`object-src 'none'`、`base-uri`）、零 `eval()`/`new Function()`、零 `javascript:` 連結，以及全站 22 個 `target="_blank"` 連結 100% 具備 `rel="noopener"` 防禦檢查。
- **單案時間軸與稽核軌跡 CSV 匯出＋鍵盤快捷鍵 `?`**：詳情頁新增「匯出稽核軌跡 CSV」（`buildRevisionAuditCsv`，含 UTF-8 BOM 與公式注入防禦），並新增 `?` 快捷鍵一鍵開啟說明與法律邊界手冊。

## v16.0.0 (2026-11-28)
- **詳情頁時間軸事實分層互動篩選器**：將 `filterTimelineByCategory` 與全新 XSS 安全 `renderTimelineItemsHtml` 正式接通詳情視窗（`#detail-timeline-filters`），提供「全部／政府公文／實測觀察／商家澄清」即時分層切換與件數統計。
- **遠端同步差異回報**：於 `syncRemoteLedger` 接通 `computeLedgerSyncDiff`，同步完成即時顯示新增、合併與「保留僅本機草稿」筆數。
- **CLI 稽核與快照校驗強化**：`verify_ledger_integrity.js` 補齊 NFKC 全形文號去重、`privateVault` 零外洩防線、領域／ISO 日期／巢狀 URL 驗證；`snapshot_archive.js` 新增 `--verify` 雜湊與筆數防竄改驗證並納入 `preflight_deploy.js`（24 路徑）與 `npm run verify`。
- **模組化建置與自動化 CI 加固**：`modularize.js` 新增 `--build` 指令使 `src/` 可直接建置 `index.html`；`sync-ledger.yml` 補齊模糊資安測試、HTML 安全稽核、快照校驗、健康報表與上線前預檢閘門。

