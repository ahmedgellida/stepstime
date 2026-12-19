import { useCallback, useEffect, useMemo, useState } from 'react';
import { Moon, Settings, Sun } from 'lucide-react';
import { UIContext, useStore } from './store/store';
import TopNav, { SyncIndicator } from './components/Sidebar';
import InstallApp from './components/InstallApp';
import TimerWidget from './components/TimerWidget';
import BackupBanner from './components/BackupBanner';
import AutoFillBanner from './components/AutoFillBanner';
import SyncManager from './components/SyncManager';
import PushScheduler from './components/PushScheduler';
import ReminderManager from './components/ReminderManager';
import GoalFormModal from './components/GoalFormModal';
import MilestoneFormModal from './components/MilestoneFormModal';
import TaskFormModal from './components/TaskFormModal';
import ScheduleModal from './components/ScheduleModal';
import LaterModal from './components/LaterModal';
import TimeEntryModal from './components/TimeEntryModal';
import SettingsModal from './components/SettingsModal';
import CommitmentFormModal from './components/CommitmentFormModal';
import CalendarExportModal from './components/CalendarExportModal';
import RescheduleModal from './components/RescheduleModal';
import RescheduleBanner from './components/RescheduleBanner';
import ReportBanner from './components/ReportBanner';
import ProtectionFormModal from './components/ProtectionFormModal';
import SplitModal from './components/SplitModal';
import EstimateModal from './components/EstimateModal';
import ReportModal from './components/ReportModal';
import PrioritiesModal from './components/Priorities';
import NewDateModal from './components/NewDateModal';
import DepartureModal from './components/DepartureModal';
import AiGoalModal from './components/AiGoalModal';
import DepartureBanner from './components/DepartureBanner';
import DateCheckBanner from './components/DateCheckBanner';
import AccountModal, { AuthReturn, ResetPasswordModal, captureAuthReturn } from './components/Account';
import NotSyncedBanner from './components/NotSyncedBanner';
import AlertsBanner from './components/AlertsBanner';
import LogoMark from './components/Logo';
import MissedAlertsBanner from './components/MissedAlertsBanner';
import Dashboard from './views/Dashboard';
import Today from './views/Today';
import AlertStack from './components/AlertStack';
import PullToSync from './components/PullToSync';
import Toast from './components/Toast';
import LockGate from './components/LockScreen';
import { ContactWatcher } from './components/Contacts';
import { ShareManager } from './components/Share';
import { DeviceAutomation } from './components/DeviceExtras';
import { BottomNav, Fab } from './components/MobileNav';
import GoalsView from './views/GoalsView';
import GoalDetail from './views/GoalDetail';
import Planner from './views/Planner';
import Capacity from './views/Capacity';
import LongPlan from './views/LongPlan';
import WeeklyReview from './views/WeeklyReview';
import Habits from './views/Habits';
import Stats from './views/Stats';
import HabitFormModal from './components/HabitFormModal';

const MODALS = {
  account: AccountModal,
  resetPassword: ResetPasswordModal,
  goal: GoalFormModal,
  milestone: MilestoneFormModal,
  task: TaskFormModal,
  schedule: ScheduleModal,
  later: LaterModal,
  time: TimeEntryModal,
  settings: SettingsModal,
  commitment: CommitmentFormModal,
  calendar: CalendarExportModal,
  reschedule: RescheduleModal,
  protection: ProtectionFormModal,
  split: SplitModal,
  habit: HabitFormModal,
  estimate: EstimateModal,
  report: ReportModal,
  priorities: PrioritiesModal,
  newDates: NewDateModal,
  departure: DepartureModal,
  aiGoal: AiGoalModal,
};

// Retour d'un lien reçu par e-mail (confirmation, mot de passe oublié, changement d'adresse) :
// on garde ce qu'il faut puis on nettoie l'adresse.
captureAuthReturn();

const VIEWS = ['today', 'dashboard', 'goals', 'goal', 'planner', 'habits', 'capacity', 'plan', 'review', 'stats'];
const TITLES = {
  today: "Aujourd'hui",
  dashboard: "Vue d'ensemble",
  goals: 'Objectifs',
  goal: 'Objectif',
  planner: 'Planning',
  habits: 'Événements',
  capacity: 'Solde-time',
  plan: 'Plan long terme',
  review: 'Revue hebdo',
  stats: 'Statistiques',
};

