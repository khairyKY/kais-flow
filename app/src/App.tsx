import { Suspense, lazy, type ComponentType } from 'react'
import { createBrowserRouter, RouterProvider, useMatches, type RouteObject } from 'react-router'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { queryClient, idbPersister } from './lib/queryClient'
import { AuthProvider, useAuth } from './features/auth/AuthProvider'
import { RequireAuth } from './features/auth/RequireAuth'
import { SignInPage } from './features/auth/SignInPage'
import { AppLayout } from './components/AppLayout'
import { KitReference } from './components/KitReference'
import { NotFoundPage, RouteErrorPage } from './components/RouteErrorPage'
import { isCapacitorShell } from './lib/platform'
import { captureStack, stackMove } from './lib/motion'
import { inSettings } from './features/settings/categories'
import { warmLater } from './lib/pageWarm'
import { offerInstallNow, openInstallGuide, useInstallGuide } from './lib/iosPwa'

// Route-level code splitting — each page is its own chunk, loaded on demand.
// Keeps the heavy pages (FullCalendar, rrule, chrono) out of the initial bundle.
// AppLayout + SignInPage stay eager: the shell and entry are needed immediately.
// M1b: the tab bar's pages (Today, Inbox, Calendar, Tasks) are then fetched in the background once the signed-in
// shell is idle (lib/pageWarm, AppLayout), so switching tabs never shows the blank fallback. iOS PWA (2026-10-29):
// only those — every other page loads when it's opened (from the service worker's cache once it has been).
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K, warm = false) {
  if (warm) warmLater(load)
  return lazy(() => load().then((m) => ({ default: m[name] })))
}
// Motion 2c/2d: a page that drags holds the drag world (components/drag + @dnd-kit), loaded with it —
// not with the shell; the sidebar's filing spots join it through components/dragSpots.
function dragPage<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K, warm = false) {
  const loadBoth = () => Promise.all([load(), import('./components/drag')])
  if (warm) warmLater(loadBoth)
  return lazy(() =>
    loadBoth().then(([m, { DragShell }]) => {
      const Page: ComponentType = m[name]
      const Dragging = () => (
        <DragShell>
          <Page />
        </DragShell>
      )
      return { default: Dragging }
    }),
  )
}
const TodayPage = dragPage(() => import('./features/today/TodayPage'), 'TodayPage', true)
const InboxPage = dragPage(() => import('./features/inbox/InboxPage'), 'InboxPage', true)
const TasksPage = dragPage(() => import('./features/tasks/TasksPage'), 'TasksPage', true)
const CalendarPage = page(() => import('./features/calendar/CalendarPage'), 'CalendarPage', true)
const TaskEditorPage = page(() => import('./features/calendar/TaskEditorPage'), 'TaskEditorPage')
const CreatePage = page(() => import('./features/calendar/CreatePage'), 'CreatePage')
const RoutinesPage = page(() => import('./features/routines/RoutinesPage'), 'RoutinesPage')
const WeeklyReviewPage = page(() => import('./features/rituals/WeeklyReviewPage'), 'WeeklyReviewPage')
const SettingsPage = page(() => import('./features/settings/SettingsPage'), 'SettingsPage')
// [K-26] punch 65: the Notifications feed is cut from v1 — Activity is the ledger. Route removed.
const SearchPage = page(() => import('./features/search/SearchPage'), 'SearchPage')
const SharePage = page(() => import('./features/capture/SharePage'), 'SharePage')
const ProjectsPage = dragPage(() => import('./features/projects/ProjectsPage'), 'ProjectsPage')
// A project shared with someone is a shared list (sharing/ProjectRoute); every other one is the ordinary detail page.
const ProjectRoute = page(() => import('./features/sharing/ProjectRoute'), 'ProjectRoute')
const PerennialsPage = page(() => import('./features/projects/PerennialsPage'), 'PerennialsPage')
const JournalPage = page(() => import('./features/journal/JournalPage'), 'JournalPage')
const LibraryPage = page(() => import('./features/library/LibraryPage'), 'LibraryPage')
const FocusPage = page(() => import('./features/focus/FocusPage'), 'FocusPage')
const GardenPage = page(() => import('./features/garden/GardenPage'), 'GardenPage')
const ActivityPage = page(() => import('./features/activity/ActivityPage'), 'ActivityPage')
const HerbariumPage = page(() => import('./features/herbarium/HerbariumPage'), 'HerbariumPage')
const TrashPage = page(() => import('./features/trash/TrashPage'), 'TrashPage')
const PeoplePage = page(() => import('./features/people/PeoplePage'), 'PeoplePage')
const PersonDetailPage = page(() => import('./features/people/PersonDetailPage'), 'PersonDetailPage')
const OnboardingPage = page(() => import('./features/onboarding/OnboardingPage'), 'OnboardingPage')
const OnboardingGate = page(() => import('./features/onboarding/OnboardingGate'), 'OnboardingGate')
const ImportPage = page(() => import('./features/import/ImportPage'), 'ImportPage')
// Tour & help: the Guide (index and articles; More on a phone, the sidebar foot on a computer).
const GuidePage = page(() => import('./features/guide/GuidePage'), 'GuidePage')
// The Notebook page: the day laid out to copy into a paper journal (/notebook?day=today|tomorrow).
const NotebookPage = page(() => import('./features/notebook/NotebookPage'), 'NotebookPage')
// J-11: public, outside RequireAuth/OnboardingGate so a recovery session isn't bounced to /today.
const ResetPage = page(() => import('./features/auth/ResetPage'), 'ResetPage')
// Sharing (v1.6.6): public too — a view link's page (/v/<token>, no account) and an invite link (/join/<code>, kept through sign-in).
const ShareViewPage = page(() => import('./features/sharing/ShareViewPage'), 'ShareViewPage')
const JoinPage = page(() => import('./features/sharing/JoinPage'), 'JoinPage')
// Not a page: the phone task sheet AppLayout lazy-loads. Warmed with the tab pages so the first tap on a row opens it at once.
warmLater(() => import('./features/tasks/TaskSheet'))
// iOS PWA: the Add to Home Screen guide (iOS Safari only; components/InstallGuide).
const InstallGuide = lazy(() => import('./components/InstallGuide').then((m) => ({ default: m.InstallGuide })))
// The Windows tray's windows (src-tauri tray.rs) aren't routes here: they're tray.html, their own small
// entry (features/tray/entry.tsx), so they never load the shell or warm these pages.

