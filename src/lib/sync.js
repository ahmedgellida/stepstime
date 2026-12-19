// Synchronisation PC ↔ téléphone, chiffrée de bout en bout, via deux fournisseurs au choix :
// Supabase (lib/supabaseSync.js) ou un gist GitHub privé (ci-dessous).
//
// • Chaque entité (objectif, étape, tâche, temps, activité) porte un horodatage `updatedAt`
//   et chaque suppression laisse une « pierre tombale » (tombstones[id] = date). La fusion garde,
//   pour chaque identifiant, la version la plus récente : les modifications faites sur deux
//   appareils différents sont toutes conservées.
// • Le contenu est chiffré dans le navigateur (AES-GCM 256, clé dérivée de la phrase secrète par
//   PBKDF2-SHA256, 250 000 itérations). GitHub ne voit qu'un texte illisible.
// • Le jeton GitHub et la phrase secrète restent sur l'appareil (localStorage, hors sauvegardes).

import { pullSupabase, pushSupabase } from './supabaseSync';
import { forgetDevices, mergeDevices } from './devices';

export const SYNCED_COLLECTIONS = ['goals', 'milestones', 'tasks', 'timeEntries', 'commitments', 'reviews', 'protections', 'habits', 'habitLogs', 'priorities', 'dateChanges'];
const GIST_FILE = 'stepstime-sync.json';
const GIST_DESCRIPTION = 'Time-Out — synchronisation (données chiffrées)';
const OLD_GIST_DESCRIPTION = 'StepsTime — synchronisation (données chiffrées)'; // avant le renommage en Time-Out
// Anciens noms (l'application s'appelait « Jalons ») : encore reconnus en lecture.
const LEGACY_GIST_FILE = 'jalons-sync.json';
const LEGACY_GIST_DESCRIPTION = 'Jalons — synchronisation (données chiffrées)';
const APP_IDS = ['stepstime', 'jalons'];
const CONFIG_KEY = 'stepstime-sync-config';
const TOMBSTONE_TTL = 120 * 86400000; // 120 jours
const API = 'https://api.github.com';

/** Fournisseur de la configuration : 'supabase' ou 'github' (anciennes configurations = GitHub). */
export const providerOf = (cfg) => (cfg?.provider === 'supabase' ? 'supabase' : 'github');
/** Synchronisation active sur cet appareil ? */
export const isConfigured = (cfg) => Boolean(cfg && (providerOf(cfg) === 'supabase' ? cfg.userId : cfg.gistId));

/** Contenu chiffré distant (null s'il n'existe pas encore). */
export function pullRemote(cfg) {
  return providerOf(cfg) === 'supabase' ? pullSupabase(cfg) : pullGist(cfg.token, cfg.gistId);
}
export function pushRemote(cfg, content) {
  return providerOf(cfg) === 'supabase' ? pushSupabase(cfg, content) : pushGist(cfg.token, cfg.gistId, content);
}

// ── Configuration locale & statut ────────────────────────────────────
const listeners = new Set();
let status = { state: 'off', lastSyncAt: null, error: null };

export function getConfig() {
  try {
    return JSON.parse(localStorage.getItem(CONFIG_KEY)) || null;
  } catch {
    return null;
  }
}
export function setConfig(cfg) {
  // Nouvelle connexion ou déconnexion : cet appareil repart avec un nouvel identifiant d'appareil.
  if (!isConfigured(cfg) || !isConfigured(getConfig())) forgetDevices();
  if (cfg) localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  else localStorage.removeItem(CONFIG_KEY);
  setStatus({ state: isConfigured(cfg) ? 'idle' : 'off', error: null });
}
export const getStatus = () => status;
export function setStatus(patch) {
  status = { ...status, ...patch };
  listeners.forEach((f) => f(status));
}
export function subscribeStatus(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}
status.state = isConfigured(getConfigSafe()) ? 'idle' : 'off';
function getConfigSafe() {
  return typeof localStorage === 'undefined' ? null : getConfig();
}

