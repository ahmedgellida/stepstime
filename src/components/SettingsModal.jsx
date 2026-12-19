import { useEffect, useRef, useState } from 'react';
import { Bell, ChevronDown, UserRound, CloudUpload, Database, Download, FlaskConical, FolderOpen, Laptop, Palette, RotateCcw, Sparkles, Timer, Upload } from 'lucide-react';
import { isDemoId } from '../lib/seed';
import { useStore, migrate } from '../store/store';
import { downloadBackup, folderPermission, forgetFolder, fsSupported, getFolder, pickFolder, writeBackup } from '../lib/backup';
import { Button, Field, Modal, cx, inputCls } from './ui';
import SyncSection from './SyncSection';
import ReminderSection from './ReminderSection';
import { DeviceSection, themeMode } from './DeviceExtras';
import { dayNoticeOn } from '../lib/dayNotice';
import { getReminderConfig } from '../lib/reminders';
import { getConfig, isConfigured } from '../lib/sync';
import { getAiKey, providerName } from '../lib/ai';
import AiSection from './AiSection';
import { AccountSection, displayName } from './Account';
import { registry } from '../lib/profiles';

function BackupSection() {
  const { state, actions } = useStore();
  const cfg = state.settings.backup;
  const info = state.backupInfo;
  const [folder, setFolder] = useState(null);
  const [msg, setMsg] = useState('');
  const supported = fsSupported();
  const setCfg = (patch) => actions.updateSettings({ backup: { ...cfg, ...patch } });

  useEffect(() => {
    if (supported) getFolder().then(setFolder);
  }, [supported]);

  const save = async (handle) => {
    try {
      if ((await folderPermission(handle, true)) !== 'granted') return setMsg('Accès au dossier refusé.');
      const file = await writeBackup(handle, state, cfg.keep);
      actions.recordBackup({ at: new Date().toISOString(), file, folder: handle.name });
      setMsg(`Sauvegardé : ${handle.name}/${file}`);
    } catch (e) {
      setMsg(`Échec de la sauvegarde : ${e.message}`);
    }
  };

  const choose = async () => {
    try {
      const handle = await pickFolder();
      setFolder(handle);
      await save(handle);
    } catch (e) {
      if (e.name !== 'AbortError') setMsg(`Impossible d'utiliser ce dossier : ${e.message}`);
    }
  };

  return (
    <section>
      <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        <CloudUpload className="h-3.5 w-3.5" /> Sauvegarde automatique sur Drive
      </h4>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-indigo-600" checked={cfg.enabled} onChange={(e) => setCfg({ enabled: e.target.checked })} />
        Activer la sauvegarde automatique
      </label>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Fréquence">
          <select className={inputCls} value={cfg.intervalDays} onChange={(e) => setCfg({ intervalDays: Number(e.target.value) })}>
            <option value={1}>Quotidienne</option>
            <option value={7}>Hebdomadaire</option>
            <option value={14}>Toutes les 2 semaines</option>
          </select>
        </Field>
        <Field label="Sauvegardes conservées">
          <select className={inputCls} value={cfg.keep} onChange={(e) => setCfg({ keep: Number(e.target.value) })}>
            {[4, 8, 12, 26, 52].map((n) => (
              <option key={n} value={n}>{n} dernières</option>
            ))}
          </select>
        </Field>
      </div>

      {supported ? (
        <div className="mt-3 space-y-2 rounded-lg bg-zinc-50 p-3 text-xs dark:bg-zinc-800/60">
          <div>
            Dossier : <span className="font-medium">{folder ? folder.name : 'non choisi'}</span>
            {!folder && (
              <span className="block text-zinc-500">
                Choisissez <span className="font-mono">G:\Mon Drive\app1\sauvegardes</span> : Google Drive pour ordinateur le synchronise
                automatiquement.
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={choose}>
              <FolderOpen className="h-3.5 w-3.5" /> {folder ? 'Changer de dossier' : 'Choisir le dossier'}
            </Button>
            {folder && (
              <>
                <Button size="sm" variant="primary" onClick={() => save(folder)}>
                  <CloudUpload className="h-3.5 w-3.5" /> Sauvegarder maintenant
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await forgetFolder();
                    setFolder(null);
                  }}
                >
                  Oublier le dossier
                </Button>
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          Ce navigateur ne permet pas d'écrire dans un dossier. Utilisez Chrome ou Edge pour la sauvegarde automatique ; sinon un rappel
          vous proposera de télécharger le fichier à la fréquence choisie.
        </p>
      )}
      <p className="mt-2 text-xs text-zinc-500">
        Dernière sauvegarde :{' '}
        {info?.lastAt
          ? `${new Date(info.lastAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })} · ${info.folder}/${info.file}`
          : 'jamais'}
      </p>
      {msg && <p className="mt-1 text-xs text-zinc-500">{msg}</p>}
    </section>
  );
}

const FOLD_KEY = 'stepstime-settings-open';

/** Section repliable des paramètres : icône, titre, état en une ligne ; une seule ouverte à la fois. */
function Fold({ id, open, setOpen, icon: Icon, title, hint, children }) {
  const on = open === id;
  return (
    <div className={cx('rounded-xl border transition', on ? 'border-indigo-200 dark:border-indigo-500/30' : 'border-zinc-200 dark:border-zinc-800')}>
      <button
        type="button"
        aria-expanded={on}
        onClick={() => setOpen(on ? null : id)}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
      >
        <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', on ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300')}>
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          {hint && <span className="block truncate text-[11px] text-zinc-500">{hint}</span>}
        </span>
        <ChevronDown className={cx('h-4 w-4 shrink-0 text-zinc-400 transition-transform', on && 'rotate-180')} />
      </button>
      {/* Le titre propre à chaque section est masqué : il est déjà dans la ligne repliable. */}
      {on && <div className="border-t border-zinc-100 px-3 pb-3 pt-3 dark:border-zinc-800 [&>section>h4:first-child]:hidden">{children}</div>}
    </div>
  );
}

