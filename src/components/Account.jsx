import { useEffect, useRef, useState } from 'react';
import { ChevronDown, CloudOff, Fingerprint, KeyRound, Laptop, Lock, LogIn, LogOut, Mail, MonitorSmartphone, RefreshCw, ShieldCheck, Smartphone, Tablet, Trash2, UserPlus, Users } from 'lucide-react';
import { useStore, useUI } from '../store/store';
import { encryptSnapshot, getConfig, isConfigured, mergeSnapshots, providerOf, pushRemote, setConfig, snapshot, subscribeStatus } from '../lib/sync';
import { otherProfiles, registry, removeProfile, requestSwitch, setActiveInfo } from '../lib/profiles';
import { detachDevice, pushDeviceIds, removePushDevice } from '../lib/push';
import { LOCK_CHOICES, checkPin, clearPin, hasPin, lock, pinRecord, setLockAfter, setPin, subscribeLock, validPin } from '../lib/pin';
import { cachedDevices, revokeDevice, subscribeDevices, syncDeviceId } from '../lib/devices';
import { ContactsForm, useContacts } from './Contacts';
import { bioAvailable, bioName, clearBio, enableBio, hasBio } from '../lib/biometric';
import {
  applyRecovery, changeEmail, changePassword, currentUser, deleteAccount, deleteOnlineData, signOutEverywhere, signOutSupabase,
} from '../lib/supabaseSync';
import ReligionPicker from './ReligionPicker';
import SyncSection, { useSyncStatus } from './SyncSection';
import { fetchRemote } from './SyncManager';
import { showToast } from './Toast';
import { Button, Field, Modal, cx, inputCls } from './ui';

/** Nom affiché : réglage userName (synchronisé), sinon la partie avant @ de l'e-mail du compte. */
export function displayName(settings, cfg = getConfig()) {
  const n = (settings?.userName || '').trim();
  if (n) return n;
  const e = isConfigured(cfg) ? cfg.email : '';
  return e ? e.split('@')[0] : '';
}

const initialOf = (name) => (name || '?').trim().charAt(0).toUpperCase() || '?';

/**
 * Pastille de compte (page d'accueil, barre du haut). Un seul utilisateur sans code : ouvre « Mon compte ».
 * Sinon, petit menu : passer directement à un autre utilisateur, verrouiller, ajouter, Mon compte.
 * Non connecté et seul sur l'appareil : bouton « Se connecter ».
 */