// ── Instantané & fusion ──────────────────────────────────────────────
/** Partie synchronisée de l'état (sans thème, chronomètre ni réglages de sauvegarde locaux). */
export function snapshot(state) {
  const { backup, ...settings } = state.settings || {};
  const snap = { version: state.version, commitmentsVersion: state.commitmentsVersion, settings, settingsUpdatedAt: state.settingsUpdatedAt || 0, tombstones: state.tombstones || {} };
  if (state.settingsStamps) {
    const { backup: _b, ...stamps } = state.settingsStamps;
    snap.settingsStamps = stamps;
  }
  for (const k of SYNCED_COLLECTIONS) snap[k] = state[k] || [];
  return snap;
}

/** Sérialisation stable (indépendante de l'ordre des tableaux) pour détecter les différences. */
export function fingerprint(snap) {
  const norm = { settings: snap.settings, settingsUpdatedAt: snap.settingsUpdatedAt || 0, settingsStamps: snap.settingsStamps || {} };
  for (const k of SYNCED_COLLECTIONS) norm[k] = [...(snap[k] || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  norm.tombstones = Object.fromEntries(Object.entries(snap.tombstones || {}).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify(norm);
}

function mergeCollection(local = [], remote = [], tombstones) {
  const byId = new Map();
  for (const x of [...local, ...remote]) {
    const cur = byId.get(x.id);
    if (!cur || (x.updatedAt || 0) > (cur.updatedAt || 0)) byId.set(x.id, x);
  }
  // Conserve l'ordre local, puis ajoute les nouveautés distantes.
  const ordered = [];
  const seen = new Set();
  for (const x of [...local, ...remote]) {
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    const best = byId.get(x.id);
    const t = tombstones[x.id];
    if (!(t && t >= (best.updatedAt || 0))) ordered.push(best);
  }
  return ordered;
}

/**
 * Réglages : le plus récent gagne, réglage par réglage (settingsStamps). Un instantané d'une ancienne version,
 * sans horodatage par réglage, compte pour chacun la date de sa dernière modification des réglages.
 * À égalité, la version locale est gardée.
 */
export function mergeSettings(local, remote) {
  const ls = local.settings || {};
  const rs = remote.settings || {};
  // Sans horodatage par réglage (ancienne version) : la date de la dernière modification des réglages.
  // Avec : un réglage jamais modifié sur cet appareil (valeur par défaut) compte pour 0.
  const stampOf = (snap, k) => (snap.settingsStamps ? snap.settingsStamps[k] ?? 0 : snap.settingsUpdatedAt ?? 0);
  const settings = {};
  const settingsStamps = {};
  for (const k of new Set([...Object.keys(ls), ...Object.keys(rs)])) {
    const lt = k in ls ? stampOf(local, k) : -1;
    const rt = k in rs ? stampOf(remote, k) : -1;
    if (rt > lt) settings[k] = rs[k];
    else settings[k] = ls[k];
    settingsStamps[k] = Math.max(lt, rt, 0);
  }
  return { settings, settingsStamps };
}

/** Fusionne deux instantanés (le plus récent gagne, entité par entité). */
export function mergeSnapshots(local, remote, now = Date.now()) {
  const tombstones = {};
  for (const src of [local.tombstones || {}, remote.tombstones || {}]) {
    for (const [id, t] of Object.entries(src)) if (now - t < TOMBSTONE_TTL && t > (tombstones[id] || 0)) tombstones[id] = t;
  }
  const { settings, settingsStamps } = mergeSettings(local, remote);
  const merged = {
    version: local.version,
    commitmentsVersion: local.commitmentsVersion,
    settings,
    settingsUpdatedAt: Math.max(local.settingsUpdatedAt || 0, remote.settingsUpdatedAt || 0),
    settingsStamps,
    tombstones,
  };
  for (const k of SYNCED_COLLECTIONS) merged[k] = mergeCollection(local[k], remote[k], tombstones);
  merged.devices = mergeDevices(local.devices, remote.devices, now);
  return merged;
}

/** Applique un instantané à l'état complet (réglages de sauvegarde et thème restent locaux). */
export function applySnapshot(state, snap) {
  const next = { ...state, tombstones: snap.tombstones, settingsUpdatedAt: snap.settingsUpdatedAt, settingsStamps: snap.settingsStamps || state.settingsStamps };
  for (const k of SYNCED_COLLECTIONS) next[k] = snap[k] || [];
  next.settings = { ...state.settings, ...snap.settings, backup: state.settings.backup };
  if (next.activeTimer && !next.tasks.some((t) => t.id === next.activeTimer.taskId)) next.activeTimer = null;
  return next;
}

// ── Chiffrement ──────────────────────────────────────────────────────
const enc = new TextEncoder();
const dec = new TextDecoder();
const toB64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const keyCache = new Map();

async function deriveKey(passphrase, saltB64) {
  const id = `${saltB64}|${passphrase}`;
  if (!keyCache.has(id)) {
    const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    keyCache.set(
      id,
      await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: fromB64(saltB64), iterations: 250000, hash: 'SHA-256' },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      )
    );
  }
  return keyCache.get(id);
}

export async function encryptSnapshot(snap, passphrase, saltB64) {
  const salt = saltB64 || toB64(crypto.getRandomValues(new Uint8Array(16)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify({ ...snap, savedAt: Date.now() })));
  return JSON.stringify({ app: 'stepstime', format: 1, salt, iv: toB64(iv), data: toB64(data) });
}

export async function decryptSnapshot(text, passphrase) {
  const box = JSON.parse(text);
  if (!APP_IDS.includes(box.app)) throw new Error('Fichier de synchronisation non reconnu.');
  const key = await deriveKey(passphrase, box.salt);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.data));
    return { snap: JSON.parse(dec.decode(plain)), salt: box.salt };
  } catch {
    throw new Error("Phrase secrète incorrecte : utilisez exactement la même que sur l'autre appareil.");
  }
}

