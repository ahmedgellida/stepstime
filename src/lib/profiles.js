// Plusieurs utilisateurs sur le même appareil (« Changer de compte »).
//
// Chaque utilisateur a son propre espace : données, synchronisation (compte, phrase secrète,
// session), rappels, identifiant d'appareil pour les notifications… Seul l'utilisateur actif
// occupe les clés habituelles « stepstime-… » ; les autres sont rangés sous
// « stepstime-profile:<id>:<clé> ». Le reste du code n'a donc rien à savoir des profils.
//
// Le changement se fait au démarrage : on note la cible (sessionStorage), on recharge la page,
// et ce module — importé juste après migrateKeys, avant tout module qui lit le stockage — range
// l'espace actuel et installe celui de la cible avant que l'application ne démarre.
// Aucun import : ce module doit s'exécuter en premier.

const REG_KEY = 'stepstime-profiles';
const PENDING_KEY = 'stepstime-switch-to';
const PREFIX = 'stepstime-profile:';
/** Réglages propres à l'appareil, partagés par tous les utilisateurs. */
const DEVICE_KEYS = new Set(['stepstime-theme-mode', 'stepstime-fonts']);

export const isUserKey = (k) => Boolean(k) && k.startsWith('stepstime-') && !k.startsWith(PREFIX) && k !== REG_KEY && !DEVICE_KEYS.has(k);
const slot = (id, k) => `${PREFIX}${id}:${k}`;

function allKeys(storage = localStorage) {
  const out = [];
  for (let i = 0; i < storage.length; i++) out.push(storage.key(i));
  return out;
}

/** Registre : { active, list: [{ id, name, email, synced }] } (un seul utilisateur au départ). */
export function registry() {
  try {
    const r = JSON.parse(localStorage.getItem(REG_KEY));
    if (r?.active && Array.isArray(r.list) && r.list.some((p) => p.id === r.active)) return r;
  } catch {
    /* registre illisible : on repart du profil par défaut */
  }
  return { active: 'p0', list: [{ id: 'p0', name: '', email: '' }] };
}
const saveRegistry = (r) => localStorage.setItem(REG_KEY, JSON.stringify(r));

/** Met à jour le nom et l'adresse affichés pour l'utilisateur actif (pour la liste des autres). */
export function setActiveInfo(info) {
  const r = registry();
  const p = r.list.find((x) => x.id === r.active);
  const next = { name: info.name || '', email: info.email || '', synced: Boolean(info.synced), pin: Boolean(info.pin) };
  if (p.name === next.name && p.email === next.email && p.synced === next.synced && Boolean(p.pin) === next.pin) return;
  Object.assign(p, next);
  saveRegistry(r);
}

/** Les autres utilisateurs de l'appareil. */
export function otherProfiles(r = registry()) {
  return r.list.filter((p) => p.id !== r.active);
}

/** Demande le passage à un utilisateur (id existant, ou null pour un nouvel utilisateur vide) puis recharge. */
export function requestSwitch(id = null) {
  const r = registry();
  let to = id;
  if (!to) {
    to = `p${Date.now().toString(36)}`;
    r.list.push({ id: to, name: '', email: '', synced: false, addedAt: new Date().toISOString() });
  }
  saveRegistry(r);
  sessionStorage.setItem(PENDING_KEY, to);
  window.location.reload();
}

/** Retire un utilisateur inactif de l'appareil (son espace local est effacé). */
export function removeProfile(id) {
  const r = registry();
  if (id === r.active) throw new Error('Impossible de retirer l’utilisateur actif : passez d’abord à un autre.');
  const pre = `${PREFIX}${id}:`;
  for (const k of allKeys()) if (k?.startsWith(pre)) localStorage.removeItem(k);
  r.list = r.list.filter((p) => p.id !== id);
  saveRegistry(r);
}

/** Échange les espaces : appelé une fois au démarrage si un changement est demandé. */
export function applyPendingSwitch() {
  let to;
  try {
    to = sessionStorage.getItem(PENDING_KEY);
  } catch {
    return;
  }
  if (!to) return;
  sessionStorage.removeItem(PENDING_KEY);
  const r = registry();
  if (to === r.active || !r.list.some((p) => p.id === to)) return;
  const keys = allKeys();
  // 1. Range l'espace de l'utilisateur actif.
  for (const k of keys.filter(isUserKey)) {
    localStorage.setItem(slot(r.active, k), localStorage.getItem(k));
    localStorage.removeItem(k);
  }
  // 2. Installe celui de la cible.
  const pre = `${PREFIX}${to}:`;
  for (const k of keys) {
    if (!k?.startsWith(pre)) continue;
    localStorage.setItem(k.slice(pre.length), localStorage.getItem(k));
    localStorage.removeItem(k);
  }
  r.active = to;
  saveRegistry(r);
  sessionStorage.setItem('stepstime-switched', to);
}

if (typeof localStorage !== 'undefined' && typeof sessionStorage !== 'undefined') {
  try {
    applyPendingSwitch();
  } catch {
    /* stockage plein ou indisponible : on reste sur l'utilisateur actuel */
  }
}