// Navigation par hash : #/today (accueil), #/dashboard, #/goals, #/goal/<id>, #/planner, #/capacity, #/plan
const parseHash = () => {
  const [, view = 'today', goalId = null] = window.location.hash.split('/');
  return { view: VIEWS.includes(view) ? view : 'today', goalId };
};

export default function App() {
  const { state, idx, actions } = useStore();
  const [route, setRoute] = useState(parseHash);
  const [modal, setModal] = useState(null);

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash());
      window.scrollTo({ top: 0 }); // aussi avec le bouton Retour du téléphone
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((view, goalId = null) => {
    window.location.hash = goalId ? `/${view}/${goalId}` : `/${view}`;
    window.scrollTo({ top: 0 });
  }, []);
  const openModal = useCallback((type, props = {}) => setModal({ type, props }), []);
  const closeModal = useCallback(() => setModal(null), []);
  const ui = useMemo(() => ({ route, navigate, openModal, closeModal }), [route, navigate, openModal, closeModal]);

  const goalMissing = route.view === 'goal' && !idx.goalById[route.goalId];
  const ModalComponent = modal ? MODALS[modal.type] : null;

  return (
    <UIContext.Provider value={ui}>
      <div className="min-h-full">
        {/* Navigation : barre horizontale en haut sur ordinateur, onglets en bas sur téléphone (BottomNav). */}
        <TopNav />

        <main className="min-w-0">
          <header className="safe-top sticky top-0 z-30 flex items-center gap-2.5 border-b border-zinc-200 bg-white/85 px-4 py-2.5 backdrop-blur lg:hidden dark:border-zinc-800 dark:bg-zinc-900/85">
            <LogoMark size="h-7 w-7" glyph="h-4 w-4" />
            <span className="flex-1 truncate text-base font-semibold">{TITLES[route.view] || 'Time-Out'}</span>
            <SyncIndicator onClick={() => openModal('settings', { section: 'sync' })} />
            <button
              type="button"
              onClick={actions.toggleTheme}
              className="rounded-md p-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              aria-label={state.theme === 'dark' ? 'Mode clair' : 'Mode sombre'}
              title={state.theme === 'dark' ? 'Mode clair' : 'Mode sombre'}
            >
              {state.theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => openModal('settings')}
              className="rounded-md p-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              aria-label="Paramètres"
              title="Paramètres"
            >
              <Settings className="h-5 w-5" />
            </button>
          </header>

          <div className="mx-auto max-w-7xl px-4 pb-40 pt-5 sm:px-6 lg:px-8 lg:pt-8">
            <div className="-mx-3 mb-2 max-w-sm lg:hidden">
              <InstallApp />
            </div>
            <AutoFillBanner />
            <AlertStack>
              <AlertsBanner />
              <MissedAlertsBanner />
              <RescheduleBanner />
              <DepartureBanner />
              <DateCheckBanner />
              <NotSyncedBanner />
              <ReportBanner />
              <BackupBanner />
            </AlertStack>
            <div key={`${route.view}/${route.goalId || ''}`} className="page-enter">
            {route.view === 'today' && <Today />}
            {route.view === 'dashboard' && <Dashboard />}
            {route.view === 'goals' && <GoalsView />}
            {route.view === 'goal' && !goalMissing && <GoalDetail key={route.goalId} goalId={route.goalId} />}
            {route.view === 'goal' && goalMissing && <GoalsView />}
            {route.view === 'planner' && <Planner />}
            {route.view === 'capacity' && <Capacity />}
            {route.view === 'plan' && <LongPlan />}
            {route.view === 'review' && <WeeklyReview />}
            {route.view === 'habits' && <Habits />}
            {route.view === 'stats' && <Stats />}
            </div>
          </div>
        </main>
      </div>

      <BottomNav />
      <Fab />
      <PullToSync />
      <Toast />
      <AuthReturn />
      <ContactWatcher />
      <ShareManager />
      <LockGate />
      <DeviceAutomation />

      <SyncManager />
      <PushScheduler />
      <ReminderManager />
      <TimerWidget />
      {ModalComponent && <ModalComponent {...modal.props} onClose={closeModal} />}
    </UIContext.Provider>
  );
}
