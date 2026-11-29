-- Run as supabase_admin (storage policies) after ..._000000.

-- Photos attached in a chat are readable and removable by the chat's home too.
drop policy "gardener photos: read" on storage.objects;
create policy "gardener photos: read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'gardener-photos'
    and public.has_role('gardener')
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.gardener_plants p where p.photo_path = name)
      or exists (select 1 from public.gardener_plant_photos ph where ph.path = name)
      or exists (select 1 from public.gardener_chat_messages m where m.image_path = name)
    )
  );

drop policy "gardener photos: delete" on storage.objects;
create policy "gardener photos: delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'gardener-photos'
    and public.has_role('gardener')
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.gardener_plants p where p.photo_path = name)
      or exists (select 1 from public.gardener_plant_photos ph where ph.path = name)
      or exists (select 1 from public.gardener_chat_messages m where m.image_path = name)
    )
  );
