-- 違停通報後追蹤板：開放全台村里收件（負責人 2026-12-11 決定範圍改為全台灣）。
-- 先決條件（全部完成才執行）：
--   1. 已執行 supabase/parking_setup.sql 與 supabase/parking_villages_seed.sql（7,781 個村里）。
--   2. 已照 docs/PARKING_LAUNCH_CHECKLIST.md 確認匯出與預審流程。
-- 執行後網站上所有村里都能選、送出回報。要全部停收時把 true 改成 false 再執行一次；
-- 只停某一縣市，可在 update 後面加上 where county = '某某縣'。
update public.pk_villages set active = true;
select county, count(*) as 開放村里數 from public.pk_villages where active group by county order by county;