export function AccountChip({ className }) {
  const { state } = useStore();
  const { openModal } = useUI();
  const st = useSyncStatus(); // re-rendu quand la connexion change
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState('');
  const [, setTick] = useState(0);
  useEffect(() => subscribeLock(() => setTick((x) => x + 1)), []);
  const ref = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => !ref.current?.contains(e.target) && setMenu(false);
    const esc = (e) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);
  const cfg = getConfig();
  const connected = isConfigured(cfg);
  const name = displayName(state.settings, cfg);
  const others = otherProfiles(registry());
  const pinOn = hasPin();
  const withMenu = others.length > 0 || pinOn;
  if (!connected && !withMenu) {
    return (
      <Button size="sm" variant="primary" className={className} onClick={() => openModal('account')}>
        <LogIn className="h-3.5 w-3.5" /> Se connecter
      </Button>
    );
  }
  const go = async (id) => {
    setBusy(id || 'new');
    await leaveTo(id);
  };
  const item = 'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-zinc-50 disabled:opacity-50 dark:hover:bg-zinc-800';
  return (
    <div ref={ref} className={cx('relative', className)}>
      <button
        type="button"
        onClick={() => (withMenu ? setMenu((m) => !m) : openModal('account'))}
        aria-haspopup={withMenu ? 'menu' : undefined}
        aria-expanded={withMenu ? menu : undefined}
        title={withMenu ? 'Changer d’utilisateur, verrouiller, mon compte' : `Mon compte${cfg?.email ? ` (${cfg.email})` : ''}`}
        className="account-chip flex items-center gap-2 rounded-full border border-zinc-200 bg-white p-1 text-sm hover:bg-zinc-50 sm:pr-3 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
      >
        <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-indigo-600 text-xs font-bold text-white">
          {initialOf(name)}
          <span
            className={cx(
              'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-zinc-900',
              !connected ? 'bg-zinc-400' : st.state === 'error' ? 'bg-red-500' : st.state === 'syncing' ? 'bg-indigo-400' : 'bg-emerald-500'
            )}
          />
        </span>
        {/* Téléphone : l'initiale suffit, le nom est déjà dans « Bonsoir, … ». */}
        <span className="hidden max-w-[9rem] truncate font-medium sm:inline">{name || 'Mon compte'}</span>
        {others.length > 0 && <Users className="hidden h-3.5 w-3.5 text-zinc-400 sm:block" />}
        {st.state === 'syncing' && <RefreshCw className="h-3 w-3 animate-spin text-indigo-500" />}
        {st.state === 'error' && <CloudOff className="h-3 w-3 text-red-500" />}
      </button>
      {menu && (
        <div role="menu" className="account-menu absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
          <div className="flex items-center gap-3 border-b border-zinc-100 px-3 py-2.5 dark:border-zinc-800">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">{initialOf(name)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{name || 'Vous'}</span>
              <span className="block truncate text-[11px] text-zinc-500">{connected ? cfg.email || 'Synchronisé' : 'Sur cet appareil seulement'}</span>
            </span>
          </div>
          {others.map((p) => {
            const label = p.name || p.email || 'Utilisateur sans nom';
            return (
              <button key={p.id} role="menuitem" type="button" disabled={Boolean(busy)} onClick={() => go(p.id)} className={item}>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-xs font-bold text-zinc-600 dark:bg-zinc-700 dark:text-zinc-200">
                  {busy === p.id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : initialOf(label)}
                </span>
                <span className="min-w-0 flex-1 truncate">Passer à {label}</span>
                {p.pin && <Lock className="h-3.5 w-3.5 shrink-0 text-zinc-400" />}
              </button>
            );
          })}
          <div className="border-t border-zinc-100 dark:border-zinc-800">
            {pinOn && (
              <button role="menuitem" type="button" onClick={() => (setMenu(false), lock())} className={item}>
                <Lock className="h-4 w-4 text-zinc-500" /> Verrouiller
              </button>
            )}
            <button role="menuitem" type="button" disabled={Boolean(busy)} onClick={() => window.confirm('Ajouter un utilisateur ? Time-Out redémarre sur un espace vide ; vos données restent gardées ici.') && go(null)} className={item}>
              {busy === 'new' ? <RefreshCw className="h-4 w-4 animate-spin text-zinc-500" /> : <UserPlus className="h-4 w-4 text-zinc-500" />} Ajouter un utilisateur
            </button>
            <button role="menuitem" type="button" onClick={() => (setMenu(false), openModal('account'))} className={item}>
              {connected ? <Users className="h-4 w-4 text-zinc-500" /> : <LogIn className="h-4 w-4 text-zinc-500" />} {connected ? 'Mon compte' : 'Se connecter / Mon compte'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Petit formulaire d'une action du compte : message d'erreur ou de réussite, bouton occupé. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const run = async (fn) => {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ ok: true, text });
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const fail = (text) => setMsg({ ok: false, text });
  const note = msg && <p className={cx('text-xs', msg.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>{msg.text}</p>;
  return { busy, run, fail, note };
}

const pw = (value, set, auto = 'current-password') => (
  <input type="password" autoComplete={auto} className={inputCls} value={value} onChange={(e) => set(e.target.value)} />
);

function PasswordForm({ cfg }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [conf, setConf] = useState('');
  const a = useAction();
  const submit = () => {
    if (!cur) return a.fail('Saisissez le mot de passe actuel.');
    if (next.length < 8) return a.fail('Le nouveau mot de passe doit faire 8 caractères minimum.');
    if (next !== conf) return a.fail('Les deux saisies du nouveau mot de passe sont différentes.');
    a.run(async () => {
      await changePassword(cfg, cfg.email, cur, next);
      setCur('');
      setNext('');
      setConf('');
      return 'Mot de passe changé. Vos autres appareils restent connectés.';
    });
  };
  return (
    <div className="space-y-2">
      <Field label="Mot de passe actuel">{pw(cur, setCur)}</Field>
      <Field label="Nouveau mot de passe (8 caractères minimum)">{pw(next, setNext, 'new-password')}</Field>
      <Field label="Confirmer le nouveau mot de passe">{pw(conf, setConf, 'new-password')}</Field>
      <Button size="sm" variant="primary" disabled={a.busy} onClick={submit} className="max-sm:w-full max-sm:justify-center">
        <KeyRound className="h-3.5 w-3.5" /> Changer le mot de passe
      </Button>
      {a.note}
    </div>
  );
}

function EmailForm({ cfg }) {
  const [email, setEmail] = useState('');
  const [cur, setCur] = useState('');
  const a = useAction();
  const submit = () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return a.fail('Nouvelle adresse e-mail invalide.');
    if (email.trim().toLowerCase() === (cfg.email || '').toLowerCase()) return a.fail('C’est déjà l’adresse du compte.');
    if (!cur) return a.fail('Saisissez le mot de passe du compte.');
    a.run(async () => {
      await changeEmail(cfg, cfg.email, cur, email);
      setCur('');
      return `Demande envoyée. Cliquez sur le lien de confirmation reçu à ${email.trim()} (et, si Supabase l’envoie aussi, sur celui reçu à l’ancienne adresse). Le changement est pris en compte ensuite, sur tous vos appareils.`;
    });
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">Adresse actuelle : {cfg.email}</p>
      <Field label="Nouvelle adresse e-mail">
        <input type="email" autoComplete="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.com" />
      </Field>
      <Field label="Mot de passe du compte">{pw(cur, setCur)}</Field>
      <Button size="sm" variant="primary" disabled={a.busy} onClick={submit} className="max-sm:w-full max-sm:justify-center">
        <Mail className="h-3.5 w-3.5" /> Changer d’adresse
      </Button>
      {a.note}
    </div>
  );
}

function PhraseForm({ cfg }) {
  const { state, actions } = useStore();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [conf, setConf] = useState('');
  const a = useAction();
  const submit = () => {
    if (cur !== cfg.passphrase) return a.fail('Phrase secrète actuelle incorrecte.');
    if (next.length < 8) return a.fail('La nouvelle phrase secrète doit faire 8 caractères minimum.');
    if (next !== conf) return a.fail('Les deux saisies de la nouvelle phrase sont différentes.');
    if (next === cur) return a.fail('La nouvelle phrase est identique à l’actuelle.');
    a.run(async () => {
      // On récupère d'abord les dernières données des autres appareils, puis on rechiffre le tout.
      const remote = await fetchRemote(cfg);
      const local = snapshot(state);
      const merged = remote ? mergeSnapshots(local, remote.snap) : local;
      if (remote) actions.applySync(remote.snap);
      await pushRemote(cfg, await encryptSnapshot(merged, next));
      setConfig({ ...cfg, passphrase: next });
      setCur('');
      setNext('');
      setConf('');
      return 'Phrase secrète changée. Sur vos autres appareils, Time-Out la demandera : saisissez la nouvelle phrase dans Paramètres › Synchronisation.';
    });
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">La phrase secrète chiffre vos données ; elle n’est jamais envoyée. Elle ne peut pas être récupérée si vous l’oubliez : notez-la.</p>
      <Field label="Phrase secrète actuelle">{pw(cur, setCur, 'off')}</Field>
      <Field label="Nouvelle phrase secrète (8 caractères minimum)">{pw(next, setNext, 'new-password')}</Field>
      <Field label="Confirmer la nouvelle phrase">{pw(conf, setConf, 'new-password')}</Field>
      <Button size="sm" variant="primary" disabled={a.busy} onClick={submit} className="max-sm:w-full max-sm:justify-center">
        <Lock className="h-3.5 w-3.5" /> Changer la phrase secrète
      </Button>
      {a.note}
    </div>
  );
}

function SignOutForm({ cfg }) {
  const a = useAction();
  const supa = providerOf(cfg) === 'supabase';
  const here = () => {
    if (!window.confirm('Se déconnecter sur cet appareil ? Les données restent sur cet appareil, mais ne seront plus synchronisées.')) return;
    if (supa) signOutSupabase(cfg);
    setConfig(null);
    showToast('Déconnecté de cet appareil.');
  };
  const everywhere = () => {
    if (!window.confirm('Se déconnecter sur tous vos appareils ? Chacun devra se reconnecter avec le mot de passe. Les données restent sur chaque appareil.')) return;
    a.run(async () => {
      await signOutEverywhere(cfg);
      setConfig(null);
      showToast('Déconnecté de tous les appareils.');
    });
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={here} className="max-sm:w-full max-sm:justify-center">
          <LogOut className="h-3.5 w-3.5" /> Cet appareil
        </Button>
        {supa && (
          <Button size="sm" disabled={a.busy} onClick={everywhere} className="max-sm:w-full max-sm:justify-center">
            <LogOut className="h-3.5 w-3.5" /> Tous mes appareils
          </Button>
        )}
      </div>
      <p className="text-xs text-zinc-500">« Tous mes appareils » est utile après la perte d’un téléphone : la session y est fermée dès qu’il se reconnecte à internet.</p>
      {a.note}
    </div>
  );
}

function DeleteForm({ cfg }) {
  const [word, setWord] = useState('');
  const a = useAction();
  const onlineData = () => {
    if (!window.confirm('Supprimer vos données en ligne (synchronisation et rappels programmés) ? Les données de cet appareil sont gardées ; cet appareil est déconnecté.')) return;
    a.run(async () => {
      await deleteOnlineData(cfg);
      await signOutSupabase(cfg);
      setConfig(null);
      showToast('Données en ligne supprimées. Les données de cet appareil sont gardées.');
    });
  };
  const account = () => {
    if (word.trim().toUpperCase() !== 'SUPPRIMER') return a.fail('Tapez SUPPRIMER pour confirmer.');
    a.run(async () => {
      await deleteAccount(cfg);
      setConfig(null);
      showToast('Compte supprimé. Les données de cet appareil sont gardées.', null, 7000);
    });
  };
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Button size="sm" disabled={a.busy} onClick={onlineData} className="max-sm:w-full max-sm:justify-center">
          <Trash2 className="h-3.5 w-3.5" /> Supprimer mes données en ligne
        </Button>
        <p className="text-xs text-zinc-500">Le compte reste : vous pourrez vous reconnecter et renvoyer les données d’un appareil.</p>
      </div>
      <div className="space-y-2 rounded-lg border border-red-200 p-3 dark:border-red-500/30">
        <p className="text-xs font-medium text-red-700 dark:text-red-400">Supprimer définitivement le compte</p>
        <p className="text-xs text-zinc-500">Le compte et toutes ses données en ligne sont effacés. Les données restent sur vos appareils (pensez à exporter une sauvegarde).</p>
        <Field label="Tapez SUPPRIMER pour confirmer">
          <input className={inputCls} value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" />
        </Field>
        <Button size="sm" variant="danger" disabled={a.busy} onClick={account} className="max-sm:w-full max-sm:justify-center">
          <Trash2 className="h-3.5 w-3.5" /> Supprimer le compte
        </Button>
      </div>
      {a.note}
    </div>
  );
}

/** Envoie les dernières modifications avant de quitter l'espace (au plus quelques secondes). */
function flushSync(ms = 6000) {
  if (!isConfigured(getConfig()) || navigator.onLine === false) return Promise.resolve();
  return new Promise((resolve) => {
    let seen = false;
    let un = () => {};
    const end = () => {
      clearTimeout(t);
      un();
      resolve();
    };
    const t = setTimeout(end, ms);
    un = subscribeStatus((st) => {
      if (st.state === 'syncing') seen = true;
      else if (seen) end();
    });
    window.dispatchEvent(new Event('stepstime-sync'));
  });
}

/** Quitte l'espace actuel : dernière synchronisation, rappels serveur détachés, puis redémarrage. */
export async function leaveTo(id) {
  await flushSync();
  await detachDevice().catch(() => {});
  requestSwitch(id);
}

/** « Utilisateurs de cet appareil » : passer d'un compte à l'autre, chacun avec ses propres données. */
function ProfilesBlock({ name, cfg }) {
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const others = otherProfiles(registry());
  const go = async (id, label) => {
    const unsynced = !isConfigured(cfg);
    const text = id
      ? `Passer à ${label} ? Time-Out redémarre sur son espace. Vos données restent gardées sur cet appareil et vous retrouverez tout en revenant.`
      : `Ajouter un utilisateur ? Time-Out redémarre sur un espace vide où il pourra se connecter à son compte ou créer le sien. Vos données restent gardées sur cet appareil${unsynced ? '' : ' et synchronisées'} ; vous pourrez revenir à tout moment ici.`;
    if (!window.confirm(text)) return;
    setBusy(true);
    try {
      await leaveTo(id);
    } finally {
      setBusy(false);
    }
  };
  const remove = (p, label) => {
    const warn = p.synced
      ? `Retirer ${label} de cet appareil ? Ses données restent dans son compte en ligne : il pourra se reconnecter plus tard.`
      : `Retirer ${label} de cet appareil ? Ses données ne sont PAS synchronisées : elles seront définitivement perdues.`;
    if (!window.confirm(warn)) return;
    removeProfile(p.id);
    setTick((x) => x + 1);
    showToast(`${label} retiré de cet appareil.`);
  };
  return (
    <div className="profiles-block space-y-2">
      <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        <Users className="h-3.5 w-3.5" /> Utilisateurs de cet appareil
      </h4>
      <div className="flex items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2 dark:border-indigo-500/30 dark:bg-indigo-500/10">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">{initialOf(name)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{name || 'Vous'}</span>
          <span className="block truncate text-[11px] text-zinc-500">{cfg?.email || (isConfigured(cfg) ? 'Synchronisé' : 'Sur cet appareil seulement')}</span>
        </span>
        <span className="shrink-0 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white">Actif</span>
      </div>
      {others.map((p) => {
        const label = p.name || p.email || 'Utilisateur sans nom';
        return (
          <div key={p.id} className="flex items-center gap-3 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-sm font-bold text-zinc-600 dark:bg-zinc-700 dark:text-zinc-200">{initialOf(label)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 truncate text-sm font-medium">
                {label}
                {p.pin && <Lock className="h-3 w-3 shrink-0 text-zinc-400" aria-label="Protégé par un code" />}
              </span>
              <span className="block truncate text-[11px] text-zinc-500">{p.email && p.name ? p.email : p.synced ? 'Synchronisé' : 'Sur cet appareil seulement'}</span>
            </span>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => go(p.id, label)} className="shrink-0">
              {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : 'Passer'}
            </Button>
            <button type="button" title={`Retirer ${label} de cet appareil`} disabled={busy} onClick={() => remove(p, label)} className="shrink-0 rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        );
      })}
      <Button size="sm" disabled={busy} onClick={() => go(null)} className="max-sm:w-full max-sm:justify-center">
        {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />} Ajouter un utilisateur
      </Button>
      {!others.length && <p className="text-xs text-zinc-500">Un proche utilise aussi ce téléphone ou ce PC ? Chacun a son propre espace : données, compte, synchronisation et rappels.</p>}
    </div>
  );
}

const pinInput = (value, set, label) => (
  <input
    type="password"
    inputMode="numeric"
    pattern="[0-9]*"
    maxLength={6}
    autoComplete="off"
    aria-label={label}
    className={cx(inputCls, 'tracking-[0.4em]')}
    value={value}
    onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, 6))}
  />
);

