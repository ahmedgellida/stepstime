// Store global : useReducer + persistance localStorage.
import { createContext, useContext, useEffect, useMemo, useReducer } from 'react';
import { COMMITMENTS_VERSION, createDemoData, createSeed, defaultCommitments, isDemoId, SCHEMA_VERSION } from '../lib/seed';
import { addDays, todayISO } from '../lib/dates';
import { buildIndex, timerElapsed } from '../lib/calc';
import { SYNCED_COLLECTIONS, applySnapshot, mergeSnapshots, snapshot } from '../lib/sync';
import { DEFAULT_SETTINGS, RECURRENCE } from '../lib/constants';
import { onProtected } from '../lib/reschedule';
import { effectiveProtections } from '../lib/capacity';
import { haptic } from '../lib/haptic';

const STORAGE_KEY = 'stepstime-app-state';

export const uid = () =>
  globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

/** Met à niveau des données d'une version antérieure ; renvoie null si non reconnues. */
export function migrate(data) {
  if (!data || !Array.isArray(data.goals) || !Array.isArray(data.tasks)) return null;
  let s = data;
  if (s.version === 1) s = { ...s, version: 2, commitments: defaultCommitments() };
  if (s.version !== SCHEMA_VERSION) return null;
  // Remplace la semaine d'exemple (jamais modifiée) par les activités réelles de l'utilisateur.
  const untouchedExample = (s.commitments || []).every((c) => String(c.id).startsWith('c_default_'));
  if (s.commitmentsVersion !== COMMITMENTS_VERSION && untouchedExample) {
    s = { ...s, commitments: defaultCommitments(), commitmentsVersion: COMMITMENTS_VERSION };
  }
  // Prières désormais calculées automatiquement : on retire les créneaux de prière saisis à la main.
  if (s.commitmentsVersion === 'me-2026-12') {
    s = {
      ...s,
      commitments: s.commitments.filter((c) => !(String(c.id).startsWith('c_me_') && c.title.startsWith('Prière'))),
      commitmentsVersion: 'me-2026-12-prayers-auto',
    };
  }
  // Passage à l'heure GMT : les activités saisies en GMT+1 sont avancées d'une heure.
  if (s.commitmentsVersion === 'me-2026-12-prayers-auto') {
    const shift = (t) => {
      const [h, m] = t.split(':').map(Number);
      const v = (((h * 60 + m - 60) % 1440) + 1440) % 1440;
      return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
    };
    s = {
      ...s,
      commitments: s.commitments.map((c) => (String(c.id).startsWith('c_me_') ? { ...c, start: shift(c.start), end: shift(c.end) } : c)),
      commitmentsVersion: COMMITMENTS_VERSION,
    };
  }
  return {
    ...s,
    commitments: s.commitments || [],
    reviews: s.reviews || [],
    protections: s.protections || [],
    habits: s.habits || [],
    habitLogs: s.habitLogs || [],
    priorities: s.priorities || [],
    dateChanges: s.dateChanges || [],
    settings: {
      ...DEFAULT_SETTINGS,
      ...s.settings,
      prayers: { ...DEFAULT_SETTINGS.prayers, ...s.settings?.prayers },
      backup: { ...DEFAULT_SETTINGS.backup, ...s.settings?.backup },
      reviewReminder: { ...DEFAULT_SETTINGS.reviewReminder, ...s.settings?.reviewReminder },
      deadlineReminder: { ...DEFAULT_SETTINGS.deadlineReminder, ...s.settings?.deadlineReminder },
    },
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const migrated = migrate(JSON.parse(raw));
      if (migrated) return migrated;
    }
  } catch {
    // Données illisibles : on repart d'un état vide.
  }
  return createSeed();
}

// ── Helpers purs ─────────────────────────────────────────────────────
/**
 * Programmation manuelle : si l'utilisateur place lui-même la tâche sur un temps protégé,
 * c'est voulu (keepProtected) et elle ne sera pas « libérée ».
 */
const withKeep = (state, task, patch) => {
  if (!('date' in patch) && !('startTime' in patch) && !('estimatedMinutes' in patch)) return patch;
  const next = { ...task, ...patch };
  return { ...patch, keepProtected: Boolean(onProtected(effectiveProtections(state), next)) };
};
const updTask = (s, id, patch) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) });

