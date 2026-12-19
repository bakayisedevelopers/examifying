import { useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, BookOpen, CreditCard, LogOut, Users, Menu, X, ChevronLeft, GraduationCap, Tag, ListChecks, LoaderCircle } from 'lucide-react';
import { Logo } from './Logo';
import { SiteFooter } from './SiteFooter';
import { ROLES } from '../../lib/constants';
import { useAuth } from '../../hooks/useAuth';
import { useStudentSubscriptionState } from '../../hooks/useStudentSubscriptionState';
import { useOperationStatus } from '../../hooks/useOperationStatus';
import { useParentStudentWorkspace } from '../../hooks/useStudentWorkspaceProfile';

const navigationByRole = {
  [ROLES.STUDENT]: [
    { to: '/student', label: 'Home', icon: LayoutDashboard },
    { to: '/student/lessons', label: 'Lessons', icon: GraduationCap },
    { to: '/student/topics', label: 'Topics', icon: ListChecks },
    { to: '/student/papers', label: 'Past papers', icon: BookOpen },
  ],
  [ROLES.TUTOR]: [
    { to: '/tutor', label: 'Home', icon: LayoutDashboard },
    { to: '/tutor/students', label: 'Students', icon: Users },
    { to: '/tutor/lessons', label: 'Lessons', icon: GraduationCap },
    { to: '/tutor/topics', label: 'Topics', icon: ListChecks },
    { to: '/tutor/papers', label: 'Past papers', icon: BookOpen },
  ],
  [ROLES.ADMIN]: [
    { to: '/admin', label: 'Home', icon: LayoutDashboard },
    { to: '/admin/users', label: 'Users', icon: Users },
    { to: '/admin/papers', label: 'Past papers', icon: BookOpen },
    { to: '/admin/payments', label: 'Payments', icon: CreditCard },
    { to: '/admin/discount-codes', label: 'Discount codes', icon: Tag },
  ],
  [ROLES.PARENT]: [
    { to: '/parent', label: 'Home', icon: LayoutDashboard },
    { to: '/parent/kids', label: 'Kids', icon: Users },
    { to: '/parent/family-subscription', label: 'Family Subscription', icon: CreditCard },
    { to: '/parent/papers', label: 'Past papers', icon: BookOpen },
  ],
};

import { useEffectiveRole } from '../../utils/effectiveRole';
import { warmNavigationRoute } from '../../routes/preloadNavigationRoute';

const getNavigationForRole = (role, isTeacher) => {
  const prefix = isTeacher ? '/teacher' : `/${role}`;
  if (role === ROLES.TUTOR || isTeacher) {
    return [
      { to: prefix, label: 'Home', icon: LayoutDashboard },
      { to: `${prefix}/students`, label: 'Students', icon: Users },
      { to: `${prefix}/lessons`, label: 'Lessons', icon: GraduationCap },
      { to: `${prefix}/topics`, label: 'Topics', icon: ListChecks },
      { to: `${prefix}/papers`, label: 'Past papers', icon: BookOpen },
    ];
  }
  return navigationByRole[role] ?? [];
};

