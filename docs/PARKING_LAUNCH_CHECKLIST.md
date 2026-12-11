# 全台違停試辦：上線操作清單

給負責人照著做。每一步都有「怎麼做」和「怎麼確認做對了」。全部由負責人本人操作；金鑰不要貼到聊天或任何檔案。

| | 步驟 | 約需時間 |
|---|---|---|
| 1 | 合併 PR #8 | 2 分鐘 |
| 2 | 確認 GitHub Secrets | 1 分鐘 |
| 3 | 在 Supabase 建表、匯入全台村里 | 5 分鐘 |
| 4 | 手動跑一次匯出，確認金鑰讀得到 | 3 分鐘 |
| 5 | 記下日期 | 2 分鐘 |
| 6 | 開放全台，送一筆測試回報並拒絕 | 5 分鐘 |
| 7 | 通知 Claude 設每週預審 | 1 分鐘 |

---

## 1. 合併 PR #8

GitHub → `open-board-tw/transparency` → Pull requests → #8 → **Merge pull request**。

**確認：** 約 2 分鐘後打開 <https://open-board-tw.github.io/transparency/parking/>。手機也看一次。這時頁面會顯示「資料庫尚未設定或暫時無法連線；目前不能送出回報。」，代表網站已更新，而且還不會收件。

## 2. 確認 GitHub Secrets

GitHub → Settings → Secrets and variables → Actions。確認已有這兩個（11/29 黃牌已設好，違停試辦共用）：

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

**確認：** 兩個名字都在清單裡就好，不用打開看值。

## 3. 在 Supabase 建表、匯入全台村里

1. Supabase → 專案 `ahtzzlzsvjeqisztupbg` → SQL Editor → New query → 貼上倉儲裡 `supabase/parking_setup.sql` 全文 → **Run**。
2. 再開一個 New query → 貼上 `supabase/parking_villages_seed.sql` 全文 → **Run**。這個檔比較大（約 220 KB），貼上後等編輯器載入完再按 Run。結果應顯示 `villages 7781`、`active_villages 0`、`small_villages 918`。

   在 GitHub 網頁上打開這個檔，按右上角的「Copy raw file」複製最不容易漏貼。如果出現「村里主檔筆數不足」，代表沒有整份貼上，重貼一次即可。

**確認：** 再開一個 New query，貼上下面這段後按 Run：

```sql
select
  (select count(*) from public.pk_villages)                          as 村里數,      -- 應為 7781
  (select count(*) from public.pk_villages where active)              as 開放中,      -- 應為 0
  (select count(*) from public.pk_private_config)                     as pepper,     -- 應為 1
  (select extnamespace::regnamespace::text from pg_extension where extname = 'pgcrypto') as pgcrypto位置,  -- extensions 或 public 都可以
  (select count(*) from information_schema.views where table_schema = 'public'
     and table_name in ('pk_reports_review_queue', 'pk_followups_review', 'pk_monthly_public')) as 檢視數;  -- 應為 3
```

網站重新整理後應改顯示「試辦尚未開放收件，目前不能送出回報。」

如果 Run 出錯，把**錯誤訊息**貼給 Claude（錯誤訊息不含金鑰，可以貼）。兩個檔都可以重跑：重跑不會清掉資料、不會換掉 pepper，也不會改動已開放的村里。

## 4. 手動跑一次匯出

GitHub → Actions → **Check parking pilot monthly public summaries** → Run workflow → Run。

**確認：** 跑完是綠色勾勾，Export 步驟的紀錄裡有 `Prepared 0 new monthly summaries`，最後一步顯示 `No change in eligible public summaries.`。這代表金鑰讀得到月彙總檢視，而且沒有資料可以公開（目前本來就沒有）。

如果是紅色 X，打開失敗的步驟，把錯誤訊息貼給 Claude。訊息裡的金鑰會被遮成 `[redacted]`。

## 5. 記下日期

在自己的行事曆記三個日期：

- **開始日（W1 第一天）**：第 6 步完成的那天。
- **預定停收日**：開始日加 8 週。
- **預定刪除日**：停收日加 90 天，要執行 `supabase/parking_purge_after_pilot.sql`（見第 9 節）。

## 6. 開放全台，用測試回報走一次完整流程

1. SQL Editor → New query → 貼上 `supabase/parking_activate_pilot.sql` → Run。結果應有 22 列（每個縣市一列），加起來 7,781。
2. 用手機打開網站，依序選縣市、鄉鎮市區、你住的村里，隨便填一筆送出。順便點一下頁面上方顯示的警察局檢舉連結，確認打得開。
   **確認：** 畫面出現 43 個字元的追蹤碼。
3. 馬上再送一筆同樣的。
   **確認：** 畫面顯示「今天已回報過這個里」。這代表頻率限制有作用。如果第二筆也送出成功，表示資料庫沒拿到來源 IP，頻率限制失效：先照第 8 節停收，再告訴 Claude。兩筆都在第 5 步拒絕掉。
4. Supabase → Table Editor → `pk_reports_review_queue`，應看到剛剛的測試回報，`status` 是 `pending`。
5. 把測試回報拒絕掉，免得算進統計。在 SQL Editor 執行：

   ```sql
   update public.pk_reports_review_queue
      set status = 'rejected', review_note = '上線測試'
    where status = 'pending';
   ```

   **確認：** 結果顯示 `1 row affected`（頻率限制失效時是 2），Table Editor 裡變成 `rejected`。這時還沒有居民知道網站，所以 pending 的只會是你的測試回報。

## 7. 通知 Claude

在專案對話說「全台開放了，開始日是 X 月 X 日」。Claude 會設定每週一的預審排程（流程見 `docs/PARKING_WEEKLY_PRECHECK.md`），並記下停收日和刪除日。

---

## 8. 暫停或停收

隨時可以停。在 SQL Editor 執行：

```sql
update public.pk_villages set active = false;
```

網站會立刻改成不收件。已收的資料、已公開的月總數都不受影響。要恢復，就把 `false` 改回 `true` 再執行一次。只停某個縣市時，在分號前加上 `where county = '某某縣'`。

出現個資外洩、威脅、金鑰外流或大量灌水時，先執行上面這行，再告訴 Claude。

## 9. 停收 90 天後刪除

打開 `supabase/parking_purge_after_pilot.sql`，把最後一行的日期改成實際停收日，整段貼到 SQL Editor 執行。

**確認：** 結果會列出刪掉的回報、回訪、稽核紀錄筆數。如果還有村里在收件、還沒滿 90 天，或日期沒改，它會拒絕執行，什麼都不刪。網站上已公開的月總數不受影響。
