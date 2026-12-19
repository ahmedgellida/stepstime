// Rappels même application fermée : abonnement push de l'appareil et envoi du programme des rappels
// à Supabase (tables push_devices / push_reminders, voir supabase/push.sql). Le serveur envoie
// chaque rappel à son heure, que Time-Out soit ouvert ou non.
//
// Chaque appareil abonné enregistre ses réglages de rappel (avance, résumé du matin…). N'importe quel
// appareil connecté recalcule ensuite le programme de TOUS les appareils du compte à chaque
// modification : une tâche ajoutée sur le PC programme aussi le rappel du téléphone.
import { getConfig, isConfigured, providerOf } from './sync';
import { getClient } from './supabaseSync';
import { VAPID_PUBLIC_KEY } from './supabaseConfig';
import { getReminderConfig } from './reminders';
import { upcomingPushes } from './pushSchedule';

const DEVICE_KEY = 'stepstime-device-id';
const SYNCED_KEY = 'stepstime-push-synced';

/** Dernier envoi du programme des rappels au serveur depuis cet appareil ({ at, n, devices } ou null). */
export function lastScheduleSync() {
  try {
    return JSON.parse(localStorage.getItem(SYNCED_KEY) || 'null');
  } catch {
    return null;
  }
}

/**
 * Diagnostic des rappels serveur : appareils abonnés du compte, rappels de cet appareil
 * (envoyés ou programmés, depuis hier) et dernier envoi du serveur tous appareils confondus.
 */
export async function pushDiagnostic() {
  const { sb } = await client();
  const id = deviceId();
  const since = new Date(Date.now() - 36 * 3600000).toISOString();
  const [dev, mine, last] = await Promise.all([
    sb.from('push_devices').select('id, label, updated_at').order('updated_at', { ascending: false }),
    sb.from('push_reminders').select('key, fire_at, sent_at, title').eq('device_id', id).gte('fire_at', since).order('fire_at').limit(300),
    sb.from('push_reminders').select('sent_at').not('sent_at', 'is', null).order('sent_at', { ascending: false }).limit(1),
  ]);
  const err = dev.error || mine.error || last.error;
  if (err) throw new Error(/push_/.test(err.message) ? 'Tables absentes : exécutez supabase/push.sql dans Supabase.' : `Supabase : ${err.message}`);
  return { deviceId: id, devices: dev.data || [], items: mine.data || [], lastSent: last.data?.[0]?.sent_at || null };
}

export function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && Boolean(VAPID_PUBLIC_KEY);

/** La synchronisation Supabase est active sur cet appareil (prérequis des rappels serveur). */
export const supabaseReady = () => {
  const c = getConfig();
  return isConfigured(c) && providerOf(c) === 'supabase';
};