export default function SettingsModal({ onClose, section = null }) {
  const { state, actions } = useStore();
  const [s, setS] = useState({
    focusMin: state.settings.focusMin,
    breakMin: state.settings.breakMin,
    longBreakMin: state.settings.longBreakMin,
  });
  const [msg, setMsg] = useState('');
  const fileRef = useRef(null);
  const [open, setOpenState] = useState(() => section || sessionStorage.getItem(FOLD_KEY) || null);
  const setOpen = (id) => {
    setOpenState(id);
    if (id) sessionStorage.setItem(FOLD_KEY, id);
    else sessionStorage.removeItem(FOLD_KEY);
  };
  const rc = getReminderConfig();
  const theme = { manual: 'Thème manuel', system: 'Thème comme l’appareil', time: 'Thème selon l’heure' }[themeMode()] || 'Thème manuel';
  const syncCfg = getConfig();
  const hints = {
    account:
      (isConfigured(syncCfg) ? `${displayName(state.settings, syncCfg) || 'Connecté'} · ${syncCfg.email || 'GitHub'}` : 'Non connecté · se connecter ou créer un compte') +
      (registry().list.length > 1 ? ` · ${registry().list.length} utilisateurs` : ''),
    focus: `Focus ${s.focusMin} min · pause ${s.breakMin} min · longue ${s.longBreakMin} min`,
    device: `${theme} · « Ma journée » ${dayNoticeOn() ? 'activée' : 'désactivée'}`,
    reminders: rc.enabled ? `Activés · matin ${rc.morning ? rc.morningTime : 'non'} · soir ${rc.evening !== false ? rc.eveningTime || '21:00' : 'non'}` : 'Désactivés sur cet appareil',
    sync: isConfigured(syncCfg) ? 'Synchronisation configurée' : 'Non configurée : données sur cet appareil seulement',
    ai: getAiKey() ? `${providerName()} · clé enregistrée sur cet appareil` : 'Aucune clé : facultatif',
    backup: state.settings.backup?.enabled ? `Activée · dernière : ${state.backupInfo?.lastAt ? new Date(state.backupInfo.lastAt).toLocaleDateString('fr-FR') : 'jamais'}` : 'Désactivée',
    data: 'Exporter, importer, exemple, tout effacer',
  };
  const set = (k) => (e) => setS((x) => ({ ...x, [k]: Math.max(1, Number(e.target.value) || 1) }));

  const importJson = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = migrate(JSON.parse(await file.text()));
      if (!data) throw new Error('format');
      actions.importData({ ...data, activeTimer: null });
      setMsg('Sauvegarde importée.');
    } catch {
      setMsg('Fichier invalide : sauvegarde non reconnue.');
    }
    e.target.value = '';
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Paramètres"
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Fermer</Button>
          <Button
            variant="primary"
            onClick={() => {
              actions.updateSettings(s);
              onClose();
            }}
          >
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <Fold id="account" open={open} setOpen={setOpen} icon={UserRound} title="Mon compte" hint={hints.account}>
          <AccountSection />
        </Fold>

        <Fold id="focus" open={open} setOpen={setOpen} icon={Timer} title="Mode Focus (Pomodoro)" hint={hints.focus}>
        <section>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Mode Focus (Pomodoro)</h4>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Focus (min)">
              <input type="number" min="1" className={inputCls} value={s.focusMin} onChange={set('focusMin')} />
            </Field>
            <Field label="Pause (min)">
              <input type="number" min="1" className={inputCls} value={s.breakMin} onChange={set('breakMin')} />
            </Field>
            <Field label="Pause longue">
              <input type="number" min="1" className={inputCls} value={s.longBreakMin} onChange={set('longBreakMin')} />
            </Field>
          </div>
          <p className="mt-1.5 text-[11px] text-zinc-400">Une pause longue est proposée tous les 4 cycles de focus. Pensez à « Enregistrer » en bas.</p>
        </section>
        </Fold>

        <Fold id="device" open={open} setOpen={setOpen} icon={Palette} title="Cet appareil" hint={hints.device}>
          <DeviceSection />
        </Fold>

        <Fold id="reminders" open={open} setOpen={setOpen} icon={Bell} title="Rappels et notifications" hint={hints.reminders}>
          <ReminderSection />
        </Fold>

        <Fold id="sync" open={open} setOpen={setOpen} icon={Laptop} title="Synchronisation PC ↔ téléphone" hint={hints.sync}>
          <SyncSection />
        </Fold>

        <Fold id="ai" open={open} setOpen={setOpen} icon={Sparkles} title="Assistant IA" hint={hints.ai}>
          <AiSection />
        </Fold>

        <Fold id="backup" open={open} setOpen={setOpen} icon={CloudUpload} title="Sauvegarde sur Drive" hint={hints.backup}>
          <BackupSection />
        </Fold>

        <Fold id="data" open={open} setOpen={setOpen} icon={Database} title="Données" hint={hints.data}>
        <section>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Données (stockées dans ce navigateur)</h4>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => downloadBackup(state)}>
              <Download className="h-3.5 w-3.5" /> Exporter (JSON)
            </Button>
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> Importer / restaurer
            </Button>
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={importJson} />
            {state.goals.some((g) => isDemoId(g.id)) ? (
              <Button
                size="sm"
                onClick={() => {
                  if (window.confirm("Retirer les objectifs d'exemple (avec leurs étapes, tâches et temps) ? Vos propres objectifs sont conservés.")) {
                    actions.clearDemo();
                    setMsg("Objectifs d'exemple retirés.");
                  }
                }}
              >
                <FlaskConical className="h-3.5 w-3.5" /> Retirer l'exemple
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => {
                  actions.loadDemo();
                  setMsg("3 objectifs d'exemple ajoutés : retirez-les ici quand vous voulez.");
                }}
              >
                <FlaskConical className="h-3.5 w-3.5" /> Charger un exemple
              </Button>
            )}
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                if (
                  window.confirm(
                    'Tout effacer (objectifs, tâches, temps, revues, activités et réglages) ? Exportez une sauvegarde avant. Si la synchronisation est active, vos autres appareils seront aussi effacés.'
                  )
                ) {
                  actions.resetData();
                  setMsg('Toutes les données ont été effacées.');
                }
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Tout effacer
            </Button>
          </div>
          {msg && <p className="mt-2 text-xs text-zinc-500">{msg}</p>}
        </section>
        </Fold>
      </div>
    </Modal>
  );
}
