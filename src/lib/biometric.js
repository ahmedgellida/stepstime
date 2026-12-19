// Déverrouillage par empreinte, Face ID ou Touch ID (WebAuthn, authentificateur de l'appareil).
//
// À l'activation, l'appareil crée une clé d'accès « Time-Out » protégée par la biométrie (ou le
// code de l'appareil). Pour déverrouiller, on demande à l'appareil de l'utiliser avec
// vérification de l'utilisateur : s'il répond, c'est que la personne s'est authentifiée.
// Comme le code PIN, c'est un verrou d'usage local (aucune donnée n'est envoyée) ; le code PIN
// reste toujours disponible en secours. Identifiant de la clé rangé dans l'espace de
// l'utilisateur (stepstime-bio), donc propre à chacun.

const BIO_KEY = 'stepstime-bio';

const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const isApple = () => typeof navigator !== 'undefined' && /iPhone|iPad|Macintosh/.test(navigator.userAgent);
/** Nom affiché de la méthode, selon l'appareil. */
export const bioName = () =>
  typeof navigator === 'undefined' ? 'empreinte' : /iPhone|iPad/.test(navigator.userAgent) ? 'Face ID / Touch ID' : /Macintosh/.test(navigator.userAgent) ? 'Touch ID' : /Windows/.test(navigator.userAgent) ? 'Windows Hello' : 'empreinte ou visage';

/** L'appareil propose-t-il un authentificateur biométrique (ou équivalent) ? */
export async function bioAvailable() {
  try {
    return Boolean(window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()));
  } catch {
    return false;
  }
}

export function bioRecord() {
  try {
    const r = JSON.parse(localStorage.getItem(BIO_KEY));
    return r?.id ? r : null;
  } catch {
    return null;
  }
}
export const hasBio = () => Boolean(bioRecord());
export const clearBio = () => localStorage.removeItem(BIO_KEY);

function frError(e) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'AbortError') return 'Opération annulée ou délai dépassé.';
  if (n === 'InvalidStateError') return 'Une clé existe déjà pour cet espace sur l’appareil.';
  if (n === 'NotSupportedError') return 'Cet appareil ne permet pas ce déverrouillage.';
  if (n === 'SecurityError') return 'Disponible seulement depuis le site ou l’application installée (adresse sécurisée).';
  return e?.message || 'Échec du déverrouillage biométrique.';
}

/** Active le déverrouillage : crée la clé d'accès de l'appareil. */
export async function enableBio(userName = '') {
  try {
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'Time-Out' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: `time-out-${userName || 'espace'}`.slice(0, 60), displayName: `Time-Out · ${userName || 'mon espace'}`.slice(0, 60) },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: 60000,
        attestation: 'none',
      },
    });
    if (!cred) throw new Error('Aucune clé créée.');
    localStorage.setItem(BIO_KEY, JSON.stringify({ v: 1, id: toB64(cred.rawId), at: new Date().toISOString() }));
  } catch (e) {
    throw new Error(frError(e));
  }
}

/** Demande la biométrie ; renvoie true si la personne s'est authentifiée. */
export async function verifyBio() {
  const r = bioRecord();
  if (!r) return false;
  try {
    const a = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: fromB64(r.id), transports: ['internal', 'hybrid'] }],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    // Drapeau UV (octet 32 des données de l'authentificateur, bit 2) : vérification faite.
    const flags = new Uint8Array(a?.response?.authenticatorData || new ArrayBuffer(0))[32];
    return Boolean(a) && (flags === undefined || (flags & 0x04) !== 0);
  } catch (e) {
    throw new Error(frError(e));
  }
}
