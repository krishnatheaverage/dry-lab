-- Dry Lab: database setup. Member counting, plus the optional account.
-- Paste this whole file into the Supabase SQL editor and press Run.
-- It is safe to run more than once, and on a project set up with an older copy.
--
-- What this stores: one row per member, holding a random id and how many lessons
-- they have opened. A student who chooses to make an account also gets two lists of
-- lesson ids in that row, the lessons opened and the lessons marked done, so their
-- progress can follow them to another computer. No name, no notes, no written work,
-- no IP address and no dates. An account's email and password live in Supabase
-- Auth's own table, never in this one.
--
-- WHERE DATES STILL EXIST, AND WHY THEY CANNOT BE REMOVED:
-- Supabase Auth keeps its own `auth.users` table, and it writes created_at,
-- updated_at and last_sign_in_at on every row. That is built into the product and
-- there is no switch to disable it. This file cannot touch that table. If no dates
-- anywhere is a hard requirement, Supabase Auth is the wrong tool and the counter
-- would have to work another way.

create table if not exists public.members (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  modules_done smallint not null default 0
);

-- The two lists. Only an account ever fills them; an anonymous member leaves them
-- empty. Lesson ids are short words such as 'smiles' or 'docking'.
alter table public.members add column if not exists visited text[] not null default '{}';
alter table public.members add column if not exists done    text[] not null default '{}';

-- The first copy of this file capped modules_done at 8, the lesson count at the
-- time. The course has 13 lessons now, so that cap rejected every write past lesson
-- 8. The bound is now a round number well above the course length, matching the
-- clamp in members.js.
alter table public.members drop constraint if exists members_modules_done_check;
alter table public.members add constraint members_modules_done_check
  check (modules_done between 0 and 99);

alter table public.members drop constraint if exists members_lists_bounded;
alter table public.members add constraint members_lists_bounded
  check (cardinality(visited) <= 40 and cardinality(done) <= 40);

-- Row level security is the thing that actually protects this table. The anon key
-- sits in the page source where anyone can read it, so without these policies that
-- key would let a stranger read and edit every row.
alter table public.members enable row level security;

drop policy if exists "read own member row"   on public.members;
drop policy if exists "insert own member row" on public.members;
drop policy if exists "update own member row" on public.members;
drop policy if exists "delete own member row" on public.members;

create policy "read own member row" on public.members
  for select using (auth.uid() = user_id);

create policy "insert own member row" on public.members
  for insert with check (auth.uid() = user_id);

create policy "update own member row" on public.members
  for update using (auth.uid() = user_id)
             with check (auth.uid() = user_id);

-- A member may delete their own row and no other. members.js uses this once, when a
-- browser logs in to an account: the anonymous row that browser had been writing
-- would otherwise count the same student a second time.
create policy "delete own member row" on public.members
  for delete using (auth.uid() = user_id);

-- How to read your numbers. Run these in the SQL editor whenever you want them.
--
--   select count(*) as members from public.members;
--   select modules_done, count(*) from public.members group by 1 order by 1;
--   select count(*) as accounts from auth.users where email is not null and email <> '';
--
-- A caution on what the count means: without an account, sign-in is anonymous and
-- tied to a browser. One person on a phone and a laptop counts twice, and anyone who
-- clears their browser storage comes back as a new member. Read it as "how much is
-- this being used", never as a roll call. A student with an account counts once.

-- After running this, in Authentication -> Sign In / Providers:
--   Anonymous sign-ins -> enable (the counter needs it).
--   Email -> Confirm email -> OFF. Supabase's built-in mailer only delivers to the
--   project's own team, so with confirmation on, a student's sign-up would wait for
--   an email that never arrives. With it off there is also no password reset by
--   email; that needs a mail service connected under Authentication -> Emails.
