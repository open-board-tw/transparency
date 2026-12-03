-- 違停通報後追蹤板：開放臺北市大安區、文山區收件。
-- 先決條件（全部完成才執行）：
--   1. 已執行 supabase/parking_setup.sql。
--   2. 已照 docs/PARKING_LAUNCH_CHECKLIST.md 確認匯出與預審流程。
-- 執行後網站上這兩區的里才能選、送出回報。要停收時把 true 改成 false 再執行一次。
update public.pk_villages set active = true
 where county = '臺北市' and town in ('大安區', '文山區');
select town, count(*) as 開放里數 from public.pk_villages where active group by town order by town;
