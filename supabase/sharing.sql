
-- Time-Out : partage de tâches, objectifs et événements avec ses contacts.
-- À exécuter une fois, après contacts.sql : SQL Editor → New query → coller → Run.
-- Relançable sans risque. Ne contient aucun secret.
--
-- • Chaque utilisateur publie une clé publique (user_keys) ; sa clé privée reste dans ses données
--   chiffrées. Un élément partagé est chiffré dans le navigateur pour le seul destinataire :
--   Supabase ne stocke qu'un texte illisible (payload).
-- • Une ligne de shared_items = un élément partagé avec un contact : en attente, accepté ou refusé.
-- • Partage possible seulement entre contacts (demande acceptée) ; retirer un contact retire les partages.

create table if not exists public.user_keys (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  public_key text not null,
  updated_at timestamptz not null default now()
);
alter table public.user_keys enable row level security;

-- Clé visible par soi-même et par ses contacts.
create or replace function public.is_contact(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from contact_requests c
    where c.status = 'accepted' and ((c.from_user = a and c.to_user = b) or (c.from_user = b and c.to_user = a))
  );
$$;
revoke execute on function public.is_contact(uuid, uuid) from public, anon;
grant execute on function public.is_contact(uuid, uuid) to authenticated;

drop policy if exists "user_keys: soi et ses contacts" on public.user_keys;
create policy "user_keys: soi et ses contacts" on public.user_keys
  for select to authenticated using (user_id = (select auth.uid()) or public.is_contact((select auth.uid()), user_id));
drop policy if exists "user_keys: la sienne" on public.user_keys;
create policy "user_keys: la sienne" on public.user_keys
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "user_keys: modifier la sienne" on public.user_keys;
create policy "user_keys: modifier la sienne" on public.user_keys
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.user_keys from anon;
grant select, insert, update on public.user_keys to authenticated;

create table if not exists public.shared_items (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null references auth.users (id) on delete cascade,
  recipient  uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('task', 'goal', 'event')),
  item_id    text not null,
  payload    text not null,
  sig        text not null,
  owner_name text,
  status     text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner, recipient, kind, item_id),
  check (owner <> recipient)
);
create index if not exists shared_items_recipient on public.shared_items (recipient);
alter table public.shared_items enable row level security;

drop policy if exists "shared_items: les siens" on public.shared_items;
create policy "shared_items: les siens" on public.shared_items
  for select to authenticated using ((select auth.uid()) in (owner, recipient));
drop policy if exists "shared_items: retirer" on public.shared_items;
create policy "shared_items: retirer" on public.shared_items
  for delete to authenticated using ((select auth.uid()) in (owner, recipient));
revoke all on public.shared_items from anon;
revoke insert, update on public.shared_items from authenticated;
grant select, delete on public.shared_items to authenticated;

-- Partage (ou mise à jour) d'un élément avec un contact. Le contact est prévenu au premier partage.
create or replace function public.share_item(p_recipient uuid, p_kind text, p_item text, p_payload text, p_sig text, p_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v_id uuid;
  v_new boolean;
  who text;
begin
  if me is null then raise exception 'Connexion requise.'; end if;
  if not is_contact(me, p_recipient) then raise exception 'Ce destinataire ne fait pas partie de vos contacts.'; end if;
  who := coalesce(nullif(trim(p_name), ''), (select split_part(email, '@', 1) from auth.users where id = me));
  insert into shared_items (owner, recipient, kind, item_id, payload, sig, owner_name)
  values (me, p_recipient, p_kind, p_item, p_payload, p_sig, who)
  on conflict (owner, recipient, kind, item_id) do update
    set payload = excluded.payload, sig = excluded.sig, owner_name = excluded.owner_name, updated_at = now()
  returning id, (xmax = 0) into v_id, v_new;
  if v_new then
    perform contact_notify(p_recipient, 'share:' || v_id, 'Partage',
      who || ' vous partage ' || case p_kind when 'task' then 'une tâche' when 'goal' then 'un objectif' else 'un événement' end || '.');
  end if;
  return v_id;
end $$;
revoke execute on function public.share_item(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.share_item(uuid, text, text, text, text, text) to authenticated;

-- Réponse du destinataire.
create or replace function public.share_respond(p_id uuid, p_accept boolean, p_name text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r shared_items;
  who text;
begin
  select * into r from shared_items where id = p_id and recipient = auth.uid() and status = 'pending';
  if not found then raise exception 'Partage introuvable ou déjà traité.'; end if;
  update shared_items set status = case when p_accept then 'accepted' else 'declined' end where id = p_id;
  delete from push_reminders where key = 'share:' || p_id and sent_at is null;
  if p_accept then
    who := coalesce(nullif(trim(p_name), ''), (select split_part(email, '@', 1) from auth.users where id = auth.uid()));
    perform contact_notify(r.owner, 'share:acc:' || p_id, 'Partage accepté', who || ' a accepté votre partage.');
  end if;
end $$;
revoke execute on function public.share_respond(uuid, boolean, text) from public, anon;
grant execute on function public.share_respond(uuid, boolean, text) to authenticated;

-- Retirer un contact retire aussi les partages entre les deux.
create or replace function public.contact_removed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from shared_items
  where (owner = old.from_user and recipient = old.to_user) or (owner = old.to_user and recipient = old.from_user);
  return old;
end $$;
drop trigger if exists contact_removed on public.contact_requests;
create trigger contact_removed after delete on public.contact_requests for each row execute function public.contact_removed();

-- Realtime : un partage reçu ou modifié apparaît aussitôt.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shared_items'
  ) then
    alter publication supabase_realtime add table public.shared_items;
  end if;
end $$;
