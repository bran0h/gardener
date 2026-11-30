-- Invites to the app itself (not to a home), made by admins on /admin.
-- Accepting one grants the `gardener` role and gives the person their own home.
-- Each link works once and expires.

create table public.gardener_app_invites (
  id          uuid primary key default gen_random_uuid(),
  -- 18 random bytes, URL-safe: the link itself is the secret.
  token       text not null unique
              default translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'),
  -- Who it is for, so the admin knows which link is which.
  note        text check (char_length(note) <= 80),
  created_by  uuid references auth.users (id) on delete set null,
  expires_at  timestamptz not null default now() + interval '14 days',
  used_by     uuid references auth.users (id) on delete set null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

-- Nobody reads the table directly: admins go through the API, invitees through
-- the two functions below.
alter table public.gardener_app_invites enable row level security;

grant select, delete on public.gardener_app_invites to gardener_api;
grant insert (note, created_by, expires_at) on public.gardener_app_invites to gardener_api;

-- What a link is, before accepting. Works without the role.
create or replace function public.gardener_app_invite_preview(invite_token text)
returns table (invited_by text, expires_at timestamptz, already_in boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p.full_name, p.email::text), i.expires_at, public.has_role('gardener')
    from public.gardener_app_invites i
    left join public.profiles p on p.id = i.created_by
   where i.token = invite_token
     and i.expires_at > now()
     and (i.used_by is null or i.used_by = (select auth.uid()))
$$;

-- Grants the role, marks the link used and returns the person's home.
create or replace function public.gardener_accept_app_invite(invite_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  inv public.gardener_app_invites;
begin
  if uid is null then
    raise exception 'errors.signInFirst' using errcode = '42501';
  end if;

  select * into inv from public.gardener_app_invites
   where token = invite_token
     and expires_at > now()
     and (used_by is null or used_by = uid)
   for update;
  if not found then
    raise exception 'errors.inviteExpired' using errcode = 'P0002';
  end if;

  update public.profiles
     set roles = array_append(coalesce(roles, '{}'), 'gardener')
   where id = uid
     and not (coalesce(roles, '{}') && array['gardener', 'admin']);

  update public.gardener_app_invites
     set used_by = uid, used_at = coalesce(used_at, now())
   where id = inv.id;

  return public.gardener_ensure_home();
end;
$$;

revoke execute on function
  public.gardener_app_invite_preview(text),
  public.gardener_accept_app_invite(text)
  from public, anon;
grant execute on function
  public.gardener_app_invite_preview(text),
  public.gardener_accept_app_invite(text)
  to authenticated;