// Punch 65: design galleries are for building, not for using — the §04 kit reference
// (/design-system, no auth). Only the dev server registers it; a production build drops the route
// and its code. Kai 2026-10-12 ("fix or cut"): the W8 quick-capture phone mock (/capture) and the
// season-state sheet (/seasons) were cut — git keeps them. (/share, the real share target, is not
// a gallery.)
function designGalleryRoutes(): { public: RouteObject[]; shell: RouteObject[] } {
  return {
    public: [{ path: '/design-system', element: <KitReference />, errorElement: <RouteErrorPage bare /> }],
    shell: [],
  }
}
const galleries = import.meta.env.DEV ? designGalleryRoutes() : { public: [], shell: [] }

// The `*` catch-all's route id — Shell looks for it to tell an unknown address apart.
const NOT_FOUND = 'not-found'

// The signed-in app shell. Signed out, every known page still goes to sign-in (RequireAuth),
// but an unknown address says so plainly instead of bouncing to the sign-in form.
function Shell() {
  const { session, loading } = useAuth()
  const unknownAddress = useMatches().some((m) => m.id === NOT_FOUND)
  if (unknownAddress && !loading && !session) return <NotFoundPage bare />
  return (
    <RequireAuth>
      <AppLayout />
    </RequireAuth>
  )
}

