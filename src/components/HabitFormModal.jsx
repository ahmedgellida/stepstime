import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { uid, useStore } from '../store/store';
import { SeriesScope, SlotList, slotMinutes } from './SlotList';
import { WEEKDAYS } from '../lib/constants';
import { fmtDate, fmtMinutes, minToTime, slotLabel, timeToMin, todayISO } from '../lib/dates';
import { frequencyLabel, leavePeriods, nextOccurrence, spanMinutes } from '../lib/habits';
import { CATEGORY_ORDER, EVENT_CATEGORIES, FREQUENCY_OPTIONS, REMIND_OPTIONS, categoryOf, isEventFrequency, remindDaysOf, typesOf } from '../lib/events';
import { FEASTS } from '../lib/feasts';
import ReligionPicker from './ReligionPicker';
import { allHolidayPeriods, holidaysOf } from '../lib/holidays';
import PauseEditor, { cleanPauses, pausesError } from './PauseEditor';
import { Button, Field, Modal, cx, inputCls } from './ui';
import { ShareWith } from './Share';

export const HABIT_PRESETS = [
  { category: 'routine', kind: 'reading', title: 'Lecture', frequency: 'daily', minutes: 20, time: '22:00', endTime: '22:20' },
  { category: 'routine', kind: 'sport', title: 'Sport', frequency: 'weekly', timesPerWeek: 3, minutes: 45 },
  { category: 'routine', kind: 'study', title: 'Révision', frequency: 'days', days: [0, 1, 2, 3, 4], minutes: 30, time: '20:30', endTime: '21:00' },
  { category: 'routine', kind: 'walk', title: 'Marche', frequency: 'daily', minutes: 30 },
];

