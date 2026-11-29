-- open-board-tw｜黃牌接力板：免帳號「回報最新狀況」與「商家更正」＋防灌水
-- 1. 依投稿種類檢查必要欄位（伺服器端，前端可被繞過）。
-- 2. 頻率限制：同一來源每小時 5 件、每天 20 件；全站每小時 300 件（保護免費方案額度）。
--    來源用「IP＋當天日期」的雜湊表示，隔天就換，不保存原始 IP，也無法跨日追蹤。
-- 3. 只對網站訪客與登入者生效；GitHub Actions（service_role）與資料庫擁有者不受限。

alter table public.yc_submissions add column if not exists client_fp text;
create index if not exists yc_submissions_fp_idx on public.yc_submissions (client_fp, created_at);
create index if not exists yc_submissions_created_idx on public.yc_submissions (created_at);
-- client_fp 不開放給訪客寫入（沿用第一支 migration 的欄位層級權限），由觸發器填入

create or replace function public.yc_guard_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  p jsonb := new.payload;
  hdr json;
  ip text;
  n_fp_hour int;
  n_fp_day int;
  n_all_hour int;
begin
  -- 只限制網站訪客與一般登入者。函式以擁有者身分執行，current_user 會是擁有者，
  -- 所以改看 PostgREST 以 SET ROLE 切換的角色。
  if coalesce(current_setting('role', true), '') not in ('anon', 'authenticated') then
    return new;
  end if;

  -- 依種類檢查欄位
  if new.kind = 'new_case' then
    if new.case_ref is not null then
      raise exception 'invalid_submission: 新案件不能指定 case_ref' using errcode = '22023';
    end if;
    if coalesce(p->>'title', '') = '' or coalesce(p->>'letterNo', '') = '' then
      raise exception 'invalid_submission: 新案件需要標題與公文字號' using errcode = '22023';
    end if;
  elsif new.kind = 'follow_up' then
    if new.case_ref is null then
      raise exception 'invalid_submission: 回報需要案件編號' using errcode = '22023';
    end if;
    if coalesce(p->>'result', '') not in ('persists', 'modified', 'delisted', 'unreproducible') then
      raise exception 'invalid_submission: 回報結果不正確' using errcode = '22023';
    end if;
    if coalesce(p->>'checkDate', '') !~ '^\d{4}-\d{2}-\d{2}$' or (p->>'checkDate')::date > (now() at time zone 'Asia/Taipei')::date + 1 then
      raise exception 'invalid_submission: 查看日期不正確' using errcode = '22023';
    end if;
    if char_length(coalesce(p->>'note', '')) < 4 then
      raise exception 'invalid_submission: 請描述看到的情況' using errcode = '22023';
    end if;
  elsif new.kind = 'correction' then
    if new.case_ref is null then
      raise exception 'invalid_submission: 更正需要案件編號' using errcode = '22023';
    end if;
    if coalesce(p->>'role', '') not in ('merchant', 'platform', 'other') then
      raise exception 'invalid_submission: 身分不正確' using errcode = '22023';
    end if;
    if coalesce(p->>'correctionType', '') not in ('improved', 'factual_error', 'response') then
      raise exception 'invalid_submission: 更正類型不正確' using errcode = '22023';
    end if;
    if char_length(coalesce(p->>'statement', '')) < 10 then
      raise exception 'invalid_submission: 請寫下更正說明' using errcode = '22023';
    end if;
    if coalesce(p->>'evidenceUrl', '') !~* '^https?://' then
      raise exception 'invalid_submission: 更正需要佐證網址' using errcode = '22023';
    end if;
  end if;

  -- 來源雜湊：Supabase 的 PostgREST 會把請求標頭放在 request.headers
  begin
    hdr := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    hdr := null;
  end;
  ip := trim(split_part(coalesce(hdr->>'cf-connecting-ip', hdr->>'x-real-ip', hdr->>'x-forwarded-for', ''), ',', 1));
  if ip <> '' then
    new.client_fp := md5('yc-rate:' || ip || ':' || ((now() at time zone 'Asia/Taipei')::date)::text);
  else
    new.client_fp := null;
  end if;

  select count(*) into n_all_hour from public.yc_submissions where created_at > now() - interval '1 hour';
  if n_all_hour >= 300 then
    raise exception 'rate_limited: 全站投稿量過高，請稍後再試' using errcode = 'P0001';
  end if;
  if new.client_fp is not null then
    select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
      into n_fp_hour, n_fp_day
      from public.yc_submissions
      where client_fp = new.client_fp and created_at > now() - interval '1 day';
    if n_fp_hour >= 5 or n_fp_day >= 20 then
      raise exception 'rate_limited: 送出太頻繁，請稍後再試' using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.yc_guard_insert() from public;

drop trigger if exists yc_guard_insert on public.yc_submissions;
create trigger yc_guard_insert before insert on public.yc_submissions
  for each row execute function public.yc_guard_insert();