/** Empreinte / Face ID en plus du code (le code reste en secours). */
function BioToggle({ name }) {
  const [avail, setAvail] = useState(null);
  const [on, setOn] = useState(hasBio());
  const a = useAction();
  useEffect(() => {
    bioAvailable().then(setAvail);
  }, []);
  if (avail === null) return null;
  if (!avail && !on) return <p className="text-xs text-zinc-500">Empreinte / Face ID : non disponible sur cet appareil ou ce navigateur.</p>;
  return (
    <div className="bio-toggle space-y-1 rounded-lg bg-zinc-50 p-2 dark:bg-zinc-800/60">
      <div className="flex flex-wrap items-center gap-2">
        <Fingerprint className={cx('h-4 w-4', on ? 'text-emerald-600' : 'text-zinc-400')} />
        <span className="min-w-0 flex-1 text-sm">{on ? `Déverrouillage par ${bioName()} activé` : `Déverrouiller avec ${bioName()}`}</span>
        {on ? (
          <Button size="sm" variant="ghost" onClick={() => (clearBio(), setOn(false))}>
            Désactiver
          </Button>
        ) : (
          <Button
            size="sm"
            variant="primary"
            disabled={a.busy}
            onClick={() =>
              a.run(async () => {
                await enableBio(name);
                setOn(true);
                return `Activé : l’écran verrouillé proposera ${bioName()}. Le code reste utilisable en secours.`;
              })
            }
          >
            Activer
          </Button>
        )}
      </div>
      {a.note}
    </div>
  );
}

