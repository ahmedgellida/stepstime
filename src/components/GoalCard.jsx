import { CalendarClock, Clock, Flag, Repeat } from 'lucide-react';
import { useStore, useUI } from '../store/store';
import { CATEGORIES, HEALTH, MILESTONE_STATUS, PRIORITIES } from '../lib/constants';
import { countdownLabel, fmtDate, fmtMinutes } from '../lib/dates';
import { Badge, Card, ProgressBar, cx } from './ui';
import { useGoalColor } from '../lib/useGoalColor';
import { SharedBadge } from './Share';

export default function GoalCard({ goal }) {
  const { idx } = useStore();
  const { navigate } = useUI();
  const goalColorOf = useGoalColor();
  const s = idx.goalStats[goal.id];
  const milestones = idx.milestonesByGoal[goal.id];
  const cat = CATEGORIES[goal.category];
  const health = HEALTH[s.health];
  const timeRatio = s.estimated ? Math.round((s.actual / s.estimated) * 100) : 0;

  return (
    <Card
      className="group flex cursor-pointer flex-col border-l-4 p-3.5 transition sm:p-4 hover:-translate-y-0.5 hover:shadow-md"
      style={{ borderLeftColor: goalColorOf(goal) }}
      onClick={() => navigate('goal', goal.id)}
    >
      <div className="mb-2 flex items-start justify-between gap-2 sm:mb-3">
        <div className="flex flex-wrap gap-1.5">
          <Badge className={cat?.badge}>{cat?.label}</Badge>
          <Badge className={PRIORITIES[goal.priority]?.badge}>
            <Flag className="h-3 w-3" />
            {PRIORITIES[goal.priority]?.label}
          </Badge>
        </div>
        <Badge className={health.badge}>{health.label}</Badge>
      </div>

      <h3 className="font-semibold leading-snug group-hover:text-indigo-600 dark:group-hover:text-indigo-400">{goal.title}
        <SharedBadge item={goal} className="ml-1.5 align-middle" />
        {goal.sharedFrom && goal.sharedProgress != null && <span className="ml-1.5 align-middle text-xs font-normal text-zinc-500">{goal.sharedProgress} % chez {goal.sharedFrom.name || 'le propriétaire'}</span>}
      </h3>

      <div
        className={cx(
          'mt-1.5 flex items-center gap-1.5 text-xs',
          s.daysLeft < 0 && s.health !== 'done' ? 'font-medium text-red-600 dark:text-red-400' : 'text-zinc-500'
        )}
      >
        <CalendarClock className="h-3.5 w-3.5" />
        {s.health === 'done' ? 'Objectif atteint' : countdownLabel(s.daysLeft)} · {fmtDate(goal.deadline, { day: 'numeric', month: 'long', year: 'numeric' })}
      </div>

      {/* Barre segmentée par étapes */}
      <div className="mt-3 sm:mt-4">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="text-zinc-500">
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              {s.milestonesDone}/{s.milestonesTotal}
            </span>{' '}
            étapes validées
          </span>
          <span className="font-semibold tabular-nums">{s.progress}%</span>
        </div>
        {milestones.length ? (
          <div className="flex gap-1">
            {milestones.map((m) => {
              const p = idx.milestoneStats[m.id].progress;
              return (
                <div
                  key={m.id}
                  title={`${m.title} — ${MILESTONE_STATUS[m.status].label} (${p}%)`}
                  className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-200/70 dark:bg-zinc-800"
                >
                  <div
                    className={cx('h-full rounded-full', m.status === 'done' ? 'bg-emerald-500' : 'bg-indigo-500')}
                    style={{ width: `${p}%` }}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <ProgressBar value={s.progress} />
        )}
      </div>

      {/* Temps passé / estimé (téléphone : une ligne, sans seconde barre) */}
      <div className="mt-3 border-t border-zinc-100 pt-2.5 sm:mt-4 sm:pt-3 dark:border-zinc-800">
        <div className="flex items-center justify-between text-xs sm:mb-1.5">
          <span className="inline-flex items-center gap-1 text-zinc-500">
            <Clock className="h-3.5 w-3.5" /> Temps passé / estimé
          </span>
          <span className="tabular-nums">
            <span className="font-semibold">{fmtMinutes(s.actual)}</span>
            <span className="text-zinc-400"> / {fmtMinutes(s.estimated)}</span>
          </span>
        </div>
        <ProgressBar value={timeRatio} size="sm" className="hidden sm:block" barClass={timeRatio > 100 ? 'bg-amber-500' : 'bg-blue-500'} />
        {s.habitTime > 0 && (
          <p className="mt-1.5 hidden sm:flex items-center gap-1 text-[11px] text-zinc-500">
            <Repeat className="h-3 w-3" /> + {fmtMinutes(s.habitTime)} d'événements · {fmtMinutes(s.invested)} investies au total
          </p>
        )}
      </div>
    </Card>
  );
}
