import { useState } from 'react';
import { useGoalColor } from '../lib/useGoalColor';
import { createPortal } from 'react-dom';
import {
  CalendarDays, CalendarPlus, CalendarSync, CheckCircle2, Scissors, Circle, Clock, Hourglass, Layers, MoreHorizontal, Pencil, Play, Repeat, SkipForward, Square, Timer, Trash2,
} from 'lucide-react';
import { useStore, useUI } from '../store/store';
import { CATEGORIES, RECURRENCE, TASK_STATUS } from '../lib/constants';
import { fmtDate, fmtMinutes, slotLabel, todayISO } from '../lib/dates';
import { googleCalendarUrl } from '../lib/ics';
import { Badge, IconButton, cx } from './ui';
import { touchDragProps } from '../lib/touchDrag';
import SwipeRow from './SwipeRow';
import { postponeWithUndo, toggleDoneWithUndo } from './Toast';
import { SharedBadge } from './Share';

/**
 * hideDate : la date est déjà donnée par la vue (Planning, vue Jour).
 * slot : 'show' (horaire affiché), 'phone' (seulement sur téléphone, quand la colonne d'heure est masquée), 'hide'.
 */
export default function TaskRow({ task, showGoal = false, draggable = false, hideDate = false, slot = 'show' }) {
  const goalColorOf = useGoalColor();
  const { state, idx, actions } = useStore();
  const { openModal } = useUI();
  const goal = idx.goalById[task.goalId];
  const milestone = task.milestoneId ? idx.milestoneById[task.milestoneId] : null;
  const habit = task.habitId ? (state.habits || []).find((h) => h.id === task.habitId) : null;
  const actual = idx.actualByTask[task.id] || 0;
  const running = state.activeTimer?.taskId === task.id;
  const done = task.status === 'done';
  const st = TASK_STATUS[task.status];
  const overdue = !done && task.date && task.date < todayISO();
  const over = task.estimatedMinutes > 0 && actual > task.estimatedMinutes;
  const [menu, setMenu] = useState(false);
  // Même tâche programmée sur plusieurs créneaux : rang de ce créneau (« 2/3 »).
  const series = task.seriesId
    ? state.tasks.filter((t) => t.seriesId === task.seriesId).sort((a, b) => `${a.date}${a.startTime || ''}`.localeCompare(`${b.date}${b.startTime || ''}`))
    : null;
  const primary = done
    ? []
    : running
      ? [{ label: 'Arrêter et enregistrer', icon: Square, active: true, onClick: () => actions.stopTimer(true) }]
      : [
          { label: 'Lancer le chronomètre', icon: Play, onClick: () => actions.startTimer(task.id, 'stopwatch') },
          { label: 'Session Pomodoro', icon: Timer, onClick: () => actions.startTimer(task.id, 'pomodoro') },
        ];
  const secondary = [
    { label: 'Saisir du temps passé', icon: Hourglass, onClick: () => openModal('time', { taskId: task.id }) },
    !done && { label: 'Planifier', icon: CalendarPlus, onClick: () => openModal('schedule', { taskId: task.id }) },
    !done && task.date && { label: 'Ajouter à Google Agenda', icon: CalendarSync, onClick: () => window.open(googleCalendarUrl(task, idx), '_blank', 'noopener') },
    !done && task.date && { label: 'Reporter au jour suivant', icon: SkipForward, onClick: () => actions.postponeTask(task.id) },
    !done && (task.estimatedMinutes || 0) - (idx.actualByTask[task.id] || 0) >= 30 && (!task.recurrence || task.recurrence === 'none') && {
      label: 'Découper en sessions', icon: Scissors, onClick: () => openModal('split', { taskIds: [task.id] }),
    },
    { label: 'Modifier', icon: Pencil, onClick: () => openModal('task', { task }) },
    { label: 'Supprimer', icon: Trash2, danger: true, onClick: () => window.confirm(`Supprimer la tâche « ${task.title} » ?`) && actions.deleteTask(task.id) },
  ].filter(Boolean);

  const leftLabel = !task.date || task.date <= todayISO() ? 'Demain' : 'Jour suivant';
  return (
    <SwipeRow
      done={done}
      onRight={() => toggleDoneWithUndo(actions, task)}
      onLeft={done ? null : () => postponeWithUndo(actions, task, leftLabel === 'Demain' ? 'à demain' : 'au jour suivant')}
      leftLabel={leftLabel}
    >
    <div
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/task-id', task.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      {...(draggable ? touchDragProps(task.id, task.title) : {})}
      style={{ borderLeftColor: goal ? goalColorOf(goal) : habit ? '#10B981' : '#3B82F6' /* charte : couleur de l'objectif */ }}
      className={cx(
        'group flex items-start gap-3 rounded-lg border border-l-4 bg-white px-3 py-2.5 transition-colors dark:bg-zinc-900',
        running
          ? 'border-indigo-300 ring-2 ring-indigo-500/20 dark:border-indigo-500/50'
          : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700',
        draggable && 'cursor-grab select-none active:cursor-grabbing [-webkit-touch-callout:none]'
      )}
    >
      <button
        type="button"
        title={done ? 'Rouvrir la tâche' : 'Marquer comme terminée'}
        onClick={() => actions.setTaskStatus(task.id, done ? 'planned' : 'done')}
        className="mt-0.5 shrink-0 text-zinc-400 transition hover:text-emerald-500"
      >
        {done ? <CheckCircle2 className="h-[18px] w-[18px] text-emerald-500" /> : <Circle className="h-[18px] w-[18px]" />}
      </button>

      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => openModal('task', { task })}
          title="Modifier ou supprimer la tâche"
          className={cx('block max-w-full text-left text-sm font-medium hover:text-indigo-600 dark:hover:text-indigo-400', done && 'text-zinc-400 line-through dark:text-zinc-500')}
        >
          {task.title}
          <SharedBadge item={task} className="ml-1.5 align-middle" />
        </button>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
          {/* Téléphone : l'état « Planifiée » (le cas normal) n'est pas répété sur chaque tâche. */}
          <Badge className={cx(st.badge, task.status === 'planned' && 'max-sm:hidden')} dot={st.dot}>
            {st.label}
          </Badge>
          {task.date && hideDate ? (
            task.startTime &&
            slot !== 'hide' && (
              <span className={cx('inline-flex items-center gap-1 whitespace-nowrap font-medium tabular-nums text-zinc-600 dark:text-zinc-300', slot === 'phone' && 'sm:hidden', overdue && 'text-red-600 dark:text-red-400')}>
                <CalendarDays className="h-3.5 w-3.5" />
                {slotLabel(task.startTime, task.estimatedMinutes)}
              </span>
            )
          ) : task.date ? (
            <span className={cx('inline-flex flex-wrap items-center gap-x-1', overdue && 'font-medium text-red-600 dark:text-red-400')}>
              <CalendarDays className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">{fmtDate(task.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              {task.startTime && <span className="whitespace-nowrap tabular-nums">· {slotLabel(task.startTime, task.estimatedMinutes)}</span>}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 italic">
              <CalendarDays className="h-3.5 w-3.5" />
              Non programmée
            </span>
          )}
          <span className={cx('inline-flex items-center gap-1 tabular-nums', over && 'text-amber-600 dark:text-amber-400')}>
            <Clock className="h-3.5 w-3.5" />
            {actual ? `${fmtMinutes(actual)} / ${fmtMinutes(task.estimatedMinutes)}` : fmtMinutes(task.estimatedMinutes)}
          </span>
          {series && series.length > 1 && (
            <span className="inline-flex items-center gap-1 tabular-nums" title={`Créneau ${series.findIndex((t) => t.id === task.id) + 1} sur ${series.length} de cette tâche`}>
              <Layers className="h-3.5 w-3.5" />
              {series.findIndex((t) => t.id === task.id) + 1}/{series.length}
            </span>
          )}
          {task.recurrence !== 'none' && (
            <span className="inline-flex items-center gap-1">
              <Repeat className="h-3.5 w-3.5" />
              {RECURRENCE[task.recurrence].label}
              {task.until && ` jusqu'au ${fmtDate(task.until)}`}
            </span>
          )}
          {habit && (
            <span className="inline-flex min-w-0 items-center gap-1 text-emerald-700 dark:text-emerald-400" title="Événement">
              <Repeat className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{habit.title}</span>
            </span>
          )}
          {showGoal && goal && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: goalColorOf(goal) }} />
              <span className="truncate">
                {goal.title}
                {milestone && <span className="text-zinc-400"> › {milestone.title}</span>}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Ordinateur : toutes les actions ; téléphone : Démarrer + menu « ⋯ » (titre lisible sur toute la largeur). */}
      <div className="hidden shrink-0 flex-wrap items-center justify-end gap-0.5 sm:flex">
        {primary.map((a) => (
          <IconButton key={a.label} title={a.label} active={a.active} onClick={a.onClick}>
            <a.icon />
          </IconButton>
        ))}
        <span className="flex items-center gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
          {secondary.map((a) => (
            <IconButton key={a.label} title={a.label} className={a.danger ? 'hover:!text-red-600' : undefined} onClick={a.onClick}>
              <a.icon />
            </IconButton>
          ))}
        </span>
      </div>
      <div className="relative flex shrink-0 items-center gap-0.5 sm:hidden">
        {primary.slice(0, 1).map((a) => (
          <IconButton key={a.label} title={a.label} active={a.active} className="!h-9 !w-9" onClick={a.onClick}>
            <a.icon />
          </IconButton>
        ))}
        <IconButton title="Plus d’actions" className="!h-9 !w-9" onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const up = r.bottom > window.innerHeight - 330;
            setMenu(menu ? false : { right: Math.max(8, window.innerWidth - r.right), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
          }} aria-expanded={Boolean(menu)}>
          <MoreHorizontal />
        </IconButton>
        {menu &&
          createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} aria-hidden />
            <div style={{ position: 'fixed', ...menu }} className="z-50 w-60 overflow-hidden rounded-xl border border-zinc-200 bg-white py-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
              {[...primary.slice(1), ...secondary].map((a) => (
                <button
                  key={a.label}
                  type="button"
                  onClick={() => {
                    setMenu(false);
                    a.onClick();
                  }}
                  className={cx(
                    'flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm active:bg-zinc-100 dark:active:bg-zinc-800',
                    a.danger ? 'text-red-600 dark:text-red-400' : 'text-zinc-700 dark:text-zinc-200'
                  )}
                >
                  <a.icon className="h-4 w-4 shrink-0 opacity-70" />
                  {a.label}
                </button>
              ))}
            </div>
          </>,
          document.body
        )}
      </div>
    </div>
    </SwipeRow>
  );
}
