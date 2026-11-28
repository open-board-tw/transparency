# 黃牌接力板｜公民監督與行政勸導公開檔案庫（v25.0）

本專案為純前端、零後端成本、零外部 JavaScript 依賴的公民科技開源檔案庫，旨在客觀保存台灣消費行政勸導書函、交通違停熱點與環境噪音公害陳情紀錄，供民眾接力實測與依法補件。

## 3 分鐘部署至 GitHub Pages

1. 建立公開 GitHub 倉儲並上傳本套件所有檔案。
2. 至倉儲 `Settings → Pages`，將 Source 設為 `main` 分支根目錄。
3. 至倉儲 `Settings → Actions → General`，在 **Workflow permissions** 勾選 **Read and write permissions** 與 **Allow GitHub Actions to create and approve pull requests**。
4. 上線後點右上角「GitHub 協作」填入 `owner/repo` 與 `https://<owner>.github.io/<repo>/public_ledger.json`，即可啟用一鍵開單與遠端公開檔無損合併同步。

## 零人工剪貼：Issue Form 自動轉 PR 流程

1. 民眾透過 `.github/ISSUE_TEMPLATE/yellow-card-report.yml`（或商家透過 `merchant-correction.yml`）提報紀錄。
2. 維護者初核來源網址與中立性後，替該 Issue 加上 `verified` 標籤。
3. `.github/workflows/sync-ledger.yml` 自動執行：
   - 以 `scripts/parse_issues_to_ledger.js` 解析欄位、轉換民國日期、進行 NFKC 全形去重與**個資／車牌／居留證／信用卡零外洩阻斷**。
   - 自動重建 `public_ledger.json`、`public_ledger.ndjson`、`feed.xml`、`api/summary.json`、`api/cases/<id>.json`、`robots.txt`、`sitemap.xml`、`HEALTH_REPORT.md`、`snapshots/` 與 `SHA256SUMS.txt`。
   - 跑完全部 **376 項自動化測試**、HTML 安全稽核、快照防竄改校驗與上線前跨檔預檢後，自動開立或更新 Pull Request。

## 本地自動化驗證與維護指令

```bash
npm run check:all        # 376 項自動化測試 + CLI 稽核 + 快照校驗 + 35 檔 SHA256SUMS
npm run preflight        # 上線前 25 路徑、跨檔一致、零個資、CSP 與快照總檢
npm run audit:html       # HTML 資安（CSP/eval/noopener/零內聯事件）與無障礙掃描
npm run modular:verify   # 驗證 src/ 與 index.html 位元一致重組
npm run modular:build    # 由 src/ 直接重組建置 index.html
npm run snapshot         # 建立時間點不可變歷史快照
npm run snapshot:verify  # 驗證所有歷史快照 SHA-256 與筆數
npm run snapshot:diff    # 比對歷史快照與現行公開檔差異並偵測消失警示
npm run snapshot:guard   # 若歷史公開案件異常消失則以非零結束碼阻斷 CI
npm run bench            # 500 筆跨領域模擬案件壓測
npm run metrics          # 輸出倉儲工程量化指標
```

## 中立性與更正聲明

本系統非政府官方網站，絕不代替主管機關認定違法。正式處分標記（`penalized`）嚴格要求同時具備官方處分書字號與公開 `https://` 官方網址。若業者或利害關係人發現收錄內容有誤或已完成修正，可透過 GitHub Issue 或頁面「更正／澄清聲明」提交佐證，系統將以獨立語意標籤併列呈現。
