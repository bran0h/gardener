-- AI spending (with a daily limit per person) and the admin page.
-- Both go through the API as gardener_api: people cannot write their own usage,
-- and the admin sees every home without RLS policies that would also widen the app.

-- What each call to the model cost ------------------------------------------------

create table public.gardener_ai_usage (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  home_id            uuid references public.gardener_homes (id) on delete set null,
  kind               text not null check (kind in ('chat', 'identify')),
  model              text,
  prompt_tokens      integer not null default 0,
  completion_tokens  integer not null default 0,
  -- In US dollars, as OpenRouter reports it.
  cost_usd           numeric(12, 6) not null default 0,
  created_at         timestamptz not null default now()
);

create index gardener_ai_usage_user_idx on public.gardener_ai_usage (user_id, created_at desc);

-- A person's own daily limit; without a row the API's default applies.
create table public.gardener_ai_limits (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  daily_usd   numeric(8, 2) not null check (daily_usd >= 0 and daily_usd <= 1000),
  updated_at  timestamptz not null default now()
);

alter table public.gardener_ai_usage enable row level security;
alter table public.gardener_ai_limits enable row level security;

-- People may see their own spending and limit, nothing more.
grant select on public.gardener_ai_usage, public.gardener_ai_limits to authenticated;
create policy "gardener: own ai usage" on public.gardener_ai_usage
  for select to authenticated using (user_id = (select auth.uid()));
create policy "gardener: own ai limit" on public.gardener_ai_limits
  for select to authenticated using (user_id = (select auth.uid()));

-- The API ---------------------------------------------------------------------------

grant select, insert on public.gardener_ai_usage to gardener_api;
grant select, insert, update, delete on public.gardener_ai_limits to gardener_api;

-- Admin page: every home, its people and plant counts; rename, delete, manage members.
grant select (created_at, created_by) on public.gardener_homes to gardener_api;
grant update (name) on public.gardener_homes to gardener_api;
grant delete on public.gardener_homes to gardener_api;
grant select (role, joined_at) on public.gardener_home_members to gardener_api;
grant update (role) on public.gardener_home_members to gardener_api;
grant delete on public.gardener_home_members to gardener_api;
grant select (full_name, avatar_url, email) on public.profiles to gardener_api;
