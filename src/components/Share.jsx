import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import { useStore } from '../store/store';
import { contactsReady, subscribeContacts } from '../lib/contacts';
import { getConfig, subscribeStatus } from '../lib/sync';
import {
  KINDS, KIND_LABEL, buildPayload, copyFromShare, copyId, decryptFrom, deleteShare, desiredShares, encryptFor, fetchKeys, fetchShares,
  generateShareKey, getShareState, publishKey, pushShare, respondShare, sameCopy, setShareState, sigOf, subscribeShares, watchShares,
} from '../lib/share';
import { displayName } from './Account';
import { useContacts } from './Contacts';
import { showToast } from './Toast';
import { Button, Field, cx } from './ui';
import { fmtDate } from '../lib/dates';

const PUB_MARK = 'stepstime-share-pub';
export const refreshShares = () => window.dispatchEvent(new Event('stepstime-shares'));

export function useShareState() {
  const [s, setS] = useState(getShareState());
  useEffect(() => subscribeShares(setS), []);
  return s;
}

/**
 * Publie les partages de l'utilisateur et tient à jour les copies des partages reçus.
 * Déclenché à l'ouverture, au retour sur l'application, en direct (Realtime) et après chaque
 * modification d'un élément partagé. Ne rend rien.
 */
export function ShareManager() {
  const { state, idx, actions } = useStore();
  const ref = useRef({ state, idx });
  ref.current = { state, idx };
  const running = useRef(false);
  const again = useRef(false);

  const run = useCallback(async () => {
    if (!contactsReady() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      const { state: st, idx: ix } = ref.current;
      let key = st.settings.shareKey;
      if (!key?.priv?.d) {
        key = await generateShareKey();
        actions.updateSettings({ shareKey: key });
      }
      if (localStorage.getItem(PUB_MARK) !== key.pub) {
        await publishKey(key.pub);
        localStorage.setItem(PUB_MARK, key.pub);
      }
      const { rows, me } = await fetchShares();
      const mine = rows.filter((r) => r.owner === me);
      const incoming = rows.filter((r) => r.recipient === me);
      const desired = desiredShares(st);
      const keys = await fetchKeys([...new Set([...desired.map((d) => d.recipient), ...incoming.map((r) => r.owner)])]);
      const name = displayName(st.settings, getConfig());

      // Propriétaire : publier, mettre à jour, retirer.
      const outgoing = {};
      const wanted = new Set();
      for (const d of desired) {
        wanted.add(`${d.kind}:${d.item.id}:${d.recipient}`);
        const row = mine.find((r) => r.kind === d.kind && r.item_id === d.item.id && r.recipient === d.recipient);
        const pub = keys[d.recipient];
        (outgoing[`${d.kind}:${d.item.id}`] ||= []).push({ recipient: d.recipient, status: row?.status || (pub ? 'sending' : 'nokey') });
        if (!pub || row?.status === 'declined') continue;
        const extra = d.kind === 'goal' ? { sharedProgress: ix.goalStats?.[d.item.id]?.progress ?? null } : {};
        const payload = buildPayload(d.kind, d.item, extra);
        const sig = await sigOf(key.priv, pub, payload);
        if (row && row.sig === sig) continue;
        try {
          await pushShare({ recipient: d.recipient, kind: d.kind, itemId: d.item.id, payload: await encryptFor(key.priv, pub, payload), sig, name });
          if (!row) outgoing[`${d.kind}:${d.item.id}`].at(-1).status = 'pending';
        } catch (e) {
          outgoing[`${d.kind}:${d.item.id}`].at(-1).status = 'error';
          outgoing[`${d.kind}:${d.item.id}`].at(-1).error = e.message;
        }
      }
      for (const r of mine) if (!wanted.has(`${r.kind}:${r.item_id}:${r.recipient}`)) await deleteShare(r.id).catch(() => {});

      // Destinataire : demandes en attente, copies des partages acceptés.
      const pending = [];
      const adds = { tasks: [], goals: [], habits: [] };
      const keep = new Set();
      for (const r of incoming) {
        const pub = keys[r.owner];
        let payload = null;
        try {
          payload = pub ? await decryptFrom(key.priv, pub, r.payload) : null;
        } catch {
          payload = null; // clé changée d'un côté : illisible jusqu'à la prochaine mise à jour
        }
        if (r.status === 'pending') pending.push({ row: r, payload });
        if (r.status !== 'accepted') continue;
        const id = copyId(r.id);
        keep.add(id);
        if (!payload) continue;
        const coll = KINDS[r.kind];
        const existing = (st[coll] || []).find((x) => x.id === id);
        const copy = copyFromShare(r, payload, existing);
        if (!sameCopy(existing, copy)) adds[coll].push(copy);
      }
      const removeIds = [];
      for (const coll of Object.values(KINDS)) for (const x of st[coll] || []) if (x.sharedFrom && !keep.has(x.id)) removeIds.push(x.id);
      if (removeIds.length || adds.tasks.length || adds.goals.length || adds.habits.length) actions.applyShared({ ...adds, removeIds });
      setShareState({ pending, outgoing, error: '', ready: true });
    } catch (e) {
      setShareState({ error: e.message, ready: true });
    } finally {
      running.current = false;
      if (again.current) {
        again.current = false;
        setTimeout(run, 300);
      }
    }
  }, [actions]);

  useEffect(() => {
    run();
    let stop = null;
    let cancelled = false;
    let key = '';
    const attach = () => {
      const next = contactsReady() ? getConfig().userId : '';
      if (next === key) return;
      key = next;
      stop?.();
      stop = null;
      if (!next) return;
      run();
      watchShares(() => run())
        .then((s) => (cancelled || key !== next ? s() : (stop = s)))
        .catch(() => {});
    };
    attach();
    const unStatus = subscribeStatus(attach);
    const unContacts = subscribeContacts(() => run());
    const onVis = () => document.visibilityState === 'visible' && run();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('stepstime-shares', run);
    return () => {
      cancelled = true;
      stop?.();
      unStatus();
      unContacts();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('stepstime-shares', run);
    };
  }, [run]);

  // Modification d'un élément partagé (ou de la liste des destinataires) : publication différée.
  const print = JSON.stringify(desiredShares(state).map((d) => [d.kind, d.item.id, d.recipient, d.item.updatedAt || 0]));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    const t = setTimeout(run, 2500);
    return () => clearTimeout(t);
  }, [print, run]);

  // Partages reçus : message à l'arrivée d'une nouvelle demande.
  const ss = useShareState();
  useEffect(() => {
    const seen = new Set(JSON.parse(localStorage.getItem('stepstime-shares-seen') || '[]'));
    const fresh = ss.pending.filter((p) => !seen.has(p.row.id));
    if (!fresh.length) return;
    for (const p of fresh) seen.add(p.row.id);
    localStorage.setItem('stepstime-shares-seen', JSON.stringify([...seen].slice(-300)));
    const p = fresh[0];
    showToast(fresh.length > 1 ? `${fresh.length} nouveaux partages reçus.` : `${p.row.owner_name || 'Un contact'} vous partage ${KIND_LABEL[p.row.kind]}${p.payload?.title ? ` « ${p.payload.title} »` : ''}.`, null, 8000);
  }, [ss.pending]);
  return null;
}

