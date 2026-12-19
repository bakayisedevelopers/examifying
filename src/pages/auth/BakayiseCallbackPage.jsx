import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { Logo } from '../../components/common/Logo';
import { getPortal, getPortalConfig, getPortalForProfile, getPortalSiteUrl, isProfileAllowedOnPortal } from '../../utils/portal';

const getReturnSearch = (returnTo) => {
  try {
    const url = new URL(returnTo || '/', window.location.origin);
    return url.origin === window.location.origin ? url.searchParams : new URLSearchParams();
  } catch {
    return new URLSearchParams();
  }
};

const getDestination = (profile, search) => {
  if (profile.accountSetupStatus === 'required') {
    return profile.role === 'student' ? '/student/account-setup'
      : getPortalForProfile(profile) === 'teacher' ? '/teacher/account-setup' : '/tutor/account-setup';
  }
  if (profile.role === 'student') {
    if (profile.profileCompletionStatus === 'unpaid_incomplete') {
      if (!['free', 'circle', 'personalized'].includes(search.get('planId'))) {
        search.set('planId', search.has('discountCode') ? 'circle' : 'free');
      }
      if (!search.has('billingPeriod')) search.set('billingPeriod', profile.subscriptionBillingPeriod || 'monthly');
      if (!search.has('subjectCount')) search.set('subjectCount', String(profile.subscriptionSubjectCount || 1));
      return `/student/billing?${search.toString()}`;
    }
    if (profile.profileCompletionStatus === 'paid_incomplete') return '/student/onboarding';
    if (['free', 'circle', 'personalized'].includes(search.get('planId')) || search.has('discountCode')) {
      return `/student/billing?${search.toString()}`;
    }
  }
  if (['tutor', 'teacher'].includes(profile.role) && profile.profileCompletionStatus !== 'completed') {
    return getPortalForProfile(profile) === 'teacher' ? '/teacher/onboarding' : '/tutor/onboarding';
  }
  if (profile.role === 'parent' && search.has('familyDraftId')) return `/signup?${search.toString()}`;
  if (profile.role === 'parent' && search.get('discountCode')) {
    return `/parent?discountCode=${encodeURIComponent(search.get('discountCode'))}`;
  }
  return getPortalForProfile(profile) === 'teacher' ? '/teacher' : `/${profile.role}`;
};

const getSafeReturnPath = (returnTo) => {
  try {
    const target = new URL(returnTo || '/', window.location.origin);
    return target.origin === window.location.origin ? `${target.pathname}${target.search}${target.hash}` : '';
  } catch {
    return '';
  }
};

export const BakayiseCallbackPage = () => {
  const navigate = useNavigate();
  const { completeBakayiseCallback, logout } = useAuth();
  const [error, setError] = useState('');
  const [otherPortal, setOtherPortal] = useState(null);
  const task = useRef(null);

  useEffect(() => {
    if (task.current) return;
    task.current = completeBakayiseCallback().then(async (result) => {
      const portal = getPortal();
      if (result.needsExistingAccountLink) {
        navigate('/login?linkExisting=1', {
          replace: true,
          state: { bakayiseReturnTo: result.intent?.returnTo || '' },
        });
        return;
      }
      if (result.profile) {
        if (!isProfileAllowedOnPortal(result.profile, portal)) {
          const profilePortal = getPortalForProfile(result.profile);
          await logout();
          setOtherPortal(profilePortal);
          setError(profilePortal
            ? `This Bakayise identity is linked to the ${getPortalConfig(profilePortal).label.toLowerCase()} Examifying site. Your account was not changed.`
            : 'This Bakayise identity is linked to an unsupported Examifying profile. Contact Examifying support.');
          return;
        }
        const savedPath = result.intent?.switchAccount ? getSafeReturnPath(result.intent?.returnTo) : '';
        const currentPortalPath = `/${getPortalForProfile(result.profile)}`;
        const canRestorePath = savedPath && (savedPath === currentPortalPath || savedPath.startsWith(`${currentPortalPath}/`))
          && result.profile.accountSetupStatus !== 'required'
          && !['unpaid_incomplete', 'paid_incomplete', 'incomplete'].includes(result.profile.profileCompletionStatus);
        navigate(canRestorePath ? savedPath : getDestination(result.profile, getReturnSearch(result.intent?.returnTo)), { replace: true });
        return;
      }

      if (result.intent?.intent !== 'signup') {
        navigate('/login?linkExisting=1', {
          replace: true,
          state: { bakayiseReturnTo: result.intent?.returnTo || '' },
        });
        return;
      }

      if (portal === 'admin') {
        await logout();
        setError('This Bakayise identity has no Examifying administrator profile. Administrator access is managed by the platform owner.');
        return;
      }

      const search = getReturnSearch(result.intent?.returnTo);
      const portalRole = getPortalConfig(portal).signupRole || 'student';
      const selectedRole = result.intent?.role === portalRole ? result.intent.role : portalRole;
      search.set('role', selectedRole);
      navigate(`/signup?${search.toString()}`, { replace: true });
    }).catch((cause) => {
      const errorMessage = cause?.message || 'Account access could not be completed. Return to Examifying and try again.';
      if (errorMessage.toLowerCase().includes('not connected to an existing account for this product')) {
        navigate('/login?linkExisting=1', { replace: true });
        return;
      }
      setError(errorMessage);
    });
  }, [completeBakayiseCallback, logout, navigate]);

  return (
    <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4 py-12">
      <section className="panel w-full space-y-5 border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
        <Logo className="mx-auto" />
        <h1 role={error ? 'alert' : 'status'} className="text-xl font-bold text-white">{error ? 'Sign-in issue' : 'Signing in'}</h1>
        {error ? <p role="alert" className="text-sm text-rose-300">{error}</p> : null}
        {otherPortal ? <a className="btn-secondary inline-block" href={`${getPortalSiteUrl(otherPortal)}/login`}>Open the {getPortalConfig(otherPortal).label.toLowerCase()} site</a> : null}
        {error && !otherPortal ? <a className="btn-secondary inline-block" href="/login">Return to Examifying sign-in</a> : null}
      </section>
    </main>
  );
};
