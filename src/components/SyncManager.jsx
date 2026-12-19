import { useCallback, useEffect, useRef } from 'react';
import { migrate, useStore } from '../store/store';
import {
  decryptSnapshot, encryptSnapshot, fingerprint, getConfig, isConfigured, mergeSnapshots, providerOf, pullRemote, pushRemote, setStatus, snapshot, subscribeStatus,
} from '../lib/sync';
import { signOutSupabase, watchSupabase } from '../lib/supabaseSync';
import { devicesKey, setCachedDevices, withThisDevice } from '../lib/devices';
import { deviceId, detachDevice } from '../lib/push';
import { setConfig } from '../lib/sync';
import { showToast } from './Toast';

/** Lit et déchiffre l'instantané distant (null s'il n'existe pas encore). */
export async function fetchRemote(cfg) {
  const text = await pullRemote(cfg);
  if (!text) return null;
  const { snap, salt } = await decryptSnapshot(text, cfg.passphrase);
  const migrated = migrate({ ...snap, version: snap.version }) || snap;
  return { snap: { ...snap, ...pickSynced(migrated), tombstones: snap.tombstones || {}, settingsUpdatedAt: snap.settingsUpdatedAt || 0 }, salt };
}

function pickSynced(s) {
  const { goals, milestones, tasks, timeEntries, commitments, reviews, settings, commitmentsVersion, version } = s;
  const { backup, ...rest } = settings || {};
  return { goals, milestones, tasks, timeEntries, commitments, reviews: reviews || [], settings: rest, commitmentsVersion, version };
}

/**
 * Synchronisation automatique : au lancement, au retour sur l'application, 15 s après une
 * modification locale et toutes les 5 minutes. Ne rend rien.
 */
export default function SyncManager() {
  const { state, actions } = useStore();
  const stateRef = useRef(state);
  stateRef.current = state;
  const running = useRef(false);
  const lastSynced = useRef(null);
  const timer = useRef(null);

  const run = useCallback(async () => {
    const cfg = getConfig();
    if (!isConfigured(cfg) || running.current || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    running.current = true;
    setStatus({ state: 'syncing', error: null });
    try {
      const remote = await fetchRemote(cfg);
      const local = snapshot(stateRef.current);
      const merged = remote ? mergeSnapshots(local, remote.snap) : local;
      // Liste des appareils du compte : fiche de cet appareil, retraits demandés ici.
      const { devices, revoked } = withThisDevice(merged.devices, { pushId: localStorage.getItem('stepstime-device-id') ? deviceId() : '' });
      if (revoked) {
        // Retiré depuis un autre appareil : on se déconnecte (les données locales restent).
        await detachDevice().catch(() => {});
        if (providerOf(cfg) === 'supabase') await signOutSupabase(cfg);
        setConfig(null);
        showToast('Cet appareil a été retiré de votre compte depuis un autre appareil : synchronisation arrêtée. Vos données restent ici.', null, 9000);
        return;
      }
      merged.devices = devices;
      if (remote) actions.applySync(remote.snap);
      if (!remote || fingerprint(merged) !== fingerprint(remote.snap) || devicesKey(devices) !== devicesKey(remote.snap.devices)) {
        await pushRemote(cfg, await encryptSnapshot(merged, cfg.passphrase, remote?.salt));
      }
      setCachedDevices(devices); // après l'envoi : les retraits demandés ici sont partis
      lastSynced.current = fingerprint(merged);
      setStatus({ state: 'idle', lastSyncAt: new Date().toISOString(), error: null });
    } catch (e) {
      setStatus({ state: 'error', error: e.message });
    } finally {
      running.current = false;
    }
  }, [actions]);

  // Déclencheurs : lancement, retour au premier plan, reconnexion, intervalle, (re)configuration.
  useEffect(() => {
    run();
    const onVisible = () => document.visibilityState === 'visible' && run();
    window.addEventListener('focus', run);
    window.addEventListener('stepstime-sync', run);
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', onVisible);
    const i = setInterval(run, 5 * 60000);
    let wasConfigured = isConfigured(getConfig());
    const unsub = subscribeStatus((st) => {
      const configured = isConfigured(getConfig());
      if (configured && !wasConfigured && st.state === 'idle') run();
      wasConfigured = configured;
    });
    return () => {
      window.removeEventListener('focus', run);
      window.removeEventListener('stepstime-sync', run);
      window.removeEventListener('online', run);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(i);
      unsub();
    };
  }, [run]);

  // Supabase Realtime : échange immédiat quand l'autre appareil envoie des données.
  useEffect(() => {
    let stop = null;
    let cancelled = false;
    let key = '';
    const attach = async () => {
      const cfg = getConfig();
      const next = isConfigured(cfg) && providerOf(cfg) === 'supabase' ? cfg.userId : '';
      if (next === key) return;
      key = next;
      stop?.();
      stop = null;
      if (!next) return;
      try {
        const s = await watchSupabase(cfg, () => run());
        if (cancelled || key !== next) s();
        else stop = s;
      } catch {
        /* sans Realtime, les échanges périodiques suffisent */
      }
    };
    attach();
    const unsub = subscribeStatus(() => attach());
    return () => {
      cancelled = true;
      unsub();
      stop?.();
    };
  }, [run]);

  // Modification locale → synchronisation différée (15 s ; 5 s avec Supabase, plus léger).
  useEffect(() => {
    if (!isConfigured(getConfig())) return;
    if (fingerprint(snapshot(state)) === lastSynced.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(run, providerOf(getConfig()) === 'supabase' ? 5000 : 15000);
  }, [state, run]);

  return null;
}
