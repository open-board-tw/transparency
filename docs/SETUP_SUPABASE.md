# 投稿收件匣設定與審核步驟（open-board-tw）

混合式架構：公開網站維持純靜態；Supabase 只存「還沒公開」的投稿與審核狀態。審核通過的投稿由 GitHub Actions 匯出成靜態 JSON，開 PR，合併後網站更新。

## 一次性設定（約 10 分鐘）

1. **確認機房**：Supabase → 專案 `open-board-tw` → Project Settings → General → Region。東京、新加坡、首爾都可以。若是美國或歐洲且還沒建表，建議刪掉重建並選 Northeast Asia (Tokyo)。
2. **建資料表與權限**：SQL Editor → New query → 依序貼上 `supabase/migrations/` 裡的兩個檔案全文，各按一次 Run：
   - `20261129000001_yellow_card_inbox.sql`（收件匣與權限）
   - `20261129000002_follow_up_correction_guard.sql`（回報、商家更正的欄位檢查與頻率限制）
3. **取得公開連線資訊**：Project Settings → API，複製 **Project URL** 與 **anon public** key，填進 `site.config.json` 的 `supabaseUrl`、`supabaseAnonKey`。這兩個本來就是公開的，可以放進倉儲。
4. **設定匯出用的秘密金鑰**：GitHub `open-board-tw/transparency` → Settings → Secrets and variables → Actions → New repository secret，新增：
   - `SUPABASE_URL`：`https://<專案 ID>.supabase.co`（專案 ID 在 Project Settings → General；本專案是 `https://ahtzzlzsvjeqisztupbg.supabase.co`）
   - `SUPABASE_SERVICE_ROLE_KEY`：Project Settings → API Keys 的 **Secret key**（`sb_secret_` 開頭；舊版介面叫 service_role key，兩種都能用）

   ⚠️ service_role 金鑰能繞過所有權限，**只能放在 GitHub Secrets**，不要貼到聊天、程式碼或任何網頁。

## 每次審核

1. Supabase → Table Editor → `yc_submissions`，看 `status = pending` 的投稿。`contact` 欄是投稿人留給審核者的聯絡方式，不會公開。
2. 查證公文字號是否真實。
3. 在 SQL Editor 執行（把 12 換成該投稿的 `ref_no`），先複製一份草稿：
   ```sql
   update yc_submissions set public_record = payload where ref_no = 12;
   ```
4. 回到 Table Editor，編輯 `public_record`，刪掉任何個資或定罪字眼。這就是會公開的版本。
5. 把 `status` 改成 `approved`；不收錄就改成 `rejected` 並在 `review_note` 寫原因。投稿不能刪除，審核紀錄會自動留在 `yc_review_log`。
   - `kind` 欄位說明投稿種類：`new_case`（新案件）、`follow_up`（回報最新狀況）、`correction`（商家更正）。後兩種的案件編號在 `case_ref` 欄，公開版本不用再填。
   - 回報的公開版本欄位：`result`（persists 還是一樣／modified 已改／delisted 下架／unreproducible 無法確認）、`checkDate`、`note`、`evidenceUrl`（選填）。
   - 商家更正的公開版本欄位：`correctionType`（improved 已改善／factual_error 內容有誤／response 補充說明）、`statement`、`evidenceUrl`。核准前請用 `contact` 確認對方真的是當事人（例如回信到官方客服信箱）。如果對方指出的錯誤屬實，除了核准更正，也要另外修正案件本身。
6. 每天台灣時間 10:30 會自動匯出；想立刻發布就到 GitHub → Actions → **Publish Approved Submissions** → Run workflow。
7. 檢查自動開出的 PR，合併後網站更新，該投稿會自動標成 `exported`。

匯出時會再跑一次個資攔截。審核者漏掉的電話、車牌等仍會被擋下，那件投稿會留在 `approved`，PR 報告會列出原因。

## 權限設計（由 `npm run test:rls` 驗證，39 項）

- 網站訪客：只能新增投稿，讀不到、改不了、刪不掉任何資料。
- 登入但不在 `reviewers` 名單的人：什麼都看不到。
- `reviewers` 名單內的審核者：可讀取與審核，不能刪除、不能自己加審核者、不能把狀態改成 exported。
- 沒有去個資版本（`public_record`）不能核准。
- GitHub Actions（service_role）：讀取已核准投稿、標記 exported。
- 防灌水：同一網路連線每小時 5 件、每天 20 件；全站每小時 300 件。來源只存「IP＋當天日期」的雜湊，隔天就換，不保存原始 IP。投稿頁另有隱藏欄位陷阱，打開不到 4 秒就送出的會被當成機器人。
- 如果之後還是有大量垃圾投稿，可以再加 Cloudflare Turnstile 人機驗證（需要載入外部程式並另設驗證函式，所以目前先不加）。

目前用 Supabase 後台審核的人是專案擁有者，會繞過上述規則；`reviewers` 名單是為之後的審核者專用介面準備的。

## 免費方案注意

- 7 天沒有活動會暫停。每日匯出排程會固定查詢一次資料庫，通常可保持活動，但仍要留意 Supabase 寄來的通知。
- 沒有自動備份。每日備份尚未建置（待辦）。
