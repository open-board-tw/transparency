-- 違停通報後追蹤板：里級試辦（schemaVersion 2）。第一個試辦區：臺北市大安區、文山區（96 里）。
-- 資料表以 pk_ 開頭、里代碼用內政部 11 碼村里代碼，之後其他縣市的里可以直接加進 pk_villages 共用同一套表。
-- 由資料庫擁有者在 Supabase SQL Editor 執行；本檔不會連線或修改資料庫。
-- 前置條件：共用 reviewers 表與 public.is_reviewer() 已由黃牌收件匣 SQL 建立。
-- 本檔把所有里都建成停用；確定開放範圍後，再另外執行 supabase/parking_activate_pilot.sql。
-- 不收照片、車牌、門牌、精確座標、姓名、電話或自由文字。

-- 1. 確保 pgcrypto 在託管 Supabase（extensions schema）與本機 PG（public schema）皆可解析
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- 2. 伺服器私有設定（僅存放防灌水雜湊 pepper；public / anon / authenticated 一律無權限）
create table if not exists public.pk_private_config (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
alter table public.pk_private_config enable row level security;
alter table public.pk_private_config force row level security;
revoke all on public.pk_private_config from public, anon, authenticated;

do $$
begin
  perform set_config('search_path', 'public, extensions', true);
  insert into public.pk_private_config (key, value)
  values ('rate_limit_pepper', encode(gen_random_bytes(32), 'hex'))
  on conflict (key) do nothing;
end;
$$;

-- 3. 行政里主檔（內政部 11 碼村里代碼；戶數為內政部戶政司 115 年 10 月村里戶數，ODRP014）
--    重跑時只更新名稱與戶數，不覆寫 active。
create table if not exists public.pk_villages (
  village_id text primary key check (village_id ~ '^[0-9]{11}$'),
  county text not null,
  town text not null,
  village text not null,
  households int not null check (households >= 30),
  active boolean not null default false
);
alter table public.pk_villages enable row level security;
alter table public.pk_villages force row level security;
revoke all on public.pk_villages from public, anon, authenticated;
grant select (village_id, county, town, village, active) on public.pk_villages to anon, authenticated;
drop policy if exists pk_villages_read on public.pk_villages;
create policy pk_villages_read on public.pk_villages
  for select to anon, authenticated using (true);

insert into public.pk_villages (village_id, county, town, village, households, active) values
  ('63000030001', '臺北市', '大安區', '德安里', 2317, false),
  ('63000030002', '臺北市', '大安區', '仁慈里', 2063, false),
  ('63000030003', '臺北市', '大安區', '和安里', 2564, false),
  ('63000030004', '臺北市', '大安區', '民炤里', 3313, false),
  ('63000030005', '臺北市', '大安區', '仁愛里', 2178, false),
  ('63000030006', '臺北市', '大安區', '義村里', 2416, false),
  ('63000030007', '臺北市', '大安區', '民輝里', 2851, false),
  ('63000030008', '臺北市', '大安區', '昌隆里', 1279, false),
  ('63000030009', '臺北市', '大安區', '誠安里', 1882, false),
  ('63000030010', '臺北市', '大安區', '光武里', 3293, false),
  ('63000030011', '臺北市', '大安區', '龍坡里', 2333, false),
  ('63000030012', '臺北市', '大安區', '龍泉里', 2098, false),
  ('63000030013', '臺北市', '大安區', '古風里', 1771, false),
  ('63000030014', '臺北市', '大安區', '古莊里', 3426, false),
  ('63000030015', '臺北市', '大安區', '龍安里', 3703, false),
  ('63000030016', '臺北市', '大安區', '錦安里', 2417, false),
  ('63000030017', '臺北市', '大安區', '福住里', 2421, false),
  ('63000030018', '臺北市', '大安區', '永康里', 1488, false),
  ('63000030019', '臺北市', '大安區', '光明里', 1522, false),
  ('63000030020', '臺北市', '大安區', '錦泰里', 1472, false),
  ('63000030021', '臺北市', '大安區', '錦華里', 2229, false),
  ('63000030022', '臺北市', '大安區', '龍圖里', 2945, false),
  ('63000030023', '臺北市', '大安區', '新龍里', 2584, false),
  ('63000030026', '臺北市', '大安區', '龍陣里', 1403, false),
  ('63000030027', '臺北市', '大安區', '龍雲里', 1863, false),
  ('63000030028', '臺北市', '大安區', '龍生里', 2651, false),
  ('63000030029', '臺北市', '大安區', '住安里', 2309, false),
  ('63000030030', '臺北市', '大安區', '義安里', 2249, false),
  ('63000030031', '臺北市', '大安區', '通化里', 2564, false),
  ('63000030032', '臺北市', '大安區', '通安里', 2334, false),
  ('63000030033', '臺北市', '大安區', '臨江里', 1825, false),
  ('63000030034', '臺北市', '大安區', '法治里', 1871, false),
  ('63000030035', '臺北市', '大安區', '全安里', 1796, false),
  ('63000030036', '臺北市', '大安區', '群賢里', 2460, false),
  ('63000030037', '臺北市', '大安區', '群英里', 2973, false),
  ('63000030038', '臺北市', '大安區', '虎嘯里', 1714, false),
  ('63000030039', '臺北市', '大安區', '臥龍里', 961, false),
  ('63000030040', '臺北市', '大安區', '龍淵里', 3443, false),
  ('63000030041', '臺北市', '大安區', '龍門里', 1563, false),
  ('63000030043', '臺北市', '大安區', '大學里', 3581, false),
  ('63000030044', '臺北市', '大安區', '芳和里', 2311, false),
  ('63000030046', '臺北市', '大安區', '黎元里', 2108, false),
  ('63000030047', '臺北市', '大安區', '黎孝里', 3049, false),
  ('63000030048', '臺北市', '大安區', '黎和里', 2261, false),
  ('63000030049', '臺北市', '大安區', '建安里', 2140, false),
  ('63000030050', '臺北市', '大安區', '建倫里', 2384, false),
  ('63000030051', '臺北市', '大安區', '敦安里', 2404, false),
  ('63000030052', '臺北市', '大安區', '正聲里', 1822, false),
  ('63000030053', '臺北市', '大安區', '敦煌里', 2385, false),
  ('63000030054', '臺北市', '大安區', '華聲里', 1741, false),
  ('63000030055', '臺北市', '大安區', '車層里', 2494, false),
  ('63000030056', '臺北市', '大安區', '光信里', 2933, false),
  ('63000030057', '臺北市', '大安區', '學府里', 854, false),
  ('63000080001', '臺北市', '文山區', '景行里', 3699, false),
  ('63000080002', '臺北市', '文山區', '景東里', 2988, false),
  ('63000080003', '臺北市', '文山區', '景美里', 2135, false),
  ('63000080004', '臺北市', '文山區', '景慶里', 2546, false),
  ('63000080005', '臺北市', '文山區', '景仁里', 2724, false),
  ('63000080006', '臺北市', '文山區', '景華里', 2242, false),
  ('63000080007', '臺北市', '文山區', '萬有里', 2262, false),
  ('63000080008', '臺北市', '文山區', '萬祥里', 1918, false),
  ('63000080009', '臺北市', '文山區', '萬隆里', 2913, false),
  ('63000080010', '臺北市', '文山區', '萬年里', 2245, false),
  ('63000080011', '臺北市', '文山區', '萬和里', 1701, false),
  ('63000080012', '臺北市', '文山區', '萬盛里', 2101, false),
  ('63000080013', '臺北市', '文山區', '興豐里', 2108, false),
  ('63000080014', '臺北市', '文山區', '興光里', 1834, false),
  ('63000080015', '臺北市', '文山區', '興家里', 2933, false),
  ('63000080016', '臺北市', '文山區', '興得里', 2670, false),
  ('63000080017', '臺北市', '文山區', '興業里', 2112, false),
  ('63000080018', '臺北市', '文山區', '興安里', 2886, false),
  ('63000080019', '臺北市', '文山區', '興福里', 2134, false),
  ('63000080020', '臺北市', '文山區', '興旺里', 3563, false),
  ('63000080021', '臺北市', '文山區', '興泰里', 1833, false),
  ('63000080022', '臺北市', '文山區', '興昌里', 2830, false),
  ('63000080023', '臺北市', '文山區', '試院里', 2963, false),
  ('63000080024', '臺北市', '文山區', '華興里', 3940, false),
  ('63000080025', '臺北市', '文山區', '明義里', 2043, false),
  ('63000080026', '臺北市', '文山區', '明興里', 2827, false),
  ('63000080027', '臺北市', '文山區', '木柵里', 4305, false),
  ('63000080028', '臺北市', '文山區', '木新里', 4852, false),
  ('63000080029', '臺北市', '文山區', '順興里', 2899, false),
  ('63000080030', '臺北市', '文山區', '樟林里', 3262, false),
  ('63000080031', '臺北市', '文山區', '樟新里', 2333, false),
  ('63000080032', '臺北市', '文山區', '樟腳里', 2110, false),
  ('63000080033', '臺北市', '文山區', '萬芳里', 3281, false),
  ('63000080034', '臺北市', '文山區', '博嘉里', 2333, false),
  ('63000080035', '臺北市', '文山區', '萬興里', 3410, false),
  ('63000080036', '臺北市', '文山區', '指南里', 1866, false),
  ('63000080037', '臺北市', '文山區', '老泉里', 353, false),
  ('63000080038', '臺北市', '文山區', '忠順里', 1793, false),
  ('63000080039', '臺北市', '文山區', '萬美里', 2857, false),
  ('63000080040', '臺北市', '文山區', '政大里', 3100, false),
  ('63000080041', '臺北市', '文山區', '樟文里', 2385, false),
  ('63000080042', '臺北市', '文山區', '興邦里', 2234, false),
  ('63000080043', '臺北市', '文山區', '樟樹里', 1777, false)
on conflict (village_id) do update
  set county = excluded.county, town = excluded.town, village = excluded.village, households = excluded.households;

-- 4. 居民回報收件匣
create table if not exists public.pk_reports (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  created_at timestamptz not null default now(),
  village_id text not null references public.pk_villages (village_id),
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
  constraint pk_not_reported_consistent check ((reported_110 = 'no') = (police_outcome = 'not_reported'))
);
create index if not exists pk_reports_village_date_idx on public.pk_reports (village_id, seen_date);
create index if not exists pk_reports_fp_created_idx on public.pk_reports (client_fp, created_at);
create index if not exists pk_reports_public_window_idx on public.pk_reports (status, seen_date);
alter table public.pk_reports enable row level security;
alter table public.pk_reports force row level security;
revoke all on public.pk_reports from public, anon, authenticated;
grant insert (village_id, issue, seen_date, time_slot, reported_110, police_outcome, track_hash)
  on public.pk_reports to anon, authenticated;
-- 欄位級最小權限：審核者不得讀取 client_fp 與 track_hash
grant select (id, ref_no, created_at, village_id, issue, seen_date, time_slot, reported_110, police_outcome, status, review_note, reviewed_by, reviewed_at)
  on public.pk_reports to authenticated;
grant update (status, review_note) on public.pk_reports to authenticated;
drop policy if exists pk_report_anyone on public.pk_reports;
create policy pk_report_anyone on public.pk_reports
  for insert to anon, authenticated
  with check (status = 'pending' and reviewed_by is null);
drop policy if exists pk_report_reviewer_read on public.pk_reports;
create policy pk_report_reviewer_read on public.pk_reports
  for select to authenticated using (public.is_reviewer());
drop policy if exists pk_report_reviewer_update on public.pk_reports;
create policy pk_report_reviewer_update on public.pk_reports
  for update to authenticated using (public.is_reviewer())
  with check (public.is_reviewer());

-- 審核者專用安全檢視（避免 Table Editor 對底表執行 SELECT * 時因欄位級權限報錯）
-- 採 security_invoker = true 以完整繼承 pk_reports 之 RLS，且單表簡單檢視支援直接 UPDATE status / review_note
create or replace view public.pk_reports_review_queue
with (security_invoker = true) as
select
  id, ref_no, created_at, village_id, issue, seen_date, time_slot,
  reported_110, police_outcome, status, review_note, reviewed_by, reviewed_at
from public.pk_reports;
revoke all on public.pk_reports_review_queue from public, anon, authenticated;
grant select, update (status, review_note) on public.pk_reports_review_queue to authenticated;

-- 5. 審核狀態異動稽核紀錄（只增不刪；僅 service_role 可讀）
create table if not exists public.pk_review_audit_log (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.pk_reports (id),
  old_status text not null,
  new_status text not null,
  reviewed_by uuid references auth.users (id),
  changed_at timestamptz not null default now()
);
alter table public.pk_review_audit_log enable row level security;
alter table public.pk_review_audit_log force row level security;
revoke all on public.pk_review_audit_log from public, anon, authenticated;
grant select on public.pk_review_audit_log to service_role;

-- 6. 回訪紀錄表與審核檢視
create table if not exists public.pk_followups (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  report_id uuid not null unique references public.pk_reports (id),
  state text not null check (state in ('still_there', 'sometimes', 'gone')),
  client_fp text
);
alter table public.pk_followups enable row level security;
alter table public.pk_followups force row level security;
revoke all on public.pk_followups from public, anon, authenticated;
grant select (id, created_at, report_id, state) on public.pk_followups to authenticated;
drop policy if exists pk_followup_reviewer_read on public.pk_followups;
create policy pk_followup_reviewer_read on public.pk_followups
  for select to authenticated using (public.is_reviewer());

create or replace view public.pk_followups_review
with (security_invoker = true) as
select id, created_at, report_id, state
from public.pk_followups;
revoke all on public.pk_followups_review from public, anon, authenticated;
grant select on public.pk_followups_review to authenticated;

-- 7. 輔助函式：以伺服器隨機 pepper + SHA-256 計算每日來源指紋（search_path 涵蓋 public 與 extensions）
create or replace function public.pk_compute_client_fp(p_scope text, p_today date)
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
  select value into v_pepper from public.pk_private_config where key = 'rate_limit_pepper';
  return encode(digest(p_scope || ':' || coalesce(v_pepper, '') || ':' || v_ip || ':' || p_today::text, 'sha256'), 'hex');
end;
$$;
revoke all on function public.pk_compute_client_fp(text, date) from public, anon, authenticated;

-- 8. 匿名回訪函式：加交易級 advisory lock、僅限 approved、單一化錯誤訊息
create or replace function public.pk_submit_followup(p_track_code text, p_state text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_report public.pk_reports%rowtype;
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

  v_fp := public.pk_compute_client_fp('pk-followup', v_today);
  if v_fp is not null then
    -- 依來源指紋加交易級諮詢鎖，序列執行同一來源之併發請求，限制每日成功回訪量。
    perform pg_advisory_xact_lock(hashtext('pk-followup:' || v_fp));

    select count(*) into v_count from public.pk_followups
      where client_fp = v_fp and (created_at at time zone 'Asia/Taipei')::date = v_today;
    if v_count >= 5 then
      raise exception 'rate_limited: 回訪次數已達限制，請明天再試' using errcode = 'P0001';
    end if;
  end if;

  select * into v_report from public.pk_reports
    where track_hash = encode(sha256(convert_to(p_track_code, 'UTF8')), 'hex')
      and status = 'approved';
  if not found
     or now() < v_report.created_at + interval '5 days'
     or now() > v_report.created_at + interval '60 days'
     or exists (select 1 from public.pk_followups f where f.report_id = v_report.id)
  then
    raise exception 'invalid_submission: 無法受理此回訪，請確認資料與回訪期限' using errcode = '22023';
  end if;

  insert into public.pk_followups (report_id, state, client_fp)
  values (v_report.id, p_state, v_fp);
exception when unique_violation then
  raise exception 'invalid_submission: 無法受理此回訪，請確認資料與回訪期限' using errcode = '22023';
end;
$$;
revoke all on function public.pk_submit_followup(text, text) from public;
grant execute on function public.pk_submit_followup(text, text) to anon, authenticated;

-- 9. 匿名投稿伺服器端檢查與頻率限制（含交易級 advisory lock 防同來源併發繞過）
create or replace function public.pk_guard_insert()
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
  if not exists (select 1 from public.pk_villages b where b.village_id = new.village_id and b.active) then
    raise exception 'invalid_submission: 這個里尚未開放試辦' using errcode = '22023';
  end if;
  if new.seen_date > v_today or new.seen_date < v_today - 14 then
    raise exception 'invalid_submission: 只收 14 天內看到的情況' using errcode = '22023';
  end if;

  new.client_fp := public.pk_compute_client_fp('pk-rate', v_today);

  if (select count(*) from public.pk_reports where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'rate_limited: 全站回報量過高，請稍後再試' using errcode = 'P0001';
  end if;
  if new.client_fp is not null then
    perform pg_advisory_xact_lock(hashtext('pk-report:' || new.client_fp));
    select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
      into v_hour, v_day
      from public.pk_reports where client_fp = new.client_fp and created_at > now() - interval '1 day';
    if v_hour >= 5 or v_day >= 15 then
      raise exception 'rate_limited: 送出太頻繁，請稍後再試' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.pk_reports
      where client_fp = new.client_fp and village_id = new.village_id
        and (created_at at time zone 'Asia/Taipei')::date = v_today
    ) then
      raise exception 'rate_limited: 今天已回報過這個里' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.pk_guard_insert() from public, anon, authenticated;
drop trigger if exists pk_guard_insert on public.pk_reports;
create trigger pk_guard_insert before insert on public.pk_reports
  for each row execute function public.pk_guard_insert();

create or replace function public.pk_stamp_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
    new.reviewed_at := now();
    insert into public.pk_review_audit_log (report_id, old_status, new_status, reviewed_by)
    values (old.id, old.status, new.status, new.reviewed_by);
  end if;
  return new;
end;
$$;
revoke all on function public.pk_stamp_review() from public, anon, authenticated;
drop trigger if exists pk_stamp_review on public.pk_reports;
create trigger pk_stamp_review before update on public.pk_reports
  for each row execute function public.pk_stamp_review();

-- 10. 保留現行 schemaVersion 2 契約：固定月份彙整，至少 5 筆且跨 3 個日期，結束至少 30 天後候選；僅輸出 (village_id, month, reports)。
drop view if exists public.pk_weekly_public;
drop view if exists public.pk_monthly_public;
create view public.pk_monthly_public as
select
  r.village_id,
  date_trunc('month', r.seen_date::timestamp)::date as month,
  count(*)::integer as reports
from public.pk_reports r
join public.pk_villages b on b.village_id = r.village_id and b.active
where r.status = 'approved'
  and r.seen_date < date_trunc('month', ((now() at time zone 'Asia/Taipei')::date - 30))::date
group by r.village_id, date_trunc('month', r.seen_date::timestamp)::date
having count(*) >= 5 and count(distinct r.seen_date) >= 3;
revoke all on public.pk_monthly_public from public, anon, authenticated;
grant select on public.pk_monthly_public to service_role;

-- 11. 資料保存政策（負責人 2026-12-02 核定）：試辦結束（停收）後 90 天，刪除個別回報、回訪與審核稽核紀錄，
--     只留下已公開在 parking/data/public.json 的里級月總數。由資料庫擁有者在 SQL Editor 執行
--     supabase/parking_purge_after_pilot.sql；網站訪客、審核者與匯出用金鑰都不能呼叫。
create or replace function public.pk_purge_pilot_rows(p_pilot_end date)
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
  if exists (select 1 from public.pk_villages where active) then
    raise exception 'purge_refused: 仍有里在收件，請先停收（active = false）' using errcode = '22023';
  end if;
  delete from public.pk_followups;
  get diagnostics deleted_followups = row_count;
  delete from public.pk_review_audit_log;
  get diagnostics deleted_audit_rows = row_count;
  delete from public.pk_reports;
  get diagnostics deleted_reports = row_count;
  return next;
end;
$$;
revoke all on function public.pk_purge_pilot_rows(date) from public, anon, authenticated, service_role;