const STATUS = { accepted: 'accepté', pending: 'en attente', sending: 'envoi…', declined: 'refusé', nokey: 'en attente de sa mise à jour', error: 'erreur' };

/** « Partager avec » dans les fiches : contacts à cocher, état de chaque partage. */
export function ShareWith({ kind, itemId, value, onChange, sharedFrom }) {
  const c = useContacts();
  const ss = useShareState();
  if (sharedFrom) {
    return (
      <p className="flex items-start gap-1.5 rounded-lg bg-indigo-50 p-2 text-xs text-indigo-800 dark:bg-indigo-500/10 dark:text-indigo-200">
        <Share2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Partagé par {sharedFrom.name || 'un contact'} : ses prochaines modifications remplaceront les vôtres.
      </p>
    );
  }
  if (!c.ready) return null;
  const list = value || [];
  const status = Object.fromEntries((ss.outgoing[`${kind}:${itemId}`] || []).map((x) => [x.recipient, x.status]));
  return (
    <Field label="Partager avec" hint={c.contacts.length ? 'Le contact reçoit une demande ; une fois acceptée, l’élément apparaît dans son planning et suit vos modifications.' : undefined}>
      {c.contacts.length === 0 ? (
        <p className="text-xs text-zinc-500">Ajoutez d’abord des contacts dans Paramètres › Mon compte › Contacts.</p>
      ) : (
        <div className="share-with flex flex-wrap gap-2">
          {c.contacts.map((x) => {
            const id = x.other.id;
            const on = list.includes(id);
            const st = on && itemId ? status[id] : null;
            const label = x.other.name || x.other.email.split('@')[0];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? list.filter((v) => v !== id) : [...list, id])}
                className={cx(
                  'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm',
                  on ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
                )}
              >
                {on && <Check className="h-3.5 w-3.5" />}
                {label}
                {st && <span className={cx('text-[11px]', on ? 'text-indigo-100' : 'text-zinc-500')}>· {STATUS[st] || st}</span>}
              </button>
            );
          })}
        </div>
      )}
    </Field>
  );
}

