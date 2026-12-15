import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { Logo } from '../../components/common/Logo';
import { GoogleSignInButton } from '../../components/common/GoogleSignInButton';
import {
  resendExistingAccountVerificationEmail,
  retryExistingAccountBakayiseMigration,
} from '../../services/authService';
import {
  getPortal,
  getPortalConfig,
  getPortalForProfile,
  getPortalSiteUrl,
  getSignupPathForPortal,
  isProfileAllowedOnPortal,
} from '../../utils/portal';

const getProfileDestination = (profile, search) => {
  if (profile.accountSetupStatus === 'required') {
    return profile.role === 'student' ? '/student/account-setup'
      : getPortalForProfile(profile) === 'teacher' ? '/teacher/account-setup' : '/tutor/account-setup';
  }
  if (profile.role === 'student') {
    if (profile.profileCompletionStatus === 'unpaid_incomplete') return `/student/billing${search}`;
    if (profile.profileCompletionStatus === 'paid_incomplete') return '/student/onboarding';
    if (['free', 'circle', 'personalized'].includes(new URLSearchParams(search).get('planId'))
      || new URLSearchParams(search).has('discountCode')) return `/student/billing${search}`;
  }
  if (['tutor', 'teacher'].includes(profile.role) && profile.profileCompletionStatus !== 'completed') {
    return getPortalForProfile(profile) === 'teacher' ? '/teacher/onboarding' : '/tutor/onboarding';
  }
  if (profile.role === 'parent' && new URLSearchParams(search).has('discountCode')) {
    return `/parent?discountCode=${encodeURIComponent(new URLSearchParams(search).get('discountCode'))}`;
  }
  return getPortalForProfile(profile) === 'teacher' ? '/teacher' : `/${profile.role}`;
};