export const AppShell = ({ title, subtitle, role: propRole, user, onLogout, mobileHeaderContent, children }) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [switchAccountError, setSwitchAccountError] = useState('');
  const { role, isTeacher } = useEffectiveRole();
  const parentWorkspace = useParentStudentWorkspace();
  const isParentWorkspace = Boolean(parentWorkspace?.studentProfile?.uid);
  const effectiveRole = isParentWorkspace
    ? ROLES.PARENT
    : propRole === 'teacher' || isTeacher ? 'teacher' : (propRole || role);
  const { profile, user: authUser, bakayiseIdentity, beginBakayiseSignIn } = useAuth();
  const account = useMemo(() => ({ ...(authUser ?? {}), ...(profile ?? {}), ...(user ?? {}) }), [authUser, profile, user]);
  const subscriptionState = useStudentSubscriptionState(effectiveRole === ROLES.STUDENT ? account : null);
  const { runOperation } = useOperationStatus();
  const isFreeStudent = effectiveRole === ROLES.STUDENT && !subscriptionState?.paymentCompleted;
  const childBasePath = isParentWorkspace ? `/parent/kids/${parentWorkspace.studentProfile.uid}` : '';
  const roleNavigation = isParentWorkspace ? [
    { to: '/parent', label: 'Family Home', icon: LayoutDashboard },
    { to: '/parent/kids', label: 'Kids', icon: Users },
    { to: '/parent/family-subscription', label: 'Family Subscription', icon: CreditCard },
    { to: `${childBasePath}/home`, label: 'Student Home', icon: LayoutDashboard },
    { to: `${childBasePath}/lessons`, label: 'Lessons', icon: GraduationCap },
    { to: `${childBasePath}/topics`, label: 'Topics', icon: ListChecks },
    { to: `${childBasePath}/papers`, label: 'Past papers', icon: BookOpen },
    { to: `${childBasePath}/subscription`, label: 'Subscription', icon: CreditCard },
    { to: `${childBasePath}/profile/details`, label: 'Personal details', icon: Users },
    { to: `${childBasePath}/profile/subjects`, label: 'Subjects', icon: BookOpen },
  ] : getNavigationForRole(effectiveRole, effectiveRole === 'teacher');
  const isUnpaidStudent = effectiveRole === ROLES.STUDENT
    && !['paid_incomplete', 'paid_completed'].includes(account.profileCompletionStatus);
  const isAccountSetupIncomplete = account.accountSetupStatus === 'required';
  const isStudentProfileIncomplete = effectiveRole === ROLES.STUDENT && account.profileCompletionStatus === 'paid_incomplete';
  const isTutorProfileIncomplete = ['tutor', 'teacher'].includes(effectiveRole) && account.profileCompletionStatus !== 'completed';
  const onboardingLocked = isAccountSetupIncomplete || isUnpaidStudent || isStudentProfileIncomplete || isTutorProfileIncomplete;
  const onboardingPath = isAccountSetupIncomplete
    ? effectiveRole === ROLES.STUDENT ? '/student/account-setup' : effectiveRole === 'teacher' ? '/teacher/account-setup' : '/tutor/account-setup'
    : effectiveRole === ROLES.STUDENT
    ? '/student/onboarding'
    : effectiveRole === 'teacher' ? '/teacher/onboarding' : '/tutor/onboarding';
  const navigation = isAccountSetupIncomplete ? [] : isParentWorkspace ? roleNavigation : isUnpaidStudent
    ? [{ to: '/student/papers', label: 'Browse past papers', icon: BookOpen }]
    : onboardingLocked ? [] : roleNavigation;
  const homePath = isParentWorkspace ? `${childBasePath}/home` : onboardingLocked ? onboardingPath : isFreeStudent ? '/student/papers' : `/${effectiveRole}`;
  const profilePath = isParentWorkspace ? `${childBasePath}/profile/details` : `/${effectiveRole}/profile`;
  const displayName = account.displayName || account.name || account.fullName || 'Account';
  const email = account.email || '';
  const avatarUrl = account.photoURL || account.photoUrl || account.avatarUrl || account.profileImageUrl || account.avatar || '';
  const initials = (displayName !== 'Account' ? displayName : email)
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || 'U';
  const identityLabel = isParentWorkspace ? 'Parent view' : effectiveRole === ROLES.STUDENT
    ? (subscriptionState?.subscriptionPlanName || 'Student')
    : ({ teacher: 'Teacher', tutor: 'Tutor', admin: 'Admin', parent: 'Parent' }[effectiveRole] || 'Account');
  const navigate = useNavigate();
  const location = useLocation();
  const centralAccount = bakayiseIdentity || account;
  const switchAccount = () => {
    setSwitchingAccount(true);
    setSwitchAccountError('');
    try {
      beginBakayiseSignIn({ role: effectiveRole, returnTo: `${location.pathname}${location.search}${location.hash}`, intent: 'signin', switchAccount: true });
    } catch (error) {
      setSwitchingAccount(false);
      setSwitchAccountError(error?.message || 'Could not open the Bakayise account chooser.');
    }
  };
  const accountMenu = (
    <div className="relative">
      <button type="button" onClick={() => setAccountMenuOpen((value) => !value)} aria-expanded={accountMenuOpen} aria-label="Open account menu" className="grid h-10 w-10 place-items-center overflow-hidden rounded-full border-2 border-lime-400/50 bg-slate-900 text-sm font-bold text-lime-200 shadow-sm hover:border-lime-300">
        {centralAccount.photoURL || centralAccount.photoUrl ? <img src={centralAccount.photoURL || centralAccount.photoUrl} alt="" className="h-full w-full object-cover" /> : initials}
      </button>
      {accountMenuOpen && <div className="absolute right-0 top-full z-[60] mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-700 bg-slate-900 p-3 text-slate-100 shadow-2xl">
        <div className="border-b border-slate-800 px-2 pb-3"><p className="truncate text-sm font-semibold">{centralAccount.displayName || centralAccount.email || displayName}</p><p className="truncate text-xs text-slate-400">{centralAccount.email || email}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-lime-300">Bakayise account · {identityLabel}</p></div>
        <button type="button" onClick={switchAccount} disabled={switchingAccount} className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-3 py-2.5 text-xs font-bold text-slate-950 hover:bg-lime-200 disabled:opacity-70">{switchingAccount ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}Switch account</button>
        {switchAccountError ? <p role="alert" className="mt-2 text-xs leading-5 text-rose-300">{switchAccountError}</p> : null}
        <Link to={profilePath} onClick={() => setAccountMenuOpen(false)} className="mt-2 block rounded-xl px-3 py-2 text-center text-xs font-semibold text-slate-300 hover:bg-slate-800">Profile and {effectiveRole === ROLES.STUDENT ? `${identityLabel} plan` : 'account settings'}</Link>
        <a href="https://bakayise.com/account" target="_blank" rel="noreferrer" className="mt-1 block rounded-xl px-3 py-2 text-center text-xs font-semibold text-slate-400 hover:bg-slate-800">Manage Bakayise account</a>
      </div>}
    </div>
  );
  const renderNavigationLink = ({ to, label, icon: Icon }) => (
    <NavLink
      key={to}
      to={to}
      end={to === `/${effectiveRole}` || to === '/parent/kids' || (isParentWorkspace && to === `${childBasePath}/home`)}
      onClick={() => setIsMobileMenuOpen(false)}
      onMouseEnter={() => warmNavigationRoute(to)}
      onFocus={() => warmNavigationRoute(to)}
      onPointerDown={() => warmNavigationRoute(to)}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-medium transition ${
          isActive
            ? 'bg-lime-400/15 text-lime-400 border border-lime-400/30 font-semibold shadow-[0_0_15px_rgba(163,230,53,0.15)]'
            : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
        }`
      }
    >
      <Icon className="h-4 w-4" />
      {label}
    </NavLink>
  );
  const handleLogout = () => runOperation({ operationName: 'Signing out', successMessage: 'You have been signed out.', autoDismissMs: 650 }, () => onLogout?.()).catch(() => {});
  const handleBack = () => {
    if (onboardingLocked) {
      navigate(onboardingPath, { replace: true });
      return;
    }
    const historyIndex = Number(window.history.state?.idx);
    if (Number.isInteger(historyIndex) && historyIndex > 0) navigate(-1);
    else if (['tutor', 'teacher'].includes(effectiveRole) && window.location.pathname.includes('/students/')) {
      const currentPath = window.location.pathname;
      const studentsPath = currentPath.includes('/history/')
        ? currentPath.split('/history/')[0]
        : currentPath.slice(0, currentPath.lastIndexOf('/'));
      navigate(studentsPath, { replace: true });
    } else navigate(homePath, { replace: true });
  };

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-950 text-slate-100 selection:bg-lime-400 selection:text-slate-950 lg:static lg:h-screen">
      <div className="mx-auto flex h-[100dvh] max-h-[100dvh] max-w-7xl flex-col gap-4 px-4 py-4 lg:grid lg:h-screen lg:max-h-none lg:grid-cols-[260px_1fr] lg:gap-6 lg:px-6">
        
        {/* Mobile Header */}
        <div className="z-30 grid flex-none grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-2 border-0 bg-transparent p-0 shadow-none backdrop-blur-none lg:hidden">
          <button
            type="button"
            onClick={handleBack}
            className="grid h-11 w-11 place-items-center rounded-full border border-slate-700/80 bg-slate-950 text-lime-300 shadow-[0_3px_14px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-lime-400/60 hover:bg-slate-900 hover:text-lime-200 active:scale-95"
            aria-label="Go back"
          >
            <ChevronLeft className="h-6 w-6 stroke-[2.5]" />
          </button>
          <div className="flex min-w-0 justify-center text-center">
            {mobileHeaderContent ?? (
              <h1
                className="inline-flex min-w-0 max-w-full items-center justify-center truncate rounded-full border border-slate-700/80 bg-slate-950 px-3 py-1 text-sm leading-5 font-extrabold text-lime-200 shadow-[0_3px_14px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)]"
              >
                <span className="truncate bg-gradient-to-r from-lime-400 via-lime-300 to-emerald-400 bg-clip-text text-transparent">{title}</span>
              </h1>
            )}
          </div>
          <div className="relative flex items-center gap-1">{accountMenu}<button type="button" onClick={() => setIsMobileMenuOpen(true)} className="grid h-11 w-11 place-items-center rounded-full border border-slate-700/80 bg-slate-950 text-lime-300 shadow-[0_3px_14px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-lime-400/60 hover:bg-slate-900 hover:text-lime-200 active:scale-95" aria-label="Open navigation"><Menu className="h-6 w-6" /></button></div>
        </div>

        {/* Mobile Drawer Backdrop */}
        {isMobileMenuOpen && (
          <div 
            className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden transition-opacity"
            onClick={() => setIsMobileMenuOpen(false)}
          />
        )}

        <aside 
          className={`panel z-50 flex flex-col p-5 border-slate-800 !bg-slate-950/95 transition-transform duration-300 ease-in-out
            fixed inset-y-4 left-4 max-h-[calc(100dvh-2rem)] max-w-[300px] w-[90vw] overflow-y-auto overscroll-contain
            ${isMobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-[calc(100%+1.5rem)]'}
            lg:!bg-slate-900/95 lg:sticky lg:top-4 lg:h-[calc(100vh-2rem)] lg:w-auto lg:max-w-none lg:translate-x-0 lg:shadow-sm`}
        >
          <div className="mb-5 flex items-center justify-between lg:hidden">
            <Link to={homePath} className="block" onClick={() => setIsMobileMenuOpen(false)}>
              <Logo showText={false} />
            </Link>
            <button
              onClick={() => setIsMobileMenuOpen(false)}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 lg:hidden transition"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <Link
            to={profilePath}
            onClick={() => setIsMobileMenuOpen(false)}
            onMouseEnter={() => warmNavigationRoute(profilePath)}
            onFocus={() => warmNavigationRoute(profilePath)}
            onPointerDown={() => warmNavigationRoute(profilePath)}
          className="mb-5 hidden min-w-0 flex-col items-center border-b border-slate-800 pb-5 text-center transition hover:opacity-90 lg:flex"
          >
            <span className="relative flex h-14 w-14 flex-none items-center justify-center overflow-hidden rounded-full border border-slate-700 bg-slate-800 text-sm font-semibold text-lime-300">
              {initials}
              {avatarUrl ? <img src={avatarUrl} alt="" className="absolute inset-0 h-full w-full object-cover" onError={(event) => { event.currentTarget.style.display = 'none'; }} /> : null}
            </span>
            <span className="mt-3 w-full truncate text-sm font-semibold text-white">{displayName}</span>
            {email ? <span className="mt-1 w-full truncate text-xs text-slate-400">{email}</span> : null}
            <span className="mt-2 max-w-full truncate rounded-full border border-lime-400/20 bg-lime-400/10 px-2.5 py-1 text-xs font-medium text-lime-300">
              {identityLabel}{effectiveRole === ROLES.STUDENT ? ' plan' : ''}
            </span>
          </Link>
          <nav className="space-y-2">
            {isParentWorkspace ? (
              <>
                <div className="space-y-2">{navigation.slice(0, 3).map(renderNavigationLink)}</div>
                <div className="my-3 border-t border-slate-800" aria-hidden="true" />
                <div className="space-y-2">{navigation.slice(3).map(renderNavigationLink)}</div>
              </>
            ) : navigation.map(renderNavigationLink)}
          </nav>
          <div className="mt-auto hidden rounded-2xl border border-slate-800 bg-slate-950/80 p-4 lg:block">
            <p className="text-xs uppercase tracking-[0.25em] text-slate-400">Signed in</p>
            <button type="button" onClick={() => { setIsMobileMenuOpen(false); handleLogout(); }} className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-rose-400 hover:text-rose-300">
              <LogOut className="h-4 w-4" />
              Log out
            </button>
          </div>
          <Link
            to={profilePath}
            onClick={() => setIsMobileMenuOpen(false)}
            className="mt-auto block truncate rounded-2xl border border-slate-800 bg-slate-950/80 px-4 py-3 text-sm font-semibold text-white transition hover:border-lime-400/40 hover:text-lime-200 lg:hidden"
            aria-label={`Open ${displayName}'s profile`}
          >
            {displayName}
          </Link>
        </aside>
        <main className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain pb-[calc(2rem+env(safe-area-inset-bottom))] pr-1 lg:pb-4">
          <header className="panel hidden flex-col gap-3 p-6 border-slate-800 bg-slate-900/90 md:flex-row md:items-center md:justify-between lg:sticky lg:top-0 lg:z-30 lg:flex">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.25em] text-lime-400">{role} workspace</p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">{title}</h1>
              <p className="mt-2 max-w-3xl text-sm text-slate-400">{subtitle}</p>
            </div>
            {accountMenu}
          </header>
          {children}
          <SiteFooter compact />
        </main>
      </div>
    </div>
  );
};
