// Partage de tâches, objectifs et événements avec ses contacts (supabase/sharing.sql).
//
// • Chiffrement de bout en bout : chaque utilisateur a une paire de clés ECDH P-256. La clé privée
//   est rangée dans ses réglages synchronisés (settings.shareKey, donc chiffrée par sa phrase
//   secrète) ; la clé publique est publiée dans user_keys, visible de ses seuls contacts.
//   Clé d'un partage = ECDH(ma clé privée, clé publique de l'autre) → AES-GCM 256 : les deux côtés
//   obtiennent la même clé, Supabase ne voit qu'un texte illisible.
// • Côté propriétaire : chaque élément porte sharedWith = [id de contact] ; ShareManager publie
//   une ligne par destinataire, la met à jour quand l'élément change (empreinte sig), la retire
//   quand le contact n'est plus coché ou que l'élément est supprimé.
// • Côté destinataire : un partage accepté devient une copie dans son planning (id « sh-<ligne> »,
//   champ sharedFrom), remplacée à chaque modification du propriétaire ; seul l'état fait/à faire
//   d'une tâche reste celui du destinataire tant que le propriétaire ne le change pas.

import { getClient } from './supabaseSync';
import { getConfig } from './sync';

export const KINDS = { task: 'tasks', goal: 'goals', event: 'habits' };
export const KIND_LABEL = { task: 'la tâche', goal: 'l’objectif', event: 'l’événement' };
export const copyId = (rowId) => `sh-${rowId}`;

// ── Clés ─────────────────────────────────────────────────────────────
const enc = new TextEncoder();
const dec = new TextDecoder();
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function generateShareKey() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { v: 1, priv, pub: JSON.stringify({ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y }) };
}

const keyCache = new Map();
async function pairKey(privJwk, pubStr) {
  const id = `${privJwk.d}|${pubStr}`;
  if (!keyCache.has(id)) {
    keyCache.set(
      id,
      (async () => {
        const priv = await crypto.subtle.importKey('jwk', privJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
        const pub = await crypto.subtle.importKey('jwk', JSON.parse(pubStr), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
        return crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      })()
    );
  }
  return keyCache.get(id);
}

export async function encryptFor(privJwk, theirPub, obj) {
  const key = await pairKey(privJwk, theirPub);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return JSON.stringify({ v: 1, iv: toB64(iv), data: toB64(data) });
}

export async function decryptFrom(privJwk, theirPub, text) {
  const box = JSON.parse(text);
  const key = await pairKey(privJwk, theirPub);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.data));
  return JSON.parse(dec.decode(plain));
}

/** Empreinte du contenu partagé (inclut la clé privée : impossible à deviner depuis le serveur). */
export async function sigOf(privJwk, recipientPub, payload) {
  const h = await crypto.subtle.digest('SHA-256', enc.encode(`${privJwk.d}|${recipientPub}|${JSON.stringify(payload)}`));
  return toB64(h).slice(0, 32);
}

// ── Contenu partagé ──────────────────────────────────────────────────
const OMIT = {
  task: ['id', 'goalId', 'milestoneId', 'habitId', 'commitmentId', 'anchor', 'sharedWith', 'sharedFrom', 'updatedAt', 'estimateBase', 'estimateFactor', 'keepProtected', 'spawnedFrom', 'spawnedNext', 'seriesId'],
  goal: ['id', 'sharedWith', 'sharedFrom', 'updatedAt'],
  event: ['id', 'goalId', 'sharedWith', 'sharedFrom', 'updatedAt', '_shared', 'seriesId'],
};

/** Ce qui est envoyé au contact pour un élément (rien de ses liens internes). */
export function buildPayload(kind, item, extra = {}) {
  const out = {};
  for (const [k, v] of Object.entries(item)) if (!OMIT[kind].includes(k) && v !== undefined) out[k] = v;
  return { ...out, ...extra };
}

/** Éléments à partager : [{ kind, item, recipient }] (les copies reçues ne se repartagent pas). */
export function desiredShares(state) {
  const out = [];
  for (const [kind, coll] of Object.entries(KINDS)) {
    for (const item of state[coll] || []) {
      if (item.sharedFrom || !Array.isArray(item.sharedWith)) continue;
      for (const recipient of item.sharedWith) out.push({ kind, item, recipient });
    }
  }
  return out;
}

