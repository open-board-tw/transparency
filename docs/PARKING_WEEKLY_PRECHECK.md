# 全台違停試辦：每週預審流程

分工：Claude 每週一讀待審回報並寫建議，**不核准、不拒絕、不改資料**；負責人看完建議，自己在 Supabase 執行核准／拒絕，並合併公開 PR。

排程在開放收件當天才設定（見 `PARKING_LAUNCH_CHECKLIST.md` 第 7 步），每週一台灣時間 09:00 跑。每週一 02:00 匯出工作流程已先跑完，所以同一次預審可以順便看公開 PR。

## 流程

1. **讀佇列（唯讀）。** 透過 Supabase 連接器，對專案 `ahtzzlzsvjeqisztupbg` 只執行下面兩段 `select`，不執行其他任何 SQL。
2. **標出可疑的。** 範圍是全台，待審可能很多，所以不逐筆列表：依下方規則只把「請你判斷」的回報列出來並附一句理由，其餘一律歸為「建議核准」，給一段整批核准的 SQL。Claude 不會建議直接拒絕：拒絕一定要負責人自己判斷。
3. **看公開 PR。** 如果有 `bot/export-parking-public` 開的 PR，確認只改了 `parking/data/public.json`、新增的列只有 `area_id`、`month`、`reports` 三個欄位、每列至少 5 筆（`area_id` 是 11 碼村里或 8 碼小村里合計；匯出前檢查已核對過代碼），然後寫「可以合併」或寫出問題。
4. **回報。** 在專案對話貼一則訊息：待審幾筆、各縣市筆數、需要判斷的回報與理由、可以直接貼上的整批核准 SQL、公開 PR 的狀態。沒有待審也沒有 PR 時，只寫一行「本週沒有待審回報」。

### 讀佇列用的 SQL

```sql
-- A. 待審回報（只取審核佇列欄位；不讀 client_fp、track_hash、pepper、稽核紀錄）
select q.ref_no, q.created_at at time zone 'Asia/Taipei' as 送出時間, v.county as 縣市, v.town as 鄉鎮市區,
       q.village_id, q.issue, q.seen_date, q.time_slot, q.reported_110, q.police_outcome
  from public.pk_reports_review_queue q
  join public.pk_villages v on v.village_id = q.village_id
 where q.status = 'pending'
 order by q.ref_no;

-- B. 本週概況：每天送出量與各狀態筆數
select (created_at at time zone 'Asia/Taipei')::date as 日期, status, count(*)
  from public.pk_reports_review_queue
 where created_at > now() - interval '8 days'
 group by 1, 2
 order by 1, 2;
```

### 建議規則

結構錯誤（日期超過 14 天、村里未開放、110 與處理結果矛盾）資料庫已經擋掉，不會進到佇列。預審只看資料庫擋不到的情況：

| 情況 | 建議 |
|---|---|
| 沒有下列任何情況 | 建議核准 |
| 同一小時內送出超過 10 筆 | 請你判斷：可能是灌水，或有人在社群轉發 |
| 同一小時內有 3 筆以上五個選項完全相同 | 請你判斷：可能重複送出 |
| 單日送出量超過前 7 天平均的 5 倍 | 請你判斷：留意是否有協調灌票 |
| 同一個村里同一天 5 筆以上 | 請你判斷：可能是同一群人輪流送出，或真的有大事件 |
| `seen_date` 比送出日早 10 天以上 | 建議核准，但註明是較晚補報 |

回報是居民自述，沒有照片和地點。審核只看格式與灌水跡象，不判斷事情是否屬實，也不推測是誰回報。

### 回報訊息附的 SQL

建議核准的部分，Claude 會寫成一段 SQL，負責人看過後自己貼到 SQL Editor 執行。用「這次讀到的最大編號」當上限，所以預審之後才送進來的回報不會被一起核准；需要判斷的排除在外：

```sql
update public.pk_reports_review_queue
   set status = 'approved'
 where status = 'pending' and ref_no <= 215 and ref_no not in (14, 87);
```

負責人決定拒絕的，自己執行（`review_note` 只寫分類理由，不寫個資）：

```sql
update public.pk_reports_review_queue
   set status = 'rejected', review_note = '疑似重複送出'
 where status = 'pending' and ref_no in (14);
```

## 排程提示詞

開放收件當天，Claude 用這段建立每週排程（模型 Haiku）：

```text
你是「全台違停試辦」的每週預審助手，只能讀、不能寫。

1. 用 Supabase 連接器，對專案 ahtzzlzsvjeqisztupbg 依序執行 docs/PARKING_WEEKLY_PRECHECK.md 裡的 SQL A 和 B。
   只能執行這兩段 select。不要執行 update、insert、delete 或任何其他 SQL；不要讀 client_fp、track_hash、
   pk_private_config、pk_review_audit_log、pk_reports 底表。
2. 依文件「建議規則」找出「請你判斷」的回報，各附一句理由；其餘都算建議核准。不要建議直接拒絕。
3. 用 gh api 查 open-board-tw/transparency 有沒有 head 為 bot/export-parking-public 的開啟中 PR。
   有的話讀它的檔案差異，確認只改 parking/data/public.json、新增列只有 area_id、month、reports、每列 reports ≥ 5。
   不要留言、不要核准、不要合併。
4. 在專案對話貼一則中文訊息：
   - 開頭一行：待審 N 筆，建議核准 X 筆、請你判斷 Y 筆；公開 PR 狀態。
   - 各縣市待審筆數（一行）。
   - 只列「請你判斷」的回報：ref_no、送出時間、縣市鄉鎮、問題類型、理由。
   - 文件裡的整批核准 SQL，上限填這次讀到的最大 ref_no，排除「請你判斷」的 ref_no，讓負責人自己貼上執行。
   沒有待審也沒有 PR 時，只寫「本週沒有待審回報」。
5. 連接器要求確認、或查詢失敗時，不要重試超過一次；在訊息裡說明卡在哪裡，請負責人自己在 SQL Editor 執行 SQL A，
   再把結果貼回對話。

不要寄信、不要在 GitHub 留言、不要對外發任何東西。
```

## 已知限制

- 排程裡的 Supabase 連接器如果每次都要求按確認，無人看管的排程會停住。第一次執行時負責人在旁邊看一次；如果真的會停住，改成負責人每週一貼上 SQL A 的結果，Claude 再寫建議。
- Supabase 連接器以資料庫擁有者身分執行，技術上讀得到所有欄位。只讀審核佇列欄位這件事，是靠提示詞限制，不是靠資料庫權限。
- 負責人在 Supabase 後台或 SQL Editor 核准時，也是用資料庫擁有者身分，所以稽核紀錄裡的 `reviewed_by` 會是空白。狀態變更的時間和前後狀態仍會記下來。