// errorElement (Polish A): no route may fall through to React Router's developer screen.
// The top-level routes get the bare page (a crash there takes the shell with it); inside the
// shell, the pathless route below catches a crashing page so the sidebar stays usable.
const router = createBrowserRouter([
  { path: '/sign-in', element: <SignInPage />, errorElement: <RouteErrorPage bare /> },
  { path: '/reset', element: <ResetPage />, errorElement: <RouteErrorPage bare /> },
  { path: '/v/:token', element: <ShareViewPage />, errorElement: <RouteErrorPage bare /> },
  { path: '/join/:code', element: <JoinPage />, errorElement: <RouteErrorPage bare /> },
  ...galleries.public,
  {
    path: '/',
    element: <Shell />,
    errorElement: <RouteErrorPage bare />,
    children: [
      {
        errorElement: <RouteErrorPage />,
        children: [
          { index: true, element: <OnboardingGate /> },
          // Built surfaces (reskin waves W1–W8)
          { path: 'today', element: <TodayPage /> },
          { path: 'inbox', element: <InboxPage /> },
          { path: 'tasks', element: <TasksPage /> },
          { path: 'tasks/:id', element: <TaskEditorPage /> },
          { path: 'calendar', element: <CalendarPage /> },
          { path: 'new', element: <CreatePage /> },
          { path: 'routines', element: <RoutinesPage /> },
          { path: 'weekly-review', element: <WeeklyReviewPage /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: 'settings/import', element: <ImportPage /> },
          // Settings, layout A (2026-10-26): one category a page, the Integrations providers one level down.
          { path: 'settings/:cat', element: <SettingsPage /> },
          { path: 'settings/:cat/:sub', element: <SettingsPage /> },
          // PWA share-target lands here (manifest share_target -> /share)
          { path: 'share', element: <SharePage /> },
          // New surfaces (Wave 2) — stubbed so the shell nav resolves; each wave swaps its element.
          { path: 'projects', element: <ProjectsPage /> },
          { path: 'projects/:id', element: <ProjectRoute /> },
          { path: 'journal', element: <JournalPage /> },
          { path: 'library', element: <LibraryPage /> },
          { path: 'people', element: <PeoplePage /> },
          { path: 'people/:id', element: <PersonDetailPage /> },
          { path: 'activity', element: <ActivityPage /> },
          { path: 'herbarium', element: <HerbariumPage /> },
          { path: 'focus', element: <FocusPage /> },
          { path: 'garden', element: <GardenPage /> },
          { path: 'trash', element: <TrashPage /> },
          { path: 'search', element: <SearchPage /> },
          { path: 'perennials', element: <PerennialsPage /> },
          { path: 'guide', element: <GuidePage /> },
          { path: 'guide/:slug', element: <GuidePage /> },
          { path: 'notebook', element: <NotebookPage /> },
          ...galleries.shell,
          { id: NOT_FOUND, path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
  {
    path: '/onboarding',
    element: (
      <RequireAuth>
        <OnboardingPage />
      </RequireAuth>
    ),
    errorElement: <RouteErrorPage bare />,
  },
])

// Motion 2b/3a — the stack (lib/motion.ts). Subscribed before RouterProvider mounts, so this runs
// while the outgoing page is still on screen: it reads which way the step goes (the paths, and the
// history index React Router keeps in history.state) and captures what the transition needs.
let lastLocation = router.state.location
let lastIdx = historyIdx()
function historyIdx(): number {
  return typeof window === 'undefined' ? 0 : ((window.history.state as { idx?: number } | null)?.idx ?? 0)
}
router.subscribe((state) => {
  if (state.location.key === lastLocation.key) return // a loading flag, not a new page
  const idx = historyIdx()
  // Settings on a computer is one page: changing category is no step deeper (the phone's list does drill).
  const lateral = window.innerWidth > 767 && inSettings(lastLocation.pathname) && inSettings(state.location.pathname)
  captureStack(lateral ? null : stackMove(lastLocation.pathname, state.location.pathname, state.historyAction, state.historyAction === 'POP' && idx < lastIdx), lastLocation.key)
  lastLocation = state.location
  lastIdx = idx
})

// iOS Safari, not yet on the Home Screen: the guide comes up once the first page has settled (gently, not at load).
if (typeof window !== 'undefined' && offerInstallNow()) window.setTimeout(openInstallGuide, 2500)
function InstallGuideHost() {
  const open = useInstallGuide((s) => s.open)
  return open ? (
    <Suspense fallback={null}>
      <InstallGuide />
    </Suspense>
  ) : null
}

// M1b: Android Back (lib/androidBack.ts) — only the Capacitor shell has one.
if (isCapacitorShell()) void import('./lib/androidBack').then((m) => m.installAndroidBack(() => void router.navigate('/today', { replace: true })))
// The Android share sheet: MainActivity.onNewIntent hands an open page `/share?text&title` here, so a
// share navigates in place instead of reloading the app. `true` tells the shell it was handled.
if (isCapacitorShell()) {
  Object.assign(window, {
    kaisFlowOpen: (path: string) => {
      void router.navigate(path)
      return true
    },
  })
}

function App() {
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={{ persister: idbPersister }}>
      <AuthProvider>
        <RouterProvider router={router} />
        <InstallGuideHost />
      </AuthProvider>
    </PersistQueryClientProvider>
  )
}

export default App