/** Code PIN de l'utilisateur actif : créer, changer, délai de verrouillage, supprimer. */
function PinForm({ synced, name }) {
  const rec = pinRecord();
  const [mode, setMode] = useState(rec ? null : 'new'); // null | 'new' | 'change' | 'remove'
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [conf, setConf] = useState('');
  const [after, setAfter] = useState(rec?.after ?? 5);
  const a = useAction();
  const reset = () => {
    setCur('');
    setNext('');
    setConf('');
  };
  const save = () => {
    if (!validPin(next)) return a.fail('Le code doit comporter 4 à 6 chiffres.');
    if (next !== conf) return a.fail('Les deux saisies du code sont différentes.');
    a.run(async () => {
      if (mode === 'change' && !(await checkPin(cur)).ok) throw new Error('Code actuel incorrect.');
      await setPin(next, Number(after));
      reset();
      setMode(null);
      return mode === 'change' ? 'Code changé.' : 'Code enregistré : votre espace est protégé.';
    });
  };
  const remove = () =>
    a.run(async () => {
      if (!(await checkPin(cur)).ok) throw new Error('Code incorrect.');
      clearPin();
      reset();
      setMode('new');
      return 'Code supprimé : votre espace s’ouvre sans code.';
    });
  const delay = (
    <Field label="Demander le code">
      <select
        className={inputCls}
        value={after}
        onChange={(e) => {
          setAfter(Number(e.target.value));
          if (rec) setLockAfter(Number(e.target.value));
        }}
      >
        {LOCK_CHOICES.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
  if (!rec || mode === 'new' || mode === 'change')
    return (
      <div className="space-y-2">
        <p className="text-xs text-zinc-500">
          Le code est demandé à l’ouverture de Time-Out et quand on passe sur votre espace : un proche qui utilise le même appareil ne voit pas vos données.
        </p>
        {!synced && <p className="text-xs text-amber-700 dark:text-amber-400">Sans compte connecté, un code oublié ne pourra pas être réinitialisé.</p>}
        {mode === 'change' && <Field label="Code actuel">{pinInput(cur, setCur, 'Code actuel')}</Field>}
        <Field label="Nouveau code (4 à 6 chiffres)">{pinInput(next, setNext, 'Nouveau code')}</Field>
        <Field label="Confirmer le code">{pinInput(conf, setConf, 'Confirmer le code')}</Field>
        {delay}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" disabled={a.busy} onClick={save} className="max-sm:w-full max-sm:justify-center">
            <ShieldCheck className="h-3.5 w-3.5" /> {mode === 'change' ? 'Changer le code' : 'Activer le code'}
          </Button>
          {mode === 'change' && (
            <Button size="sm" variant="ghost" onClick={() => (reset(), setMode(null))} className="max-sm:w-full max-sm:justify-center">
              Annuler
            </Button>
          )}
        </div>
        {a.note}
      </div>
    );
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <ShieldCheck className="h-3.5 w-3.5" /> Code activé ({rec.len} chiffres)
      </p>
      <BioToggle name={name} />
      {delay}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={lock} className="max-sm:w-full max-sm:justify-center">
          <Lock className="h-3.5 w-3.5" /> Verrouiller maintenant
        </Button>
        <Button size="sm" onClick={() => (reset(), setMode('change'))} className="max-sm:w-full max-sm:justify-center">
          Changer le code
        </Button>
        <Button size="sm" variant="ghost" onClick={() => (reset(), setMode(mode === 'remove' ? null : 'remove'))} className="max-sm:w-full max-sm:justify-center">
          Supprimer le code
        </Button>
      </div>
      {mode === 'remove' && (
        <div className="space-y-2">
          <Field label="Code actuel">{pinInput(cur, setCur, 'Code actuel')}</Field>
          <Button size="sm" variant="danger" disabled={a.busy || !cur} onClick={remove} className="max-sm:w-full max-sm:justify-center">
            Supprimer le code
          </Button>
        </div>
      )}
      {a.note}
    </div>
  );
}

const when = (t) => {
  if (!t) return '';
  const d = new Date(t);
  const hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const day = (x) => new Date(x).toDateString();
  if (day(t) === day(Date.now())) return `aujourd’hui à ${hm}`;
  if (day(t) === day(Date.now() - 86400000)) return `hier à ${hm}`;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: new Date().getFullYear() === d.getFullYear() ? undefined : 'numeric' });
};
const KIND_ICON = { phone: Smartphone, tablet: Tablet, computer: Laptop };

