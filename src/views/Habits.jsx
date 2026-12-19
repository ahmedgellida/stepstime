import { useMemo, useState } from 'react';

const ORDER_KEY = 'stepstime-events-order';
const defaultOrder = () => localStorage.getItem(ORDER_KEY) || (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches ? 'date' : 'category');
import { useGoalColor } from '../lib/useGoalColor';
import { Archive, ArchiveRestore, CalendarClock, CalendarOff, Check, Flame, ListTodo, Pencil, Plus, Repeat, Sparkles, Trash2, Trophy } from 'lucide-react';
import { useStore, useUI } from '../store/store';
import { WEEKDAYS } from '../lib/constants';
import { activePause, atDate, doneDates, effectiveHabits, frequencyLabel, habitStats, inPause, isScheduled, nextOccurrence, pauseEnd, pauseLabel, timeLabel } from '../lib/habits';
import { CATEGORY_ORDER, EVENT_CATEGORIES, categoryOf, eventEmoji, isEventFrequency, typesOf } from '../lib/events';
import { FEASTS, RELIGIONS } from '../lib/feasts';
import { ReligionPrompt } from '../components/ReligionPicker';
import { addDays, fmtDate, fmtMinutes, startOfWeek, todayISO } from '../lib/dates';
import { CheckButton } from '../components/HabitCheck';
import { HABIT_PRESETS } from '../components/HabitFormModal';
import PauseEditor, { cleanPauses, pausesError } from '../components/PauseEditor';
import { confirmHoliday, holidayList, holidayPauses, holidaysOf, religiousSupported } from '../lib/holidays';
import { Button, Card, EmptyState, IconButton, Modal, SectionTitle, cx, inputCls } from '../components/ui';
import { SharedBadge } from '../components/Share';

const WEEKS = 12;

