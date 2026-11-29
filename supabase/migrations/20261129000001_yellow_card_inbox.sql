-- open-board-tw｜黃牌接力板：私密投稿收件匣與審核（混合式架構）
-- 公開網站仍是純靜態；這裡只存「尚未公開」的投稿與審核狀態。
-- 權限原則：
--   anon（網站訪客）     只能新增投稿，不能讀、改、刪任何一列。
--   authenticated 審核者 必須列在 reviewers 表內，才能讀取與審核。
--   service_role（GitHub Actions 匯出用，金鑰只放在 Actions Secrets）繞過 RLS。
-- 審核紀錄只增不刪。


-- 審核者名單：只有 service_role 或資料庫擁有者能新增（在 Supabase SQL Editor 執行）
create table if not exists public.reviewers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  added_at timestamptz not null default now()
);
alter table public.reviewers enable row level security;
alter table public.reviewers force row level security;
-- Supabase 預設會把新表的全部權限給 anon／authenticated，這裡明確收回
revoke all on public.reviewers from anon, authenticated;
grant select on public.reviewers to authenticated;

create or replace function public.is_reviewer()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.reviewers r where r.user_id = auth.uid());
$$;
revoke all on function public.is_reviewer() from public;
grant execute on function public.is_reviewer() to anon, authenticated;

create policy reviewers_self_read on public.reviewers
  for select to authenticated using (user_id = auth.uid());

-- 投稿收件匣
create table if not exists public.yc_submissions (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  created_at timestamptz not null default now(),
  kind text not null default 'new_case' check (kind in ('new_case', 'follow_up', 'correction')),
  case_ref text check (case_ref is null or case_ref ~ '^YC-\d{4}-\d{3,}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 20000),
  contact text check (contact is null or char_length(contact) <= 200),
  client_pii_flags jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'exported')),
  public_record jsonb check (public_record is null or jsonb_typeof(public_record) = 'object'),
  review_note text,
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  exported_at timestamptz,
  -- 核准前必須先有審核者整理過的去個資版本
  constraint approved_needs_public_record check (status not in ('approved', 'exported') or public_record is not null)
);
create index if not exists yc_submissions_status_idx on public.yc_submissions (status, created_at);

alter table public.yc_submissions enable row level security;
alter table public.yc_submissions force row level security;

-- 欄位層級權限：訪客只能寫入這幾個欄位，其餘欄位（狀態、審核者、公開版本）一律由預設值決定
revoke all on public.yc_submissions from anon, authenticated;
grant insert (kind, case_ref, payload, contact, client_pii_flags) on public.yc_submissions to anon, authenticated;
grant select, update (status, public_record, review_note, reviewed_by, reviewed_at) on public.yc_submissions to authenticated;

create policy yc_submit_anyone on public.yc_submissions
  for insert to anon, authenticated
  with check (status = 'pending' and public_record is null and reviewed_by is null);

create policy yc_reviewer_read on public.yc_submissions
  for select to authenticated using (public.is_reviewer());

create policy yc_reviewer_update on public.yc_submissions
  for update to authenticated
  using (public.is_reviewer() and status in ('pending', 'approved', 'rejected'))
  with check (public.is_reviewer() and status in ('pending', 'approved', 'rejected'));
-- 沒有任何 delete policy：投稿不能被刪除，只能標為 rejected。

-- 審核時自動補上審核者與時間，避免前端偽造
create or replace function public.yc_stamp_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status or new.public_record is distinct from old.public_record then
    new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists yc_stamp_review on public.yc_submissions;
create trigger yc_stamp_review before update on public.yc_submissions
  for each row execute function public.yc_stamp_review();

-- 只增不刪的審核紀錄
create table if not exists public.yc_review_log (
  id bigint generated always as identity primary key,
  submission_id uuid not null references public.yc_submissions (id),
  at timestamptz not null default now(),
  actor uuid,
  from_status text,
  to_status text not null,
  note text
);
alter table public.yc_review_log enable row level security;
alter table public.yc_review_log force row level security;
revoke all on public.yc_review_log from anon, authenticated;
grant select on public.yc_review_log to authenticated;
create policy yc_log_reviewer_read on public.yc_review_log
  for select to authenticated using (public.is_reviewer());

create or replace function public.yc_log_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.yc_review_log (submission_id, actor, from_status, to_status, note)
    values (new.id, auth.uid(), case when tg_op = 'INSERT' then null else old.status end, new.status, new.review_note);
  end if;
  return new;
end;
$$;
drop trigger if exists yc_log_status on public.yc_submissions;
create trigger yc_log_status after insert or update on public.yc_submissions
  for each row execute function public.yc_log_status();
