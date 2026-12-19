// Appareils connectés au compte (« Mon compte › Appareils »).
//
// Chaque appareil inscrit sa fiche dans l'instantané synchronisé (donc chiffré avec la phrase
// secrète, sans table Supabase supplémentaire) : devices[id] = { label, kind, seenAt, pushId }.
// Retirer un appareil y pose revokedAt : l'appareil concerné se déconnecte à sa prochaine
// synchronisation. Un appareil qui se reconnecte reçoit un nouvel identifiant (clé locale effacée
// à chaque connexion), il n'est donc pas bloqué par un ancien retrait.
// Aucun import de sync.js (sync.js importe ce module).

export const SYNC_DEVICE_KEY = 'stepstime-sync-device';
const CACHE_KEY = 'stepstime-sync-devices';
const REVOKE_KEY = 'stepstime-sync-revoke';
const SEEN_EVERY = 3600000; // fiche rafraîchie au plus une fois par heure (évite des échanges en boucle)
const REVOKED_TTL = 60 * 86400000;
const FORGET_AFTER = 365 * 86400000;

export function syncDeviceId() {
  let id = localStorage.getItem(SYNC_DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(SYNC_DEVICE_KEY, id);
  }
  return id;
}

/** Type et nom lisible de cet appareil, d'après le navigateur. */
export function describeDevice(ua = typeof navigator !== 'undefined' ? navigator.userAgent : '', standalone = false) {
  const os = /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'PC Windows' : /Macintosh|Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Appareil';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  const kind = /iPhone|Android.*Mobile/i.test(ua) ? 'phone' : /iPad|Android/i.test(ua) ? 'tablet' : 'computer';
  const label = standalone ? `${os} · app installée` : browser ? `${os} · ${browser}` : os;
  return { label, kind };
}

const isStandalone = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator?.standalone === true);

/** Fusion : pour chaque appareil, la fiche vue le plus récemment ; un retrait n'est jamais perdu. */
export function mergeDevices(a = {}, b = {}, now = Date.now()) {
  const out = {};
  for (const src of [a || {}, b || {}]) {
    for (const [id, d] of Object.entries(src)) {
      const cur = out[id];
      const best = !cur || (d.seenAt || 0) > (cur.seenAt || 0) ? { ...d } : { ...cur };
      const revokedAt = Math.max(cur?.revokedAt || 0, d.revokedAt || 0);
      if (revokedAt) best.revokedAt = revokedAt;
      out[id] = best;
    }
  }
  for (const [id, d] of Object.entries(out)) {
    if ((d.revokedAt && now - d.revokedAt > REVOKED_TTL) || now - (d.seenAt || 0) > FORGET_AFTER) delete out[id];
  }
  return out;
}

/** Forme stable pour comparer deux listes d'appareils. */
export const devicesKey = (d = {}) => JSON.stringify(Object.keys(d || {}).sort().map((k) => [k, d[k]]));

/**
 * Prépare la liste à envoyer : retraits demandés ici, fiche de cet appareil rafraîchie.
 * Renvoie { devices, revoked } — revoked : cet appareil a été retiré depuis un autre appareil.
 */
export function withThisDevice(devices, { pushId = '', now = Date.now(), info = describeDevice(undefined, isStandalone()) } = {}) {
  const id = syncDeviceId();
  const next = { ...(devices || {}) };
  for (const [rid, t] of Object.entries(pendingRevokes())) if (next[rid]) next[rid] = { ...next[rid], revokedAt: Math.max(t, next[rid].revokedAt || 0) };
  const me = next[id];
  if (me?.revokedAt) return { devices: next, revoked: true };
  if (!me || now - (me.seenAt || 0) >= SEEN_EVERY || me.label !== info.label || (pushId && me.pushId !== pushId)) {
    next[id] = { label: info.label, kind: info.kind, seenAt: now, ...(pushId ? { pushId } : me?.pushId ? { pushId: me.pushId } : {}), firstAt: me?.firstAt || now };
  }
  return { devices: next, revoked: false };
}

// ── Cache local (affichage) et retraits en attente ───────────────────
const listeners = new Set();
export function cachedDevices() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY)) || {};
  } catch {
    return {};
  }
}
export function setCachedDevices(d) {
  localStorage.setItem(CACHE_KEY, JSON.stringify(d || {}));
  localStorage.removeItem(REVOKE_KEY); // envoyés avec cette liste
  listeners.forEach((f) => f());
}
export function subscribeDevices(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}
export function pendingRevokes() {
  try {
    return JSON.parse(localStorage.getItem(REVOKE_KEY)) || {};
  } catch {
    return {};
  }
}
/** Demande le retrait d'un appareil (envoyé à la prochaine synchronisation). */
export function revokeDevice(id, now = Date.now()) {
  localStorage.setItem(REVOKE_KEY, JSON.stringify({ ...pendingRevokes(), [id]: now }));
  const d = cachedDevices();
  if (d[id]) d[id] = { ...d[id], revokedAt: now };
  localStorage.setItem(CACHE_KEY, JSON.stringify(d));
  listeners.forEach((f) => f());
}
/** Oublie la liste (déconnexion) : un nouvel identifiant sera créé à la prochaine connexion. */
export function forgetDevices() {
  for (const k of [CACHE_KEY, REVOKE_KEY, SYNC_DEVICE_KEY]) localStorage.removeItem(k);
  listeners.forEach((f) => f());
}
