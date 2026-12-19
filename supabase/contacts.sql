-- Time-Out : contacts entre utilisateurs (Paramètres › Mon compte › Contacts).
-- À exécuter une fois, après schema.sql et push.sql : SQL Editor → New query → coller → Run.
-- Relançable sans risque. Ne contient aucun secret.
--
-- • Une demande = une ligne de contact_requests (de → vers), en attente, acceptée ou refusée.
--   Un contact = une demande acceptée.
-- • On retrouve un utilisateur par son adresse e-mail exacte, uniquement au travers de la fonction
--   contact_request (aucune liste d'utilisateurs n'est exposée).
-- • Le destinataire est prévenu : notification push sur ses appareils abonnés (file push_reminders,
--   clé « contact:… ») et alerte dans l'application (Realtime).
-- • Chaque utilisateur ne voit que les demandes qui le concernent (Row Level Security).

create table if not exists public.contact_requests (
  id           uuid primary key default gen_random_uuid(),
  from_user    uuid not null references auth.users (id) on delete cascade,
  to_user      uuid not null references auth.users (id) on delete cascade,
  from_email   text not null,
  from_name    text,
  to_email     text not null,
  to_name      text,
  status       text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at   timestamptz not null default now(),
  responded_at timestamptz,
  unique (from_user, to_user),
  check (from_user <> to_user)
);
create index if not exists contact_requests_to on public.contact_requests (to_user);

alter table public.contact_requests enable row level security;

drop policy if exists "contact_requests: les siennes" on public.contact_requests;
create policy "contact_requests: les siennes" on public.contact_requests
  for select to authenticated using ((select auth.uid()) in (from_user, to_user));

drop policy if exists "contact_requests: retirer" on public.contact_requests;
create policy "contact_requests: retirer" on public.contact_requests
  for delete to authenticated using ((select auth.uid()) in (from_user, to_user));

-- Création et réponse uniquement par les fonctions ci-dessous.
revoke all on public.contact_requests from anon;
revoke insert, update on public.contact_requests from authenticated;
grant select, delete on public.contact_requests to authenticated;

-- Notification push vers tous les appareils abonnés d'un utilisateur (envoyée dans la minute).
create or replace function public.contact_notify(p_user uuid, p_key text, p_title text, p_body text)
returns void language sql security definer set search_path = public as $$
  insert into push_reminders (device_id, user_id, key, fire_at, title, body, url)
  select d.id, d.user_id, p_key, now(), p_title, p_body, './&act=contacts#/today'
  from push_devices d where d.user_id = p_user
  on conflict (device_id, key) do update
    set fire_at = excluded.fire_at, title = excluded.title, body = excluded.body, url = excluded.url, sent_at = null;
$$;
revoke execute on function public.contact_notify(uuid, text, text, text) from public, anon, authenticated;

-- Envoie une demande à l'adresse indiquée. Renvoie 'sent', 'accepted' (l'autre vous avait déjà
-- invité : la demande est acceptée) ou lève une erreur lisible.
create or replace function public.contact_request(p_email text, p_name text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  my_email text;
  target uuid;
  target_email text;
  r contact_requests;
  who text;
begin
  if me is null then raise exception 'Connexion requise.'; end if;
  select email into my_email from auth.users where id = me;
  select id, email into target, target_email from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if target is null then raise exception 'Aucun utilisateur Time-Out avec cette adresse.'; end if;
  if target = me then raise exception 'C’est votre propre adresse.'; end if;
  who := coalesce(nullif(trim(p_name), ''), split_part(my_email, '@', 1));

  -- L'autre vous avait déjà envoyé une demande : on l'accepte.
  select * into r from contact_requests where from_user = target and to_user = me;
  if found then
    if r.status = 'accepted' then raise exception 'Vous êtes déjà en contact.'; end if;
    update contact_requests set status = 'accepted', to_name = who, responded_at = now() where id = r.id;
    perform contact_notify(target, 'contact:acc:' || r.id, 'Contact accepté', who || ' fait maintenant partie de vos contacts.');
    return 'accepted';
  end if;

  select * into r from contact_requests where from_user = me and to_user = target;
  if found then
    if r.status = 'accepted' then raise exception 'Vous êtes déjà en contact.'; end if;
    if r.status = 'pending' and r.created_at > now() - interval '1 day' then raise exception 'Demande déjà envoyée : en attente de réponse.'; end if;
    update contact_requests set status = 'pending', from_name = who, created_at = now(), responded_at = null where id = r.id;
  else
    insert into contact_requests (from_user, to_user, from_email, from_name, to_email)
    values (me, target, my_email, who, target_email) returning * into r;
  end if;
  perform contact_notify(target, 'contact:req:' || r.id, 'Demande de contact', who || ' souhaite vous ajouter à ses contacts.');
  return 'sent';
end $$;
revoke execute on function public.contact_request(text, text) from public, anon;
grant execute on function public.contact_request(text, text) to authenticated;

-- Réponse du destinataire : accepter ou refuser.
create or replace function public.contact_respond(p_id uuid, p_accept boolean, p_name text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r contact_requests;
  who text;
begin
  select * into r from contact_requests where id = p_id and to_user = auth.uid() and status = 'pending';
  if not found then raise exception 'Demande introuvable ou déjà traitée.'; end if;
  who := coalesce(nullif(trim(p_name), ''), split_part(r.to_email, '@', 1));
  update contact_requests
    set status = case when p_accept then 'accepted' else 'declined' end, to_name = who, responded_at = now()
    where id = p_id;
  delete from push_reminders where key = 'contact:req:' || p_id and sent_at is null;
  if p_accept then
    perform contact_notify(r.from_user, 'contact:acc:' || p_id, 'Contact accepté', who || ' a accepté votre demande de contact.');
  end if;
end $$;
revoke execute on function public.contact_respond(uuid, boolean, text) from public, anon;
grant execute on function public.contact_respond(uuid, boolean, text) to authenticated;

-- Le programme des rappels de chaque appareil ne doit pas effacer ces notifications :
-- même fonction que dans push.sql, avec les clés « contact:… » gardées.
create or replace function public.push_replace(p_device uuid, p_items jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if not exists (select 1 from push_devices where id = p_device and user_id = auth.uid()) then
    raise exception 'Appareil inconnu';
  end if;
  delete from push_reminders r
  where r.device_id = p_device and r.sent_at is null
    and r.key not like 'test:%' and r.key not like '%|snooze|%' and r.key not like 'contact:%'
    and not exists (select 1 from jsonb_array_elements(p_items) i where i->>'key' = r.key);
  insert into push_reminders (device_id, user_id, key, fire_at, title, body, url)
  select p_device, auth.uid(), i->>'key', (i->>'fireAt')::timestamptz, i->>'title', i->>'body', i->>'url'
  from jsonb_array_elements(p_items) i
  on conflict (device_id, key) do update
    set title = excluded.title, body = excluded.body, url = excluded.url, fire_at = excluded.fire_at,
        sent_at = case when push_reminders.fire_at is distinct from excluded.fire_at then null else push_reminders.sent_at end;
end $$;
revoke execute on function public.push_replace(uuid, jsonb) from public, anon;
grant execute on function public.push_replace(uuid, jsonb) to authenticated;

-- Realtime : la demande apparaît aussitôt dans l'application du destinataire.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contact_requests'
  ) then
    alter publication supabase_realtime add table public.contact_requests;
  end if;
end $$;
