-- 土城通報後追蹤板：里級試辦草稿（schemaVersion 2 隱私與安全強化最終修訂版，尚未套用）。
-- 由資料庫擁有者在 Supabase SQL Editor 執行；本檔不會連線或修改資料庫。
-- 前置條件：共用 reviewers 表與 public.is_reviewer() 已由黃牌收件匣 SQL 建立。
-- 試辦範圍已由負責人選定：永富里（TC-0038）。本檔把 47 里都建成停用；
-- 資料保存政策與審核者確定後，再另外執行 supabase/tucheng_activate_pilot.sql 開放永富里。
-- 不收照片、車牌、門牌、精確座標、姓名、電話或自由文字。

-- 1. 確保 pgcrypto 在託管 Supabase（extensions schema）與本機 PG（public schema）皆可解析
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- 2. 伺服器私有設定（僅存放防灌水雜湊 pepper；public / anon / authenticated 一律無權限）
create table if not exists public.tc_private_config (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
alter table public.tc_private_config enable row level security;
alter table public.tc_private_config force row level security;
revoke all on public.tc_private_config from public, anon, authenticated;

do $$
begin
  perform set_config('search_path', 'public, extensions', true);
  insert into public.tc_private_config (key, value)
  values ('rate_limit_pepper', encode(gen_random_bytes(32), 'hex'))
  on conflict (key) do nothing;
end;
$$;

-- 3. 行政里主檔（47 個土城里；保留既有 village 欄位與 on conflict 不覆寫 active）
create table if not exists public.tc_villages (
  village_id text primary key check (village_id ~ '^TC-[0-9]{4}$'),
  village text not null,
  households int not null check (households >= 30),
  active boolean not null default false
);
alter table public.tc_villages enable row level security;
alter table public.tc_villages force row level security;
revoke all on public.tc_villages from public, anon, authenticated;
grant select (village_id, village, active) on public.tc_villages to anon, authenticated;
drop policy if exists tc_villages_read on public.tc_villages;
create policy tc_villages_read on public.tc_villages
  for select to anon, authenticated using (true);

insert into public.tc_villages (village_id, village, households, active) values
  ('TC-0001', '埤塘里', 3110, false),
  ('TC-0002', '土城里', 1047, false),
  ('TC-0003', '員林里', 4639, false),
  ('TC-0004', '員仁里', 2303, false),
  ('TC-0005', '長風里', 826, false),
  ('TC-0006', '日新里', 1801, false),
  ('TC-0007', '日和里', 5179, false),
  ('TC-0008', '貨饒里', 2231, false),
  ('TC-0009', '柑林里', 2969, false),
  ('TC-0010', '埤林里', 3321, false),
  ('TC-0011', '瑞興里', 1264, false),
  ('TC-0012', '清水里', 3098, false),
  ('TC-0013', '清和里', 2788, false),
  ('TC-0014', '永豐里', 1731, false),
  ('TC-0015', '清化里', 662, false),
  ('TC-0016', '清溪里', 2812, false),
  ('TC-0017', '峯廷里', 2774, false),
  ('TC-0018', '平和里', 2554, false),
  ('TC-0019', '廷寮里', 1805, false),
  ('TC-0020', '大安里', 2560, false),
  ('TC-0021', '永寧里', 3491, false),
  ('TC-0022', '沛陂里', 2129, false),
  ('TC-0023', '頂埔里', 2533, false),
  ('TC-0024', '頂福里', 2560, false),
  ('TC-0025', '頂新里', 1399, false),
  ('TC-0026', '祖田里', 636, false),
  ('TC-0027', '樂利里', 2053, false),
  ('TC-0028', '廣福里', 2158, false),
  ('TC-0029', '學府里', 1294, false),
  ('TC-0030', '延壽里', 1801, false),
  ('TC-0031', '安和里', 2102, false),
  ('TC-0032', '青雲里', 2341, false),
  ('TC-0033', '員福里', 2226, false),
  ('TC-0034', '延吉里', 1630, false),
  ('TC-0035', '復興里', 1758, false),
  ('TC-0036', '裕生里', 2307, false),
  ('TC-0037', '員信里', 2027, false),
  ('TC-0038', '永富里', 2270, false),
  ('TC-0039', '學成里', 1243, false),
  ('TC-0040', '延和里', 2814, false),
  ('TC-0041', '中正里', 1347, false),
  ('TC-0042', '學士里', 2295, false),
  ('TC-0043', '明德里', 2903, false),
  ('TC-0044', '廣興里', 1529, false),
  ('TC-0045', '青山里', 1168, false),
  ('TC-0046', '金城里', 2529, false),
  ('TC-0047', '延祿里', 1638, false)
on conflict (village_id) do update
  set village = excluded.village, households = excluded.households;

-- 4. 居民回報收件匣
create table if not exists public.tc_reports (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  created_at timestamptz not null default now(),
  village_id text not null references public.tc_villages (village_id),
  issue text not null check (issue in ('red_line', 'home_object', 'space_hogging', 'other_obstruction')),
  seen_date date not null,
  time_slot text not null check (time_slot in ('morning', 'afternoon', 'evening', 'late_night')),
  reported_110 text not null check (reported_110 in ('yes', 'no', 'someone_else')),
  police_outcome text not null check (police_outcome in ('ticket', 'towed', 'moved_on', 'came_no_action', 'did_not_come', 'unknown', 'not_reported')),
  track_hash text not null unique check (track_hash ~ '^[0-9a-f]{64}$'),
  client_fp text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text check (review_note is null or char_length(review_note) <= 300),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  constraint tc_not_reported_consistent check ((reported_110 = 'no') = (police_outcome = 'not_reported'))
);
create index if not exists tc_reports_village_date_idx on public.tc_reports (village_id, seen_date);
create index if not exists tc_reports_fp_created_idx on public.tc_reports (client_fp, created_at);
create index if not exists tc_reports_public_window_idx on public.tc_reports (status, seen_date);
alter table public.tc_reports enable row level security;
alter table public.tc_reports force row level security;
revoke all on public.tc_reports from public, anon, authenticated;
grant insert (village_id, issue, seen_date, time_slot, reported_110, police_outcome, track_hash)
  on public.tc_reports to anon, authenticated;
-- 欄位級最小權限：審核者不得讀取 client_fp 與 track_hash
grant select (id, ref_no, created_at, village_id, issue, seen_date, time_slot, reported_110, police_outcome, status, review_note, reviewed_by, reviewed_at)
  on public.tc_reports to authenticated;
grant update (status, review_note) on public.tc_reports to authenticated;
drop policy if exists tc_report_anyone on public.tc_reports;
create policy tc_report_anyone on public.tc_reports
  for insert to anon, authenticated
  with check (status = 'pending' and reviewed_by is null);
drop policy if exists tc_report_reviewer_read on public.tc_reports;
create policy tc_report_reviewer_read on public.tc_reports
  for select to authenticated using (public.is_reviewer());
drop policy if exists tc_report_reviewer_update on public.tc_reports;
create policy tc_report_reviewer_update on public.tc_reports
  for update to authenticated using (public.is_reviewer())
  with check (public.is_reviewer());

-- 審核者專用安全檢視（避免 Table Editor 對底表執行 SELECT * 時因欄位級權限報錯）
-- 採 security_invoker = true 以完整繼承 tc_reports 之 RLS，且單表簡單檢視支援直接 UPDATE status / review_note
create or replace view public.tc_reports_review_queue
with (security_invoker = true) as
select
  id, ref_no, created_at, village_id, issue, seen_date, time_slot,
  reported_110, police_outcome, status, review_note, reviewed_by, reviewed_at
from public.tc_reports;
revoke all on public.tc_reports_review_queue from public, anon, authenticated;
grant select, update (status, review_note) on public.tc_reports_review_queue to authenticated;

-- 5. 審核狀態異動稽核紀錄（只增不刪；僅 service_role 可讀）
create table if not exists public.tc_review_audit_log (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.tc_reports (id),
  old_status text not null,
  new_status text not null,
  reviewed_by uuid references auth.users (id),
  changed_at timestamptz not null default now()
);
alter table public.tc_review_audit_log enable row level security;
alter table public.tc_review_audit_log force row level security;
revoke all on public.tc_review_audit_log from public, anon, authenticated;
grant select on public.tc_review_audit_log to service_role;

-- 6. 回訪紀錄表與審核檢視
create table if not exists public.tc_followups (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  report_id uuid not null unique references public.tc_reports (id),
  state text not null check (state in ('still_there', 'sometimes', 'gone')),
  client_fp text
);
alter table public.tc_followups enable row level security;
alter table public.tc_followups force row level security;
revoke all on public.tc_followups from public, anon, authenticated;
grant select (id, created_at, report_id, state) on public.tc_followups to authenticated;
drop policy if exists tc_followup_reviewer_read on public.tc_followups;
create policy tc_followup_reviewer_read on public.tc_followups
  for select to authenticated using (public.is_reviewer());

create or replace view public.tc_followups_review
with (security_invoker = true) as
select id, created_at, report_id, state
from public.tc_followups;
revoke all on public.tc_followups_review from public, anon, authenticated;
grant select on public.tc_followups_review to authenticated;

-- 7. 輔助函式：以伺服器隨機 pepper + SHA-256 計算每日來源指紋（search_path 涵蓋 public 與 extensions）
create or replace function public.tc_compute_client_fp(p_scope text, p_today date)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_headers json;
  v_ip text;
  v_pepper text;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;
  v_ip := trim(split_part(coalesce(v_headers->>'cf-connecting-ip', v_headers->>'x-real-ip', v_headers->>'x-forwarded-for', ''), ',', 1));
  if v_ip = '' then
    return null;
  end if;
  select value into v_pepper from public.tc_private_config where key = 'rate_limit_pepper';
  return encode(digest(p_scope || ':' || coalesce(v_pepper, '') || ':' || v_ip || ':' || p_today::text, 'sha256'), 'hex');
end;
$$;
revoke all on function public.tc_compute_client_fp(text, date) from public, anon, authenticated;

-- 8. 匿名回訪函式：加交易級 advisory lock、僅限 approved、單一化錯誤訊息
create or replace function public.tc_submit_followup(p_track_code text, p_state text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_report public.tc_reports%rowtype;
  v_fp text;
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_count int;
begin
  if coalesce(p_track_code, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'invalid_submission: 無法受理此回訪，請確認資料與回訪期限' using errcode = '22023';
  end if;
  if coalesce(p_state, '') not in ('still_there', 'sometimes', 'gone') then
    raise exception 'invalid_submission: 無法受理此回訪，請確認資料與回訪期限' using errcode = '22023';
  end if;

  v_fp := public.tc_compute_client_fp('tc-followup', v_today);
  if v_fp is not null then
    -- 依來源指紋加交易級諮詢鎖，序列執行同一來源之併發請求，限制每日成功回訪量。
    perform pg_advisory_xact_lock(hashtext('tc-followup:' || v_fp));

    select count(*) into v_count from public.tc_followups
      where client_fp = v_fp and (created_at at time zone 'Asia/Taipei')::date = v_today;
    if v_count >= 5 then
      raise exception 'rate_limited: 回訪次數已達限制，請明天再試' using errcode = 'P0001';
    end if;
  end if;

  select * into v_report from public.tc_reports
    where track_hash = encode(sha256(convert_to(p_track_code, 'UTF8')), 'hex')
      and status = 'approved';
  if not found
     or now() < v_report.created_at + interval '5 days'
     or now() > v_report.created_at + interval '60 days'
     or exists (select 1 from public.tc_followups f where f.report_id = v_report.id)
  then
    raise exception 'invalid_submission: 無法受理此回訪，請確認資料與回訪期限' using errcode = '22023';
  end if;

  insert into public.tc_followups (report_id, state, client_fp)
  values (v_report.id, p_state, v_fp);
exception when unique_violation then
  raise exception 'invalid_submission: 無法受理此回訪，請確認資料與回訪期限' using errcode = '22023';
end;
$$;
revoke all on function public.tc_submit_followup(text, text) from public;
grant execute on function public.tc_submit_followup(text, text) to anon, authenticated;

-- 9. 匿名投稿伺服器端檢查與頻率限制（含交易級 advisory lock 防同來源併發繞過）
create or replace function public.tc_guard_insert()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_hour int;
  v_day int;
begin
  if coalesce(current_setting('role', true), '') not in ('anon', 'authenticated') then
    return new;
  end if;
  if not exists (select 1 from public.tc_villages b where b.village_id = new.village_id and b.active) then
    raise exception 'invalid_submission: 這個里尚未開放試辦' using errcode = '22023';
  end if;
  if new.seen_date > v_today or new.seen_date < v_today - 14 then
    raise exception 'invalid_submission: 只收 14 天內看到的情況' using errcode = '22023';
  end if;

  new.client_fp := public.tc_compute_client_fp('tc-rate', v_today);

  if (select count(*) from public.tc_reports where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'rate_limited: 全站回報量過高，請稍後再試' using errcode = 'P0001';
  end if;
  if new.client_fp is not null then
    perform pg_advisory_xact_lock(hashtext('tc-report:' || new.client_fp));
    select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
      into v_hour, v_day
      from public.tc_reports where client_fp = new.client_fp and created_at > now() - interval '1 day';
    if v_hour >= 5 or v_day >= 15 then
      raise exception 'rate_limited: 送出太頻繁，請稍後再試' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.tc_reports
      where client_fp = new.client_fp and village_id = new.village_id
        and (created_at at time zone 'Asia/Taipei')::date = v_today
    ) then
      raise exception 'rate_limited: 今天已回報過這個里' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.tc_guard_insert() from public, anon, authenticated;
drop trigger if exists tc_guard_insert on public.tc_reports;
create trigger tc_guard_insert before insert on public.tc_reports
  for each row execute function public.tc_guard_insert();

create or replace function public.tc_stamp_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
    new.reviewed_at := now();
    insert into public.tc_review_audit_log (report_id, old_status, new_status, reviewed_by)
    values (old.id, old.status, new.status, new.reviewed_by);
  end if;
  return new;
end;
$$;
revoke all on function public.tc_stamp_review() from public, anon, authenticated;
drop trigger if exists tc_stamp_review on public.tc_reports;
create trigger tc_stamp_review before update on public.tc_reports
  for each row execute function public.tc_stamp_review();

-- 10. 保留現行 schemaVersion 2 契約：固定月份彙整，至少 5 筆且跨 3 個日期，結束至少 30 天後候選；僅輸出 (village_id, month, reports)。
drop view if exists public.tc_weekly_public;
drop view if exists public.tc_monthly_public;
create view public.tc_monthly_public as
select
  r.village_id,
  date_trunc('month', r.seen_date::timestamp)::date as month,
  count(*)::integer as reports
from public.tc_reports r
join public.tc_villages b on b.village_id = r.village_id and b.active
where r.status = 'approved'
  and r.seen_date < date_trunc('month', ((now() at time zone 'Asia/Taipei')::date - 30))::date
group by r.village_id, date_trunc('month', r.seen_date::timestamp)::date
having count(*) >= 5 and count(distinct r.seen_date) >= 3;
revoke all on public.tc_monthly_public from public, anon, authenticated;
grant select on public.tc_monthly_public to service_role;

-- 11. 資料保存政策（負責人 2026-12-02 核定）：試辦結束（停收）後 90 天，刪除個別回報、回訪與審核稽核紀錄，
--     只留下已公開在 tucheng/data/public.json 的里級月總數。由資料庫擁有者在 SQL Editor 執行
--     supabase/tucheng_purge_after_pilot.sql；網站訪客、審核者與匯出用金鑰都不能呼叫。
create or replace function public.tc_purge_pilot_rows(p_pilot_end date)
returns table (deleted_followups bigint, deleted_audit_rows bigint, deleted_reports bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
begin
  if p_pilot_end is null or p_pilot_end > v_today then
    raise exception 'purge_refused: 試辦結束日不能是空白或未來日期' using errcode = '22023';
  end if;
  if v_today < p_pilot_end + 90 then
    raise exception 'purge_refused: 還沒滿 90 天，最早可在 % 執行', p_pilot_end + 90 using errcode = '22023';
  end if;
  if exists (select 1 from public.tc_villages where active) then
    raise exception 'purge_refused: 仍有里在收件，請先停收（active = false）' using errcode = '22023';
  end if;
  delete from public.tc_followups;
  get diagnostics deleted_followups = row_count;
  delete from public.tc_review_audit_log;
  get diagnostics deleted_audit_rows = row_count;
  delete from public.tc_reports;
  get diagnostics deleted_reports = row_count;
  return next;
end;
$$;
revoke all on function public.tc_purge_pilot_rows(date) from public, anon, authenticated, service_role;