/** Appareils qui synchronisent ce compte (liste chiffrée dans les données synchronisées). */
function DevicesForm({ cfg }) {
  const [, setTick] = useState(0);
  const [pushIds, setPushIds] = useState([]);
  useEffect(() => subscribeDevices(() => setTick((x) => x + 1)), []);
  useEffect(() => {
    pushDeviceIds().then(setPushIds).catch(() => {});
    window.dispatchEvent(new Event('stepstime-sync')); // liste à jour
  }, []);
  const me = syncDeviceId();
  const list = Object.entries(cachedDevices())
    .map(([id, d]) => ({ id, ...d }))
    .sort((x, y) => (x.id === me ? -1 : y.id === me ? 1 : (y.seenAt || 0) - (x.seenAt || 0)));
  const remove = (d) => {
    if (!window.confirm(`Retirer « ${d.label} » de votre compte ? Il arrêtera de se synchroniser et de recevoir vos rappels dès qu’il se connectera à internet. Ses données locales ne sont pas effacées.`)) return;
    revokeDevice(d.id);
    removePushDevice(d.pushId).catch(() => {});
    setPushIds((p) => p.filter((x) => x !== d.pushId));
    window.dispatchEvent(new Event('stepstime-sync'));
    showToast(`« ${d.label} » retiré du compte.`);
  };
  return (
    <div className="devices-list space-y-2">
      {list.length === 0 && <p className="text-xs text-zinc-500">La liste se remplit à la prochaine synchronisation de chaque appareil.</p>}
      {list.map((d) => {
        const Icon = KIND_ICON[d.kind] || MonitorSmartphone;
        const mine = d.id === me;
        return (
          <div key={d.id} className={cx('flex items-center gap-3 rounded-lg border px-3 py-2', d.revokedAt ? 'border-dashed border-zinc-200 opacity-60 dark:border-zinc-700' : 'border-zinc-200 dark:border-zinc-800')}>
            <Icon className={cx('h-5 w-5 shrink-0', mine ? 'text-indigo-600 dark:text-indigo-400' : 'text-zinc-400')} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-sm font-medium">{d.label}</span>
                {mine && <span className="shrink-0 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">Cet appareil</span>}
              </span>
              <span className="block truncate text-[11px] text-zinc-500">
                {d.revokedAt
                  ? 'Retrait en cours : se déconnectera à sa prochaine connexion'
                  : `${mine ? 'Synchronisé' : 'Vu'} ${when(d.seenAt)}${d.pushId && pushIds.includes(d.pushId) ? ' · rappels activés' : ''}`}
              </span>
            </span>
            {!mine && !d.revokedAt && (
              <Button size="sm" variant="ghost" onClick={() => remove(d)} className="shrink-0 text-red-600 dark:text-red-400">
                Retirer
              </Button>
            )}
          </div>
        );
      })}
      <p className="text-xs text-zinc-500">
        Un appareil apparaît après sa première synchronisation avec cette version de Time-Out. Appareil perdu ? Retirez-le ici{providerOf(cfg) === 'supabase' ? ', ou utilisez « Se déconnecter › Tous mes appareils »' : ''}.
      </p>
    </div>
  );
}