const addEntry = (s, e) => ({ ...s, timeEntries: [...s.timeEntries, { id: uid(), note: '', ...e }] });

/** Met à jour automatiquement le statut d'une étape selon ses tâches. */
function syncMilestone(s, milestoneId) {
  if (!milestoneId) return s;
  const m = s.milestones.find((x) => x.id === milestoneId);
  if (!m) return s;
  const goal = s.goals.find((g) => g.id === m.goalId);
  if (goal && goal.autoValidate === false) return s;
  const tasks = s.tasks.filter((t) => t.milestoneId === milestoneId);
  if (!tasks.length) return s;
  const done = tasks.filter((t) => t.status === 'done').length;
  const started = done > 0 || tasks.some((t) => t.status === 'in_progress');
  let status = m.status;
  if (done === tasks.length) status = 'done';
  else if (m.status === 'done' || started) status = 'in_progress';
  if (status === m.status) return s;
  return { ...s, milestones: s.milestones.map((x) => (x.id === m.id ? { ...x, status } : x)) };
}

/**
 * Historique des reports : trace chaque changement de date cible d'étape (targetDate) ou d'échéance d'objectif
 * (deadline). Une annulation (meta.source = 'undo') retire l'entrée correspondante au lieu d'en ajouter une.
 */
function recordDateChange(s, a, kind, entity, field) {
  const from = entity?.[field];
  const to = a.patch?.[field];
  if (!entity || !from || !to || from === to) return s;
  const list = s.dateChanges || [];
  if (a.meta?.source === 'undo') {
    const last = [...list].reverse().find((c) => c.entityId === entity.id && c.from === to && c.to === from);
    if (last) return { ...s, dateChanges: list.filter((c) => c.id !== last.id) };
  }
  const change = {
    id: a.changeId || `dc-${entity.id}-${from}-${to}`,
    kind,
    entityId: entity.id,
    goalId: kind === 'goal' ? entity.id : entity.goalId,
    title: entity.title,
    from,
    to,
    at: a.at || todayISO(),
    source: a.meta?.source || 'manual',
    reason: (a.meta?.reason || '').trim(),
  };
  return { ...s, dateChanges: [...list, change] };
}

/** Arrête le chronomètre ; enregistre le temps de concentration si save = true. */
function stopTimer(s, now, save) {
  const t = s.activeTimer;
  if (!t) return s;
  let next = { ...s, activeTimer: null };
  if (save && (t.mode === 'stopwatch' || t.phase === 'focus')) {
    const ms = timerElapsed(t, now);
    if (ms >= 30000) {
      next = addEntry(next, { taskId: t.taskId, minutes: Math.max(1, Math.round(ms / 60000)), date: todayISO(), source: t.mode });
    }
  }
  return next;
}

function spawnNextOccurrence(task) {
  const stepDays = RECURRENCE[task.recurrence]?.days;
  const today = todayISO();
  let date = addDays(task.date || today, stepDays);
  while (date < today) date = addDays(date, stepDays);
  if (task.until && date > task.until) return null; // fin de la récurrence (ex. échéance de l'objectif)
  return { ...task, id: uid(), date, status: 'planned', spawnedNext: false, createdAt: today, doneAt: null, spawnedFrom: task.id };
}

