-- Dry Lab: database setup. Member tracking only.
-- Paste this whole file into the Supabase SQL editor and press Run.
-- It is safe to run more than once.
--
-- What this stores: one row per member, holding a random id and how many of the
-- eight modules they have opened. No name, no email, no password, no IP address,
-- no notes, no written work, and no dates.
--
-- WHERE DATES STILL EXIST, AND WHY THEY CANNOT BE REMOVED:
-- Supabase Auth keeps its own `auth.users` table, and it writes created_at,
-- updated_at and last_sign_in_at on every row. That is built into the product and
-- there is no switch to disable it. This file cannot touch that table. If no dates
-- anywhere is a hard requirement, Supabase Auth is the wrong tool and the counter
-- would have to work another way.

create table if not exists public.members (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  modules_done smallint not null default 0 check (modules_done between 0 and 8)
);

-- Row level security is the thing that actually protects this table. The anon key
-- sits in the page source where anyone can read it, so without these policies that
-- key would let a stranger read and edit every row.
alter table public.members enable row level security;

drop policy if exists "read own member row"   on public.members;
drop policy if exists "insert own member row" on public.members;
drop policy if exists "update own member row" on public.members;

create policy "read own member row" on public.members
  for select using (auth.uid() = user_id);

create policy "insert own member row" on public.members
  for insert with check (auth.uid() = user_id);

create policy "update own member row" on public.members
  for update using (auth.uid() = user_id)
             with check (auth.uid() = user_id);

-- Deliberately no delete policy: a member cannot wipe someone else's row, and
-- deleting the auth user removes this row through the cascade above.

-- How to read your numbers. Run these in the SQL editor whenever you want them.
--
--   select count(*) as members from public.members;
--   select modules_done, count(*) from public.members group by 1 order by 1;
--
-- A caution on what the count means: sign-in is anonymous and tied to a browser.
-- One person on a phone and a laptop counts twice, and anyone who clears their
-- browser storage comes back as a new member. Read it as "how much is this being
-- used", never as a roll call.

-- After running this, turn anonymous sign-ins on:
--   Authentication -> Sign In / Providers -> Anonymous sign-ins -> enable.