/** Petite étiquette sur les éléments partagés (reçus ou envoyés). */
export function SharedBadge({ item, className }) {
  if (item?.sharedFrom) {
    return (
      <span title={`Partagé par ${item.sharedFrom.name || 'un contact'}`} className={cx('inline-flex shrink-0 items-center gap-0.5 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300', className)}>
        <Share2 className="h-2.5 w-2.5" /> {item.sharedFrom.name || 'Partagé'}
      </span>
    );
  }
  if (item?.sharedWith?.length) {
    return (
      <span title={`Partagé avec ${item.sharedWith.length} contact(s)`} className={cx('inline-flex shrink-0 items-center text-zinc-400', className)}>
        <Share2 className="h-3 w-3" />
      </span>
    );
  }
  return null;
}

function when(kind, p) {
  if (!p) return '';
  if (kind === 'task') return p.date ? `${fmtDate(p.date)}${p.startTime ? ` à ${p.startTime}` : ''}` : 'sans date';
  if (kind === 'goal') return p.deadline ? `échéance ${fmtDate(p.deadline)}` : '';
  return p.startDate ? `${fmtDate(p.startDate)}${p.time ? ` à ${p.time}` : ''}` : '';
}

/** Carte d'un partage reçu : Accepter / Refuser. */
export function IncomingShare({ item }) {
  const { state } = useStore();
  const [busy, setBusy] = useState(false);
  const { row, payload } = item;
  const answer = async (accept) => {
    setBusy(true);
    try {
      await respondShare(row.id, accept, displayName(state.settings, getConfig()));
      showToast(accept ? 'Ajouté à votre planning.' : 'Partage refusé.');
      refreshShares();
    } catch (e) {
      showToast(e.message, null, 7000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="incoming-share flex flex-wrap items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 dark:border-indigo-500/30 dark:bg-indigo-500/10">
      <Share2 className="h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-300" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">
          {row.owner_name || 'Un contact'} vous partage {KIND_LABEL[row.kind]} {payload?.title ? `« ${payload.title} »` : ''}
        </span>
        <span className="block truncate text-[11px] text-zinc-500">{payload ? when(row.kind, payload) : 'Contenu pas encore lisible : réessayez dans un instant.'}</span>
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

export function IncomingSharesList() {
  const ss = useShareState();
  if (!ss.pending.length) return null;
  return (
    <div className="space-y-2">
      {ss.pending.map((p) => (
        <IncomingShare key={p.row.id} item={p} />
      ))}
    </div>
  );
}