export function reducer(state, a) {
  switch (a.type) {
    // ── Objectifs ──
    case 'goal/add': {
      let s = { ...state, goals: [...state.goals, a.goal] };
      if (a.milestones?.length) s = { ...s, milestones: [...s.milestones, ...a.milestones] };
      return s;
    }
    case 'goal/update': {
      const s = { ...state, goals: state.goals.map((g) => (g.id === a.id ? { ...g, ...a.patch } : g)) };
      return recordDateChange(s, a, 'goal', state.goals.find((g) => g.id === a.id), 'deadline');
    }
    case 'goal/delete': {
      const taskIds = new Set(state.tasks.filter((t) => t.goalId === a.id).map((t) => t.id));
      return {
        ...state,
        goals: state.goals.filter((g) => g.id !== a.id),
        milestones: state.milestones.filter((m) => m.goalId !== a.id),
        tasks: state.tasks.filter((t) => t.goalId !== a.id),
        timeEntries: state.timeEntries.filter((e) => !taskIds.has(e.taskId)),
        activeTimer: state.activeTimer && taskIds.has(state.activeTimer.taskId) ? null : state.activeTimer,
        // Les habitudes liées sont conservées, simplement détachées de l'objectif.
        habits: (state.habits || []).map((h) => (h.goalId === a.id ? { ...h, goalId: null } : h)),
        priorities: (state.priorities || []).map((p) => (p.goalId === a.id ? { ...p, goalId: null } : p)),
        dateChanges: (state.dateChanges || []).filter((c) => c.goalId !== a.id),
      };
    }

    // ── Étapes ──
    case 'milestone/add': {
      const order = Math.max(-1, ...state.milestones.filter((m) => m.goalId === a.milestone.goalId).map((m) => m.order)) + 1;
      return { ...state, milestones: [...state.milestones, { order, ...a.milestone }] };
    }
    case 'milestone/update': {
      const s = { ...state, milestones: state.milestones.map((m) => (m.id === a.id ? { ...m, ...a.patch } : m)) };
      return recordDateChange(s, a, 'milestone', state.milestones.find((m) => m.id === a.id), 'targetDate');
    }
    case 'milestone/delete':
      // Les tâches de l'étape sont conservées et rattachées directement à l'objectif.
      return {
        ...state,
        milestones: state.milestones.filter((m) => m.id !== a.id),
        tasks: state.tasks.map((t) => (t.milestoneId === a.id ? { ...t, milestoneId: null } : t)),
        dateChanges: (state.dateChanges || []).filter((c) => c.entityId !== a.id),
      };
    case 'milestone/reorder': {
      const pos = Object.fromEntries(a.orderedIds.map((id, i) => [id, i]));
      return { ...state, milestones: state.milestones.map((m) => (m.id in pos ? { ...m, order: pos[m.id] } : m)) };
    }

    // ── Tâches ──
    case 'task/add': {
      const s = { ...state, tasks: [...state.tasks, a.task] };
      return syncMilestone(s, a.task.milestoneId);
    }
    case 'task/update': {
      const before = state.tasks.find((t) => t.id === a.id);
      if (!before) return state;
      // Estimation modifiée à la main : elle devient la nouvelle référence de l'ajustement automatique.
      const manualEstimate =
        'estimatedMinutes' in a.patch && a.patch.estimatedMinutes !== before.estimatedMinutes && !('estimateFactor' in a.patch)
          ? { estimateBase: null, estimateFactor: null }
          : {};
      let s = updTask(state, a.id, { ...withKeep(state, before, a.patch), ...manualEstimate });
      s = syncMilestone(s, before.milestoneId);
      const after = s.tasks.find((t) => t.id === a.id);
      if (after.milestoneId !== before.milestoneId) s = syncMilestone(s, after.milestoneId);
      return s;
    }
    case 'task/delete': {
      const task = state.tasks.find((t) => t.id === a.id);
      if (!task) return state;
      const s = {
        ...state,
        tasks: state.tasks.filter((t) => t.id !== a.id),
        timeEntries: state.timeEntries.filter((e) => e.taskId !== a.id),
        activeTimer: state.activeTimer?.taskId === a.id ? null : state.activeTimer,
      };
      return syncMilestone(s, task.milestoneId);
    }
    case 'task/status': {
      const task = state.tasks.find((t) => t.id === a.id);
      if (!task) return state;
      let s = state;
      if (a.status === 'done' && s.activeTimer?.taskId === a.id) s = stopTimer(s, a.now, true);
      // Date de fin (statistiques mensuelles) : posée à la complétion, retirée si la tâche est rouverte.
      s = updTask(s, a.id, { status: a.status, doneAt: a.status === 'done' ? task.doneAt && task.status === 'done' ? task.doneAt : todayISO() : null });
      if (a.status === 'done' && task.recurrence !== 'none' && !task.spawnedNext) {
        s = updTask(s, a.id, { spawnedNext: true });
        const nextTask = spawnNextOccurrence(task);
        if (nextTask) s = { ...s, tasks: [...s.tasks, nextTask] };
      }
      return syncMilestone(s, task.milestoneId);
    }
    case 'task/schedule': {
      const task = state.tasks.find((t) => t.id === a.id);
      if (!task) return state;
      const patch = { date: a.date, startTime: a.startTime === undefined ? task.startTime : a.startTime };
      if (a.estimatedMinutes) patch.estimatedMinutes = a.estimatedMinutes;
      if (task.status === 'postponed') patch.status = 'planned';
      return updTask(state, a.id, withKeep(state, task, patch));
    }
    // Annulation d'un geste (terminer, reporter) : la tâche reprend son état d'avant ; l'occurrence
    // suivante créée par la complétion d'une tâche récurrente (encore prévue) est retirée.
    case 'task/restore': {
      const cur = state.tasks.find((t) => t.id === a.task.id);
      if (!cur) return state;
      let tasks = state.tasks.map((t) => (t.id === a.task.id ? a.task : t));
      if (!a.task.spawnedNext && cur.spawnedNext) tasks = tasks.filter((t) => !(t.spawnedFrom === a.task.id && t.status === 'planned'));
      return syncMilestone({ ...state, tasks }, a.task.milestoneId);
    }
    case 'theme/set':
      return state.theme === a.theme ? state : { ...state, theme: a.theme };
    case 'task/postpone': {
      const task = state.tasks.find((t) => t.id === a.id);
      if (!task) return state;
      let s = state.activeTimer?.taskId === a.id ? stopTimer(state, a.now, true) : state;
      const today = todayISO();
      const base = task.date && task.date >= today ? task.date : today;
      s = updTask(s, a.id, { date: addDays(base, 1), status: 'postponed' });
      return syncMilestone(s, task.milestoneId);
    }

    case 'plan/apply': {
      const touched = new Set();
      const patches = Object.fromEntries(a.updates.map((u) => [u.id, u.patch]));
      let s = {
        ...state,
        tasks: [
          ...state.tasks.map((t) => (patches[t.id] ? { ...t, ...patches[t.id] } : t)),
          ...a.adds,
        ],
      };
      for (const t of s.tasks) if ((patches[t.id] || a.adds.includes(t)) && t.milestoneId) touched.add(t.milestoneId);
      for (const id of touched) s = syncMilestone(s, id);
      return s;
    }

    case 'task/unsplit': {
      // Annule un découpage : retire les parties créées et restaure la tâche d'origine.
      const remove = new Set(a.removeIds);
      let s = {
        ...state,
        tasks: state.tasks.filter((t) => !remove.has(t.id)).map((t) => (a.patches[t.id] ? { ...t, ...a.patches[t.id] } : t)),
        timeEntries: state.timeEntries.filter((e) => !remove.has(e.taskId)),
        activeTimer: remove.has(state.activeTimer?.taskId) ? null : state.activeTimer,
      };
      for (const t of state.tasks) if (remove.has(t.id) && t.milestoneId) s = syncMilestone(s, t.milestoneId);
      return s;
    }

    // ── Activités obligatoires ──
    case 'commitment/add':
      return { ...state, commitments: [...state.commitments, a.commitment] };
    case 'commitment/update':
      return { ...state, commitments: state.commitments.map((c) => (c.id === a.id ? { ...c, ...a.patch } : c)) };
    case 'commitment/delete':
      return { ...state, commitments: state.commitments.filter((c) => c.id !== a.id) };

    // ── Habitudes ──
    // ── Partages reçus (copies tenues à jour par ShareManager) ──
    case 'shared/apply': {
      const drop = new Set(a.removeIds || []);
      const put = (list = [], adds = []) => {
        const byId = new Map(adds.map((x) => [x.id, x]));
        const kept = list.filter((x) => !drop.has(x.id)).map((x) => (byId.has(x.id) ? byId.get(x.id) : x));
        const have = new Set(kept.map((x) => x.id));
        return [...kept, ...adds.filter((x) => !have.has(x.id))];
      };
      return {
        ...state,
        tasks: put(state.tasks, a.tasks),
        goals: put(state.goals, a.goals),
        habits: put(state.habits || [], a.habits),
        habitLogs: drop.size ? (state.habitLogs || []).filter((l) => !drop.has(l.habitId)) : state.habitLogs,
        timeEntries: drop.size ? state.timeEntries.filter((e) => !drop.has(e.taskId)) : state.timeEntries,
        activeTimer: state.activeTimer && drop.has(state.activeTimer.taskId) ? null : state.activeTimer,
      };
    }

    case 'habit/add':
      return { ...state, habits: [...(state.habits || []), a.habit] };
    case 'habit/update':
      return { ...state, habits: (state.habits || []).map((h) => (h.id === a.id ? { ...h, ...a.patch } : h)) };
    case 'habit/delete':
      return {
        ...state,
        habits: (state.habits || []).filter((h) => h.id !== a.id),
        habitLogs: (state.habitLogs || []).filter((l) => l.habitId !== a.id),
        // Tâches rattachées : elles restent, sans habitude.
        tasks: state.tasks.some((t) => t.habitId === a.id) ? state.tasks.map((t) => (t.habitId === a.id ? { ...t, habitId: null } : t)) : state.tasks,
      };
    case 'habit/toggle': {
      const logs = state.habitLogs || [];
      const id = `${a.habitId}@${a.date}`;
      return logs.some((l) => l.id === id)
        ? { ...state, habitLogs: logs.filter((l) => l.id !== id) }
        : { ...state, habitLogs: [...logs, { id, habitId: a.habitId, date: a.date, minutes: a.minutes || 0 }] };
    }

    case 'protection/add':
      return { ...state, protections: [...(state.protections || []), a.protection] };
    case 'protection/update':
      return { ...state, protections: (state.protections || []).map((p) => (p.id === a.id ? { ...p, ...a.patch } : p)) };
    case 'protection/delete':
      return { ...state, protections: (state.protections || []).filter((p) => p.id !== a.id) };

    // ── Temps ──
    case 'time/add':
      return addEntry(state, a.entry);
    case 'time/delete':
      return { ...state, timeEntries: state.timeEntries.filter((e) => e.id !== a.id) };

    // ── Chronomètre / Pomodoro ──
    case 'timer/start': {
      let s = state.activeTimer ? stopTimer(state, a.now, true) : state;
      const task = s.tasks.find((t) => t.id === a.taskId);
      if (!task) return s;
      if (task.status === 'planned' || task.status === 'postponed') {
        s = syncMilestone(updTask(s, task.id, { status: 'in_progress' }), task.milestoneId);
      }
      return {
        ...s,
        activeTimer: {
          taskId: a.taskId, mode: a.mode, runningSince: a.now, elapsedBefore: 0, startedAt: a.now,
          phase: 'focus', cycles: 0,
          focusMin: s.settings.focusMin, breakMin: s.settings.breakMin, longBreakMin: s.settings.longBreakMin,
        },
      };
    }
    case 'timer/pause': {
      const t = state.activeTimer;
      if (!t?.runningSince) return state;
      return { ...state, activeTimer: { ...t, elapsedBefore: t.elapsedBefore + (a.now - t.runningSince), runningSince: null } };
    }
    case 'timer/resume': {
      const t = state.activeTimer;
      if (!t || t.runningSince) return state;
      return { ...state, activeTimer: { ...t, runningSince: a.now } };
    }
    case 'timer/stop':
      return stopTimer(state, a.now, a.save);
    case 'timer/phase': {
      const t = state.activeTimer;
      if (!t || t.mode !== 'pomodoro') return state;
      if (t.phase === 'focus') {
        const s = addEntry(state, { taskId: t.taskId, minutes: t.focusMin, date: todayISO(), source: 'pomodoro' });
        return { ...s, activeTimer: { ...t, phase: 'break', cycles: t.cycles + 1, elapsedBefore: 0, runningSince: a.now } };
      }
      return { ...state, activeTimer: { ...t, phase: 'focus', elapsedBefore: 0, runningSince: a.now } };
    }

    // ── Préférences & données ──
    case 'theme/toggle':
      return { ...state, theme: state.theme === 'dark' ? 'light' : 'dark' };
    case 'settings/update':
      return { ...state, settings: { ...state.settings, ...a.patch } };
    case 'data/reset':
      // Repart de zéro (sans objectif) ; les réglages de sauvegarde et l'historique sont conservés.
      return {
        ...createSeed(state.theme),
        tombstones: state.tombstones,
        backupInfo: state.backupInfo,
        settings: { ...createSeed(state.theme).settings, backup: state.settings.backup },
      };
    case 'demo/load': {
      const demo = createDemoData();
      return {
        ...state,
        goals: [...state.goals, ...demo.goals],
        milestones: [...state.milestones, ...demo.milestones],
        tasks: [...state.tasks, ...demo.tasks],
        timeEntries: [...state.timeEntries, ...demo.timeEntries],
      };
    }
    case 'demo/clear': {
      // Retire les objectifs d'exemple et tout ce qui en dépend ; les données de l'utilisateur restent.
      const goalIds = new Set(state.goals.filter((g) => isDemoId(g.id)).map((g) => g.id));
      const taskIds = new Set(state.tasks.filter((t) => goalIds.has(t.goalId)).map((t) => t.id));
      return {
        ...state,
        goals: state.goals.filter((g) => !goalIds.has(g.id)),
        milestones: state.milestones.filter((m) => !goalIds.has(m.goalId)),
        tasks: state.tasks.filter((t) => !taskIds.has(t.id)),
        timeEntries: state.timeEntries.filter((e) => !taskIds.has(e.taskId)),
        activeTimer: state.activeTimer && taskIds.has(state.activeTimer.taskId) ? null : state.activeTimer,
        priorities: (state.priorities || []).map((p) => (goalIds.has(p.goalId) ? { ...p, goalId: null } : p)),
        dateChanges: (state.dateChanges || []).filter((c) => !goalIds.has(c.goalId)),
      };
    }
    case 'backup/record':
      return { ...state, backupInfo: a.info };
    // ── Priorités du mois ──
    case 'priority/add': {
      const list = state.priorities || [];
      const order = Math.max(-1, ...list.filter((p) => p.ym === a.priority.ym).map((p) => p.order ?? 0)) + 1;
      return { ...state, priorities: [...list, { goalId: null, done: false, order, ...a.priority }] };
    }
    case 'priority/update':
      return { ...state, priorities: (state.priorities || []).map((p) => (p.id === a.id ? { ...p, ...a.patch } : p)) };
    case 'priority/delete':
      return { ...state, priorities: (state.priorities || []).filter((p) => p.id !== a.id) };
    // ── Revue hebdomadaire ──
    case 'review/save': {
      const exists = state.reviews.some((r) => r.id === a.review.id);
      return {
        ...state,
        reviews: exists ? state.reviews.map((r) => (r.id === a.review.id ? { ...r, ...a.review } : r)) : [...state.reviews, a.review],
      };
    }
    case 'task/bulk': {
      // patches : { [id]: patch } — les tâches « Reportées » replanifiées repassent « Planifiées ».
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          const p = a.patches[t.id];
          if (!p) return t;
          return { ...t, ...p, ...(t.status === 'postponed' ? { status: 'planned' } : {}) };
        }),
      };
    }

    // ── Synchronisation ──
    case 'sync/apply':
      // Fusion avec l'état courant (préserve les modifications faites pendant l'échange réseau).
      return applySnapshot(state, mergeSnapshots(snapshot(state), a.snapshot));
    case 'sync/replace':
      return applySnapshot({ ...state, activeTimer: null }, a.snapshot);
    case 'data/import':
      return a.data;
    default:
      return state;
  }
}