const keyBytes = (b64url) => {
  const b64 = (b64url + '='.repeat((4 - (b64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : 'Appareil';
  return `${os} · ${new Date().toLocaleDateString('fr-FR')}`;
}

/** Réglages de rappel transmis au serveur (pas d'historique ni de données personnelles). */
const deviceConfig = (c = getReminderConfig()) => ({
  lead: c.lead,
  exact: c.exact !== false,
  morning: c.morning,
  morningTime: c.morningTime,
  evening: c.evening !== false,
  eveningTime: c.eveningTime || '21:00',
  early: Number(c.early) || 0,
  nudge: c.nudge !== false,
  nudgeAfter: Number(c.nudgeAfter) || 15,
  nudgeCount: Number(c.nudgeCount) || 5,
  quiet: c.quiet !== false,
  quietFrom: c.quietFrom || '22:00',
  quietTo: c.quietTo || '07:00',
  quietStrict: Boolean(c.quietStrict),
  endAlert: c.endAlert !== false,
  untimed: c.untimed !== false,
  untimedTimes: c.untimedTimes || ['14:00', '18:00'],
  pushDiscreet: Boolean(c.pushDiscreet),
  deadlineNotified: (c.deadlineNotified || []).slice(-200),
  reportNotified: c.reportNotified || null,
  yearNotified: c.yearNotified || null,
});

async function client() {
  const cfg = getConfig();
  const sb = await getClient(cfg);
  const { data } = await sb.auth.getSession();
  const user = data.session?.user;
  if (!user) throw new Error('Session Supabase expirée : reconnectez la synchronisation.');
  return { sb, user };
}

/** Abonnement push actuel de cet appareil (null s'il n'y en a pas). */
export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) || null;
}

/** Active les rappels serveur sur cet appareil. */
export async function enablePush() {
  if (!pushSupported()) throw new Error("Ce navigateur ne gère pas les notifications push.");
  if (!supabaseReady()) throw new Error('Activez d’abord la synchronisation Supabase (section ci-dessus).');
  let perm = Notification.permission;
  if (perm === 'default') perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications refusées : autorisez-les dans les réglages du site, puis réessayez.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
  await saveDevice(sub);
}

async function saveDevice(sub) {
  const { sb, user } = await client();
  const { error } = await sb
    .from('push_devices')
    .upsert({ id: deviceId(), user_id: user.id, label: deviceLabel(), subscription: sub.toJSON(), config: deviceConfig(), updated_at: new Date().toISOString() });
  if (error) throw new Error(/push_devices/.test(error.message) ? 'Tables absentes : exécutez supabase/push.sql dans Supabase.' : `Supabase : ${error.message}`);
}

/** Désactive les rappels serveur sur cet appareil. */
export async function disablePush() {
  const sub = await currentSubscription();
  try {
    const { sb } = await client();
    await sb.from('push_devices').delete().eq('id', deviceId());
  } finally {
    await sub?.unsubscribe();
  }
}

/**
 * Avant de changer d'utilisateur : retire cet appareil des rappels serveur du compte actuel
 * (l'abonnement du navigateur est gardé ; il sera rattaché au compte de l'utilisateur suivant).
 */
export async function detachDevice() {
  if (!supabaseReady()) return;
  const { sb } = await client();
  await sb.from('push_devices').delete().eq('id', deviceId());
}

/** Identifiants des appareils du compte qui reçoivent les rappels (application fermée). */
export async function pushDeviceIds() {
  if (!supabaseReady()) return [];
  const { sb } = await client();
  const { data, error } = await sb.from('push_devices').select('id');
  if (error) return [];
  return (data || []).map((d) => d.id);
}

/** Arrête les rappels serveur d'un autre appareil du compte (retrait depuis « Appareils »). */
export async function removePushDevice(id) {
  if (!id || !supabaseReady()) return;
  const { sb } = await client();
  await sb.from('push_devices').delete().eq('id', id);
}

/** À l'ouverture : renouvelle l'abonnement s'il a changé et met à jour les réglages de l'appareil. */
export async function refreshDevice() {
  const sub = await currentSubscription();
  if (!sub || !supabaseReady()) return false;
  await saveDevice(sub);
  return true;
}

/** Recalcule et envoie le programme des rappels de chaque appareil abonné du compte. */
export async function syncPushSchedule(state, idx, now = new Date()) {
  if (!supabaseReady()) return 0;
  const { sb } = await client();
  const { data: devices, error } = await sb.from('push_devices').select('id, config');
  if (error) return 0; // tables pas encore créées : rien à faire
  let n = 0;
  for (const d of devices || []) {
    const items = upcomingPushes(state, idx, d.config || {}, now);
    const { error: e } = await sb.rpc('push_replace', { p_device: d.id, p_items: items });
    if (e) throw new Error(`Supabase : ${e.message}`);
    n += items.length;
  }
  localStorage.setItem(SYNCED_KEY, JSON.stringify({ at: new Date().toISOString(), n, devices: (devices || []).length }));
  return n;
}

/** Clés des rappels envoyés par le serveur à cet appareil depuis 2 jours (rappel de secours). */
export async function sentKeys() {
  const { sb } = await client();
  const since = new Date(Date.now() - 50 * 3600000).toISOString();
  const { data, error } = await sb.from('push_reminders').select('key').eq('device_id', deviceId()).not('sent_at', 'is', null).gte('fire_at', since).limit(500);
  if (error) throw new Error(error.message);
  return (data || []).map((r) => r.key);
}

/** Rappel de test : envoyé par le serveur dans la minute, même application fermée. */
export async function sendTestPush() {
  const { sb, user } = await client();
  const fire = new Date(Date.now() + 5000).toISOString();
  const { error } = await sb.from('push_reminders').insert({
    device_id: deviceId(),
    user_id: user.id,
    key: `test:${Date.now()}`,
    fire_at: fire,
    title: 'Time-Out : rappel de test',
    body: 'Les rappels application fermée fonctionnent sur cet appareil.',
    url: './#/today',
  });
  if (error) throw new Error(`Supabase : ${error.message}`);
}
