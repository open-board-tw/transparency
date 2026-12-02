-- 土城里級試辦：開放永富里（TC-0038）收件。
-- 先決條件（全部完成才執行）：
--   1. 已執行 supabase/tucheng_setup.sql。
--   2. 負責人已核定資料保存與刪除政策（見 docs/TUCHENG_PRIVACY_REVIEW.md）。
--   3. 已在 reviewers 表加入主要與代班審核者。
-- 執行後網站上的永富里才能點選、送出回報。要停收時把 true 改成 false 再執行一次。
update public.tc_villages set active = true where village_id = 'TC-0038';
select village_id, village, active from public.tc_villages where active;
