import { useState } from 'react';
import { GripVertical, Loader2, Plus, Sparkles, X } from 'lucide-react';
import { uid, useStore, useUI } from '../store/store';
import { AiError, getAiKey, getAiModel, getAiProvider, modelLabel, providerName, PROVIDERS, looksLikeKey, setAiKey, suggestGoalPlan } from '../lib/ai';
import { effectiveProtections, weeklyCapacity } from '../lib/capacity';
import { effectiveHabits } from '../lib/habits';
import { CATEGORIES, PRIORITIES } from '../lib/constants';
import { addDays, fmtDate, fmtMinutes, todayISO } from '../lib/dates';
import { Button, DurationInput, Field, IconButton, Modal, cx, inputCls } from './ui';
import { ShareWith } from './Share';

const KINDS = [
  ['once', 'Ponctuelle'],
  ['daily', 'Chaque jour'],
  ['weekly', 'Chaque semaine'],
];

/** Tâches à créer avec l'objectif : ponctuelles (datées ou à programmer) ou récurrentes jusqu'à l'échéance. */
function GoalTasksEditor({ rows, setRows, startDate, deadline }) {
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const first = startDate > todayISO() ? startDate : todayISO();
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="space-y-2 rounded-md border border-zinc-200 p-2 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <input className={cx(inputCls, 'flex-1')} value={r.title} placeholder={`Tâche ${i + 1}`} onChange={(e) => set(i, { title: e.target.value })} />
            <IconButton title="Retirer" onClick={() => setRows((a) => a.filter((_, j) => j !== i))}>
              <X />
            </IconButton>
          </div>
          <div className="inline-flex w-full rounded-md border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
            {KINDS.map(([v, l]) => (
              <button
                key={v}
                type="button"
                onClick={() => set(i, { kind: v, date: v === 'once' ? r.date : r.date || first })}
                className={cx(
                  'flex-1 whitespace-nowrap rounded px-1 py-2 text-xs font-medium transition sm:px-2 sm:py-1',
                  r.kind === v ? 'bg-indigo-600 text-white shadow-sm' : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                )}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="col-span-2 text-xs text-zinc-500 sm:col-span-1">
              {r.kind === 'once' ? 'Date (facultatif)' : 'À partir du'}
              <input type="date" className={inputCls} value={r.date || ''} min={startDate} max={deadline} onChange={(e) => set(i, { date: e.target.value })} />
            </label>
            <label className="col-span-2 text-xs text-zinc-500 sm:col-span-1">
              Heure (facultatif)
              <input type="time" className={inputCls} value={r.startTime || ''} disabled={!r.date} onChange={(e) => set(i, { startTime: e.target.value })} />
            </label>
            <div className="col-span-2 text-xs text-zinc-500 sm:col-span-1">
              Durée
              <DurationInput value={r.minutes} onChange={(v) => set(i, { minutes: v })} />
            </div>
          </div>
          <p className="text-[11px] text-zinc-400">
            {r.kind === 'once'
              ? r.date
                ? `Le ${fmtDate(r.date, { weekday: 'long', day: 'numeric', month: 'long' })}.`
                : 'Sans date : à programmer (le plan la placera).'
              : `${r.kind === 'daily' ? 'Tous les jours' : 'Chaque semaine'} du ${fmtDate(r.date || first)} au ${fmtDate(deadline)} (échéance de l'objectif).`}
          </p>
        </div>
      ))}
      <Button size="sm" variant="ghost" onClick={() => setRows((a) => [...a, { title: '', kind: 'once', date: '', startTime: '', minutes: 60 }])}>
        <Plus className="h-3.5 w-3.5" /> Ajouter une tâche
      </Button>
    </div>
  );
}

const fmtUsd = (x) => (x == null ? '' : x < 0.01 ? '< 0,01 $' : `${x.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} $`);

