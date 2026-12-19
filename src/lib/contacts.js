// Contacts entre utilisateurs (supabase/contacts.sql) : demandes par adresse e-mail,
// acceptation ou refus par le destinataire, notifications push et Realtime.
// Disponible avec la synchronisation Supabase (compte connecté).

import { getClient } from './supabaseSync';
import { getConfig, isConfigured, providerOf } from './sync';

export const contactsReady = (cfg = getConfig()) => isConfigured(cfg) && providerOf(cfg) === 'supabase';

function frError(e) {
  const m = String(e?.message || e || '');
  if (/contact_request|contact_respond|contact_requests|Could not find the (function|table)|does not exist/i.test(m))
    return 'Contacts pas encore activés sur le serveur : exécutez une fois supabase/contacts.sql dans Supabase (SQL Editor).';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Pas de connexion internet.';
  if (/JWT|session/i.test(m)) return 'Session expirée : reconnectez-vous dans Mon compte.';
  return m.replace(/^.*?ERROR:\s*/, '');
}

async function sbUser() {
  const cfg = getConfig();
  if (!contactsReady(cfg)) throw new Error('Connectez-vous à votre compte (Mon compte) pour utiliser les contacts.');
  const sb = await getClient(cfg);
  const { data } = await sb.auth.getSession();
  const user = data.session?.user;
  if (!user) throw new Error('Session expirée : reconnectez-vous dans Mon compte.');
  return { sb, user };
}

/**
 * Demandes qui me concernent, classées : reçues en attente, envoyées en attente, contacts.
 * Chaque élément : { id, other: { id, email, name }, status, incoming, createdAt }.
 */
export async function listContacts() {
  const { sb, user } = await sbUser();
  const { data, error } = await sb.from('contact_requests').select('*').order('created_at', { ascending: false });
  if (error) throw new Error(frError(error));
  return splitContacts(data || [], user.id);
}

export function splitContacts(rows, me) {
  const out = { incoming: [], outgoing: [], contacts: [] };
  for (const r of rows) {
    const incoming = r.to_user === me;
    const other = incoming ? { id: r.from_user, email: r.from_email, name: r.from_name } : { id: r.to_user, email: r.to_email, name: r.to_name };
    const item = { id: r.id, other, status: r.status, incoming, createdAt: r.created_at, respondedAt: r.responded_at };
    if (r.status === 'accepted') out.contacts.push(item);
    else if (r.status === 'pending') (incoming ? out.incoming : out.outgoing).push(item);
    else if (!incoming) out.outgoing.push(item); // refusée : visible seulement par l'expéditeur, comme « sans réponse »
  }
  out.contacts.sort((a, b) => (a.other.name || a.other.email).localeCompare(b.other.name || b.other.email, 'fr'));
  return out;
}

export async function sendContactRequest(email, myName) {
  const { sb } = await sbUser();
  const { data, error } = await sb.rpc('contact_request', { p_email: email.trim(), p_name: myName || null });
  if (error) throw new Error(frError(error));
  emit();
  return data; // 'sent' | 'accepted'
}

export async function respondContact(id, accept, myName) {
  const { sb } = await sbUser();
  const { error } = await sb.rpc('contact_respond', { p_id: id, p_accept: accept, p_name: myName || null });
  if (error) throw new Error(frError(error));
  emit();
}

/** Retire un contact, annule une demande envoyée. */
export async function removeContact(id) {
  const { sb } = await sbUser();
  const { error } = await sb.from('contact_requests').delete().eq('id', id);
  if (error) throw new Error(frError(error));
  emit();
}

/** Prévient à chaque changement (Realtime) ; renvoie la fonction d'arrêt. */
export async function watchContacts(onChange) {
  const { sb, user } = await sbUser();
  const channel = sb
    .channel(`contacts-${user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'contact_requests' }, () => {
      emit();
      onChange();
    })
    .subscribe();
  return () => sb.removeChannel(channel);
}

// Changements locaux (après une action) : rafraîchit les autres composants.
const listeners = new Set();
function emit() {
  listeners.forEach((f) => f());
}
export function subscribeContacts(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}