/** Calendrier des 12 dernières semaines (colonnes = semaines, lignes = jours). Un clic coche / décoche un jour passé. */
function HabitCalendar({ habit, done }) {
  const { actions } = useStore();
  const T = todayISO();
  const first = addDays(startOfWeek(T), -7 * (WEEKS - 1));
  const weeks = Array.from({ length: WEEKS }, (_, w) => addDays(first, 7 * w));
  return (
    <div className="flex gap-2">
      <div className="flex flex-col gap-[3px] pt-[1px] text-[9px] leading-[12px] text-zinc-400">
        {WEEKDAYS.map((d, i) => (
          <span key={d} className={cx('h-3', i % 2 && 'invisible')}>
            {d.slice(0, 1)}
          </span>
        ))}
      </div>
      <div className="flex gap-[3px] overflow-x-auto">
        {weeks.map((ws) => (
          <div key={ws} className="flex flex-col gap-[3px]">
            {Array.from({ length: 7 }, (_, i) => {
              const d = addDays(ws, i);
              const future = d > T;
              const before = d < (habit.startDate || '0000');
              const isDone = done?.has(d);
              const expected = isScheduled(habit, d) && habit.frequency !== 'weekly';
              const state = future || before ? 'none' : isDone ? 'done' : expected && d !== T ? 'missed' : 'free';
              return (
                <button
                  key={d}
                  type="button"
                  disabled={future || before}
                  onClick={() => actions.toggleHabit(habit.id, d, habit.minutes)}
                  title={`${fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' })} : ${isDone ? 'fait' : future ? 'à venir' : before ? 'avant la création' : state === 'missed' ? 'manqué' : 'non fait'}`}
                  className={cx(
                    'h-3 w-3 rounded-[3px] transition',
                    state === 'done' && 'bg-emerald-500 hover:bg-emerald-600',
                    state === 'missed' && 'bg-zinc-300 hover:bg-emerald-300 dark:bg-zinc-600',
                    state === 'free' && 'bg-zinc-100 hover:bg-emerald-200 dark:bg-zinc-800',
                    state === 'none' && 'bg-transparent ring-1 ring-inset ring-zinc-100 dark:ring-zinc-800',
                    d === T && 'ring-2 ring-indigo-400'
                  )}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tâches rattachées à l'événement (ex. : tâches à faire pendant le temps « Travail », cadeau d'anniversaire…). */
function HabitTasks({ habit }) {
  const { state, actions } = useStore();
  const { openModal } = useUI();
  const T = todayISO();
  const [showDone, setShowDone] = useState(false);
  const all = state.tasks.filter((t) => t.habitId === habit.id);
  const open = all.filter((t) => t.status !== 'done').sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.startTime || '').localeCompare(b.startTime || ''));
  const doneList = all.filter((t) => t.status === 'done');
  const add = () => {
    let d = T;
    for (let i = 0; i < 14 && !isScheduled(habit, d); i++) d = addDays(d, 1);
    const hd = atDate(habit, d);
    openModal('task', { defaults: { habitId: habit.id, goalId: habit.goalId || '', date: d, startTime: hd.time || null, ...(hd.minutes ? { estimatedMinutes: hd.minutes } : {}) } });
  };
  const list = showDone ? [...open, ...doneList] : open;
  return (
    <div className="mt-4">
      <div className="mb-1.5 flex items-center gap-2">
        <ListTodo className="h-3.5 w-3.5 text-zinc-400" />
        <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-300">Tâches</span>
        <span className="text-[11px] text-zinc-400">
          {open.length} à faire{doneList.length ? ` · ${doneList.length} terminée${doneList.length > 1 ? 's' : ''}` : ''}
        </span>
        {doneList.length > 0 && (
          <button type="button" className="text-[11px] text-zinc-500 underline-offset-2 hover:underline" onClick={() => setShowDone((v) => !v)}>
            {showDone ? 'masquer les terminées' : 'voir les terminées'}
          </button>
        )}
        <button type="button" onClick={add} className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10">
          <Plus className="h-3.5 w-3.5" /> Tâche
        </button>
      </div>
      {list.length > 0 && (
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {list.map((t) => {
            const isDone = t.status === 'done';
            const late = !isDone && t.date && t.date < T;
            return (
              <li key={t.id} className="flex items-center gap-2 rounded-md border border-zinc-200 px-2 py-1.5 text-sm dark:border-zinc-800">
                <button
                  type="button"
                  title={isDone ? 'Rouvrir' : 'Marquer comme terminée'}
                  onClick={() => actions.setTaskStatus(t.id, isDone ? 'planned' : 'done')}
                  className={cx('flex h-4 w-4 shrink-0 items-center justify-center rounded-full border', isDone ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-zinc-300 hover:border-emerald-400 dark:border-zinc-600')}
                >
                  {isDone && <Check className="h-3 w-3" strokeWidth={3} />}
                </button>
                <button type="button" onClick={() => openModal('task', { task: t })} className={cx('min-w-0 flex-1 truncate text-left', isDone && 'text-zinc-400 line-through')}>
                  {t.title}
                </button>
                <span className={cx('shrink-0 text-[11px] tabular-nums', late ? 'text-red-600 dark:text-red-400' : 'text-zinc-400')}>
                  {t.date ? `${fmtDate(t.date, { day: 'numeric', month: 'short' })}${t.startTime ? ` ${t.startTime}` : ''}` : 'à programmer'}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {!all.length && (
        <p className="hidden text-[11px] text-zinc-400 sm:block">
          {isEventFrequency(habit.frequency) ? 'Aucune tâche : préparez l’événement (cadeau, documents, réservation…).' : 'Aucune tâche : ajoutez celles à faire pendant ce temps (ex. : dossiers, révisions).'}
        </p>
      )}
    </div>
  );
}

/** « aujourd'hui », « demain », « dans 12 j », « dans 3 mois »… */
export function inDaysLabel(n) {
  if (n == null) return '';
  if (n === 0) return "aujourd'hui";
  if (n === 1) return 'demain';
  if (n < 60) return `dans ${n} j`;
  return `dans ${Math.round(n / 30.4)} mois`;
}

/** Pastille de catégorie d'un événement. */
export function CategoryBadge({ habit, className }) {
  const c = EVENT_CATEGORIES[categoryOf(habit)];
  return <span className={cx('inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset', c.badge, className)}>{c.label}</span>;
}

function HabitCard({ habit, done }) {
  const goalColorOf = useGoalColor();
  const { state, idx, actions } = useStore();
  const { openModal } = useUI();
  const T = todayISO();
  const st = habitStats(habit, done, T);
  const goal = habit.goalId ? idx.goalById[habit.goalId] : null;
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  const canToday = isScheduled(habit, T);
  return (
    <Card className={cx('p-3.5 sm:p-4', habit.archived && 'opacity-60')}>
      <div className="flex items-start gap-3">
        {!habit.archived && canToday && <CheckButton habit={habit} date={T} done={st.doneToday} />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span aria-hidden className="shrink-0">{eventEmoji(habit, state.settings.religion)}</span>
            {goal && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: goalColorOf(goal) }} />}
            <h3 className="truncate font-semibold" title={habit.title}>{habit.title}</h3>
            <SharedBadge item={habit} />
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {[frequencyLabel(habit), timeLabel(habit), habit.minutes ? fmtMinutes(habit.minutes) : null, goal?.title].filter(Boolean).join(' · ')}
          </p>
          {!habit.archived && activePause(habit, T) && (
            <p className="mt-1 inline-block rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
              En pause{activePause(habit, T).label ? ` (${activePause(habit, T).label})` : ''} jusqu'au {fmtDate(pauseEnd(habit, T), { day: 'numeric', month: 'long' })}
            </p>
          )}
          {habit.pauses?.length > 0 && !activePause(habit, T) && (
            <p className="mt-0.5 text-[11px] text-zinc-400">{habit.pauses.length === 1 ? '1 période sans cet événement' : `${habit.pauses.length} périodes sans cet événement`}</p>
          )}
        </div>
        <div className="flex shrink-0">
          <IconButton title="Modifier" onClick={() => openModal('habit', { habit })}>
            <Pencil />
          </IconButton>
          <IconButton title={habit.archived ? 'Réactiver' : 'Archiver (mettre en pause)'} onClick={() => actions.updateHabit(habit.id, { archived: !habit.archived })}>
            {habit.archived ? <ArchiveRestore /> : <Archive />}
          </IconButton>
          <IconButton
            title="Supprimer"
            className="hover:!text-red-600"
            onClick={() => window.confirm(`Supprimer « ${habit.title} » et tout son historique ?`) && actions.deleteHabit(habit.id)}
          >
            <Trash2 />
          </IconButton>
        </div>
      </div>

      {st.event ? (
        <div className="mt-3 flex items-center gap-3 rounded-lg bg-indigo-50 px-3 py-2 sm:mt-4 sm:py-2.5 dark:bg-indigo-500/10">
          <CalendarClock className="h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-300" />
          <div className="min-w-0 flex-1">
            {st.next ? (
              <>
                <div className="font-display text-sm font-bold text-indigo-900 sm:text-base dark:text-indigo-100">
                  {fmtDate(st.next, { weekday: 'long', day: 'numeric', month: 'long', year: st.next.slice(0, 4) === T.slice(0, 4) ? undefined : 'numeric' })}
                </div>
                <div className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
                  Prochaine fois, {inDaysLabel(st.inDays)}
                  {st.last ? ` · dernière : ${fmtDate(st.last, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
                </div>
              </>
            ) : (
              <div className="text-sm text-zinc-500">{st.last ? `Passé (${fmtDate(st.last, { day: 'numeric', month: 'long', year: 'numeric' })})` : 'Aucune date à venir'}</div>
            )}
          </div>
        </div>
      ) : (
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-amber-50 px-2 py-2 dark:bg-amber-500/10">
          <div className="flex items-center justify-center gap-1 text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
            <Flame className="h-4 w-4" />
            {st.current}
          </div>
          <div className="text-[10px] text-zinc-500">Série ({st.unit}s)</div>
        </div>
        <div className="rounded-lg bg-zinc-50 px-2 py-2 dark:bg-zinc-800/60">
          <div className="flex items-center justify-center gap-1 text-lg font-semibold tabular-nums">
            <Trophy className="h-4 w-4 text-zinc-400" />
            {st.best}
          </div>
          <div className="text-[10px] text-zinc-500">Record</div>
        </div>
        <div className="rounded-lg bg-zinc-50 px-2 py-2 dark:bg-zinc-800/60">
          <div className="text-lg font-semibold tabular-nums">{st.rate == null ? '—' : `${st.rate} %`}</div>
          <div className="text-[10px] text-zinc-500">{habit.frequency === 'weekly' ? 'Réussite 4 sem.' : 'Réussite 30 j'}</div>
        </div>
      </div>
      )}
      {habit.frequency === 'weekly' && (
        <p className="mt-2 text-xs text-zinc-500">
          Cette semaine : <span className="font-medium text-zinc-700 dark:text-zinc-200">{st.thisWeek} / {st.target}</span>
          {st.thisWeek >= st.target ? ' ✓' : ''}
        </p>
      )}

      {!habit.archived && <HabitTasks habit={habit} />}

      {!st.event && (
        <div className="mt-4">
          <HabitCalendar habit={habit} done={done} />
          <p className="mt-1.5 text-[10px] text-zinc-400">
            {done?.size || 0} fois au total · cliquez une case pour corriger un jour passé
          </p>
        </div>
      )}
    </Card>
  );
}

/** Jours fériés du Maroc et ponts : activation, effets, exclusions, décalages, rappel de la veille. */
function HolidaysEditor({ value, onChange, settings }) {
  const T = todayISO();
  const off = new Set(value.off || []);
  const list = holidayList({ ...settings, holidays: value }, T, true).filter((h) => h.to >= T && h.from <= addDays(T, 365));
  const set = (patch) => onChange({ ...value, ...patch });
  const toggle = (key) => set({ off: off.has(key) ? [...off].filter((k) => k !== key) : [...off, key] });
  const shift = (id, d) => {
    const n = Math.max(-2, Math.min(2, (value.shift?.[id] || 0) + d));
    const next = { ...(value.shift || {}) };
    if (n) next[id] = n;
    else delete next[id];
    set({ shift: next });
  };
  const day = (iso) => fmtDate(iso, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const confirmed = new Set(value.confirmed || []);
  const confirm = (id) => onChange(confirmHoliday({ ...settings, holidays: value }, id, !confirmed.has(id)));
  const mini = 'rounded border border-zinc-200 px-1.5 text-xs dark:border-zinc-700';
  const chk = (k, label, def = true) => (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={def ? value[k] !== false : Boolean(value[k])} onChange={(e) => set({ [k]: e.target.checked })} />
      {label}
    </label>
  );
  const KIND = {
    bridge: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  };
  return (
    <div className="space-y-3 rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800">
      <div>
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" checked={Boolean(value.enabled)} onChange={(e) => set({ enabled: e.target.checked })} />
          Jours fériés du Maroc
        </label>
        <p className="mt-0.5 text-xs text-zinc-500">Fêtes nationales et religieuses, ajoutées automatiquement chaque année.</p>
        {value.enabled && (
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 pl-6">
            {chk('habits', 'Routines en pause')}
            {chk('tasks', 'Bloquer aussi les tâches')}
            {chk('bridges', 'Ponts (vendredi après un jeudi férié, lundi avant un mardi férié)', false)}
          </div>
        )}
      </div>
      {value.enabled && (
        <>
          <label className="flex flex-wrap items-center gap-2">
            <input type="checkbox" checked={value.eve !== false} onChange={(e) => set({ eve: e.target.checked })} />
            Rappel la veille à
            <input type="time" className={inputCls} style={{ width: '7rem' }} value={value.eveTime || '19:00'} disabled={value.eve === false} onChange={(e) => set({ eveTime: e.target.value || '19:00' })} />
            <span className="text-xs text-zinc-500">(si les rappels sont activés)</span>
          </label>
          <p className="text-xs text-zinc-500">Les 12 prochains mois (décochez pour ignorer) :</p>
          <ul className="max-h-72 divide-y divide-zinc-100 overflow-y-auto rounded border border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
            {list.map((h) => (
              <li key={h.id} className={cx('px-2 py-1.5', off.has(h.key) && 'opacity-50')}>
                <div className="flex items-center gap-2">
                  <input type="checkbox" checked={!off.has(h.key)} onChange={() => toggle(h.key)} aria-label={`Inclure ${h.label}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block">
                      {h.label}
                      {KIND[h.kind] && <span className={cx('ml-1.5 rounded px-1 text-[10px]', KIND[h.kind])}>pont</span>}
                    </span>
                    <span className="text-xs text-zinc-500">
                      {day(h.from)}
                      {h.to !== h.from && ` → ${fmtDate(h.to, { weekday: 'short', day: 'numeric', month: 'short' })}`}
                      {h.religious && (h.confirmed ? ' · date confirmée' : h.shift ? ` · décalée de ${h.shift > 0 ? '+' : ''}${h.shift} j, à confirmer` : ' · date estimée')}
                      {h.key === 'fitr' && !h.confirmed && settings?.ramadan?.shift?.[`ramadan-${h.id.slice(5)}`] ? (
                        <span className="block text-[11px] text-zinc-400">Suit le début du Ramadan (réglé page Solde-time)</span>
                      ) : null}
                    </span>
                  </span>
                  {!off.has(h.key) && (
                    <span className="flex shrink-0 flex-wrap justify-end gap-1">
                      {h.religious && !h.confirmed && (
                        <>
                          <button type="button" className={mini} onClick={() => shift(h.id, -1)} title="Un jour plus tôt">
                            −1 j
                          </button>
                          <button type="button" className={mini} onClick={() => shift(h.id, 1)} title="Un jour plus tard">
                            +1 j
                          </button>
                        </>
                      )}
                      {h.religious && (
                        <button
                          type="button"
                          className={cx(mini, confirmed.has(h.id) && 'border-emerald-300 text-emerald-700 dark:border-emerald-700 dark:text-emerald-300')}
                          onClick={() => confirm(h.id)}
                          title={confirmed.has(h.id) ? 'Revenir à une date estimée' : 'La date annoncée officiellement est celle-ci'}
                        >
                          {confirmed.has(h.id) ? '✓ Confirmée' : 'Date confirmée'}
                        </button>
                      )}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-zinc-500">
            {religiousSupported()
              ? 'Fêtes religieuses : dates calculées sur le calendrier hégirien, à ± 1 jour près ; ajustez-les dès l’annonce officielle (observation du croissant).'
              : 'Ce navigateur ne sait pas calculer le calendrier hégirien : seules les fêtes nationales sont ajoutées.'}
          </p>
        </>
      )}
    </div>
  );
}

/** Périodes communes à toutes les routines (vacances, voyage…), enregistrées dans les paramètres (synchronisés). */
function SharedPausesModal({ onClose }) {
  const { state, actions } = useStore();
  const [pauses, setPauses] = useState(() => (state.settings.habitPauses || []).map((p) => ({ ...p })));
  const [error, setError] = useState('');
  const [hol, setHol] = useState(() => holidaysOf(state.settings));
  const optedOut = (state.habits || []).filter((h) => !h.archived && h.useSharedPauses === false);
  const save = () => {
    const bad = pausesError(pauses);
    if (bad) return setError(bad);
    actions.updateSettings({ habitPauses: cleanPauses(pauses).sort((a, b) => a.from.localeCompare(b.from)), holidays: hol });
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Périodes communes (routines et tâches)"
      footer={
        <>
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" onClick={save}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-zinc-500">
          Vacances, voyage, jours fériés… : pendant ces périodes, aucune routine n'est proposée ni rappelée et les séries ne sont pas cassées (les événements datés — anniversaires, déclarations… — restent maintenus). Si « tâches aussi » est coché, ces journées deviennent du temps protégé : le plan n'y place aucune tâche et celles déjà prévues vous sont proposées ailleurs.
        </p>
        <PauseEditor pauses={pauses} onChange={setPauses} placeholder="Ex. : Voyage, Congé annuel" taskOption />
        <HolidaysEditor value={hol} onChange={setHol} settings={state.settings} />
        {optedOut.length > 0 && (
          <p className="text-xs text-zinc-500">Non concernées (réglage dans leur fiche) : {optedOut.map((h) => h.title).join(', ')}.</p>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

/** Exemples d'ajout rapide : un par catégorie, puis les routines. */
const QUICK = [
  ['family', 'birthday'],
  ['family', 'wedding'],
  ['health', 'doctor'],
  ['accounting', 'vatmonthly'],
  ['finance', 'results'],
  ['taxes', 'housingtax'],
  ['car', 'inspection'],
];
const quickDefaults = (category, key) => {
  const t = typesOf(category).find((x) => x.key === key);
  return { category, kind: t.key, title: t.label, frequency: t.f, ...(t.m && { minutes: t.m }), _e: t.e };
};

/** Événements des 30 prochains jours (datés), du plus proche au plus lointain. */
function Upcoming({ habits, religion }) {
  const { openModal } = useUI();
  const T = todayISO();
  const list = habits
    .filter((h) => isEventFrequency(h.frequency))
    .map((h) => ({ h, d: nextOccurrence(h, T, 30) }))
    .filter((x) => x.d)
    .sort((a, b) => a.d.localeCompare(b.d) || a.h.title.localeCompare(b.h.title));
  if (!list.length) return null;
  return (
    <Card className="p-4">
      <SectionTitle icon={CalendarClock}>À venir (30 jours)</SectionTitle>
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {list.map(({ h, d }) => {
          const n = Math.round((new Date(d) - new Date(T)) / 864e5);
          return (
            <li key={h.id}>
              <button type="button" onClick={() => openModal('habit', { habit: h })} className="flex w-full items-center gap-3 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                <span className="w-24 shrink-0 text-xs tabular-nums text-zinc-500">{fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                <span aria-hidden>{eventEmoji(h, religion)}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{h.title}</span>
                <CategoryBadge habit={h} className="hidden sm:inline-flex" />
                <span className={cx('w-20 shrink-0 text-right text-xs font-medium', n <= 1 ? 'text-indigo-600 dark:text-indigo-300' : 'text-zinc-500')}>{inDaysLabel(n)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export default function Habits() {
  const { state, actions } = useStore();
  const { openModal } = useUI();
  const [showArchived, setShowArchived] = useState(false);
  const [sharedOpen, setSharedOpen] = useState(false);
  const [cat, setCat] = useState('all');
  // Ordre d'affichage : prochaines dates en premier (téléphone par défaut) ou par catégorie.
  const [order, setOrderState] = useState(defaultOrder);
  const setOrder = (o) => {
    localStorage.setItem(ORDER_KEY, o);
    setOrderState(o);
  };
  const own = state.settings.habitPauses || [];
  const religion = state.settings.religion || '';
  const T0 = todayISO();
  const holidays = holidayPauses(state.settings, 'habits', T0);
  const shared = holidays.length ? [...own, ...holidays] : own;
  const sharedNow = shared.find((p) => inPause(p, T0));
  const sharedNext = own.filter((p) => !p.yearly && p.from > T0).sort((a, b) => a.from.localeCompare(b.from))[0];
  const nextHoliday = holidays.find((p) => p.from > T0);
  const done = useMemo(() => doneDates(state.habitLogs), [state.habitLogs]);
  const habits = effectiveHabits(state);
  const active = habits.filter((h) => !h.archived);
  const archived = habits.filter((h) => h.archived);
  const count = (c) => active.filter((h) => categoryOf(h) === c).length;
  const shown = cat === 'all' ? active : active.filter((h) => categoryOf(h) === cat);
  const groups = CATEGORY_ORDER.map((c) => [c, shown.filter((h) => categoryOf(h) === c)]).filter(([, l]) => l.length);
  // Par date : événements à venir triés par prochaine date, puis passés / sans date, puis routines.
  const byDate = useMemo(() => {
    const ev = [];
    const past = [];
    const routines = [];
    for (const h of shown) {
      const st = habitStats(h, done[h.id], T0);
      if (!st.event) routines.push(h);
      else if (st.next) ev.push([st.next, h]);
      else past.push(h);
    }
    ev.sort((a, b) => a[0].localeCompare(b[0]));
    return [
      ['next', 'Prochaines dates', ev.map(([, h]) => h)],
      ['past', 'Passés ou sans date à venir', past],
      ['routines', 'Routines', routines],
    ].filter(([, , l]) => l.length);
  }, [shown, done, T0]);

  // Fêtes de la religion du profil pas encore ajoutées.
  const haveFeast = new Set((state.habits || []).filter((h) => h.feast).map((h) => h.feast));
  const missingFeasts = religion && religion !== 'none' ? (FEASTS[religion] || []).filter((x) => !haveFeast.has(x.key)) : [];
  const addFeasts = () => {
    if (!window.confirm(`Ajouter ${missingFeasts.length} fête${missingFeasts.length > 1 ? 's' : ''} (${RELIGIONS[religion].label}) : ${missingFeasts.map((x) => x.label).join(', ')} ?`)) return;
    for (const x of missingFeasts) actions.addHabit({ title: x.label, category: 'religious', kind: x.key, feast: x.key, frequency: 'feast', days: [], timesPerWeek: null, minutes: 0, time: null, endTime: null, pauses: [], remindDays: 1, goalId: null });
    setCat('religious');
  };

  const chip = (active) =>
    cx(
      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition',
      active ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm' : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
    );

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="hidden max-w-2xl sm:block">
          <h1 className="text-2xl font-bold tracking-tight">Événements</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Famille et amis, santé, comptabilité, finance, impôts, voiture, fêtes religieuses et routines : chaque événement a sa récurrence (une fois, chaque mois, chaque année…) et son rappel. Un événement avec une heure réserve son créneau : le plan n'y place pas de tâche.
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <Button className="max-sm:flex-1 max-sm:justify-center" onClick={() => setSharedOpen(true)} title="Périodes sans routines (vacances, voyage…)">
            <CalendarOff className="h-4 w-4" /> Périodes communes{own.length ? ` (${own.length})` : ''}
          </Button>
          <Button variant="primary" className="max-sm:flex-1 max-sm:justify-center" onClick={() => openModal('habit', cat !== 'all' ? { defaults: { category: cat } } : undefined)}>
            <Plus className="h-4 w-4" /> Nouvel événement
          </Button>
        </div>
      </div>

      <ReligionPrompt />

      {sharedNow ? (
        <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          <CalendarOff className="h-4 w-4 shrink-0" />
          <span>
            Routines en pause{sharedNow.label ? ` (${sharedNow.label})` : ''} jusqu'au {fmtDate(pauseEnd({ pauses: [], _shared: shared }, T0), { day: 'numeric', month: 'long' })} : rien à cocher, les séries sont préservées
            {(sharedNow.holiday ? sharedNow.tasks : sharedNow.tasks !== false) ? ', et aucune tâche n’est planifiée.' : '.'}
          </span>
        </div>
      ) : (
        (sharedNext || nextHoliday) && (
          <p className="text-xs text-zinc-500">
            {sharedNext && `Prochaine période commune : ${pauseLabel(sharedNext)}. `}
            {nextHoliday && `Prochain ${nextHoliday.kind === 'bridge' ? 'pont' : 'jour férié'} : ${nextHoliday.label}, ${fmtDate(nextHoliday.from, { weekday: 'long', day: 'numeric', month: 'long' })}.`}
          </p>
        )
      )}
      {sharedOpen && <SharedPausesModal onClose={() => setSharedOpen(false)} />}

      <Upcoming habits={active} religion={religion} />

      <div role="radiogroup" aria-label="Ordre d'affichage" className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 sm:inline-grid dark:bg-zinc-800/60">
        {[
          ['date', 'Par date'],
          ['category', 'Par catégorie'],
        ].map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={order === k}
            onClick={() => setOrder(k)}
            className={cx('rounded-md px-3 py-1.5 text-xs font-semibold transition', order === k ? 'bg-white text-indigo-700 shadow-sm dark:bg-zinc-900 dark:text-indigo-300' : 'text-zinc-500')}
          >
            {l}
          </button>
        ))}
      </div>

      <div className="-mx-4 flex flex-nowrap gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>*]:shrink-0 [&>*]:whitespace-nowrap items-center">
        <button type="button" className={chip(cat === 'all')} onClick={() => setCat('all')}>
          Tous <span className="opacity-70">{active.length}</span>
        </button>
        {CATEGORY_ORDER.map((c) => (
          <button key={c} type="button" className={chip(cat === c)} onClick={() => setCat(c)}>
            <span aria-hidden>{EVENT_CATEGORIES[c].emoji}</span> {EVENT_CATEGORIES[c].label}
            {count(c) > 0 && <span className="opacity-70">{count(c)}</span>}
          </button>
        ))}
      </div>

      {missingFeasts.length > 0 && (cat === 'all' || cat === 'religious') && (
        <div className="flex flex-col gap-3 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm sm:flex-row sm:items-center dark:border-cyan-500/30 dark:bg-cyan-500/10">
          <span className="flex min-w-0 flex-1 items-start gap-2 text-cyan-900 dark:text-cyan-100">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-cyan-700 dark:text-cyan-300" />
            {missingFeasts.length} fête{missingFeasts.length > 1 ? 's' : ''} ({RELIGIONS[religion].label}) à ajouter, avec leur date calculée chaque année et un rappel la veille.
          </span>
          <Button size="sm" variant="primary" onClick={addFeasts}>
            <Plus className="h-3.5 w-3.5" /> Ajouter les fêtes de ma religion
          </Button>
        </div>
      )}

      {shown.length && order === 'date' ? (
        byDate.map(([k, label, list]) => (
          <section key={k}>
            <SectionTitle>
              {label} ({list.length})
            </SectionTitle>
            <div className="grid gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
              {list.map((h) => (
                <HabitCard key={h.id} habit={h} done={done[h.id]} />
              ))}
            </div>
          </section>
        ))
      ) : groups.length ? (
        groups.map(([c, list]) => (
          <section key={c}>
            <SectionTitle>
              <span aria-hidden className="mr-1">{EVENT_CATEGORIES[c].emoji}</span>
              {EVENT_CATEGORIES[c].label} ({list.length})
            </SectionTitle>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {list.map((h) => (
                <HabitCard key={h.id} habit={h} done={done[h.id]} />
              ))}
            </div>
          </section>
        ))
      ) : (
        <EmptyState
          icon={Repeat}
          title={cat === 'all' ? 'Aucun événement' : `Aucun événement « ${EVENT_CATEGORIES[cat].label} »`}
          text={cat === 'all' ? 'Ajoutez un anniversaire, un rendez-vous, une déclaration à faire ou une routine de 10 à 20 minutes par jour.' : EVENT_CATEGORIES[cat].hint}
        />
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-zinc-500">Exemples :</span>
        {QUICK.map(([c, k]) => {
          const { _e, ...q } = quickDefaults(c, k);
          return (
            <Button key={k} size="sm" variant="ghost" onClick={() => openModal('habit', { defaults: q })}>
              <span aria-hidden>{_e}</span> {q.title}
            </Button>
          );
        })}
        {HABIT_PRESETS.map((q) => (
          <Button key={q.title} size="sm" variant="ghost" onClick={() => openModal('habit', { defaults: q })}>
            <Plus className="h-3 w-3" /> {q.title}
          </Button>
        ))}
      </div>

      {archived.length > 0 && (
        <section>
          <SectionTitle
            icon={Archive}
            action={
              <Button size="sm" variant="ghost" onClick={() => setShowArchived((v) => !v)}>
                {showArchived ? 'Masquer' : 'Afficher'}
              </Button>
            }
          >
            Archivés ({archived.length})
          </SectionTitle>
          {showArchived && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {archived.map((h) => (
                <HabitCard key={h.id} habit={h} done={done[h.id]} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
