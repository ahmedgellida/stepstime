import { useEffect, useState } from 'react';
import { Delete, Fingerprint, Lock, RefreshCw, Users } from 'lucide-react';
import { useStore } from '../store/store';
import { checkPin, clearPin, failState, isLocked, lock, pinRecord, shouldRelock, subscribeLock, unlock } from '../lib/pin';
import { otherProfiles, registry } from '../lib/profiles';
import { getConfig, isConfigured, providerOf } from '../lib/sync';
import { signInPassword } from '../lib/supabaseSync';
import { bioName, hasBio, isApple, verifyBio } from '../lib/biometric';
import { displayName, leaveTo } from './Account';
import Logo from './Logo';
import { showToast } from './Toast';
import { Button, Field, inputCls, cx } from './ui';

/** Verrou de l'espace : écran du code à l'ouverture et au retour après une absence. Ne rend rien si déverrouillé. */
export default function LockGate() {
  const [locked, setLocked] = useState(isLocked());
  useEffect(() => subscribeLock(() => setLocked(isLocked())), []);
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && shouldRelock(Date.now() - hiddenAt)) lock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle('overflow-hidden', locked);
  }, [locked]);
  return locked ? <LockScreen /> : null;
}

function LockScreen() {
  const { state } = useStore();
  const rec = pinRecord();
  const len = rec?.len || 4;
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [wait, setWait] = useState(failState().wait);
  const [mode, setMode] = useState('pin'); // 'pin' | 'forgot' | 'users'
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const cfg = getConfig();
  const name = displayName(state.settings, cfg);
  const others = otherProfiles(registry());

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait(failState().wait), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const submit = async (code) => {
    setBusy(true);
    const r = await checkPin(code);
    setBusy(false);
    setPin('');
    if (r.ok) {
      unlock();
      return;
    }
    if (r.wait) {
      setWait(r.wait);
      setMsg('Trop d’essais.');
    } else setMsg(`Code incorrect · ${r.left} essai${r.left > 1 ? 's' : ''} avant une attente`);
  };
  const press = (d) => {
    if (busy || wait > 0) return;
    setMsg('');
    const next = (pin + d).slice(0, len);
    setPin(next);
    if (next.length === len) submit(next);
  };
  useEffect(() => {
    if (mode !== 'pin') return undefined;
    const onKey = (e) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Empreinte / Face ID : bouton ; proposé d'emblée hors appareils Apple (Safari exige un geste).
  const bio = hasBio();
  const tryBio = async () => {
    setMsg('');
    try {
      if (await verifyBio()) unlock();
    } catch (e) {
      setMsg(e.message);
    }
  };
  useEffect(() => {
    if (bio && !isApple() && document.visibilityState === 'visible') tryBio().catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const canReset = isConfigured(cfg) && providerOf(cfg) === 'supabase';
  const reset = async () => {
    if (!pw) return;
    setBusy(true);
    setMsg('');
    try {
      const user = await signInPassword(cfg, cfg.email, pw);
      if (user?.id !== cfg.userId) throw new Error('Ce mot de passe ouvre un autre compte.');
      clearPin();
      showToast('Code supprimé. Choisissez-en un nouveau dans Paramètres › Mon compte.', null, 7000);
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Espace verrouillé" className="lock-screen fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-y-auto bg-white px-6 py-8 dark:bg-zinc-950">
      <div className="mb-4">
        <Logo size="h-12 w-12" glyph="h-6 w-6" />
      </div>
      <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        <Lock className="h-3.5 w-3.5" /> Espace verrouillé
      </div>
      <h2 className="mb-6 text-xl font-semibold">{name ? `Espace de ${name}` : 'Votre espace'}</h2>

      {mode === 'pin' && (
        <>
          <div className="mb-3 flex gap-3" aria-label={`${pin.length} chiffre(s) saisi(s) sur ${len}`}>
            {Array.from({ length: len }, (_, i) => (
              <span key={i} className={cx('h-3.5 w-3.5 rounded-full border-2', i < pin.length ? 'border-indigo-600 bg-indigo-600' : 'border-zinc-300 dark:border-zinc-600')} />
            ))}
          </div>
          <p className={cx('mb-4 h-5 text-sm', msg || wait ? 'text-red-600 dark:text-red-400' : 'text-zinc-500')}>
            {wait > 0 ? `Trop d’essais : réessayez dans ${wait} s` : msg || 'Saisissez votre code'}
          </p>
          <div className="grid w-full max-w-[16rem] grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <PadKey key={d} onClick={() => press(d)} disabled={wait > 0}>
                {d}
              </PadKey>
            ))}
            <span />
            <PadKey onClick={() => press('0')} disabled={wait > 0}>
              0
            </PadKey>
            <PadKey onClick={() => setPin((p) => p.slice(0, -1))} label="Effacer" subtle>
              <Delete className="h-5 w-5" />
            </PadKey>
          </div>
          {bio && (
            <Button variant="primary" onClick={tryBio} className="bio-unlock mt-5 w-full max-w-[16rem] justify-center">
              <Fingerprint className="h-4 w-4" /> Déverrouiller avec {bioName()}
            </Button>
          )}
          <div className="mt-6 flex flex-col items-center gap-2 text-sm">
            <button type="button" className="text-indigo-600 underline dark:text-indigo-400" onClick={() => (setMode('forgot'), setMsg(''))}>
              Code oublié ?
            </button>
            {others.length > 0 && (
              <button type="button" className="flex items-center gap-1 text-zinc-500 underline" onClick={() => setMode('users')}>
                <Users className="h-3.5 w-3.5" /> Changer d’utilisateur
              </button>
            )}
          </div>
        </>
      )}

      {mode === 'forgot' && (
        <div className="w-full max-w-sm space-y-3 text-sm">
          {canReset ? (
            <>
              <p className="text-zinc-600 dark:text-zinc-400">Saisissez le mot de passe du compte {cfg.email} : le code sera supprimé et vous pourrez en choisir un nouveau.</p>
              <Field label="Mot de passe du compte">
                <input type="password" autoComplete="current-password" className={inputCls} value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && reset()} />
              </Field>
              <Button variant="primary" disabled={busy || !pw} onClick={reset} className="w-full justify-center">
                {busy && <RefreshCw className="h-4 w-4 animate-spin" />} Supprimer le code
              </Button>
            </>
          ) : (
            <p className="text-zinc-600 dark:text-zinc-400">
              Cet espace n’est pas relié à un compte synchronisé : le code ne peut pas être réinitialisé. Essayez encore, en vous rappelant le nombre de chiffres ({len}).
            </p>
          )}
          {msg && <p className="text-red-600 dark:text-red-400">{msg}</p>}
          <button type="button" className="block w-full text-center text-zinc-500 underline" onClick={() => (setMode('pin'), setMsg(''))}>
            Retour au code
          </button>
        </div>
      )}

      {mode === 'users' && (
        <div className="w-full max-w-sm space-y-2">
          {others.map((p) => {
            const label = p.name || p.email || 'Utilisateur sans nom';
            return (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await leaveTo(p.id);
                }}
                className="flex w-full items-center gap-3 rounded-xl border border-zinc-200 px-3 py-3 text-left hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-200 font-bold text-zinc-600 dark:bg-zinc-700 dark:text-zinc-200">{label.charAt(0).toUpperCase()}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                {p.pin && <Lock className="h-4 w-4 text-zinc-400" />}
              </button>
            );
          })}
          <button type="button" className="block w-full pt-2 text-center text-sm text-zinc-500 underline" onClick={() => setMode('pin')}>
            Retour au code
          </button>
        </div>
      )}
    </div>
  );
}

function PadKey({ children, onClick, disabled, label, subtle }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'flex h-16 items-center justify-center rounded-2xl text-2xl font-medium transition active:scale-95 disabled:opacity-40',
        subtle ? 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800' : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700'
      )}
    >
      {children}
    </button>
  );
}
