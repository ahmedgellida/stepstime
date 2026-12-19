import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarPlus, Check, Clock, LayoutDashboard, Lock, Moon, Pause, Play, Repeat, Sun, Sunrise, Target, Route, ClipboardCheck } from 'lucide-react';
import SwipeRow from '../components/SwipeRow';
import { postponeWithUndo, toggleDoneWithUndo } from '../components/Toast';
import { useStore, useUI } from '../store/store';
import { fmtDate, fmtMinutes, minToTime, timeToMin, todayISO } from '../lib/dates';
import { commitmentIntervals, effectiveProtections, protectedIntervals, weekdayOf } from '../lib/capacity';
import { commitmentsOn, ramadanIntervals } from '../lib/ramadan';
import { prayerIntervals } from '../lib/prayer';
import { doneDates, habitsForDay } from '../lib/habits';
import { EVENT_CATEGORIES, categoryOf, eventEmoji } from '../lib/events';
import { goalColor } from '../lib/chartColors';
import { MonthPriorities } from '../components/Priorities';
import DeadlineCard from '../components/Deadlines';
import { Button, Card, cx } from '../components/ui';
import { AccountChip, displayName } from '../components/Account';
import { ContactRequestsBanner } from '../components/Contacts';
import { IncomingSharesList, SharedBadge } from '../components/Share';

const isOpen = (t) => t.status !== 'done' && t.status !== 'postponed';
const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

function greeting(min) {
  if (min < 12 * 60) return { text: 'Bonjour', icon: Sunrise };
  if (min < 18 * 60) return { text: 'Bon après-midi', icon: Sun };
  return { text: 'Bonsoir', icon: Moon };
}