/** Ajout / modification d'un événement : catégorie → type → récurrence (ex-« habitude »). */
export default function HabitFormModal({ habit, defaults = {}, onClose }) {
  const { state, actions } = useStore();
  const editing = Boolean(habit);
  const religion = state.settings.religion || '';
  const [f, setF] = useState(() => {
    const base = { title: '', goalId: '', category: 'family', kind: '', feast: '', frequency: 'once', startDate: todayISO(), days: [0, 1, 2, 3, 4], timesPerWeek: 3, minutes: 0, time: '', endTime: '', pauses: [] };
    // Une ancienne habitude n'a pas de catégorie : c'est une Routine.
    const x = { ...base, ...defaults, ...habit, _shared: undefined };
    if (habit) x.category = categoryOf(habit);
    else if (defaults.category === 'routine' && !defaults.frequency) Object.assign(x, { frequency: 'daily', minutes: 20 });
    x.remindDays = remindDaysOf(x);
    // Anciennes habitudes : heure de début + durée → heure de fin déduite.
    if (x.time && !x.endTime && x.minutes) x.endTime = minToTime(timeToMin(x.time) + Number(x.minutes));
    // Horaires par jour (« certains jours ») : ceux enregistrés, sinon l'horaire commun recopié sur chaque jour.
    const dt = {};
    for (let i = 0; i < 7; i++) dt[i] = { time: x.dayTimes?.[i]?.time ?? (x.dayTimes ? '' : x.time || ''), endTime: x.dayTimes?.[i]?.endTime ?? (x.dayTimes ? '' : x.endTime || '') };
    x.dayTimes = dt;
    return { ...x, pauses: (x.pauses || []).map((p) => ({ ...p })) };
  });
  const [error, setError] = useState('');
  // Même événement sur plusieurs dates / créneaux (événement « une seule fois ») : un événement par créneau,
  // reliés par seriesId ; modification et suppression de ce créneau ou de toute la série.
  const [extra, setExtra] = useState([]);
  const series = habit?.seriesId
    ? (state.habits || []).filter((h) => h.seriesId === habit.seriesId).sort((a, b) => `${a.startDate}${a.time || ''}`.localeCompare(`${b.startDate}${b.time || ''}`))
    : [];
  const [scope, setScope] = useState('one');
  const all = editing && scope === 'all' && series.length > 1;
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const auto = f.frequency !== 'weekly' ? spanMinutes(f.time, f.endTime) : null; // durée calculée depuis début → fin
  const sharedCount = state.settings?.habitPauses?.length || 0;
  const T = todayISO();
  const cfg = holidaysOf(state.settings);
  const useShared = f.useSharedPauses !== false;
  const periods = allHolidayPeriods(state.settings).filter((p) => p.to >= T);
  const holidays = periods;
  const leaves = leavePeriods(state.protections).filter((p) => p.yearly || p.to >= T);
  // Case cochée : choix propre à l'événement, sinon le réglage général (page Événements → périodes communes).
  const holOn = f.pauseHolidays ?? (useShared && cfg.enabled && cfg.habits !== false);
  const short = (p) => `${fmtDate(p.from, { day: 'numeric', month: 'short' })}${p.to !== p.from ? `–${fmtDate(p.to, { day: 'numeric', month: 'short' })}` : ''} ${p.label}`;
  const next = (l) => (l.length ? `Prochains : ${l.slice(0, 3).map(short).join(' · ')}${l.length > 3 ? '…' : ''}` : 'Aucun à venir.');
  const addFrom = (v) => {
    const [g, i] = v.split(':');
    const src = { h: holidays, c: leaves }[g]?.[Number(i)];
    if (src) setF((x) => ({ ...x, pauses: [...x.pauses, { from: src.from, to: src.to, label: src.label, yearly: Boolean(src.yearly) }] }));
  };
  const types = typesOf(f.category, religion);
  const isEvent = isEventFrequency(f.frequency);
  const pickCategory = (c) =>
    setF((x) => {
      const y = { ...x, category: c, kind: '', feast: c === 'religious' ? x.feast : '' };
      if (c === 'routine' && isEventFrequency(x.frequency)) Object.assign(y, { frequency: 'daily', remindDays: -1, minutes: x.minutes || 20 });
      if (c !== 'routine' && !isEventFrequency(x.frequency) && !editing) Object.assign(y, { frequency: 'once', remindDays: 1 });
      if (c !== 'religious' && x.frequency === 'feast') y.frequency = 'once';
      return y;
    });
  const pickType = (key) =>
    setF((x) => {
      const t = types.find((y) => y.key === key);
      if (!t) return { ...x, kind: '' };
      const prevLabel = types.find((y) => y.key === x.kind)?.label;
      const title = !x.title.trim() || x.title === prevLabel ? t.label : x.title;
      const y = { ...x, kind: t.key, title, frequency: t.f, feast: t.feast || '', minutes: t.m ?? x.minutes };
      if (t.days) y.days = t.days;
      if (t.time) Object.assign(y, { time: t.time, endTime: t.m ? minToTime(timeToMin(t.time) + t.m) : '' });
      if (t.f === 'days') y.dayTimes = Object.fromEntries(Object.keys(x.dayTimes).map((k) => [k, (y.days || []).includes(Number(k)) ? { time: y.time || '', endTime: y.endTime || '' } : x.dayTimes[k]]));
      if (isEventFrequency(t.f) !== isEventFrequency(x.frequency)) y.remindDays = isEventFrequency(t.f) ? 1 : -1;
      return y;
    });
  const pickFrequency = (v) =>
    setF((x) => {
      const y = { ...x, frequency: v, ...(isEventFrequency(v) !== isEventFrequency(x.frequency) && { remindDays: isEventFrequency(v) ? 1 : -1 }) };
      // Passage à « certains jours » : l'horaire commun est proposé pour chaque jour sans horaire.
      if (v === 'days' && x.time) y.dayTimes = Object.fromEntries(Object.entries(x.dayTimes).map(([k, t]) => [k, t.time ? t : { time: x.time, endTime: x.endTime || '' }]));
      return y;
    });
  const feastOptions = religion && religion !== 'none' ? FEASTS[religion] || [] : Object.values(FEASTS).flat();
  const preview = isEvent && (f.frequency !== 'feast' || f.feast) ? nextOccurrence({ ...f, pauses: [] }, T, 800) : null;
  const toggleDay = (d) =>
    setF((x) => {
      if (x.days?.includes(d)) return { ...x, days: x.days.filter((y) => y !== d) };
      // Jour ajouté sans horaire : reprend celui du dernier jour coché qui en a un.
      const from = [...(x.days || [])].reverse().find((y) => x.dayTimes[y]?.time);
      const dayTimes = !x.dayTimes[d]?.time && from !== undefined ? { ...x.dayTimes, [d]: { ...x.dayTimes[from] } } : x.dayTimes;
      return { ...x, days: [...(x.days || []), d].sort(), dayTimes };
    });
  const setDayTime = (d, k) => (e) => setF((x) => ({ ...x, dayTimes: { ...x.dayTimes, [d]: { ...x.dayTimes[d], [k]: e.target.value } } }));
  const copyToAll = (d) => setF((x) => ({ ...x, dayTimes: Object.fromEntries(Object.keys(x.dayTimes).map((k) => [k, (x.days || []).includes(Number(k)) ? { ...x.dayTimes[d] } : x.dayTimes[k]])) }));
  const perDay = f.frequency === 'days';

  const submit = (e) => {
    e.preventDefault();
    if (!f.title.trim()) return setError('Le libellé est obligatoire.');
    if (isEvent && f.frequency !== 'feast' && !f.startDate) return setError('Indiquez la date de l’événement.');
    if (f.frequency === 'feast' && !f.feast) return setError('Choisissez la fête.');
    if (f.frequency === 'days' && !f.days?.length) return setError('Sélectionnez au moins un jour.');
    const timed = f.frequency !== 'weekly' && !perDay;
    if (timed && f.endTime && !f.time) return setError("Indiquez l'heure de début.");
    if (timed && f.time && f.endTime && !auto) return setError("L'heure de fin doit être différente de l'heure de début.");
    // Horaires par jour : un seul horaire commun s'ils sont tous identiques, sinon dayTimes { jour: { time, endTime } }.
    let perDayData = null;
    if (perDay) {
      const days = [...f.days].sort();
      for (const d of days) {
        const t = f.dayTimes[d] || {};
        if (t.endTime && !t.time) return setError(`${WEEKDAYS[d]} : indiquez l'heure de début.`);
        if (t.time && t.endTime && !spanMinutes(t.time, t.endTime)) return setError(`${WEEKDAYS[d]} : l'heure de fin doit être différente de l'heure de début.`);
      }
      const norm = (d) => ({ time: f.dayTimes[d]?.time || '', endTime: f.dayTimes[d]?.time ? f.dayTimes[d]?.endTime || '' : '' });
      const same = days.every((d) => norm(d).time === norm(days[0]).time && norm(d).endTime === norm(days[0]).endTime);
      const first = norm(days.find((d) => norm(d).time) ?? days[0]);
      perDayData = {
        time: first.time || null,
        endTime: first.time && first.endTime ? first.endTime : null,
        minutes: spanMinutes(first.time, first.endTime) ?? Math.max(0, Number(f.minutes) || 0),
        dayTimes: same ? null : Object.fromEntries(days.map((d) => [d, { time: norm(d).time || null, endTime: norm(d).endTime || null }])),
      };
    }
    const bad = pausesError(f.pauses);
    if (bad) return setError(bad);
    const multi = f.frequency === 'once' ? extra : [];
    for (const [i, x] of multi.entries()) {
      if (!x.date) return setError(`Créneau ${i + 2} : la date est obligatoire.`);
      if (x.endTime && !x.startTime) return setError(`Créneau ${i + 2} : indiquez l'heure de début.`);
    }
    const data = {
      title: f.title.trim(),
      category: f.category,
      kind: f.kind || null,
      feast: f.frequency === 'feast' ? f.feast : null,
      remindDays: Number(f.remindDays),
      ...(isEvent && f.frequency !== 'feast' && { startDate: f.startDate }),
      ...(f.frequency === 'feast' && !editing && { startDate: T }),
      goalId: f.goalId || null, // lien éventuel conservé (plus modifiable depuis la fiche)
      frequency: f.frequency,
      days: f.frequency === 'days' ? f.days : [],
      timesPerWeek: f.frequency === 'weekly' ? Math.min(7, Math.max(1, Number(f.timesPerWeek) || 1)) : null,
      minutes: auto ?? Math.max(0, Number(f.minutes) || 0),
      time: timed && f.time ? f.time : null,
      endTime: timed && f.time && f.endTime ? f.endTime : null,
      dayTimes: null,
      ...perDayData,
      pauses: isEvent ? [] : cleanPauses(f.pauses),
      useSharedPauses: f.useSharedPauses !== false,
      ...(f.pauseHolidays !== undefined && { pauseHolidays: f.pauseHolidays }),
      pauseLeaves: Boolean(f.pauseLeaves),
      countsForGoal: f.countsForGoal !== false,
      fill: Boolean(f.fill),
      sharedWith: habit?.sharedFrom ? [] : f.sharedWith || [],
    };
    const seriesId = multi.length ? habit?.seriesId || uid() : habit?.seriesId || null;
    if (seriesId) data.seriesId = seriesId;
    if (all) {
      // Toute la série : tout sauf la date ; horaire et durée seulement s'ils ont changé.
      const { startDate: _d, time, endTime, minutes, ...common } = data;
      const timeChanged = (time || null) !== (habit.time || null) || (endTime || null) !== (habit.endTime || null) || Number(minutes) !== Number(habit.minutes);
      for (const h of series) if (h.id !== habit.id) actions.updateHabit(h.id, { ...common, ...(timeChanged ? { time, endTime, minutes } : {}) });
    }
    for (const x of multi) {
      actions.addHabit({
        ...data,
        startDate: x.date,
        time: x.startTime || null,
        endTime: x.startTime && x.endTime ? x.endTime : null,
        minutes: slotMinutes(x, data.minutes),
      });
    }
    if (editing) actions.updateHabit(habit.id, data);
    else actions.addHabit(data);
    onClose();
  };

  const seg = (active) =>
    cx(
      'flex-1 rounded px-2 py-1.5 text-xs font-medium transition sm:text-sm',
      active ? 'bg-indigo-600 text-white shadow-sm' : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
    );

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? "Modifier l'événement" : 'Nouvel événement'}
      footer={
        <>
          {editing && (
            <Button
              variant="ghost"
              className="mr-auto !px-2.5 !text-red-600 hover:!bg-red-50 dark:!text-red-400 dark:hover:!bg-red-500/10"
              onClick={() => {
                if (all) {
                  const nt = state.tasks.filter((t) => series.some((h) => h.id === t.habitId)).length;
                  if (!window.confirm(`Supprimer les ${series.length} créneaux de « ${habit.title} » ?${nt ? `\n${nt} tâche${nt > 1 ? 's' : ''} rattachée${nt > 1 ? 's' : ''} ser${nt > 1 ? 'ont' : 'a'} conservée${nt > 1 ? 's' : ''}.` : ''}`)) return;
                  series.forEach((h) => actions.deleteHabit(h.id));
                  onClose();
                  return;
                }
                const others = series.length - 1;
                const tasks = state.tasks.filter((t) => t.habitId === habit.id).length;
                const msg = `Supprimer ${others > 0 ? `ce créneau de « ${habit.title} » (${fmtDate(habit.startDate)}${habit.time ? ` à ${habit.time}` : ''})` : `l’événement « ${habit.title} »${isEventFrequency(habit.frequency) ? ' (toutes ses dates)' : ' et tout son historique'}`} ?${others > 0 ? `\nLes ${others} autre${others > 1 ? 's' : ''} créneau${others > 1 ? 'x' : ''} ne change${others > 1 ? 'nt' : ''} pas.` : ''}${tasks ? `\n${tasks} tâche${tasks > 1 ? 's' : ''} rattachée${tasks > 1 ? 's' : ''} ser${tasks > 1 ? 'ont' : 'a'} conservée${tasks > 1 ? 's' : ''}.` : ''}`;
                if (!window.confirm(msg)) return;
                actions.deleteHabit(habit.id);
                onClose();
              }}
            >
              <Trash2 className="h-4 w-4" /> <span className="max-sm:sr-only">{all ? 'Supprimer la série' : 'Supprimer'}</span>
            </Button>
          )}
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="habit-form" className="max-sm:flex-1 max-sm:justify-center">
            {editing
              ? all
                ? `Enregistrer (${series.length} créneaux)`
                : 'Enregistrer'
              : f.frequency === 'once' && extra.length
                ? `Ajouter (${extra.length + 1} créneaux)`
                : 'Ajouter'}
          </Button>
        </>
      }
    >
      <form id="habit-form" onSubmit={submit} className="space-y-4">
        {series.length > 1 && (
          <SeriesScope
            index={series.findIndex((h) => h.id === habit.id)}
            total={series.length}
            when={`${fmtDate(habit.startDate, { weekday: 'short', day: 'numeric', month: 'short' })}${habit.time ? ` · ${slotLabel(habit.time, habit.minutes)}` : ''}`}
            scope={scope}
            setScope={setScope}
            allText="Libellé, catégorie, type, rappel, remplissage, et l’horaire ou la durée s’ils sont modifiés, s’appliquent à tous les créneaux ; chaque créneau garde sa date. Supprimer efface toute la série."
          />
        )}
        <div>
          <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">Catégorie</span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {CATEGORY_ORDER.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => pickCategory(c)}
                className={cx(
                  'flex items-center gap-1.5 rounded-lg border px-2 py-2 text-left text-xs font-medium transition sm:py-1.5 sm:text-sm',
                  f.category === c
                    ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                    : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                )}
              >
                <span aria-hidden>{EVENT_CATEGORIES[c].emoji}</span>
                <span className="truncate">{EVENT_CATEGORIES[c].label}</span>
              </button>
            ))}
          </div>
          <span className="mt-1 block text-[11px] text-zinc-400">{EVENT_CATEGORIES[f.category].hint}</span>
        </div>

        {f.category === 'religious' && !religion && <ReligionPicker />}
        {types.length > 0 && (
          <Field label="Type d’événement">
            <select className={inputCls} value={f.kind || ''} onChange={(e) => pickType(e.target.value)}>
              <option value="">— Personnalisé —</option>
              {types.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.e} {t.label}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label="Libellé">
          <input
            className={inputCls}
            value={f.title}
            onChange={set('title')}
            placeholder={
              { family: 'Ex. : Anniversaire de Sara, Mariage de Youssef…', health: 'Ex. : Rendez-vous cardiologue…', accounting: 'Ex. : Déclaration TVA de mars…', finance: 'Ex. : Publication des résultats…', taxes: 'Ex. : Taxe d’habitation de la maison…', car: 'Ex. : Visite technique de la Clio…', religious: 'Ex. : Aïd al-Fitr…', routine: 'Ex. : Lire 20 pages, Sport, Révision…' }[f.category] ||
              'Ex. : Renouveler le passeport…'
            }
            autoFocus={!editing}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Récurrence">
            <select className={inputCls} value={f.frequency} onChange={(e) => pickFrequency(e.target.value)}>
              {FREQUENCY_OPTIONS.filter((o) => o.value !== 'feast' || f.category === 'religious' || f.frequency === 'feast').map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          {isEvent && f.frequency !== 'feast' && (
            <Field label={f.frequency === 'once' ? 'Date' : f.frequency === 'yearly' ? 'Date (jour et mois repris chaque année)' : 'Première date'}>
              <input type="date" className={inputCls} value={f.startDate || ''} onChange={set('startDate')} />
            </Field>
          )}
          {f.frequency === 'feast' && (
            <Field label="Fête">
              <select className={inputCls} value={f.feast || ''} onChange={set('feast')}>
                <option value="">— Choisir —</option>
                {feastOptions.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.emoji} {x.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        {isEvent && (
          <p className="-mt-2 text-xs text-zinc-500">
            {frequencyLabel(f)}
            {preview ? ` · prochaine fois : ${fmtDate(preview, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}` : f.frequency === 'once' && f.startDate && f.startDate < T ? ' · date passée' : ''}
            {f.frequency === 'feast' && religion === 'islam' ? ' (date estimée, peut varier d’un jour selon l’observation de la lune)' : ''}
          </p>
        )}

        {perDay && (
          <div>
            <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">Jours et horaires</span>
            <div className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {WEEKDAYS.map((d, i) => {
                const on = f.days?.includes(i);
                const t = f.dayTimes[i] || {};
                const span = spanMinutes(t.time, t.endTime);
                return (
                  <div key={d} className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5', !on && 'opacity-60')}>
                    <label className="flex w-20 shrink-0 cursor-pointer items-center gap-2 text-sm font-medium">
                      <input type="checkbox" checked={Boolean(on)} onChange={() => toggleDay(i)} />
                      {d}
                    </label>
                    {on ? (
                      <>
                        <input type="time" aria-label={`${d} : début`} className={cx(inputCls, '!w-[6.5rem] !py-1')} value={t.time || ''} onChange={setDayTime(i, 'time')} />
                        <span className="text-xs text-zinc-400">→</span>
                        <input type="time" aria-label={`${d} : fin`} className={cx(inputCls, '!w-[6.5rem] !py-1')} value={t.endTime || ''} onChange={setDayTime(i, 'endTime')} />
                        <span className="text-[11px] tabular-nums text-zinc-500">{span ? fmtMinutes(span) : ''}</span>
                        {t.time && f.days.length > 1 && (
                          <button type="button" className="ml-auto text-[11px] text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => copyToAll(i)} title="Appliquer cet horaire à tous les jours cochés">
                            Copier sur tous
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-zinc-400">—</span>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-zinc-500">Cochez les jours, puis indiquez les heures de chacun (facultatives). Chaque créneau est réservé dans le plan, avec un rappel.</p>
          </div>
        )}
        {f.frequency === 'weekly' && (
          <Field label="Nombre de fois par semaine" hint="N'importe quels jours : la série compte les semaines où l'objectif est atteint.">
            <input type="number" min="1" max="7" className={inputCls} value={f.timesPerWeek} onChange={set('timesPerWeek')} />
          </Field>
        )}

        {perDay ? (
          !f.days?.some((d) => f.dayTimes[d]?.time) && (
            <Field label="Durée (min)" hint="Sans horaire, indiquez seulement la durée.">
              <input type="number" min="0" step="5" className={inputCls} value={f.minutes} onChange={set('minutes')} />
            </Field>
          )
        ) : (
        <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Début">
            <input type="time" className={inputCls} value={f.time || ''} onChange={set('time')} disabled={f.frequency === 'weekly'} />
          </Field>
          <Field label="Fin">
            <input type="time" className={inputCls} value={f.endTime || ''} onChange={set('endTime')} disabled={f.frequency === 'weekly'} />
          </Field>
          <Field label="Durée (min)" className="col-span-2 sm:col-span-1">
            <input
              type="number"
              min="0"
              step="5"
              className={cx(inputCls, auto != null && 'bg-zinc-50 text-zinc-500 dark:bg-zinc-800/60')}
              value={auto ?? f.minutes}
              onChange={set('minutes')}
              readOnly={auto != null}
              title={auto != null ? 'Calculée à partir des heures de début et de fin' : undefined}
            />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-zinc-500">
          {f.frequency === 'weekly'
            ? 'Pas d’horaire fixe pour « X fois / semaine » : indiquez seulement la durée.'
            : auto != null
              ? `Durée calculée automatiquement : ${fmtMinutes(auto)}. Ce créneau est réservé dans le plan, avec un rappel.`
              : 'Horaires facultatifs : renseignez le début et la fin, la durée se calcule toute seule.'}
        </p>
        {f.frequency === 'once' && (
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <p className="col-span-full -mb-1 text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {extra.length ? `Créneau 1 : ${f.startDate ? fmtDate(f.startDate, { weekday: 'long', day: 'numeric', month: 'long' }) : 'date à choisir'}${f.time ? ` · ${slotLabel(f.time, auto ?? f.minutes)}` : ''}` : 'Autres dates (facultatif)'}
            </p>
            <SlotList
              base={{ date: f.startDate, startTime: f.time, minutes: auto ?? f.minutes }}
              extra={extra}
              setExtra={setExtra}
              taken={series.filter((h) => (h.time || '') === (f.time || '')).map((h) => h.startDate)}
              editing={editing}
              what="L’événement sera créé"
            />
          </div>
        )}
        </>
        )}

        <label className="flex cursor-pointer items-start gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
          <input type="checkbox" className="mt-0.5 accent-indigo-600" checked={Boolean(f.fill)} onChange={(e) => setF((x) => ({ ...x, fill: e.target.checked }))} />
          <span>
            <span className="font-medium">Remplissage par des tâches élémentaires</span>
            <span className="block text-xs text-zinc-500">
              Pendant cet événement, « Remplir » (planning) peut placer des sessions courtes de vos tâches à programmer. Nécessite une heure de début et de fin.
            </span>
          </span>
        </label>

        <Field label="Rappel" hint={isEvent ? 'Notification à l’heure du résumé du matin.' : 'Les routines ont déjà leur rappel à l’heure de début ; vous pouvez ajouter un rappel à l’avance.'}>
          <select className={inputCls} value={f.remindDays} onChange={set('remindDays')}>
            {REMIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>

        {!isEvent && (
        <div>
          <span className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">Périodes sans cet événement (facultatif)</span>
          <span className="mb-2 block text-[11px] text-zinc-400">Vacances, voyage, ramadan… : l'événement n'est ni proposé ni compté, et la série n'est pas cassée.</span>
          <PauseEditor pauses={f.pauses} onChange={(pauses) => setF((x) => ({ ...x, pauses }))} />
          {holidays.length + leaves.length > 0 && (
            <select className={cx(inputCls, 'mt-2 text-sm')} value="" onChange={(e) => addFrom(e.target.value)} aria-label="Ajouter une période à partir d'un jour férié ou d'un congé">
              <option value="">+ Période à partir d’un jour férié ou d’un congé…</option>
              {holidays.length > 0 && (
                <optgroup label="Jours fériés">
                  {holidays.map((p, i) => <option key={p.id} value={`h:${i}`}>{short(p)}</option>)}
                </optgroup>
              )}
              {leaves.length > 0 && (
                <optgroup label="Mes congés (Solde-time)">
                  {leaves.map((p, i) => <option key={i} value={`c:${i}`}>{short(p)}{p.yearly ? ' (chaque année)' : ''}</option>)}
                </optgroup>
              )}
            </select>
          )}

          <span className="mb-1 mt-4 block text-xs font-medium text-zinc-600 dark:text-zinc-400">Pas d’événement non plus pendant :</span>
          <div className="space-y-2 rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={holOn} onChange={(e) => setF((x) => ({ ...x, pauseHolidays: e.target.checked }))} />
              <span className="min-w-0">
                Les jours fériés{cfg.bridges ? ' et les ponts' : ''}
                <span className="block truncate text-xs text-zinc-500">{next(holidays)}</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={Boolean(f.pauseLeaves)} onChange={(e) => setF((x) => ({ ...x, pauseLeaves: e.target.checked }))} />
              <span className="min-w-0">
                Mes congés
                <span className="block truncate text-xs text-zinc-500">
                  {leaves.length ? next(leaves) : 'Aucun congé saisi : ajoutez-les dans « Solde-time » → temps protégés (dates, journée entière).'}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={useShared} onChange={(e) => setF((x) => ({ ...x, useSharedPauses: e.target.checked }))} />
              <span className="min-w-0">
                Les périodes communes à toutes les routines
                <span className="block text-xs text-zinc-500">
                  {sharedCount ? `${sharedCount === 1 ? '1 période' : `${sharedCount} périodes`} (page Événements → « Périodes communes »).` : 'Aucune pour l’instant (page Événements → « Périodes communes »).'}
                </span>
              </span>
            </label>
          </div>
        </div>
        )}

        <ShareWith kind="event" itemId={habit?.id} value={f.sharedWith} onChange={(v) => setF((x) => ({ ...x, sharedWith: v }))} sharedFrom={habit?.sharedFrom} />
        {error && <p className="text-sm text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}
