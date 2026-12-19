import { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, UserPlus, X } from 'lucide-react';
import { useStore } from '../store/store';
import { contactsReady, listContacts, removeContact, respondContact, sendContactRequest, subscribeContacts, watchContacts } from '../lib/contacts';
import { getConfig, subscribeStatus } from '../lib/sync';
import { displayName } from './Account';
import { showToast } from './Toast';
import { Button, Field, cx, inputCls } from './ui';

const EMPTY = { incoming: [], outgoing: [], contacts: [] };
const label = (o) => o.name || o.email.split('@')[0];
const initial = (o) => label(o).charAt(0).toUpperCase();

/** Liste à jour (au montage, à chaque changement local ou Realtime). */
export function useContacts() {
  const [data, setData] = useState(EMPTY);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(contactsReady());
  const load = useCallback(async () => {
    if (!contactsReady()) return setData(EMPTY);
    try {
      setData(await listContacts());
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const un1 = subscribeContacts(load);
    const un2 = subscribeStatus(() => setReady(contactsReady()));
    return () => {
      un1();
      un2();
    };
  }, [load]);
  useEffect(() => {
    if (ready) load();
  }, [ready, load]);
  return { ...data, error, reload: load, ready };
}

function Avatar({ o, muted }) {
  return (
    <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold', muted ? 'bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-200' : 'bg-indigo-600 text-white')}>
      {initial(o)}
    </span>
  );
}

/** Carte d'une demande reçue : Accepter / Refuser. */
export function IncomingRequest({ req, compact }) {
  const { state } = useStore();
  const [busy, setBusy] = useState(false);
  const me = displayName(state.settings, getConfig());
  const answer = async (accept) => {
    setBusy(true);
    try {
      await respondContact(req.id, accept, me);
      showToast(accept ? `${label(req.other)} fait maintenant partie de vos contacts.` : 'Demande refusée.');
    } catch (e) {
      showToast(e.message, null, 7000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cx('incoming-request flex flex-wrap items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 dark:border-indigo-500/30 dark:bg-indigo-500/10', compact && 'text-sm')}>
      <Avatar o={req.other} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{label(req.other)} souhaite vous ajouter à ses contacts</span>
        <span className="block truncate text-[11px] text-zinc-500">{req.other.email}</span>
      </span>
      <span className="flex shrink-0 gap-2 max-sm:w-full">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => answer(true)} className="max-sm:flex-1 max-sm:justify-center">
          <Check className="h-3.5 w-3.5" /> Accepter
        </Button>
        <Button size="sm" disabled={busy} onClick={() => answer(false)} className="max-sm:flex-1 max-sm:justify-center">
          Refuser
        </Button>
      </span>
    </div>
  );
}

/** Mon compte › Contacts : ajouter par e-mail, demandes reçues et envoyées, liste des contacts. */
export function ContactsForm() {
  const { state } = useStore();
  const c = useContacts();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const me = displayName(state.settings, getConfig());
  const send = async () => {
    const e = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(e)) return setMsg({ ok: false, text: 'Adresse e-mail invalide.' });
    setBusy(true);
    setMsg(null);
    try {
      const r = await sendContactRequest(e, me);
      setEmail('');
      setMsg({ ok: true, text: r === 'accepted' ? 'Cette personne vous avait déjà invité : vous êtes maintenant en contact.' : `Demande envoyée à ${e}. Elle sera prévenue dans son application.` });
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (item, text) => {
    if (!window.confirm(text)) return;
    try {
      await removeContact(item.id);
    } catch (e) {
      showToast(e.message, null, 7000);
    }
  };
  if (!c.ready) return <p className="text-xs text-zinc-500">Connectez-vous à votre compte (ci-dessous) pour ajouter des contacts.</p>;
  return (
    <div className="contacts-form space-y-3">
      <Field label="Ajouter un contact (adresse e-mail de son compte Time-Out)">
        <div className="flex gap-2 max-sm:flex-col">
          <input type="email" autoComplete="off" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="prenom@exemple.com" />
          <Button size="sm" variant="primary" disabled={busy} onClick={send} className="shrink-0 max-sm:justify-center">
            {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />} Envoyer la demande
          </Button>
        </div>
      </Field>
      {msg && <p className={cx('text-xs', msg.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>{msg.text}</p>}
      {c.error && c.error !== msg?.text && <p className="text-xs text-red-600 dark:text-red-400">{c.error}</p>}

      {c.incoming.length > 0 && (
        <div className="space-y-2">
          <h5 className="text-xs font-semibold text-zinc-500">Demandes reçues</h5>
          {c.incoming.map((r) => (
            <IncomingRequest key={r.id} req={r} />
          ))}
        </div>
      )}

      <div className="space-y-2">
        <h5 className="text-xs font-semibold text-zinc-500">Mes contacts ({c.contacts.length})</h5>
        {c.contacts.length === 0 && <p className="text-xs text-zinc-500">Aucun contact pour l’instant.</p>}
        {c.contacts.map((x) => (
          <div key={x.id} className="flex items-center gap-3 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
            <Avatar o={x.other} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{label(x.other)}</span>
              <span className="block truncate text-[11px] text-zinc-500">{x.other.email}</span>
            </span>
            <button type="button" title={`Retirer ${label(x.other)} de mes contacts`} onClick={() => remove(x, `Retirer ${label(x.other)} de vos contacts ? Vous disparaîtrez aussi de ses contacts.`)} className="shrink-0 rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10">
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>

      {c.outgoing.length > 0 && (
        <div className="space-y-2">
          <h5 className="text-xs font-semibold text-zinc-500">Demandes envoyées</h5>
          {c.outgoing.map((x) => (
            <div key={x.id} className="flex items-center gap-3 rounded-lg border border-dashed border-zinc-200 px-3 py-2 dark:border-zinc-700">
              <Avatar o={x.other} muted />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{x.other.email}</span>
                <span className="block text-[11px] text-zinc-500">En attente de réponse</span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => remove(x, `Annuler la demande envoyée à ${x.other.email} ?`)} className="shrink-0">
                Annuler
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Surveillance des demandes (rendu global) : alerte quand une nouvelle demande arrive ou qu'un
 * contact accepte, en direct (Realtime) et à l'ouverture. Ne rend rien.
 */
export function ContactWatcher() {
  const c = useContacts();
  const [seen, setSeen] = useState(() => new Set(JSON.parse(localStorage.getItem('stepstime-contacts-seen') || '[]')));
  useEffect(() => {
    if (!c.ready) return undefined;
    let stop = null;
    let cancelled = false;
    watchContacts(() => {})
      .then((s) => (cancelled ? s() : (stop = s)))
      .catch(() => {});
    const onVis = () => document.visibilityState === 'visible' && c.reload();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      stop?.();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [c.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const fresh = [
      ...c.incoming.map((r) => ({ key: `req:${r.id}`, text: `${label(r.other)} souhaite vous ajouter à ses contacts.` })),
      ...c.contacts.filter((x) => !x.incoming).map((x) => ({ key: `acc:${x.id}`, text: `${label(x.other)} a accepté votre demande de contact.` })),
    ].filter((x) => !seen.has(x.key));
    if (!fresh.length) return;
    const next = new Set([...seen, ...fresh.map((x) => x.key)]);
    localStorage.setItem('stepstime-contacts-seen', JSON.stringify([...next].slice(-300)));
    setSeen(next);
    showToast(fresh.length > 1 ? `${fresh.length} nouveautés dans vos contacts.` : fresh[0].text, null, 8000);
  }, [c.incoming, c.contacts]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Bandeau de la page Aujourd'hui : demandes reçues en attente. */
export function ContactRequestsBanner() {
  const c = useContacts();
  if (!c.incoming.length) return null;
  return (
    <div className="space-y-2">
      {c.incoming.map((r) => (
        <IncomingRequest key={r.id} req={r} compact />
      ))}
    </div>
  );
}