/** Écran d'accueil « Aujourd'hui » : ce qu'il y a à faire maintenant, puis la journée heure par heure. */
export default function Today() {
  const { state, idx, actions } = useStore();
  const { navigate, openModal } = useUI();
  const [now, setNow] = useState(nowMinutes);
  useEffect(() => {
    const i = setInterval(() => setNow(nowMinutes()), 30000);
    return () => clearInterval(i);
  }, []);

  const T = todayISO();
  const theme = state.theme === 'dark' ? 'dark' : 'light';
  const colorOf = (goalId) => goalColor(state.goals, goalId, theme);

  const tasks = useMemo(() => state.tasks.filter((t) => t.date === T && t.status !== 'postponed'), [state.tasks, T]);
  const timed = tasks.filter((t) => t.startTime).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const untimed = tasks.filter((t) => !t.startTime);
  const habits = habitsForDay(state, T);
  const hDone = doneDates(state.habitLogs);
  const habitDone = (h) => hDone[h.id]?.has(T);

  const open = tasks.filter(isOpen);
  const leftMin = open.reduce((s, t) => s + Math.max(0, (t.estimatedMinutes || 0) - (idx.actualByTask[t.id] || 0)), 0);
  const habitsLeft = habits.filter((h) => !habitDone(h)).length;

  // Carte « maintenant » : chronomètre en cours, tâche en cours d'horaire, prochaine tâche, ou tâche sans horaire.
  const running = state.activeTimer ? idx.taskById[state.activeTimer.taskId] : null;
  const endOf = (t) => timeToMin(t.startTime) + (t.estimatedMinutes || 30);
  const current = timed.find((t) => isOpen(t) && timeToMin(t.startTime) <= now && now < endOf(t));
  const next = timed.find((t) => isOpen(t) && timeToMin(t.startTime) > now);
  const late = timed.filter((t) => isOpen(t) && endOf(t) <= now);
  const focus = running
    ? { task: running, label: 'En cours', tone: 'indigo' }
    : current
      ? { task: current, label: `Maintenant · jusqu'à ${minToTime(endOf(current))}`, tone: 'indigo' }
      : next
        ? { task: next, label: `Ensuite · ${next.startTime} (dans ${fmtMinutes(timeToMin(next.startTime) - now)})`, tone: 'zinc' }
        : untimed.find(isOpen)
          ? { task: untimed.find(isOpen), label: "À faire aujourd'hui", tone: 'zinc' }
          : null;

  // Journée : tâches, habitudes à heure fixe, prières, plages protégées et activités obligatoires.
  const dayStart = timeToMin(state.settings.dayStart || '06:00');
  const dayEnd = timeToMin(state.settings.dayEnd || '23:00');
  const rows = useMemo(() => {
    const out = [];
    for (const t of timed) out.push({ kind: 'task', start: timeToMin(t.startTime), end: endOf(t), task: t });
    for (const h of habits.filter((x) => x.time)) out.push({ kind: 'habit', start: timeToMin(h.time), end: timeToMin(h.time) + (h.minutes || 15), habit: h });
    const blocks = [
      ...prayerIntervals(T, state.settings).map(([a, b, p]) => ({ a, b, title: p.title.replace('Prière — ', 'Prière · '), icon: 'prayer' })),
      ...protectedIntervals(effectiveProtections(state), T).map(([a, b, p]) => ({ a, b, title: p.title || 'Temps protégé', icon: 'lock' })),
      ...ramadanIntervals(T, state.settings).map(([a, b, p]) => ({ a, b, title: p.title, icon: 'prayer' })),
      ...commitmentIntervals(commitmentsOn(state.commitments || [], T, state.settings), weekdayOf(T)).map(([a, b, c]) => ({ a, b, title: c.title, icon: 'busy' })),
    ];
    for (const x of blocks) {
      const a = Math.max(x.a, dayStart);
      const b = Math.min(x.b, dayEnd);
      if (b > a) out.push({ kind: 'block', start: a, end: b, title: x.title, icon: x.icon });
    }
    return out.sort((p, q) => p.start - q.start || (p.kind === 'block') - (q.kind === 'block'));
  }, [timed, habits, T, state.settings, state.protections, state.commitments, dayStart, dayEnd]); // eslint-disable-line react-hooks/exhaustive-deps
  const nowIndex = rows.findIndex((r) => r.start > now);
  const showNow = now >= dayStart && now <= dayEnd;

  const g = greeting(now);
  const userName = displayName(state.settings);
  const addTask = () => openModal('task', { defaults: { date: T } });
  const toggleTask = (t) => actions.setTaskStatus(t.id, t.status === 'done' ? 'planned' : 'done');

  return (
    <div className="mx-auto max-w-3xl space-y-4 sm:space-y-6">
      <header>
        <div className="flex items-center justify-between gap-3">
          <h1 className="flex min-w-0 items-center gap-2 text-xl font-bold tracking-tight sm:text-2xl">
            <g.icon className="h-5 w-5 shrink-0 text-amber-500" aria-hidden="true" />
            <span className="truncate">
              {g.text}
              {userName ? `, ${userName}` : ''}
            </span>
          </h1>
          <AccountChip className="shrink-0 lg:hidden" />
        </div>
        <p className="mt-0.5 text-sm text-zinc-500 sm:mt-1">
          <span className="font-medium first-letter:uppercase sm:block">
            <span className="inline-block first-letter:uppercase">{fmtDate(T, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          </span>
          <span className="sm:hidden"> · </span>
          {open.length ? `${open.length} tâche${open.length > 1 ? 's' : ''} · ${fmtMinutes(leftMin)} restantes` : tasks.length ? "Toutes les tâches du jour sont terminées" : 'Aucune tâche prévue'}
          {habits.length > 0 && ` · ${habitsLeft ? `${habitsLeft} événement${habitsLeft > 1 ? 's' : ''} à faire` : 'événements faits'}`}
        </p>
      </header>

      <ContactRequestsBanner />
      <IncomingSharesList />

      {/* Maintenant / ensuite */}
      {focus ? (
        <FocusCard
          focus={focus}
          goal={idx.goalById[focus.task.goalId]}
          color={colorOf(focus.task.goalId)}
          running={running?.id === focus.task.id}
          spent={idx.actualByTask[focus.task.id] || 0}
          onStart={() => actions.startTimer(focus.task.id)}
          onDone={() => actions.setTaskStatus(focus.task.id, 'done')}
          onOpen={() => navigate('planner')}
        />
      ) : null}

      {late.length > 0 && (
        <p className="-mt-2 text-xs text-amber-700 dark:text-amber-400">
          {late.length} tâche{late.length > 1 ? 's' : ''} de ce matin non terminée{late.length > 1 ? 's' : ''} : cochez-la{late.length > 1 ? 's' : ''} ou replanifiez depuis le planificateur.
        </p>
      )}

      {/* La journée */}
      <section>
        <Card className="space-y-1.5 p-3 sm:space-y-2 sm:p-4">
          <div className="mb-1 flex items-center justify-between">
            <h2 className="text-base font-semibold text-zinc-800 dark:text-zinc-100">Ma journée</h2>
            <button type="button" onClick={() => navigate('planner')} className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
              Planificateur <ArrowRight className="inline h-3 w-3" />
            </button>
          </div>
          {rows.length === 0 && <p className="px-4 py-6 text-center text-sm text-zinc-500">Aucun horaire aujourd'hui.</p>}
          {rows.map((r, i) => (
            <div key={`${r.kind}-${i}`}>
              {showNow && i === nowIndex && <NowLine now={now} />}
              <SwipeRow
                enabled={Boolean(r.task)}
                done={r.task?.status === 'done'}
                onRight={r.task ? () => toggleDoneWithUndo(actions, r.task) : null}
                onLeft={r.task && r.task.status !== 'done' ? () => postponeWithUndo(actions, r.task) : null}
              >
              <TimelineRow row={r} now={now} color={r.task ? colorOf(r.task.goalId) : null} goal={r.task ? idx.goalById[r.task.goalId] : null}
                done={r.task ? r.task.status === 'done' : r.habit ? habitDone(r.habit) : false}
                active={r.task && running?.id === r.task.id}
                onToggle={r.task ? () => toggleTask(r.task) : r.habit ? () => actions.toggleHabit(r.habit.id, T, r.habit.minutes) : null}
                onStart={r.task && isOpen(r.task) ? () => actions.startTimer(r.task.id) : null}
              />
              </SwipeRow>
            </div>
          ))}
          {showNow && rows.length > 0 && nowIndex === -1 && <NowLine now={now} />}
        </Card>
      </section>

      {/* Sans horaire */}
      {untimed.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-zinc-700 dark:text-zinc-200">Sans horaire</h2>
          <Card className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {untimed.map((t) => (
              <SwipeRow key={t.id} done={t.status === 'done'} onRight={() => toggleDoneWithUndo(actions, t)} onLeft={t.status !== 'done' ? () => postponeWithUndo(actions, t) : null}>
                <TaskLine task={t} goal={idx.goalById[t.goalId]} color={colorOf(t.goalId)} active={running?.id === t.id}
                  onToggle={() => toggleTask(t)} onStart={isOpen(t) ? () => actions.startTimer(t.id) : null} />
              </SwipeRow>
            ))}
          </Card>
        </section>
      )}

      {/* Événements du jour */}
      {habits.length > 0 && (
        <section>
          <h2 className="mb-2 flex items-center justify-between text-sm font-semibold text-zinc-700 dark:text-zinc-200">
            Événements
            <button type="button" className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => navigate('habits')}>
              Tout voir
            </button>
          </h2>
          <div className="flex flex-wrap gap-2">
            {habits.map((h) => {
              const d = habitDone(h);
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => actions.toggleHabit(h.id, T, h.minutes)}
                  className={cx(
                    'flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors',
                    d
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
                  )}
                >
                  <span className={cx('flex h-4 w-4 items-center justify-center rounded-full border', d ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-zinc-300 dark:border-zinc-600')}>
                    {d && <Check className="h-3 w-3" />}
                  </span>
                  {h.title}
                  {h.time && <span className="text-xs text-zinc-400">{h.endTime ? `${h.time}–${h.endTime}` : h.time}</span>}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Échéances et priorités */}
      <DeadlineCard />
      {(state.goals.length > 0 || (state.priorities || []).length > 0) && <MonthPriorities />}

      <div className="flex flex-wrap gap-2 pt-2">
        <Button size="sm" variant="ghost" onClick={() => navigate('dashboard')}>
          <LayoutDashboard className="h-4 w-4" /> Vue d'ensemble
        </Button>
        <Button size="sm" variant="ghost" onClick={addTask}>
          <CalendarPlus className="h-4 w-4" /> Ajouter une tâche aujourd'hui
        </Button>
        <Button size="sm" variant="ghost" onClick={() => navigate('habits')}>
          <Repeat className="h-4 w-4" /> Mes événements
        </Button>
        <Button size="sm" variant="ghost" onClick={() => navigate('goals')}>
          <Target className="h-4 w-4" /> Mes objectifs
        </Button>
        <Button size="sm" variant="ghost" onClick={() => navigate('plan')}>
          <Route className="h-4 w-4" /> Plan long terme
        </Button>
        <Button size="sm" variant="ghost" onClick={() => navigate('review')}>
          <ClipboardCheck className="h-4 w-4" /> Revue hebdo
        </Button>
      </div>
    </div>
  );
}

function FocusCard({ focus, goal, color, running, spent, onStart, onDone, onOpen }) {
  const t = focus.task;
  return (
    <Card className="overflow-hidden">
      <div className="h-1" style={{ background: color }} />
      <div className="p-4 sm:p-5">
        <div className={cx('text-xs font-semibold uppercase tracking-wide', focus.tone === 'indigo' ? 'text-indigo-600 dark:text-indigo-400' : 'text-zinc-500')}>
          {running && <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-indigo-500" />}
          {focus.label}
        </div>
        <button type="button" onClick={onOpen} className="mt-0.5 block text-left text-base font-semibold leading-snug hover:underline sm:mt-1 sm:text-lg">
          {t.title}
        </button>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-500">
          {goal && (
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: color }} />
              {goal.title}
            </span>
          )}
          <span className="flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" /> {fmtMinutes(t.estimatedMinutes)}
            {spent > 0 && ` · ${fmtMinutes(spent)} faites`}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 sm:mt-4">
          {!running && (
            <Button variant="primary" onClick={onStart}>
              <Play className="h-4 w-4" /> Démarrer
            </Button>
          )}
          {running && (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300">
              <Pause className="h-4 w-4" /> Chronomètre en cours (en bas de l'écran)
            </span>
          )}
          <Button onClick={onDone}>
            <Check className="h-4 w-4" /> Terminer
          </Button>
        </div>
      </div>
    </Card>
  );
}

function NowLine({ now }) {
  return (
    <div className="relative flex items-center gap-2 py-0.5">
      <span className="text-[11px] font-semibold tabular-nums text-rose-500">{minToTime(now)}</span>
      <span className="h-px flex-1 bg-rose-400" />
      <span className="h-2 w-2 rounded-full bg-rose-500" />
    </div>
  );
}

function TimelineRow({ row, now, color, goal, done, active, onToggle, onStart }) {
  const past = row.end <= now;
  const time = (
    <span className="w-11 shrink-0 pt-2.5 text-xs font-medium tabular-nums text-zinc-500">
      {minToTime(row.start)}
    </span>
  );
  if (row.kind === 'block') {
    return (
      <div className={cx('flex items-start gap-3 text-sm', past && 'opacity-50')}>
        {time}
        <span className="mt-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-dashed border-zinc-200 px-3 py-1.5 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          {row.icon === 'lock' ? <Lock className="h-3.5 w-3.5 shrink-0" /> : row.icon === 'prayer' ? <Moon className="h-3.5 w-3.5 shrink-0" /> : <Clock className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{row.title}</span>
          <span className="ml-auto shrink-0 text-xs tabular-nums">→ {minToTime(row.end)}</span>
        </span>
      </div>
    );
  }
  // Emoji du type (pas l'emoji générique des routines, déjà signalées par l'icône de répétition).
  const title = row.task ? row.task.title : categoryOf(row.habit) === 'routine' && !row.habit.kind ? row.habit.title : `${eventEmoji(row.habit)} ${row.habit.title}`;
  const tag = row.task ? goal?.title : [EVENT_CATEGORIES[categoryOf(row.habit)].label, row.habit.minutes ? fmtMinutes(row.habit.minutes) : null].filter(Boolean).join(' · ');
  const extra = row.task ? fmtMinutes(row.task.estimatedMinutes) : null;
  return (
    <div className="flex items-start gap-3">
      {time}
      <div
        className={cx(
          'flex min-w-0 flex-1 items-start gap-3 rounded-lg border border-l-4 border-zinc-200 bg-white px-3 py-2.5 transition-colors dark:border-zinc-800 dark:bg-zinc-800/40',
          active && 'bg-indigo-50 dark:bg-indigo-500/10',
          past && !active && !done && 'bg-amber-50/50 dark:bg-amber-500/5'
        )}
        style={{ borderLeftColor: row.task ? color || '#3B82F6' : '#10B981' }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-label={done ? 'Marquer comme non fait' : 'Marquer comme fait'}
          className={cx(
            'mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors',
            done ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-zinc-300 bg-white hover:border-indigo-500 dark:border-zinc-600 dark:bg-transparent'
          )}
        >
          {done && <Check className="h-3 w-3" strokeWidth={3} />}
        </button>
        <div className="min-w-0 flex-1">
          <div className={cx('flex items-center gap-1.5 text-sm font-semibold', done && 'text-zinc-400 line-through')}>
            {row.habit && <Repeat className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
            <span className="truncate">{title}</span>
            <SharedBadge item={row.task || row.habit} />
          </div>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-zinc-500">
            {tag && (
              <span
                className={cx(
                  'max-w-full truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium',
                  row.habit ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                )}
              >
                {tag}
              </span>
            )}
            {extra && <span className="tabular-nums">{extra}</span>}
          </div>
        </div>
      {onStart && !done && !active && (
        <button
          type="button"
          onClick={onStart}
          className="shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
          aria-label="Démarrer"
          title="Démarrer"
        >
          <Play className="h-4 w-4" />
        </button>
      )}
      </div>
    </div>
  );
}

function TaskLine({ task, goal, color, active, onToggle, onStart }) {
  const done = task.status === 'done';
  return (
    <div className={cx('flex items-center gap-3 px-4 py-2.5', active && 'bg-indigo-50/60 dark:bg-indigo-500/10')}>
      <button
        type="button"
        onClick={onToggle}
        aria-label={done ? 'Marquer comme non fait' : 'Marquer comme fait'}
        className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-full border', done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-zinc-300 hover:border-emerald-500 dark:border-zinc-600')}
      >
        {done && <Check className="h-3 w-3" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className={cx('flex items-center gap-1.5 text-sm font-medium', done && 'text-zinc-400 line-through')}>
          <span className="truncate">{task.title}</span>
          <SharedBadge item={task} />
        </div>
        <div className="flex items-center gap-1.5 truncate text-xs text-zinc-500">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
          {[goal?.title, fmtMinutes(task.estimatedMinutes)].filter(Boolean).join(' · ')}
        </div>
      </div>
      {onStart && !done && !active && (
        <button type="button" onClick={onStart} className="rounded-md p-1.5 text-zinc-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10" aria-label="Démarrer" title="Démarrer">
          <Play className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
