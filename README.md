# gardener.hozza.dev

Keeps track of the plants and greens in the flat: what lives where, when each one
was last watered or fed, and who is thirsty today. Every plant has a diary of care
(water, feed, repot, prune, mist, notes) and an optional photo. Installed on an
iPhone Home Screen, it sends a morning reminder when someone needs water or food.

| App | What | Where |
| --- | --- | --- |
| `apps/web` | Nuxt 4 + Tailwind 4, hand-drawn look | Vercel, https://gardener.hozza.dev |
| `apps/api` | AdonisJS 7: Web Push reminders | Docker next to Supabase, https://gardener-api.hozza.dev |
| `supabase/migrations` | Tables, RLS, roles | self-hosted Supabase, https://supabase.hozza.dev |

## Develop

```bash
pnpm install
cp apps/web/.env.example apps/web/.env    # Supabase URL + publishable key
cp apps/api/.env.example apps/api/.env    # see deploy/api/.env.api.example for every key
pnpm dev:web                               # http://localhost:3000
pnpm dev:api                               # http://localhost:3333 (needs the DB tunnel below)
```

The API talks to Postgres directly. Locally, open a tunnel first (5432 on the server is
Supavisor, so the user there is `gardener_api.hozza`):

```bash
ssh -N -L 54322:127.0.0.1:5432 root@169.58.223.190
```

`pnpm typecheck` and `pnpm build` should both pass before deploying.

## Auth and access

Same setup as pdf.hozza.dev: the shared Supabase project, Google sign-in through
`@nuxtjs/supabase`, and only people holding the `gardener` role (or `admin`), managed
at auth.hozza.dev.

- `apps/web/app/middleware/access.global.ts` asks `public.has_role('gardener')` after
  sign-in and signs out anyone without it.
- Row level security asks `has_role` again on every query; each person sees only their
  own plants.
- The API checks a caller's Supabase token and `has_role` the same way
  (`app/middleware/supabase_auth_middleware.ts`).

## Reminders

iOS cannot schedule notifications from a web app, so a server sends them:

1. In the app, 🔔 → *Turn on for this device*. The browser subscribes with the API's
   VAPID key and stores the subscription in `gardener_push_subscriptions` (RLS, own rows),
   together with the device's timezone and the chosen hour.
