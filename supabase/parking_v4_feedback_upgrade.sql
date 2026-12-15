-- 違停通報後追蹤板 v4 無痛升級腳本（適用於已執行過舊版 parking_setup.sql 的 Supabase 資料庫）
-- 功能：
--   1. pk_followups 支援每案第 5–90 天最多 4 輪持續追蹤（每輪間隔 >= 7 天）
--   2. 新增 pk_village_pulse(p_town_id)：粗粒度鄰居動態燈號（>=5 筆、>=3 日期、>=3 不同來源、無精確筆數、不顯示問題類型、遵守 300 戶保護）
--   3. 新增 pk_check_case_status(p_track_code)：憑 43 碼追蹤碼查詢個人審核進度、回訪資格與同村里鄰居共振狀態
-- 本腳本可安全重複執行（idempotent），不刪除既有資料。

alter table public.pk_followups drop constraint if exists pk_followups_report_id_key;
alter table public.pk_followups add column if not exists round_no int not null default 1;
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'pk_followups_report_id_round_no_key'
  ) then
    alter table public.pk_followups add constraint pk_followups_report_id_round_no_key unique (report_id, round_no);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'pk_followups_round_no_check'
  ) then
    alter table public.pk_followups add constraint pk_followups_round_no_check check (round_no between 1 and 4);
  end if;
end;
$$;
create index if not exists pk_followups_report_created_idx on public.pk_followups (report_id, created_at desc);
grant select (id, created_at, report_id, round_no, state) on public.pk_followups to authenticated;

create or replace view public.pk_followups_review
with (security_invoker = true) as
select id, created_at, report_id, round_no, state
from public.pk_followups;
revoke all on public.pk_followups_review from public, anon, authenticated;
grant select on public.pk_followups_review to authenticated;

-- 重新執行 supabase/parking_setup.sql 第 8、8b、8c 節即可套用新版 RPC：
--   - public.pk_submit_followup(text, text)
--   - public.pk_village_pulse(text)
--   - public.pk_check_case_status(text)

-- 本腳本不改動 active。開放收件請照 docs/PARKING_LAUNCH_CHECKLIST.md 另外執行 supabase/parking_activate_pilot.sql。