/** Proposition de l'assistant IA, modifiable avant création : étapes datées et tâches chiffrées. */
function AiPlanEditor({ plan, setPlan, startDate, deadline }) {
  const setM = (i, patch) => setPlan((p) => ({ ...p, milestones: p.milestones.map((m, j) => (j === i ? { ...m, ...patch } : m)) }));
  const setT = (i, k, patch) => setM(i, { tasks: plan.milestones[i].tasks.map((t, j) => (j === k ? { ...t, ...patch } : t)) });
  const total = plan.milestones.reduce((s, m) => s + m.tasks.filter((t) => t.recurrence === 'none').reduce((a, t) => a + t.minutes, 0), 0);
  const REC = { none: '', daily: ' · chaque jour', weekly: ' · chaque semaine' };
  return (
    <div className="space-y-2">
      {plan.summary && <p className="rounded-md bg-indigo-50 px-3 py-2 text-xs text-indigo-900 dark:bg-indigo-500/10 dark:text-indigo-200">{plan.summary}</p>}
      {plan.milestones.map((m, i) => (
        <div key={m.id} className="rounded-md border border-zinc-200 p-2 dark:border-zinc-800">
          {/* Téléphone : titre sur sa ligne, date cible dessous. */}
          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <span className="w-5 text-center text-xs font-semibold text-zinc-400">{i + 1}</span>
            <input className={cx(inputCls, 'min-w-0 flex-1')} value={m.title} onChange={(e) => setM(i, { title: e.target.value })} aria-label="Titre de l'étape" />
            <input type="date" className={cx(inputCls, 'order-last ml-7 !w-auto flex-1 sm:order-none sm:ml-0 sm:flex-none')} value={m.targetDate} min={startDate} max={deadline} onChange={(e) => setM(i, { targetDate: e.target.value })} aria-label="Date cible" />
            <IconButton title="Retirer l'étape" onClick={() => setPlan((p) => ({ ...p, milestones: p.milestones.filter((_, j) => j !== i) }))}>
              <X />
            </IconButton>
          </div>
          <ul className="mt-2 space-y-1.5 pl-7 sm:mt-1.5 sm:space-y-1">
            {m.tasks.map((t, k) => (
              <li key={k} className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-zinc-700 dark:text-zinc-300" title={t.title}>
                  {t.title}
                  <span className="text-zinc-400">{REC[t.recurrence]}</span>
                </span>
                <input
                  type="number"
                  min="5"
                  step="5"
                  className={cx(inputCls, '!w-16 !py-1 sm:!py-0.5 sm:text-xs')}
                  value={t.minutes}
                  onChange={(e) => setT(i, k, { minutes: Math.max(5, Number(e.target.value) || 5) })}
                  aria-label="Durée en minutes"
                />
                <span className="text-zinc-400">min</span>
                <button type="button" className="p-1 text-zinc-400 hover:text-red-600" title="Retirer la tâche" onClick={() => setM(i, { tasks: m.tasks.filter((_, j) => j !== k) })}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-[11px] text-zinc-400">
        {plan.milestones.length} étapes · {plan.milestones.reduce((s, m) => s + m.tasks.length, 0)} tâches · ~{fmtMinutes(total)} de travail ponctuel
        {plan.cost != null ? ` · coût de la proposition : ${plan.cost === 0 ? 'gratuit' : fmtUsd(plan.cost)} (${modelLabel(plan.model || plan.modelId, plan.provider)})` : ''}
      </p>
    </div>
  );
}

export default function GoalFormModal({ goal, onClose }) {
  const { state, actions } = useStore();
  const { navigate } = useUI();
  const editing = Boolean(goal);
  const [form, setForm] = useState(
    goal || {
      title: '', description: '', category: 'work', priority: 'medium',
      startDate: todayISO(), deadline: addDays(todayISO(), 30),
      estimateMode: 'auto', manualEstimateMinutes: 600, autoValidate: true,
    }
  );
  const [steps, setSteps] = useState(['', '']);
  const [taskRows, setTaskRows] = useState([]);
  const [aiPlan, setAiPlan] = useState(null);
  const [aiState, setAiState] = useState({ busy: false, error: '' });
  const [keyInput, setKeyInput] = useState('');

  const askAi = async () => {
    if (!form.title.trim()) return setAiState({ busy: false, error: "Donnez d'abord un titre à l'objectif (et si possible une description)." });
    if (!getAiKey()) return setAiState({ busy: false, error: 'nokey' });
    setAiState({ busy: true, error: '' });
    try {
      const cap = weeklyCapacity(state.commitments || [], state.settings, undefined, effectiveProtections(state), effectiveHabits(state));
      const provider = getAiProvider();
      const modelId = getAiModel(provider);
      const res = await suggestGoalPlan(form, { weeklyMinutes: cap.goalMin, existingSteps: steps.map((s) => s.trim()).filter(Boolean) }, { provider, model: modelId });
      if (!res.milestones.length) throw new AiError('empty', 'Aucune étape proposée : précisez la description et relancez.');
      setAiPlan({ ...res, modelId, provider, milestones: res.milestones.map((m) => ({ ...m, id: uid() })) });
      setAiState({ busy: false, error: '' });
    } catch (err) {
      setAiState({ busy: false, error: err instanceof AiError && err.code === 'nokey' ? 'nokey' : err.message });
    }
  };
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const dateChanged = editing && goal.deadline && form.deadline && form.deadline !== goal.deadline;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }));

  const submit = (e) => {
    e.preventDefault();
    if (!form.title.trim()) return setError('Le titre est obligatoire.');
    if (form.deadline < form.startDate) return setError("L'échéance doit être postérieure à la date de début.");
    const rows = taskRows.filter((r) => r.title.trim());
    for (const r of rows) {
      if (r.kind !== 'once' && !r.date) return setError(`« ${r.title.trim()} » : indiquez la date de départ de la récurrence.`);
      if (r.date && (r.date < form.startDate || r.date > form.deadline)) return setError(`« ${r.title.trim()} » : la date doit être comprise dans la période de l'objectif.`);
    }
    const data = { ...form, title: form.title.trim(), manualEstimateMinutes: Number(form.manualEstimateMinutes) || 0 };
    let id = goal?.id;
    if (editing) {
      actions.updateGoal(goal.id, data, { source: 'manual', reason });
      // Récurrences calées sur l'ancienne échéance : suivent la nouvelle.
      if (form.deadline !== goal.deadline)
        for (const t of state.tasks)
          if (t.goalId === goal.id && t.status !== 'done' && t.recurrence !== 'none' && t.until === goal.deadline) actions.updateTask(t.id, { until: form.deadline });
    } else if (aiPlan?.milestones.length) {
      const ms = aiPlan.milestones.filter((m) => m.title.trim());
      id = actions.addGoal(data, ms.map((m) => ({ id: m.id, title: m.title.trim(), targetDate: m.targetDate })));
      // Tâches proposées : ponctuelles « à programmer » (le plan les placera), récurrentes sur la durée de leur étape.
      let from = form.startDate > todayISO() ? form.startDate : todayISO();
      for (const m of ms) {
        for (const t of m.tasks)
          actions.addTask({
            goalId: id,
            milestoneId: m.id,
            title: t.title,
            estimatedMinutes: t.minutes,
            recurrence: t.recurrence,
            date: t.recurrence === 'none' ? null : from <= m.targetDate ? from : m.targetDate,
            until: t.recurrence === 'none' ? null : m.targetDate,
          });
        if (addDays(m.targetDate, 1) > from) from = addDays(m.targetDate, 1);
      }
    } else {
      id = actions.addGoal(data, steps.map((s) => s.trim()).filter(Boolean));
    }
    for (const r of rows)
      actions.addTask({
        goalId: id,
        title: r.title.trim(),
        date: r.date || null,
        startTime: r.date && r.startTime ? r.startTime : null,
        estimatedMinutes: Number(r.minutes) || 0,
        recurrence: r.kind === 'once' ? 'none' : r.kind,
        until: r.kind === 'once' ? null : form.deadline,
      });
    onClose();
    if (!editing) navigate('goal', id);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? "Modifier l'objectif" : 'Nouvel objectif'}
      width="max-w-xl"
      footer={
        <>
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="goal-form" className="max-sm:flex-1 max-sm:justify-center">
            {editing ? 'Enregistrer' : "Créer l'objectif"}
          </Button>
        </>
      }
    >
      <form id="goal-form" onSubmit={submit} className="space-y-4">
        <Field label="Titre">
          <input autoFocus className={inputCls} value={form.title} onChange={set('title')} placeholder="Ex. : Obtenir la certification AWS" />
        </Field>
        <Field label="Description">
          <textarea rows={2} className={inputCls} value={form.description} onChange={set('description')} placeholder="Pourquoi cet objectif compte-t-il ?" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Catégorie">
            <select className={inputCls} value={form.category} onChange={set('category')}>
              {Object.entries(CATEGORIES).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Priorité">
            <select className={inputCls} value={form.priority} onChange={set('priority')}>
              {Object.entries(PRIORITIES).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Date de début" className="col-span-2 sm:col-span-1">
            <input type="date" className={inputCls} value={form.startDate} onChange={set('startDate')} required />
          </Field>
          <Field label="Échéance cible" className="col-span-2 sm:col-span-1">
            <input type="date" className={inputCls} value={form.deadline} onChange={set('deadline')} required />
          </Field>
        </div>
        {dateChanged && (
          <Field label={form.deadline > goal.deadline ? 'Raison du report (facultatif)' : 'Raison du changement (facultatif)'} hint="Gardée dans l'historique des reports de l'objectif.">
            <input className={inputCls} value={reason} maxLength={160} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : imprévu professionnel, estimation trop optimiste…" />
          </Field>
        )}

        <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <div className="mb-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">Temps estimé total</div>
          <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
            {[
              ['auto', 'Calculé (somme des tâches)'],
              ['manual', 'Défini manuellement'],
            ].map(([v, l]) => (
              <label key={v} className="flex items-center gap-2 py-1.5 text-sm sm:py-0">
                <input type="radio" name="estimateMode" checked={form.estimateMode === v} onChange={() => set('estimateMode')(v)} className="accent-indigo-600" />
                {l}
              </label>
            ))}
          </div>
          {form.estimateMode === 'manual' && (
            <div className="mt-3">
              <DurationInput value={form.manualEstimateMinutes} onChange={set('manualEstimateMinutes')} />
            </div>
          )}
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 accent-indigo-600" checked={form.autoValidate} onChange={set('autoValidate')} />
          <span>
            Valider automatiquement une étape lorsque toutes ses tâches sont terminées
            <span className="block text-xs text-zinc-500">Sinon, les étapes se valident manuellement.</span>
          </span>
        </label>

        {!editing && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 dark:border-indigo-500/30 dark:bg-indigo-500/5">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <span className="min-w-0 flex-1 text-sm font-medium">Étapes et durées proposées par l'IA</span>
              <Button size="sm" variant={aiPlan ? 'secondary' : 'primary'} onClick={askAi} disabled={aiState.busy}>
                {aiState.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {aiState.busy ? 'Réflexion…' : aiPlan ? 'Nouvelle proposition' : "Proposer avec l'IA"}
              </Button>
              {aiPlan && (
                <Button size="sm" variant="ghost" onClick={() => setAiPlan(null)}>
                  Abandonner
                </Button>
              )}
            </div>
            {!aiPlan && !aiState.error && (
              <p className="mt-1.5 text-[11px] text-zinc-500">
                À partir du titre, de la description et des dates, avec votre temps disponible. Utilise votre clé API (fournisseur choisi dans Paramètres → Assistant IA) : gratuit chez Gemini, Groq ou OpenRouter, sinon quelques centimes à votre charge.
              </p>
            )}
            {aiState.error === 'nokey' ? (
              <div className="mt-2 space-y-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                <p>
                  Collez votre clé API {providerName()} (créée sur{' '}
                  <a className="text-indigo-600 hover:underline dark:text-indigo-400" href={PROVIDERS[getAiProvider()].keyUrl} target="_blank" rel="noreferrer">
                    {new URL(PROVIDERS[getAiProvider()].keyUrl).host}
                  </a>
                  ). Elle reste sur cet appareil ; modèle et clé se règlent dans Paramètres → Assistant IA.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input type="password" autoComplete="off" className={inputCls} placeholder="sk-ant-…" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!looksLikeKey(keyInput)}
                    onClick={() => {
                      setAiKey(keyInput);
                      setKeyInput('');
                      askAi();
                    }}
                  >
                    Enregistrer et proposer
                  </Button>
                </div>
              </div>
            ) : (
              aiState.error && <p className="mt-2 text-xs text-red-600">{aiState.error}</p>
            )}
            {aiPlan && (
              <div className="mt-3">
                <AiPlanEditor plan={aiPlan} setPlan={setAiPlan} startDate={form.startDate} deadline={form.deadline} />
              </div>
            )}
          </div>
        )}

        {!editing && !aiPlan && (
          <div>
            <div className="mb-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">Découper en étapes</div>
            <div className="space-y-2">
              {steps.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                  <GripVertical className="hidden h-4 w-4 text-zinc-300 sm:block" />
                  <span className="w-5 text-center text-xs font-semibold text-zinc-400">{i + 1}</span>
                  <input
                    className={cx(inputCls, 'flex-1')}
                    value={s}
                    placeholder={`Étape ${i + 1}`}
                    onChange={(e) => setSteps((arr) => arr.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                  <IconButton title="Retirer" onClick={() => setSteps((arr) => arr.filter((_, j) => j !== i))}>
                    <X />
                  </IconButton>
                </div>
              ))}
            </div>
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => setSteps((a) => [...a, ''])}>
              <Plus className="h-3.5 w-3.5" /> Ajouter une étape
            </Button>
          </div>
        )}
        <div>
          <div className="mb-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">{editing ? 'Ajouter des tâches' : 'Tâches (facultatif)'}</div>
          <p className="mb-2 text-[11px] text-zinc-400">
            Ponctuelles, ou récurrentes chaque jour / chaque semaine pendant la période de l'objectif (jusqu'à son échéance).
          </p>
          <GoalTasksEditor rows={taskRows} setRows={setTaskRows} startDate={form.startDate} deadline={form.deadline} />
        </div>
        <ShareWith kind="goal" itemId={goal?.id} value={form.sharedWith} onChange={(v) => setForm((f) => ({ ...f, sharedWith: v }))} sharedFrom={goal?.sharedFrom} />
        {error && <p className="text-sm text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}