/** Copie locale d'un partage reçu, d'après le contenu déchiffré. */
export function copyFromShare(row, payload, existing) {
  const sharedFrom = { owner: row.owner, name: row.owner_name || '', rowId: row.id, kind: row.kind, ownerStatus: payload.status ?? null };
  const base = { ...payload, id: copyId(row.id), sharedFrom };
  if (row.kind === 'task') {
    // L'état fait / à faire du destinataire est gardé tant que le propriétaire ne change pas le sien.
    const keepMine = existing && existing.sharedFrom?.ownerStatus === sharedFrom.ownerStatus;
    return { ...base, goalId: null, milestoneId: null, habitId: null, commitmentId: null, anchor: null, ...(keepMine ? { status: existing.status, doneAt: existing.doneAt ?? null } : {}) };
  }
  if (row.kind === 'event') return { ...base, goalId: null, archived: false };
  return base;
}

/** Une copie a-t-elle changé (hors horodatage de synchronisation) ? */
export function sameCopy(a, b) {
  if (!a || !b) return false;
  const strip = ({ updatedAt, ...x }) => x;
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

// ── Serveur ──────────────────────────────────────────────────────────
function frError(e) {
  const m = String(e?.message || e || '');
  if (/shared_items|user_keys|share_item|share_respond|Could not find the (function|table)|does not exist/i.test(m))
    return 'Partage pas encore activé sur le serveur : exécutez une fois supabase/sharing.sql dans Supabase (SQL Editor).';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Pas de connexion internet.';
  return m;
}

export async function sbUser() {
  const sb = await getClient(getConfig());
  const { data } = await sb.auth.getSession();
  const user = data.session?.user;
  if (!user) throw new Error('Session expirée : reconnectez-vous dans Mon compte.');
  return { sb, user };
}

export async function publishKey(pub) {
  const { sb, user } = await sbUser();
  const { error } = await sb.from('user_keys').upsert({ user_id: user.id, public_key: pub, updated_at: new Date().toISOString() });
  if (error) throw new Error(frError(error));
}

export async function fetchKeys(ids) {
  if (!ids.length) return {};
  const { sb } = await sbUser();
  const { data, error } = await sb.from('user_keys').select('user_id, public_key').in('user_id', ids);
  if (error) throw new Error(frError(error));
  return Object.fromEntries((data || []).map((r) => [r.user_id, r.public_key]));
}

export async function fetchShares() {
  const { sb, user } = await sbUser();
  const { data, error } = await sb.from('shared_items').select('*');
  if (error) throw new Error(frError(error));
  return { rows: data || [], me: user.id };
}

export async function pushShare({ recipient, kind, itemId, payload, sig, name }) {
  const { sb } = await sbUser();
  const { error } = await sb.rpc('share_item', { p_recipient: recipient, p_kind: kind, p_item: itemId, p_payload: payload, p_sig: sig, p_name: name || null });
  if (error) throw new Error(frError(error));
}

export async function deleteShare(id) {
  const { sb } = await sbUser();
  const { error } = await sb.from('shared_items').delete().eq('id', id);
  if (error) throw new Error(frError(error));
}

export async function respondShare(id, accept, name) {
  const { sb } = await sbUser();
  const { error } = await sb.rpc('share_respond', { p_id: id, p_accept: accept, p_name: name || null });
  if (error) throw new Error(frError(error));
}

export async function watchShares(onChange) {
  const { sb, user } = await sbUser();
  const channel = sb
    .channel(`shares-${user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_items' }, onChange)
    .subscribe();
  return () => sb.removeChannel(channel);
}

// ── État partagé avec l'interface ────────────────────────────────────
// pending : partages reçus en attente [{ row, payload }] ; outgoing : { "kind:itemId": [{ recipient, status }] }
let shareState = { pending: [], outgoing: {}, error: '', ready: false };
const listeners = new Set();
export const getShareState = () => shareState;
export function setShareState(patch) {
  shareState = { ...shareState, ...patch };
  listeners.forEach((f) => f(shareState));
}
export function subscribeShares(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}