/** Ligne repliable d'une action du compte (une seule ouverte à la fois). */
function ActionRow({ id, open, setOpen, icon: Icon, title, hint, danger, children }) {
  const on = open === id;
  return (
    <div className={cx('rounded-lg border', danger ? 'border-red-100 dark:border-red-500/20' : 'border-zinc-200 dark:border-zinc-800')}>
      <button
        type="button"
        aria-expanded={on}
        onClick={() => setOpen(on ? null : id)}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
      >
        <Icon className={cx('h-4 w-4 shrink-0', danger ? 'text-red-500' : 'text-indigo-500')} />
        <span className="min-w-0 flex-1">
          <span className={cx('block text-sm font-medium', danger && 'text-red-700 dark:text-red-400')}>{title}</span>
          {hint && <span className="block truncate text-[11px] text-zinc-500">{hint}</span>}
        </span>
        <ChevronDown className={cx('h-4 w-4 shrink-0 text-zinc-400 transition-transform', on && 'rotate-180')} />
      </button>
      {on && <div className="border-t border-zinc-100 px-3 pb-3 pt-3 dark:border-zinc-800">{children}</div>}
    </div>
  );
}

function useDevicesSnapshot() {
  const [d, setD] = useState(cachedDevices);
  useEffect(() => subscribeDevices(() => setD(cachedDevices())), []);
  return d;
}

/**
 * Section « Mon compte » (paramètres et fenêtre du même nom) : profil (nom, religion), état de la
 * connexion, et gestion du compte : mot de passe, adresse, phrase secrète, déconnexion, suppression.
 */
