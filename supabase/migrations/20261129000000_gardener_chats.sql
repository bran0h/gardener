-- Assistant chats, kept per home: about one plant (plant_id) or the whole home
-- (plant_id null). Everyone in the home sees them. The API writes the messages
-- with the asker's own token, so RLS applies there too.

create table public.gardener_chats (
  id          uuid primary key default gen_random_uuid(),
  home_id     uuid not null references public.gardener_homes (id) on delete cascade,
  plant_id    uuid references public.gardener_plants (id) on delete cascade,
  title       text check (char_length(title) <= 120),
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index gardener_chats_home_plant_idx on public.gardener_chats (home_id, plant_id, updated_at desc);
create index gardener_chats_plant_idx on public.gardener_chats (plant_id) where plant_id is not null;

create trigger gardener_chats_touch
  before update on public.gardener_chats
  for each row execute function public.gardener_touch_updated_at();

create table public.gardener_chat_messages (
  id                 uuid primary key default gen_random_uuid(),
  chat_id            uuid not null references public.gardener_chats (id) on delete cascade,
  -- Who asked (for assistant rows: whose question it answers).
  user_id            uuid default auth.uid() references auth.users (id) on delete set null,
  role               text not null check (role in ('user', 'assistant')),
  content            text not null default '' check (char_length(content) <= 20000),
  -- A photo attached to the question (gardener-photos bucket).
  image_path         text check (char_length(image_path) <= 300),
  -- Changes the assistant proposed; each gets applied_at once someone accepts it.
  actions            jsonb not null default '[]'::jsonb check (jsonb_typeof(actions) = 'array'),
  saved_to_diary_at  timestamptz,
  created_at         timestamptz not null default now()
);

create index gardener_chat_messages_chat_idx on public.gardener_chat_messages (chat_id, created_at);
create index gardener_chat_messages_image_idx on public.gardener_chat_messages (image_path) where image_path is not null;

-- A new message moves the chat to the top of the list.
create or replace function public.gardener_chat_bump()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.gardener_chats set updated_at = now() where id = new.chat_id;
  return null;
end;
$$;

revoke execute on function public.gardener_chat_bump() from public, anon, authenticated;

create trigger gardener_chat_messages_bump
  after insert on public.gardener_chat_messages
  for each row execute function public.gardener_chat_bump();

-- Row level security -------------------------------------------------------------

alter table public.gardener_chats enable row level security;
alter table public.gardener_chat_messages enable row level security;

grant select, delete on public.gardener_chats to authenticated;
grant insert (home_id, plant_id, title) on public.gardener_chats to authenticated;
grant update (title) on public.gardener_chats to authenticated;

grant select on public.gardener_chat_messages to authenticated;
grant insert (chat_id, role, content, image_path, actions) on public.gardener_chat_messages to authenticated;
grant update (actions, saved_to_diary_at) on public.gardener_chat_messages to authenticated;

create policy "gardener: chats of my homes" on public.gardener_chats
  for all to authenticated
  using (public.gardener_is_member(home_id))
  with check (
    public.gardener_is_member(home_id)
    and (
      plant_id is null
      or exists (select 1 from public.gardener_plants p where p.id = plant_id and p.home_id = gardener_chats.home_id)
    )
  );

create policy "gardener: read chat messages" on public.gardener_chat_messages
  for select to authenticated
  using (exists (select 1 from public.gardener_chats c where c.id = chat_id));

create policy "gardener: write chat messages" on public.gardener_chat_messages
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.gardener_chats c where c.id = chat_id)
  );

-- Anyone in the home may accept a proposal or save an answer to the diary.
create policy "gardener: update chat messages" on public.gardener_chat_messages
  for update to authenticated
  using (exists (select 1 from public.gardener_chats c where c.id = chat_id))
  with check (exists (select 1 from public.gardener_chats c where c.id = chat_id));