// ── API GitHub (gist privé) ──────────────────────────────────────────
async function gh(token, path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (res.status === 401) throw new Error('Jeton GitHub invalide ou expiré.');
  if (res.status === 403 || res.status === 404) throw new Error("Le jeton GitHub n'a pas l'autorisation « Gists : lecture et écriture ».");
  if (!res.ok) throw new Error(`GitHub a répondu ${res.status}.`);
  return res.json();
}

async function readGistContent(token, gist) {
  const file = gist.files?.[GIST_FILE] || gist.files?.[LEGACY_GIST_FILE];
  if (!file) return null;
  if (!file.truncated) return file.content;
  const res = await fetch(file.raw_url, { headers: { Authorization: `Bearer ${token}` } });
  return res.text();
}

/** Cherche le gist de synchronisation existant du compte. */
export async function findGist(token) {
  for (let page = 1; page <= 10; page++) {
    const list = await gh(token, `/gists?per_page=100&page=${page}`);
    const hit =
      list.find((g) => g.description === GIST_DESCRIPTION && g.files?.[GIST_FILE]) ||
      list.find((g) => g.description === OLD_GIST_DESCRIPTION && g.files?.[GIST_FILE]) ||
      list.find((g) => g.description === LEGACY_GIST_DESCRIPTION && g.files?.[LEGACY_GIST_FILE]);
    if (hit) return hit.id;
    if (list.length < 100) return null;
  }
  return null;
}

export async function createGist(token, content) {
  const g = await gh(token, '/gists', {
    method: 'POST',
    body: JSON.stringify({ description: GIST_DESCRIPTION, public: false, files: { [GIST_FILE]: { content } } }),
  });
  return g.id;
}

export async function pullGist(token, gistId) {
  return readGistContent(token, await gh(token, `/gists/${gistId}`));
}

export async function pushGist(token, gistId, content) {
  await gh(token, `/gists/${gistId}`, { method: 'PATCH', body: JSON.stringify({ files: { [GIST_FILE]: { content } } }) });
}