export function AccountSection({ section = null }) {
  const { state, actions } = useStore();
  const st = useSyncStatus(); // re-rendu à la connexion / déconnexion
  const cfg = getConfig();
  const connected = isConfigured(cfg);
  const supa = connected && providerOf(cfg) === 'supabase';
  const [name, setName] = useState(state.settings.userName || '');
  const [open, setOpen] = useState(section);
  const contacts = useContacts();
  const [, setPinTick] = useState(0);
  useEffect(() => subscribeLock(() => setPinTick((x) => x + 1)), []);
  const pinOn = hasPin();
  const nDevices = Object.values(useDevicesSnapshot()).filter((d) => !d.revokedAt).length;
  const nameRef = useRef(name);
  nameRef.current = name;
  const saved = useRef(state.settings.userName || '');
  const save = () => {
    const n = nameRef.current.trim().slice(0, 40);
    if (n !== saved.current) {
      saved.current = n;
      actions.updateSettings({ userName: n });
    }
  };
  useEffect(() => save, []); // enregistre aussi en quittant

  // Adresse à jour après un changement confirmé par e-mail.
  const userId = cfg?.userId;
  useEffect(() => {
    if (!supa) return;
    let alive = true;
    currentUser(cfg)
      .then((u) => {
        const now = getConfig();
        if (alive && u?.email && now?.userId === u.id && u.email !== now.email) setConfig({ ...now, email: u.email });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [supa, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = displayName(state.settings, cfg);
  // Nom et adresse de l'utilisateur actif, affichés aux autres utilisateurs de l'appareil.
  useEffect(() => {
    setActiveInfo({ name: shown, email: connected && providerOf(cfg) === 'supabase' ? cfg.email : '', synced: connected, pin: pinOn });
  }, [shown, connected, cfg?.email, pinOn]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="account-section space-y-4">
      <div className="flex items-center gap-3 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-800/60">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-indigo-600 text-lg font-bold text-white">
          {initialOf(shown)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{shown || 'Sans nom'}</p>
          <p className="truncate text-xs text-zinc-500">
            {connected ? (providerOf(cfg) === 'supabase' ? cfg.email : 'Synchronisation GitHub (gist privé)') : 'Non connecté : données sur cet appareil seulement'}
          </p>
          {connected && (
            <p className={cx('text-[11px]', st.state === 'error' ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400')}>
              {st.state === 'error' ? 'Erreur de synchronisation (voir ci-dessous)' : st.state === 'syncing' ? 'Synchronisation…' : 'Connecté · synchronisation active'}
            </p>
          )}
        </div>
      </div>

      <Field label="Nom d'utilisateur" hint="Affiché sur la page d'accueil ; le même sur tous vos appareils une fois connecté.">
        <input className={inputCls} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={save} placeholder="Votre prénom" autoComplete="given-name" />
      </Field>
      <ReligionPicker />

      <ProfilesBlock name={shown} cfg={cfg} />

      <div className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{connected ? 'Gérer le compte' : 'Sécurité'}</h4>
        <ActionRow id="pin" open={open} setOpen={setOpen} icon={ShieldCheck} title="Code PIN" hint={pinOn ? 'Activé : demandé pour ouvrir votre espace' : 'Protéger votre espace sur cet appareil'}>
          <PinForm synced={connected} name={shown} />
        </ActionRow>
      </div>

      {connected && (
        <div className="space-y-2">
          {supa && (
            <ActionRow
              id="contacts"
              open={open}
              setOpen={setOpen}
              icon={Users}
              title={contacts.incoming.length ? `Contacts · ${contacts.incoming.length} demande${contacts.incoming.length > 1 ? 's' : ''} reçue${contacts.incoming.length > 1 ? 's' : ''}` : 'Contacts'}
              hint={contacts.contacts.length ? `${contacts.contacts.length} contact${contacts.contacts.length > 1 ? 's' : ''}` : 'Ajouter des utilisateurs par leur adresse e-mail'}
            >
              <ContactsForm />
            </ActionRow>
          )}
          <ActionRow id="devices" open={open} setOpen={setOpen} icon={MonitorSmartphone} title="Appareils connectés" hint={nDevices ? `${nDevices} appareil${nDevices > 1 ? 's' : ''} synchronisé${nDevices > 1 ? 's' : ''}` : 'Liste des appareils du compte'}>
            <DevicesForm cfg={cfg} />
          </ActionRow>
          {supa && (
            <ActionRow id="password" open={open} setOpen={setOpen} icon={KeyRound} title="Changer le mot de passe" hint="Le mot de passe qui ouvre votre compte">
              <PasswordForm cfg={cfg} />
            </ActionRow>
          )}
          {supa && (
            <ActionRow id="email" open={open} setOpen={setOpen} icon={Mail} title="Changer d’adresse e-mail" hint={cfg.email}>
              <EmailForm cfg={cfg} />
            </ActionRow>
          )}
          <ActionRow id="phrase" open={open} setOpen={setOpen} icon={Lock} title="Changer la phrase secrète" hint="Chiffre vos données sur tous vos appareils">
            <PhraseForm cfg={cfg} />
          </ActionRow>
          <ActionRow id="signout" open={open} setOpen={setOpen} icon={LogOut} title="Se déconnecter" hint={supa ? 'Cet appareil ou tous vos appareils' : 'Cet appareil'}>
            <SignOutForm cfg={cfg} />
          </ActionRow>
          {supa && (
            <ActionRow id="delete" open={open} setOpen={setOpen} icon={Trash2} title="Supprimer…" hint="Données en ligne ou compte" danger>
              <DeleteForm cfg={cfg} />
            </ActionRow>
          )}
        </div>
      )}

      {/* Connexion / création du compte, ou état détaillé de la synchronisation. */}
      <SyncSection />
    </section>
  );
}

/** Fenêtre « Mon compte » (pastille de la page d'accueil). */
export default function AccountModal({ onClose, section = null }) {
  return (
    <Modal
      open
      onClose={onClose}
      title="Mon compte"
      footer={
        <Button variant="primary" onClick={onClose}>
          Terminé
        </Button>
      }
    >
      <AccountSection section={section} />
    </Modal>
  );
}

const RECOVERY_KEY = 'stepstime-recovery';
const AUTH_NOTE_KEY = 'stepstime-auth-note';

/**
 * Lit le retour d'un lien reçu par e-mail (#access_token=…&type=recovery, #error=…, #message=…),
 * le met de côté puis nettoie l'adresse. Appelé une fois au chargement, avant le routage.
 */
export function captureAuthReturn() {
  if (typeof window === 'undefined') return;
  const h = window.location.hash;
  // Notification « Demande de contact » : ouvrir Mon compte › Contacts.
  if (/[?&]act=contacts\b/.test(window.location.search)) sessionStorage.setItem('stepstime-open-contacts', '1');
  if (!/(^#|&)(access_token|error_description|error|message)=/.test(h)) return;
  const p = new URLSearchParams(h.replace(/^#\/?/, ''));
  if (p.get('type') === 'recovery' && p.get('access_token')) {
    sessionStorage.setItem(RECOVERY_KEY, JSON.stringify({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token') || '' }));
  } else if (p.get('error') || p.get('error_description')) {
    const d = p.get('error_description') || p.get('error') || '';
    sessionStorage.setItem(AUTH_NOTE_KEY, /expired|invalid/i.test(d) ? 'Lien expiré ou déjà utilisé : refaites la demande depuis Paramètres › Mon compte.' : `Lien refusé : ${d}`);
  } else if (p.get('message')) {
    sessionStorage.setItem(AUTH_NOTE_KEY, 'Premier lien accepté : cliquez aussi sur le lien envoyé à l’autre adresse pour terminer le changement.');
  } else if (p.get('type') === 'email_change') {
    sessionStorage.setItem(AUTH_NOTE_KEY, 'Nouvelle adresse e-mail confirmée.');
  }
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/today`);
}

/** Après le chargement : ouvre « Nouveau mot de passe » ou affiche le message du lien. Ne rend rien. */
export function AuthReturn() {
  const { openModal } = useUI();
  useEffect(() => {
    if (sessionStorage.getItem(RECOVERY_KEY)) openModal('resetPassword');
    else if (sessionStorage.getItem('stepstime-open-contacts')) {
      sessionStorage.removeItem('stepstime-open-contacts');
      openModal('account', { section: 'contacts' });
    }
    if (sessionStorage.getItem('stepstime-switched')) {
      sessionStorage.removeItem('stepstime-switched');
      const r = registry();
      const p = r.list.find((x) => x.id === r.active);
      showToast(p?.name || p?.email ? `Bienvenue, ${p.name || p.email} : vous êtes sur votre espace.` : 'Nouvel utilisateur : connectez-vous à votre compte ou créez-le dans Paramètres › Mon compte.', null, 7000);
      if (!p?.name && !p?.email) openModal('account');
    }
    const note = sessionStorage.getItem(AUTH_NOTE_KEY);
    if (note) {
      sessionStorage.removeItem(AUTH_NOTE_KEY);
      showToast(note, null, 8000);
    }
  }, [openModal]);
  return null;
}

/** « Mot de passe oublié » : choix du nouveau mot de passe après le lien reçu par e-mail. */
export function ResetPasswordModal({ onClose }) {
  const [next, setNext] = useState('');
  const [conf, setConf] = useState('');
  const [done, setDone] = useState(false);
  const a = useAction();
  const close = () => {
    sessionStorage.removeItem(RECOVERY_KEY);
    onClose();
  };
  const submit = () => {
    if (next.length < 8) return a.fail('Le mot de passe doit faire 8 caractères minimum.');
    if (next !== conf) return a.fail('Les deux saisies sont différentes.');
    let tokens;
    try {
      tokens = JSON.parse(sessionStorage.getItem(RECOVERY_KEY));
    } catch {
      tokens = null;
    }
    if (!tokens?.access_token) return a.fail('Lien introuvable : refaites la demande « Mot de passe oublié ».');
    a.run(async () => {
      const cfg = getConfig() || {};
      const user = await applyRecovery(cfg, tokens, next);
      sessionStorage.removeItem(RECOVERY_KEY);
      // Cet appareil n'était pas connecté à ce compte : on referme la session ouverte par le lien.
      if (!(isConfigured(cfg) && providerOf(cfg) === 'supabase' && cfg.userId === user?.id)) await signOutSupabase(cfg);
      setDone(true);
      return isConfigured(cfg) ? 'Nouveau mot de passe enregistré.' : 'Nouveau mot de passe enregistré. Connectez-vous avec lui dans Paramètres › Mon compte.';
    });
  };
  return (
    <Modal
      open
      onClose={close}
      title="Nouveau mot de passe"
      width="max-w-md"
      footer={
        done ? (
          <Button variant="primary" onClick={close}>
            Terminé
          </Button>
        ) : (
          <>
            <Button onClick={close}>Annuler</Button>
            <Button variant="primary" disabled={a.busy} onClick={submit}>
              Enregistrer
            </Button>
          </>
        )
      }
    >
      <div className="reset-password space-y-3">
        {!done && (
          <>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">Choisissez le nouveau mot de passe de votre compte Time-Out.</p>
            <Field label="Nouveau mot de passe (8 caractères minimum)">{pw(next, setNext, 'new-password')}</Field>
            <Field label="Confirmer le mot de passe">{pw(conf, setConf, 'new-password')}</Field>
          </>
        )}
        {a.note}
      </div>
    </Modal>
  );
}
