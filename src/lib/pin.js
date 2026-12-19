// Code PIN de l'utilisateur actif (« Mon compte › Code PIN »).
//
// Rangé dans l'espace de l'utilisateur (clé stepstime-pin, échangée avec lui par profiles.js) :
// chaque utilisateur de l'appareil a son propre code. Seule une empreinte est gardée
// (PBKDF2-SHA-256 avec sel). C'est un verrou d'usage — empêcher un proche d'ouvrir votre espace —
// et non un chiffrement des données de l'appareil.

const PIN_KEY = 'stepstime-pin';
const FAILS_KEY = 'stepstime-pin-fails';
export const LOCK_CHOICES = [
  [0, 'Dès que je quitte l’application'],
  [1, 'Après 1 min d’absence'],
  [5, 'Après 5 min d’absence'],
  [15, 'Après 15 min d’absence'],
  [-1, 'Seulement à l’ouverture'],
];

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

async function digest(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 120000 }, base, 256);
  return b64(bits);
}

export function pinRecord() {
  try {
    const r = JSON.parse(localStorage.getItem(PIN_KEY));
    return r?.hash ? r : null;
  } catch {
    return null;
  }
}
export const hasPin = () => Boolean(pinRecord());
export const validPin = (pin) => /^\d{4,6}$/.test(pin);

export async function setPin(pin, after = 5) {
  if (!validPin(pin)) throw new Error('Le code doit comporter 4 à 6 chiffres.');
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  localStorage.setItem(PIN_KEY, JSON.stringify({ v: 1, salt, hash: await digest(pin, salt), len: pin.length, after }));
  localStorage.removeItem(FAILS_KEY);
  emit();
}
export function setLockAfter(after) {
  const r = pinRecord();
  if (!r) return;
  localStorage.setItem(PIN_KEY, JSON.stringify({ ...r, after }));
  emit();
}
export function clearPin() {
  localStorage.removeItem(PIN_KEY);
  localStorage.removeItem(FAILS_KEY);
  localStorage.removeItem('stepstime-bio'); // la biométrie suppose un code de secours
  unlock();
}

/** Essais : 5 erreurs → attente de 30 s, puis le double à chaque nouvelle série. */
export function failState(now = Date.now()) {
  try {
    const f = JSON.parse(localStorage.getItem(FAILS_KEY)) || { n: 0, until: 0, rounds: 0 };
    return { ...f, wait: Math.max(0, Math.ceil(((f.until || 0) - now) / 1000)) };
  } catch {
    return { n: 0, until: 0, rounds: 0, wait: 0 };
  }
}

/** Vérifie le code ; renvoie { ok, left, wait }. */
export async function checkPin(pin, now = Date.now()) {
  const r = pinRecord();
  if (!r) return { ok: true };
  const f = failState(now);
  if (f.wait > 0) return { ok: false, wait: f.wait, left: 0 };
  if ((await digest(pin, r.salt)) === r.hash) {
    localStorage.removeItem(FAILS_KEY);
    return { ok: true };
  }
  const n = (f.n || 0) + 1;
  if (n >= 5) {
    const rounds = (f.rounds || 0) + 1;
    const until = now + 30000 * 2 ** (rounds - 1);
    localStorage.setItem(FAILS_KEY, JSON.stringify({ n: 0, until, rounds }));
    return { ok: false, left: 0, wait: Math.ceil((until - now) / 1000) };
  }
  localStorage.setItem(FAILS_KEY, JSON.stringify({ n, until: 0, rounds: f.rounds || 0 }));
  return { ok: false, left: 5 - n, wait: 0 };
}

// ── État verrouillé (mémoire de la page) ─────────────────────────────
let locked = typeof localStorage !== 'undefined' && hasPin();
const listeners = new Set();
function emit() {
  listeners.forEach((f) => f());
}
export const isLocked = () => locked && hasPin();
export function lock() {
  if (!hasPin()) return;
  locked = true;
  emit();
}
export function unlock() {
  locked = false;
  emit();
}
export function subscribeLock(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}
/** Retour sur l'application après `away` ms : faut-il reverrouiller ? */
export function shouldRelock(away, r = pinRecord()) {
  if (!r) return false;
  const after = r.after ?? 5;
  return after >= 0 && away >= after * 60000;
}