export const LoginPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { beginBakayiseSignIn, login, loginWithGoogle, logout, profile, bakayiseIdentity, loading } = useAuth();
  const [form, setForm] = useState({ email: '', password: '' });
  const [status, setStatus] = useState('');
  const [accountPortal, setAccountPortal] = useState(null);
  const [emailVerificationPending, setEmailVerificationPending] = useState('');
  const [verificationEmailSent, setVerificationEmailSent] = useState(false);
  const [restorationRetryRequired, setRestorationRetryRequired] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);
  const legacyLoginRef = useRef(false);
  const portal = getPortal();
  const portalConfig = getPortalConfig(portal);
  const routeParams = new URLSearchParams(location.search);
  const isLinkingExistingAccount = routeParams.get('linkExisting') === '1';
  routeParams.delete('linkExisting');
  const linkReturnTo = typeof location.state?.bakayiseReturnTo === 'string' ? location.state.bakayiseReturnTo : '';
  let preservedSearch = routeParams.size ? `?${routeParams.toString()}` : '';
  if (isLinkingExistingAccount && linkReturnTo) {
    try {
      const returnUrl = new URL(linkReturnTo, window.location.origin);
      if (returnUrl.origin === window.location.origin) preservedSearch = returnUrl.search;
    } catch { /* Ignore an invalid return target and keep only local search state. */ }
  }
  const signupParams = new URLSearchParams(preservedSearch);
  if (signupParams.has('discountCode')) signupParams.set('checkout', '1');
  const signupPath = getSignupPathForPortal(portal, signupParams.toString());

  useEffect(() => {
    if (isLinkingExistingAccount && profile && !bakayiseIdentity) return;
    if (!profile || legacyLoginRef.current) return;
    navigate(getProfileDestination(profile, preservedSearch), { replace: true });
  }, [bakayiseIdentity, isLinkingExistingAccount, navigate, preservedSearch, profile]);

  const startCentralSignIn = async (intent) => {
    legacyLoginRef.current = false;
    setIsRedirecting(true);
    setStatus('');
    setAccountPortal(null);
    setRestorationRetryRequired(false);
    try {
      const params = new URLSearchParams(location.search);
      if (portalConfig.signupRole) params.set('role', portalConfig.signupRole);
      const returnTo = `${location.pathname}${params.size ? `?${params.toString()}` : ''}`;
      await beginBakayiseSignIn({
        role: portalConfig.signupRole || '',
        returnTo,
        // The Central account page opens the form selected on this screen.
        // A role-specific portal can be the first product a central-only
        // account uses; the broker returns a mapped profile or starts setup.
        intent,
      });
    } catch (error) {
      setStatus(error?.message || 'The Bakayise account page could not be opened.');
      setIsRedirecting(false);
    }
  };

  const finishExistingAccountSignIn = async (signIn) => {
    legacyLoginRef.current = true;
    setIsLoggingIn(true);
    setStatus('');
    setAccountPortal(null);
    setEmailVerificationPending('');
    setRestorationRetryRequired(false);
    try {
      const result = await signIn();
      // The old product credential has served its purpose. Drop it from the
      // form as soon as the local Examifying sign-in succeeds.
      setForm((current) => ({ ...current, password: '' }));
      if (!isProfileAllowedOnPortal(result.profile, portal)) {
        const correctPortal = getPortalForProfile(result.profile);
        await logout();
        legacyLoginRef.current = false;
        setAccountPortal(correctPortal);
        setStatus(`This existing account belongs on the ${getPortalConfig(correctPortal).label.toLowerCase()} site.`);
        return;
      }
      const connection = await result.bakayiseConnection;
      if (connection?.verificationRequired) {
        setEmailVerificationPending(connection.email || result.user.email || '');
        setVerificationEmailSent(connection.verificationEmailSent === true);
        setStatus(connection.warning || 'Verify your Examifying email, then return here and continue account restoration.');
        return;
      }
      if (connection?.warning) {
        setStatus(connection.warning);
        setRestorationRetryRequired(true);
        return;
      }
      navigate(getProfileDestination(result.profile, preservedSearch), { replace: true });
    } catch (error) {
      setStatus(error?.message || 'The existing Examifying account could not be opened.');
      if (['permission-denied', 'firestore/permission-denied'].includes(error?.code)) {
        setRestorationRetryRequired(true);
      }
    } finally {
      setForm((current) => ({ ...current, password: '' }));
      setIsLoggingIn(false);
    }
  };

  const handleEmailSubmit = (event) => {
    event.preventDefault();
    const submittedForm = { ...form };
    void finishExistingAccountSignIn(async () => {
      try {
        return await login({ ...submittedForm, linkExisting: isLinkingExistingAccount });
      } finally {
        submittedForm.password = '';
      }
    });
  };

  const handleGoogleSignIn = () => {
    void finishExistingAccountSignIn(() => loginWithGoogle({ linkExisting: isLinkingExistingAccount }));
  };

  const handleEmailVerificationCheck = async () => {
    setIsLoggingIn(true);
    setStatus('Checking your verification…');
    try {
      const result = await retryExistingAccountBakayiseMigration({
      });
      if (!result.verified) {
        setStatus(`Firebase has not confirmed verification for ${result.email || emailVerificationPending}. Open the email link, then check again.`);
        return;
      }
      if (result.connection?.verificationRequired) {
        setEmailVerificationPending(result.email || emailVerificationPending);
        setVerificationEmailSent(result.connection.verificationEmailSent === true);
        setStatus(result.connection.warning || 'The email is still awaiting verification.');
        return;
      }
      if (result.connection?.warning) {
        setEmailVerificationPending('');
        setRestorationRetryRequired(true);
        setStatus(result.connection.warning);
        return;
      }
      setEmailVerificationPending('');
      setRestorationRetryRequired(false);
      navigate(getProfileDestination(result.profile || profile, preservedSearch), { replace: true });
    } catch (error) {
      setStatus(error?.message || 'The account could not be restored yet. Please try again.');
      setRestorationRetryRequired(true);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleResendVerification = async () => {
    setIsLoggingIn(true);
    setStatus('Sending a new verification email…');
    try {
      const result = await resendExistingAccountVerificationEmail();
      setVerificationEmailSent(!result.alreadyVerified);
      setStatus(result.alreadyVerified
        ? 'Firebase already shows this email as verified. Select “I’ve verified — continue”.'
        : `A new verification email was sent to ${result.email}.`);
    } catch (error) {
      setStatus(error?.message || 'The verification email could not be sent. Please try again.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleRestorationRetry = async () => {
    setIsLoggingIn(true);
    setStatus('Retrying account restoration…');
    try {
      const result = await retryExistingAccountBakayiseMigration({
      });
      if (!result.verified) {
        const verification = await resendExistingAccountVerificationEmail().catch(() => null);
        setEmailVerificationPending(result.email || '');
        setVerificationEmailSent(Boolean(verification && !verification.alreadyVerified));
        setStatus(verification && !verification.alreadyVerified
          ? `A verification email was sent to ${verification.email}. Verify it, then return here.`
          : 'This existing account needs email verification before Bakayise can restore it.');
        return;
      }
      if (result.connection?.verificationRequired) {
        setEmailVerificationPending(result.email || '');
        setVerificationEmailSent(result.connection.verificationEmailSent === true);
        setStatus(result.connection.warning || 'Verify your email, then return here to continue.');
        return;
      }
      if (result.connection?.warning) {
        setStatus(result.connection.warning);
        return;
      }
      setRestorationRetryRequired(false);
      navigate(getProfileDestination(result.profile || profile, preservedSearch), { replace: true });
    } catch (error) {
      setStatus(error?.message || 'The account could not be restored yet. Please try again.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleCancelRestoration = async () => {
    setEmailVerificationPending('');
    setVerificationEmailSent(false);
    setRestorationRetryRequired(false);
    setStatus('');
    await logout();
  };

  return (
    <main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-lg items-center justify-center px-4 py-12 lg:px-6">
      <section className="panel w-full space-y-5 border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-lime-400">{portalConfig.label} portal</p>
          <h1 className="mt-2 text-2xl font-bold text-white">Sign in</h1>
          <p className="mt-2 text-sm leading-6 text-slate-400">
            {isLinkingExistingAccount
              ? 'Your Bakayise account is ready. Sign in to your existing Examifying account once to connect it and preserve its role and records. This will not create another profile.'
              : 'Use your shared Bakayise account. You will return here after signing in or creating your account.'}
          </p>
          <Logo className="mx-auto mt-4" />
        </div>
        {!isLinkingExistingAccount ? <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            className="btn-primary w-full sm:flex-1"
            onClick={() => void startCentralSignIn('signin')}
          disabled={loading || isLoggingIn || isRedirecting || Boolean(emailVerificationPending)}
          >
            {isRedirecting ? 'Opening account page…' : 'Sign in'}
          </button>
          <button
            type="button"
            className="btn-secondary w-full sm:flex-1"
            onClick={() => void startCentralSignIn('signup')}
          disabled={loading || isLoggingIn || isRedirecting || Boolean(emailVerificationPending)}
          >
            {isRedirecting ? 'Opening account page…' : 'Create account'}
          </button>
        </div> : null}
        {!isLinkingExistingAccount ? <p className="text-center text-xs text-slate-400">
          New accounts are created through Bakayise. Existing Examifying accounts can use the recovery option below.
        </p> : null}
        <details open={isLinkingExistingAccount} className="rounded-xl border border-slate-700 bg-slate-950/30 p-4 text-left">
          <summary className="cursor-pointer text-sm font-semibold text-slate-300">
            {isLinkingExistingAccount ? 'Connect my existing Examifying account' : 'I already had an Examifying account'}
          </summary>
          <div className="mt-4 space-y-4">
            <p className="text-xs leading-5 text-slate-400">
              Use the sign-in method for your existing Examifying account. Bakayise checks the Central account and Examifying session, then connects this same profile and role. Your Examifying data stays in place.
            </p>
            <GoogleSignInButton onClick={handleGoogleSignIn} disabled={loading || isLoggingIn || isRedirecting || Boolean(emailVerificationPending)}>
              {isLoggingIn ? 'Please wait…' : 'Continue with Google'}
            </GoogleSignInButton>
            <div className="flex items-center gap-3 text-xs uppercase tracking-widest text-slate-500">
              <span className="h-px flex-1 bg-slate-700" /><span>or use email</span><span className="h-px flex-1 bg-slate-700" />
            </div>
            <form onSubmit={handleEmailSubmit} className="space-y-4">
              <label className="block">
                <span className="label">Existing Examifying email</span>
                <input
                  type="email"
                  autoComplete="email"
                  className="input"
                  value={form.email}
                  onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
                  disabled={loading || isLoggingIn || isRedirecting || Boolean(emailVerificationPending)}
                  required
                />
              </label>
              <label className="block">
                <span className="label">Existing Examifying password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  className="input"
                  value={form.password}
                  onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
                  disabled={loading || isLoggingIn || isRedirecting || Boolean(emailVerificationPending)}
                  required
                />
              </label>
              <button type="submit" className="btn-secondary w-full" disabled={loading || isLoggingIn || isRedirecting || Boolean(emailVerificationPending)}>
                {isLoggingIn ? 'Restoring account…' : 'Continue with existing account'}
              </button>
            </form>
          </div>
        </details>
        {isLinkingExistingAccount ? (
          <button type="button" className="btn-secondary w-full" onClick={() => void handleCancelRestoration()} disabled={isLoggingIn}>
            Cancel linking and sign out
          </button>
        ) : null}
        {status ? <p role="alert" className="text-sm text-rose-300">{status}</p> : null}
        {emailVerificationPending ? (
          <div className="space-y-3 rounded-xl border border-amber-700/60 bg-amber-950/30 p-4 text-left">
            <p className="text-sm leading-6 text-amber-100">
              Your existing account needs email verification before Bakayise can restore it. {verificationEmailSent ? 'We sent a verification link to ' : 'Request a verification link for '}
              <strong className="break-all">{emailVerificationPending}</strong>. Keep this page open, verify the email, then return here.
            </p>
            <button type="button" className="btn-primary w-full" onClick={() => void handleEmailVerificationCheck()} disabled={isLoggingIn}>
              {isLoggingIn ? 'Checking…' : 'I’ve verified — continue'}
            </button>
            <button type="button" className="btn-secondary w-full" onClick={() => void handleResendVerification()} disabled={isLoggingIn}>
              Resend verification email
            </button>
            <button type="button" className="btn-secondary w-full" onClick={() => void handleCancelRestoration()} disabled={isLoggingIn}>
              Cancel and sign out
            </button>
          </div>
        ) : null}
        {restorationRetryRequired && !emailVerificationPending ? (
          <button type="button" className="btn-secondary w-full" onClick={() => void handleRestorationRetry()} disabled={isLoggingIn}>
            {isLoggingIn ? 'Restoring…' : 'Retry account restoration'}
          </button>
        ) : null}
        {accountPortal ? (
          <a href={getPortalSiteUrl(accountPortal)} className="block text-center text-sm font-semibold text-lime-400 hover:underline">
            Go to the {getPortalConfig(accountPortal).label.toLowerCase()} site
          </a>
        ) : null}
        {isLinkingExistingAccount ? null : signupPath ? (
          <p className="text-sm text-slate-400">
            Need an account? <Link to={signupPath} className="font-semibold text-lime-400 underline">Create one</Link>.
          </p>
        ) : (
          <p className="text-sm text-slate-400">Administrator access is managed by the Examifying platform owner.</p>
        )}
        <p className="text-xs leading-5 text-slate-500">
          Examifying keeps its own profile, role, and access rules for each account.
        </p>
      </section>
    </main>
  );
};
