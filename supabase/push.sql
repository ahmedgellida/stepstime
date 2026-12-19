-- Time-Out : rappels même application fermée (notifications push).
-- À exécuter une fois, après schema.sql : SQL Editor → New query → coller → Run.
-- Le script peut être relancé sans risque. Il ne contient aucun secret : le secret partagé avec la
-- fonction d'envoi est ajouté à part (fichier push-activation.sql, gardé hors du dépôt).

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Appareils abonnés aux notifications : abonnement push du navigateur + réglages de rappel de l'appareil.
create table if not exists public.push_devices (
  id           uuid primary key,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  label        text,
  subscription jsonb not null,
  config       jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now()
);

-- Rappels programmés (3 jours à l'avance), un par appareil et par clé.
create table if not exists public.push_reminders (
  device_id  uuid not null references public.push_devices (id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key        text not null,
  fire_at    timestamptz not null,
  title      text not null,
  body       text,
  url        text,
  sent_at    timestamptz,
  primary key (device_id, key)
);
create index if not exists push_reminders_due on public.push_reminders (fire_at) where sent_at is null;

alter table public.push_devices enable row level security;
alter table public.push_reminders enable row level security;

drop policy if exists "push_devices: ses appareils" on public.push_devices;
create policy "push_devices: ses appareils" on public.push_devices
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "push_reminders: ses rappels" on public.push_reminders;
create policy "push_reminders: ses rappels" on public.push_reminders
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.push_devices, public.push_reminders from anon;
grant select, insert, update, delete on public.push_devices, public.push_reminders to authenticated;

-- Remplace le programme d'un appareil : supprime les rappels non envoyés qui ne sont plus prévus,
-- ajoute ou met à jour les autres. Un rappel déjà envoyé n'est renvoyé que si son heure a changé.
create or replace function public.push_replace(p_device uuid, p_items jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if not exists (select 1 from push_devices where id = p_device and user_id = auth.uid()) then
    raise exception 'Appareil inconnu';
  end if;
  delete from push_reminders r
  where r.device_id = p_device and r.sent_at is null
    and r.key not like 'test:%' and r.key not like '%|snooze|%' and r.key not like 'contact:%'  -- tests, rappels reportés et contacts : gardés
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

-- Chaque minute : envoie les rappels arrivés à l'heure (au plus 15 min de retard), puis fait le ménage.
-- L'adresse de chaque rappel porte une signature (HMAC du secret) qui permet au téléphone de demander
-- « +10 min » directement depuis la notification, sans être connecté (voir push_snooze).
create or replace function public.push_dispatch()
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  items jsonb;
  secret text;
begin
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'stepstime_push_secret';
  with due as (
    update push_reminders r set sent_at = now()
    from push_devices d
    where r.device_id = d.id and r.sent_at is null
      and r.fire_at <= now() and r.fire_at > now() - interval '15 minutes'
    returning r.device_id, r.key, r.title, r.body, r.url, d.subscription
  )
  select jsonb_agg(jsonb_build_object(
    'tag', key, 'title', title, 'body', body,
    'url', './?n=' || device_id::text || '.' || encode(hmac(device_id::text || ':' || key, coalesce(secret, ''), 'sha256'), 'hex')
           || substr(coalesce(url, './#/planner'), 3),
    'subscription', subscription))
  into items from due;

  delete from push_reminders where sent_at is null and fire_at <= now() - interval '15 minutes';
  delete from push_reminders where fire_at < now() - interval '3 days';
  delete from push_devices where updated_at < now() - interval '90 days';

  if items is null then return; end if;
  perform net.http_post(
    url := 'https://tnurudebdhfxnaeiwdfx.supabase.co/functions/v1/send-reminders',
    body := jsonb_build_object('items', items),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
    timeout_milliseconds := 10000
  );
end $$;
revoke execute on function public.push_dispatch() from public, anon, authenticated;

-- « +10 min » depuis une notification : reprogramme le rappel si la signature est valide.
-- Appelable sans connexion (le téléphone n'a pas de session dans la notification) : la signature,
-- calculée avec le secret du serveur, n'autorise que ce report-là.
create or replace function public.push_snooze(p_device uuid, p_key text, p_sig text, p_minutes int default 10)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare
  secret text;
  r push_reminders;
begin
  if p_minutes is null or p_minutes < 1 or p_minutes > 120 then return false; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'stepstime_push_secret';
  if secret is null or p_sig is distinct from encode(hmac(p_device::text || ':' || p_key, secret, 'sha256'), 'hex') then
    return false;
  end if;
  select * into r from push_reminders where device_id = p_device and key = p_key;
  if not found then return false; end if;
  insert into push_reminders (device_id, user_id, key, fire_at, title, body, url)
  values (p_device, r.user_id,
          split_part(p_key, '|snooze|', 1) || '|snooze|' || floor(extract(epoch from now()))::bigint,
          now() + make_interval(mins => p_minutes), r.title, r.body, r.url)
  on conflict (device_id, key) do nothing;
  return true;
end $$;
revoke execute on function public.push_snooze(uuid, text, text, int) from public;
grant execute on function public.push_snooze(uuid, text, text, int) to anon, authenticated;

-- Planification : toutes les minutes.
select cron.unschedule(jobid) from cron.job where jobname = 'stepstime-push';
select cron.schedule('stepstime-push', '* * * * *', 'select public.push_dispatch();');