2. The API runs `ReminderService.run()` every 5 minutes (`providers/reminder_provider.ts`).
   For each device past its hour that has not been handled today, it builds the summary
   (who is thirsty / hungry, counted in the device's timezone) and sends it. Nothing due,
   no notification. Dead subscriptions (404/410) are deleted.
3. `public/sw.js` shows the notification and opens the app on tap.

On iPhone this needs iOS 16.4+ and the app added to the Home Screen (Share → Add to Home
Screen). `node ace reminders:run` runs one pass by hand.

The API connects as the `gardener_api` Postgres role: it bypasses RLS but can only read
the plant columns it needs and `profiles.roles`, and update/delete push subscriptions.

## Assistant chat

A plant's page has a chat about that plant; the home page has one about the whole home.
Chats are saved (`gardener_chats`, `gardener_chat_messages`) and shared by everyone in the
home. To ask, the app sends the new question to `POST /chats/:id/messages`, and the API:

1. reads the chat, its last messages and the plant (with its last 80 diary entries and cover
   photo) or every plant of the home **with the caller's own Supabase token**, so RLS decides
   access (no grants for `gardener_api`); it saves the question and the answer the same way;
2. sends it to OpenRouter (`OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, default `openrouter/auto`),
   with the latest 3 photos people attached (uploaded to `gardener-photos` first);
3. streams the answer back as NDJSON (`user`, `text`, `actions`, `done` / `error`).

The model can propose changes through two tools, `update_plant` (schedule, spot, light,
species, kind, a line for the notes) and `log_care`. They are stored on the answer and shown
as buttons; the app performs them as the person who presses one. A plant chat answer can also
be saved to the diary as a note. Without `OPENROUTER_API_KEY` the chat answers `errors.chatOff`;
set `OPENROUTER_SEND_PHOTO=false` for a text-only model.

## AI limits and admin

Every call to the model is recorded in `gardener_ai_usage` (tokens and the cost OpenRouter reports),
written by the API as `gardener_api`, so nobody can reset their own count. Before each chat answer
or plant recognition the API sums the person's spending since midnight (`AI_LIMIT_TIMEZONE`,
default Europe/Bratislava) and refuses with `errors.aiLimit` past their limit: their row in
`gardener_ai_limits`, otherwise `AI_DAILY_LIMIT_USD` (default 0.10).

`/admin` (people holding the `admin` role; link in the user menu) shows everyone's spending and
sets their limits, and lists every home: rename, delete, change roles, remove people. It goes
through the API (`/admin/*`, `app/middleware/admin_middleware.ts`), not RLS.

App invites: on `/admin`, *Create link* makes a one-person link `/join/<token>` (14 days,
`gardener_app_invites`). Accepting it (`gardener_accept_app_invite`) grants the `gardener` role and
gives the person their own home; `/join/` is reachable without the role, like `/invite/`.

Plant recognition: in the plant form, *Recognise from photo* sends the photo (1600 px) to
`POST /ai/identify`. With `PLANTNET_API_KEY` set, [Pl@ntNet](https://my.plantnet.org) (a model
trained only on plants; free up to 500 identifications a day) names the likeliest species first; the
language model then picks among them from the photo and fills in name, kind, light, both watering
intervals and tips. Without the key, or when Pl@ntNet fails, the model works alone.
`OPENROUTER_IDENTIFY_MODEL` picks a different (vision) model for this than the chat's.

## Seasonal watering

A plant can have a second interval for winter, November to February (`water_every_days_winter`,
null = same all year). The due day is the first day on which the days since the last watering reach
that day's interval, so a plant watered on 28 October every 7 days, every 14 in winter, is due on
11 November. The rule lives twice, kept the same: `apps/web/shared/utils/care.ts` (the app) and
`apps/api/app/services/watering.ts` (reminders and the chat's data).

## Supabase

Self-hosted at `https://supabase.hozza.dev` (Docker in `/opt/supabase` on 169.58.223.190,
Caddy for TLS). Our changes to the upstream bundle live in `docker-compose.hozza.yml`,
`.env` and the `gardener-api.hozza.dev` block in `volumes/proxy/caddy/Caddyfile`.

Migrations in `supabase/migrations` are applied by the API deploy: `deploy/api/migrate.sh` runs
before the image is built and applies every file not yet in `public.gardener_schema_migrations`, in
order, each in one transaction with its row there. Files run as `postgres` (so ownership matches),
except those whose first line says `-- Run as supabase_admin` (storage policies). A failing
migration stops the deploy. Pushing a new file under `supabase/migrations/` is enough; to run them
by hand: `sh /opt/gardener/src/deploy/api/migrate.sh` on the server.

Redirects `https://*.hozza.dev/**` and `http://localhost:3000/**` are allowed by
`ADDITIONAL_REDIRECT_URLS`, so `/confirm` needs no setup.

## Deploy

- **Web**: Vercel project `gardener`, root directory `apps/web`, deploys on every push to `main`.
  Env: `SUPABASE_URL`, `SUPABASE_KEY` (`NUXT_PUBLIC_API_URL` defaults to the API above).
- **API**: on the server, `sh /opt/gardener/src/deploy/api/deploy.sh` pulls `main`, applies new migrations, builds
  `gardener-api:<sha>` from `apps/api/Dockerfile` and restarts it. Its settings live in
  `/opt/gardener/.env.api` (template: `deploy/api/.env.api.example`).

## Operations

- **Backups**: `/opt/backup/backup.sh` (from `deploy/backup/`) runs nightly at 02:30 via
  `/etc/cron.d/hozza-backup`: roles + `postgres` + `_supabase` dumps, storage files and the
  config needed to restore (Supabase `.env` with its JWT/vault keys, overrides, Caddyfile, API
  env). 7 days stay in `/opt/backup/local`, 30 days go to Cloudflare R2 (`/opt/backup/r2.env`,
  template `deploy/backup/r2.env.example`). Log: `/var/log/hozza-backup.log`.
  `sh /opt/backup/restore-test.sh` restores the newest one into a throwaway Postgres and compares
  row counts with production.
- **API deploys**: `.github/workflows/api.yml` typechecks and builds `apps/api`, then deploys over
  SSH with a key that is restricted (forced command `/opt/gardener/ci-deploy.sh`) to
  `deploy <commit-sha>`. Secrets: `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`.
- **Monitoring**: `.github/workflows/monitor.yml` checks every 15 minutes from outside: the apps,
  Supabase auth, the API's `/health` (reminder job ran in the last 20 min, off-site backup in the
  last 26 h) and certificate expiry. A failure (confirmed after 5 minutes) opens an `outage` issue;
  it is updated while failing and closed on recovery.

## Layout (web)

| Path | What |
| --- | --- |
| `app/pages/index.vue` | Today (thirsty / hungry) and all plants grouped by room |
| `app/pages/plants/` | New, detail with diary, edit |
| `app/composables/usePlants.ts` | All Supabase reads and writes, cached in shared state |
| `app/composables/usePush.ts`, `components/ReminderBell.vue` | Turning reminders on/off per device |
| `app/composables/useChat.ts`, `components/AssistantChat.vue` | The assistant chat (plant and home) |
| `shared/utils/care.ts` | Due-date maths and labels |
| `app/components/DatePicker.vue` | The hand-drawn date picker |
| `app/components/PlantDoodle.vue` | The hand-drawn plant illustrations |
| `app/assets/css/main.css` | Theme tokens and the sketchy `card` / `btn` / `input` styles |
