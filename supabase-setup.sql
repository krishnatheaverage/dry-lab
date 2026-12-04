-- Dry Lab: database setup. Member counting only, with no sign-in of any kind.
-- Paste this whole file into the Supabase SQL editor and press Run.
-- It is safe to run more than once, and on a project set up with an older copy.
--
-- What this stores: one row per browser, holding a random id that the browser made
-- and how many lessons it has opened. No name, no email, no password, no notes, no
-- IP address and no dates. The lab does not use Supabase Auth, so Supabase's own
-- user table, which does record dates, stays empty.

begin;

create table if not exists public.members (
  user_id      uuid primary key,
  modules_done smallint not null default 0
);

-- Older copies of this file tied each row to a Supabase Auth user, which put a
-- foreign key on user_id, and kept two lesson lists for optional accounts. Both are
-- gone. The loop drops the key under whatever name Postgres gave it.
do $$
declare r record;
begin
  for r in select conname from pg_constraint
           where conrelid = 'public.members'::regclass and contype = 'f'
  loop
    execute format('alter table public.members drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.members drop constraint if exists members_lists_bounded;
alter table public.members drop column if exists visited;
alter table public.members drop column if exists done;

-- A round number well above the course length, matching the clamp in members.js.
-- The first copy of this file capped it at 8, which rejected every write past
-- lesson 8 once the course grew.
alter table public.members drop constraint if exists members_modules_done_check;
alter table public.members add constraint members_modules_done_check
  check (modules_done between 0 and 99);

-- The page never touches the table itself. Row level security with no policies,
-- and no privileges for the roles a browser can act as, means the publishable key
-- in the page source can neither read nor write a row.
alter table public.members enable row level security;
drop policy if exists "read own member row"   on public.members;
drop policy if exists "insert own member row" on public.members;
drop policy if exists "update own member row" on public.members;
drop policy if exists "delete own member row" on public.members;
revoke all on table public.members from anon, authenticated;

-- The one way in. It adds this browser's row or updates its number, and returns
-- nothing, so the page learns nothing about anyone else. It runs as the table's
-- owner (security definer), which is what lets it write past the row level
-- security above. The empty search_path stops a caller from slipping in a table or
-- function of their own under the same name.
create or replace function public.report_progress(member uuid, modules integer)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.members (user_id, modules_done)
  values (member, greatest(0, least(99, modules)))
  on conflict (user_id) do update set modules_done = excluded.modules_done;
$$;

revoke all on function public.report_progress(uuid, integer) from public, anon, authenticated;
grant execute on function public.report_progress(uuid, integer) to anon;

commit;

-- How to read your numbers. Run these in the SQL editor whenever you want them.
--
--   select count(*) as members from public.members;
--   select modules_done, count(*) from public.members group by 1 order by 1;
--
-- The count is per browser. One person on a phone and a laptop counts twice, and
-- clearing browser storage starts a new id. Read it as "how much is this being
-- used", never as a roll call.

-- Nothing in the lab signs anyone in, so in Authentication -> Sign In / Providers,
-- leave "Allow new users to sign up" and "Anonymous sign-ins" off.