// ── Horodatage pour la synchronisation ───────────────────────────────
// Après chaque action, les entités modifiées (nouvelle référence d'objet) reçoivent `updatedAt`
// et les entités supprimées une « pierre tombale ». Les actions de synchronisation conservent
// les horodatages reçus.
const NO_STAMP = new Set(['sync/apply', 'sync/replace', 'theme/toggle', 'theme/set', 'backup/record']);

export function withSyncStamps(base) {
  return (state, action) => {
    const next = base(state, action);
    if (next === state || NO_STAMP.has(action.type)) return next;
    const now = Date.now();
    let out = next;
    let tombstones = next.tombstones || {};
    let tombChanged = false;
    for (const k of SYNCED_COLLECTIONS) {
      const prev = state[k] || [];
      const cur = next[k] || [];
      if (prev === cur) continue;
      const prevById = new Map(prev.map((x) => [x.id, x]));
      let changed = false;
      const stamped = cur.map((x) => {
        if (prevById.get(x.id) === x) return x;
        changed = true;
        return { ...x, updatedAt: now };
      });
      if (changed) out = { ...out, [k]: stamped };
      // Un élément recréé avec le même identifiant (ex. habitude recochée) efface sa pierre tombale.
      for (const x of cur) {
        if (tombstones[x.id] && !prevById.has(x.id)) {
          if (!tombChanged) {
            tombstones = { ...tombstones };
            tombChanged = true;
          }
          delete tombstones[x.id];
        }
      }
      const curIds = new Set(cur.map((x) => x.id));
      for (const x of prev) {
        if (curIds.has(x.id)) continue;
        if (!tombChanged) {
          tombstones = { ...tombstones };
          tombChanged = true;
        }
        tombstones[x.id] = now;
      }
    }
    if (tombChanged) out = { ...out, tombstones };
    if (next.settings !== state.settings) {
      // Horodatage par réglage : deux appareils qui changent des réglages différents gardent les deux changements.
      // Premier horodatage sur cet appareil : chaque réglage existant reçoit la date de la dernière modification.
      const stamps = state.settingsStamps
        ? { ...state.settingsStamps }
        : Object.fromEntries(Object.keys(state.settings || {}).filter((k) => k !== 'backup').map((k) => [k, state.settingsUpdatedAt || 0]));
      for (const k of new Set([...Object.keys(state.settings || {}), ...Object.keys(next.settings || {})])) {
        if (k !== 'backup' && next.settings?.[k] !== state.settings?.[k]) stamps[k] = now;
      }
      out = { ...out, settingsUpdatedAt: now, settingsStamps: stamps };
    }
    return out;
  };
}
export const syncedReducer = withSyncStamps(reducer);

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(syncedReducer, undefined, loadState);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [state]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.theme === 'dark');
  }, [state.theme]);

  const idx = useMemo(() => buildIndex(state), [state]);

  const actions = useMemo(() => {
    const now = () => Date.now();
    return {
      addGoal: (data, milestoneTitles = []) => {
        const goal = { id: uid(), estimateMode: 'auto', manualEstimateMinutes: 0, autoValidate: true, createdAt: todayISO(), ...data };
        // Étapes : titres simples, ou objets { id?, title, targetDate? } (ex. proposition de l'assistant IA).
        const milestones = milestoneTitles.map((m, i) => {
          const o = typeof m === 'string' ? { title: m } : m;
          return { id: o.id || uid(), goalId: goal.id, order: i, title: o.title, description: '', targetDate: o.targetDate || goal.deadline, status: 'todo' };
        });
        dispatch({ type: 'goal/add', goal, milestones });
        return goal.id;
      },
      // meta : { source: 'manual' | 'proposal' | 'undo', reason } — pour l'historique des reports.
      updateGoal: (id, patch, meta) => dispatch({ type: 'goal/update', id, patch, meta, changeId: uid(), at: todayISO() }),
      deleteGoal: (id) => dispatch({ type: 'goal/delete', id }),

      addMilestone: (data) => {
        const milestone = { id: uid(), description: '', status: 'todo', ...data };
        dispatch({ type: 'milestone/add', milestone });
        return milestone.id;
      },
      updateMilestone: (id, patch, meta) => dispatch({ type: 'milestone/update', id, patch, meta, changeId: uid(), at: todayISO() }),
      deleteMilestone: (id) => dispatch({ type: 'milestone/delete', id }),
      reorderMilestones: (orderedIds) => dispatch({ type: 'milestone/reorder', orderedIds }),

      addTask: (data) => {
        const task = {
          id: uid(), milestoneId: null, notes: '', date: null, startTime: null, estimatedMinutes: 30,
          status: 'planned', recurrence: 'none', spawnedNext: false, createdAt: todayISO(), ...data,
        };
        dispatch({ type: 'task/add', task });
        return task.id;
      },
      updateTask: (id, patch) => dispatch({ type: 'task/update', id, patch }),
      deleteTask: (id) => dispatch({ type: 'task/delete', id }),
      setTaskStatus: (id, status) => {
        if (status === 'done') haptic();
        dispatch({ type: 'task/status', id, status, now: now() });
      },
      scheduleTask: (id, { date, startTime, estimatedMinutes }) =>
        dispatch({ type: 'task/schedule', id, date, startTime, estimatedMinutes }),
      postponeTask: (id) => dispatch({ type: 'task/postpone', id, now: now() }),
      restoreTask: (task) => dispatch({ type: 'task/restore', task }),

      applyPlan: ({ updates, adds }) =>
        dispatch({
          type: 'plan/apply',
          updates,
          adds: adds.map((t) => ({
            id: uid(), milestoneId: null, notes: '', date: null, startTime: null, estimatedMinutes: 30,
            status: 'planned', recurrence: 'none', spawnedNext: false, createdAt: todayISO(), ...t,
          })),
        }),

      addCommitment: (data) => dispatch({ type: 'commitment/add', commitment: { id: uid(), ...data } }),
      updateCommitment: (id, patch) => dispatch({ type: 'commitment/update', id, patch }),
      deleteCommitment: (id) => dispatch({ type: 'commitment/delete', id }),
      addHabit: (data) => dispatch({ type: 'habit/add', habit: { id: uid(), archived: false, startDate: todayISO(), ...data } }),
      updateHabit: (id, patch) => dispatch({ type: 'habit/update', id, patch }),
      deleteHabit: (id) => dispatch({ type: 'habit/delete', id }),
      toggleHabit: (habitId, date, minutes) => dispatch({ type: 'habit/toggle', habitId, date, minutes }),
      addProtection: (data) => dispatch({ type: 'protection/add', protection: { id: uid(), ...data } }),
      updateProtection: (id, patch) => dispatch({ type: 'protection/update', id, patch }),
      deleteProtection: (id) => dispatch({ type: 'protection/delete', id }),

      addTimeEntry: (entry) => dispatch({ type: 'time/add', entry }),
      deleteTimeEntry: (id) => dispatch({ type: 'time/delete', id }),

      startTimer: (taskId, mode = 'stopwatch') => dispatch({ type: 'timer/start', taskId, mode, now: now() }),
      pauseTimer: () => dispatch({ type: 'timer/pause', now: now() }),
      resumeTimer: () => dispatch({ type: 'timer/resume', now: now() }),
      stopTimer: (save = true) => dispatch({ type: 'timer/stop', save, now: now() }),
      completePhase: () => dispatch({ type: 'timer/phase', now: now() }),

      // Bouton soleil / lune : choix manuel (le thème automatique s'arrête).
      toggleTheme: () => {
        localStorage.setItem('stepstime-theme-mode', 'manual');
        window.dispatchEvent(new Event('stepstime-theme-mode'));
        dispatch({ type: 'theme/toggle' });
      },
      setTheme: (theme) => dispatch({ type: 'theme/set', theme }),
      updateSettings: (patch) => dispatch({ type: 'settings/update', patch }),
      resetData: () => dispatch({ type: 'data/reset' }),
      loadDemo: () => dispatch({ type: 'demo/load' }),
      clearDemo: () => dispatch({ type: 'demo/clear' }),
      importData: (data) => dispatch({ type: 'data/import', data }),
      saveReview: (review) => dispatch({ type: 'review/save', review }),
      addPriority: (priority) => dispatch({ type: 'priority/add', priority: { id: uid(), createdAt: todayISO(), ...priority } }),
      updatePriority: (id, patch) => dispatch({ type: 'priority/update', id, patch }),
      deletePriority: (id) => dispatch({ type: 'priority/delete', id }),
      bulkUpdateTasks: (patches) => dispatch({ type: 'task/bulk', patches }),
      applySplit: ({ updates, adds }) =>
        dispatch({ type: 'plan/apply', updates, adds: adds.map((t) => ({ spawnedNext: false, createdAt: todayISO(), ...t })) }),
      undoSplit: ({ patches, removeIds }) => dispatch({ type: 'task/unsplit', patches, removeIds }),
      applySync: (snap) => dispatch({ type: 'sync/apply', snapshot: snap }),
      applyShared: (patch) => dispatch({ type: 'shared/apply', ...patch }),
      replaceWithSync: (snap) => dispatch({ type: 'sync/replace', snapshot: snap }),
      recordBackup: (info) => dispatch({ type: 'backup/record', info }),
    };
  }, []);

  const value = useMemo(() => ({ state, idx, actions }), [state, idx, actions]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export const useStore = () => useContext(StoreContext);

// Contexte UI : navigation + modales (fourni par App).
export const UIContext = createContext(null);
export const useUI = () => useContext(UIContext);

export { SCHEMA_VERSION };
