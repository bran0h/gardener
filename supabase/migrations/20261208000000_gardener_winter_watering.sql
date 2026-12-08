-- Seasonal watering: a separate interval for winter (November–February).
-- Null means the plant is watered the same all year.
alter table public.gardener_plants
  add column water_every_days_winter integer check (water_every_days_winter between 1 and 365);

-- The reminders need it to work out who is thirsty.
grant select (water_every_days_winter) on public.gardener_plants to gardener_api;
