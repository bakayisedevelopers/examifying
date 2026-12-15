import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { REGIONS, ROLES, SOUTH_AFRICAN_GRADES } from '../../lib/constants';
import { useAuth } from '../../hooks/useAuth';
import { useOperationStatus } from '../../hooks/useOperationStatus';
import { Logo } from '../../components/common/Logo';
import { normalizeWhatsAppNumber } from '../../utils/whatsapp';
import { LEGAL_POLICY_VERSION } from '../../lib/legalPolicyVersion';
import { getPortal, getPortalConfig, getPortalForProfile } from '../../utils/portal';
import { saveParentFamilyCheckoutDraft } from '../../services/parentFamilyService';
import { decodeParentFamilyPlanDraft } from '../../utils/parentFamilyPlanDraft';

export const SignupPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const portal = getPortal();
  const portalConfig = getPortalConfig(portal);
  const { completeManagedStudentInvite, completeBakayiseSignup, beginBakayiseSignIn, user, profile, loading, bakayiseIdentity } = useAuth();
  const { runOperation } = useOperationStatus();
  const [creating, setCreating] = useState(false);
  const [existingProfileNeedsLink, setExistingProfileNeedsLink] = useState(false);

  const initialRole = portalConfig.signupRole || ROLES.STUDENT;

  const [form, setForm] = useState({
    fullName: '',
    role: initialRole,
    grade: SOUTH_AFRICAN_GRADES[0],
    province: REGIONS[0],
    school: '',
    whatsappNumber: '',
    marketingEmailOptIn: false,
  });

  const [status, setStatus] = useState('');
  const pendingDiscountCode = new URLSearchParams(location.search).get('discountCode')?.toUpperCase() || '';
  const selectionParams = new URLSearchParams(location.search);
  const familyDraftId = selectionParams.get('familyDraftId') || '';
  const encodedFamilyPlan = selectionParams.get('familyPlan') || '';
  const managedStudentInvite = selectionParams.get('managedStudentInvite') || '';
  const pendingBakayiseSignup = Boolean(bakayiseIdentity && !profile);
  const familyHandoffStarted = useRef(false);
  const [familyHandoffStatus, setFamilyHandoffStatus] = useState('Preparing your saved family plan…');
  const [inviteForm, setInviteForm] = useState({ displayName: '', email: '', password: '', marketingEmailOptIn: false });

  useEffect(() => {
    if (!pendingBakayiseSignup) return;
    setForm((current) => ({
      ...current,
      fullName: current.fullName || bakayiseIdentity.displayName || user?.displayName || '',
      email: bakayiseIdentity.email || user?.email || current.email,
    }));
  }, [bakayiseIdentity, pendingBakayiseSignup, user?.displayName, user?.email]);

  useEffect(() => {
    if (profile?.role !== ROLES.PARENT || !familyDraftId || familyHandoffStarted.current) return;
    familyHandoffStarted.current = true;
    try {
      let rawDraft = null;
      try { rawDraft = window.localStorage.getItem('examifying-parent-family-draft'); } catch { /* Restore from the signup URL below. */ }
      let saved = null;
      if (rawDraft) {
        try { saved = decodeParentFamilyPlanDraft(rawDraft, familyDraftId); } catch { /* Restore from the signup URL below. */ }
      }
      if (!saved && encodedFamilyPlan) saved = decodeParentFamilyPlanDraft(encodedFamilyPlan, familyDraftId);
      if (!saved) throw new Error('Your family plan details were not found. Return to parent pricing and build the plan again.');
      void runOperation({
        operationName: 'Saving your family plan',
        successMessage: 'Your family plan is saved. Opening student setup…',
        autoDismissMs: 650,
      }, () => saveParentFamilyCheckoutDraft(saved)).then(() => {
        try { window.localStorage.removeItem('examifying-parent-family-draft'); } catch { /* Draft is already safely stored server-side. */ }
        navigate(`/parent/family-setup?draftId=${encodeURIComponent(familyDraftId)}`, { replace: true });
      }).catch((error) => {
        familyHandoffStarted.current = false;
        setFamilyHandoffStatus(error?.message || 'Could not save the family plan. Please try again.');
      });
    } catch (error) {
      familyHandoffStarted.current = false;
      setFamilyHandoffStatus(error?.message || 'Could not load the family plan.');
    }
  }, [encodedFamilyPlan, familyDraftId, navigate, profile?.role, runOperation]);

  if (portal === 'admin') return <Navigate to="/login" replace />;

  if (loading) {
    return <main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-2xl items-center justify-center px-4 py-12 text-sm text-slate-300">Loading your account…</main>;
  }

  if (profile?.role && !managedStudentInvite) {
    if (profile.role === ROLES.PARENT && familyDraftId) {
      return <main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-2xl items-center justify-center px-4 py-12"><div className="panel w-full p-8 text-center"><Logo className="mx-auto" /><h1 className="mt-5 text-xl font-bold text-white">Finishing family setup</h1><p className="mt-2 text-sm text-slate-300">{familyHandoffStatus}</p></div></main>;
    }
    if (profile.accountSetupStatus === 'required') {
      const setupPath = profile.role === ROLES.STUDENT ? '/student/account-setup'
        : getPortalForProfile(profile) === 'teacher' ? '/teacher/account-setup' : '/tutor/account-setup';
      return <Navigate to={setupPath} replace />;
    }
    const selection = new URLSearchParams(location.search);
    if (profile.role === ROLES.STUDENT) {
      if (profile.profileCompletionStatus === 'paid_incomplete') return <Navigate to="/student/onboarding" replace />;
      if (profile.profileCompletionStatus === 'paid_completed' && !selection.has('planId') && !selection.has('discountCode')) {
        return <Navigate to="/student" replace />;
      }
      if (!['free', 'circle', 'personalized'].includes(selection.get('planId'))) {
        selection.set('planId', ['circle', 'personalized'].includes(profile.subscriptionPlanId) ? profile.subscriptionPlanId : 'circle');
      }
      if (!selection.has('billingPeriod')) selection.set('billingPeriod', profile.subscriptionBillingPeriod || 'monthly');
      if (!selection.has('subjectCount')) selection.set('subjectCount', String(profile.subscriptionSubjectCount || 1));
      return <Navigate to={`/student/billing?${selection.toString()}`} replace />;
    }
    if (profile.role === ROLES.PARENT && pendingDiscountCode) {
      return <Navigate to={`/parent?discountCode=${encodeURIComponent(pendingDiscountCode)}`} replace />;
    }
    const profilePortal = getPortalForProfile(profile);
    if (['tutor', 'teacher'].includes(profile.role) && profile.profileCompletionStatus !== 'completed') {
      return <Navigate to={profilePortal === 'teacher' ? '/teacher/onboarding' : '/tutor/onboarding'} replace />;
    }
    return <Navigate to={profilePortal === 'teacher' ? '/teacher' : `/${profile.role}`} replace />;
  }

  if (pendingDiscountCode && !familyDraftId && !managedStudentInvite && new URLSearchParams(location.search).get('checkout') !== '1') {
    return <Navigate to={`/${location.search}`} replace />;
  }

  const handleChange = (key) => (event) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const handleSubmit = async (event) => {
    event.preventDefault();

    setCreating(true);
    if (form.role !== portalConfig.signupRole) {
      setStatus(`This site only creates ${portalConfig.label.toLowerCase()} accounts.`);
      setCreating(false);
      return;
    }
    let whatsappNumber = '';

    if (form.role === ROLES.STUDENT) {
      if (form.grade.trim() === 'Select Grade') {
        setStatus('Please select a valid grade.');
        setCreating(false);
        return;
      }
      if (form.province.trim() === 'Select Province' || form.province.trim() === 'National') {
        setStatus('Please select a valid province.');
        setCreating(false);
        return;
      }
      if (!form.school.trim()) {
        setStatus('Please enter your school name.');
        setCreating(false);
        return;
      }
      try {
        whatsappNumber = normalizeWhatsAppNumber(form.whatsappNumber);
      } catch (error) {
        setStatus(error.message);
        setCreating(false);
        return;
      }
    }

    if (form.role === ROLES.TUTOR || form.role === 'teacher') {
      try {
        whatsappNumber = normalizeWhatsAppNumber(form.whatsappNumber);
      } catch (error) {
        setStatus(error.message);
        setCreating(false);
        return;
      }
    }

    if (form.role === 'teacher') {
      if (!form.school.trim()) {
        setStatus('Please enter the school you are teaching in.');
        setCreating(false);
        return;
      }
    }

    try {
      const effectiveRole = form.role === 'teacher' ? ROLES.TUTOR : form.role;
      const result = await runOperation({
        operationName: pendingBakayiseSignup ? 'Completing your Examifying account' : 'Creating your account',
        successMessage: pendingBakayiseSignup ? 'Your Examifying account is complete.' : 'Your account was created.',
        autoDismissMs: 650,
      }, () => completeBakayiseSignup({
        fullName: form.fullName,
        role: effectiveRole,
        legalAcceptance: {
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
          version: LEGAL_POLICY_VERSION,
        },
        extraProfile: {
          grade: form.role === ROLES.STUDENT ? form.grade : null,
          province: form.role === ROLES.STUDENT ? form.province : null,
          school: (form.role === ROLES.STUDENT || form.role === 'teacher') ? form.school.trim() : null,
          ...(form.role === ROLES.STUDENT ? { whatsappNumber } : {}),
          ...([ROLES.TUTOR, 'teacher'].includes(form.role) ? { whatsappNumber } : {}),
          isTeacher: form.role === 'teacher',
          marketingEmailOptIn: form.marketingEmailOptIn,
        },
      }));

      const targetRoute = form.role === 'teacher' ? '/teacher/onboarding'
        : form.role === ROLES.TUTOR ? '/tutor/onboarding' : `/${result.profile.role}`;
      const selection = new URLSearchParams(location.search);
      const planId = selection.get('planId');
      if (form.role === ROLES.STUDENT) {
        const selectedPlanId = ['free', 'circle', 'personalized'].includes(planId)
          ? planId
          : selection.has('discountCode') ? 'circle' : 'free';
        const billingPeriod = selection.get('billingPeriod') === 'yearly' ? 'yearly' : 'monthly';
        const subjectCount = selection.get('subjectCount') || '1';
        const discountCode = selection.get('discountCode');
        const billingParams = new URLSearchParams({ planId: selectedPlanId, billingPeriod, subjectCount });
        if (discountCode) billingParams.set('discountCode', discountCode.toUpperCase());
        navigate(`/student/billing?${billingParams.toString()}`);
      } else if (form.role === ROLES.PARENT && familyDraftId) {
        setFamilyHandoffStatus('Account created. Saving the family plan…');
      } else if (form.role === ROLES.PARENT && selection.get('discountCode')) {
        navigate(`/parent?discountCode=${encodeURIComponent(selection.get('discountCode').toUpperCase())}`);
      } else {
        navigate(targetRoute);
      }
    } catch (error) {
      setStatus(error.message || 'Registration failed');
      setExistingProfileNeedsLink(error?.code === 'bakayise/existing-product-profile');
    } finally {
      setCreating(false);
    }
  };

  const handleBakayiseSignUp = async () => {
    setCreating(true);
    setStatus('');
    try {
      const params = new URLSearchParams(location.search);
      params.set('role', form.role);
      await beginBakayiseSignIn({ role: form.role, returnTo: `${location.pathname}?${params.toString()}`, intent: 'signup' });
    } catch (error) {
      setStatus(error?.message || 'Bakayise sign-up could not be started.');
      setCreating(false);
    }
  };

  const handleManagedStudentInvite = async (event) => {
    event.preventDefault();
    setCreating(true);
    setStatus('');
    try {
      const result = await completeManagedStudentInvite({ token: managedStudentInvite, ...inviteForm });
      if (result.profile.accountSetupStatus === 'required') {
        navigate('/student/account-setup', { replace: true });
      } else if (result.profile.profileCompletionStatus === 'paid_incomplete') {
        navigate('/student/onboarding', { replace: true });
      } else if (result.profile.profileCompletionStatus === 'paid_completed') {
        navigate('/student', { replace: true });
      } else {
        const studentSelection = new URLSearchParams({
          planId: ['circle', 'personalized'].includes(result.profile.subscriptionPlanId) ? result.profile.subscriptionPlanId : 'circle',
          billingPeriod: result.profile.subscriptionBillingPeriod || 'monthly',
          subjectCount: String(result.profile.subscriptionSubjectCount || 1),
        });
        navigate(`/student/billing?${studentSelection.toString()}`, { replace: true });
      }
    } catch (error) {
      setStatus(error?.message || 'Could not finish setting up the student account.');
    } finally {
      setCreating(false);
    }
  };

  if (managedStudentInvite) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-2xl items-center justify-center px-4 py-12 lg:px-6">
        <form onSubmit={handleManagedStudentInvite} className="panel w-full space-y-5 border border-slate-800 bg-slate-900/90 p-8 shadow-2xl">
          <div><p className="text-xs font-semibold uppercase tracking-[0.25em] text-lime-400">Student account setup</p><h1 className="mt-2 text-2xl font-bold text-white">Create your sign-in</h1><p className="mt-2 text-sm leading-6 text-slate-300">Your parent has already created and linked your Examifying student profile. Use your own email or the placeholder address they provided; this setup connects the sign-in to that same profile.</p><Logo className="mt-4" /></div>
          <label className="block"><span className="label">Student’s full name</span><input className="input w-full" value={inviteForm.displayName} onChange={(event) => setInviteForm((current) => ({ ...current, displayName: event.target.value }))} required maxLength={100} /></label>
          <label className="block"><span className="label">Email address</span><input type="email" className="input w-full" value={inviteForm.email} onChange={(event) => setInviteForm((current) => ({ ...current, email: event.target.value }))} required autoComplete="email" /></label>
          <label className="block"><span className="label">Password</span><input type="password" className="input w-full" value={inviteForm.password} onChange={(event) => setInviteForm((current) => ({ ...current, password: event.target.value }))} required minLength={8} autoComplete="new-password" /></label>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-700 bg-slate-950/40 p-4 text-sm text-slate-300"><input type="checkbox" checked={inviteForm.marketingEmailOptIn} onChange={(event) => setInviteForm((current) => ({ ...current, marketingEmailOptIn: event.target.checked }))} className="mt-1 accent-lime-400" /><span>Email me occasional discount offers and product updates. This is optional and off by default.</span></label>
          <p className="text-xs leading-5 text-slate-400">Creating an account means you accept the <Link to="/policies#terms" className="font-semibold text-lime-300 underline">Terms of Use</Link> and acknowledge the <Link to="/policies#privacy" className="font-semibold text-lime-300 underline">Privacy Policy</Link>. If you are under 18, your parent or guardian must have provided the required consent.</p>
          {status ? <p role="alert" className="text-sm text-rose-300">{status}</p> : null}
          <button type="submit" className="btn-primary w-full" disabled={creating || !inviteForm.displayName.trim() || !inviteForm.email.trim() || inviteForm.password.length < 8}>{creating ? 'Creating your sign-in…' : 'Create student account'}</button>
        </form>
      </main>
    );
  }

  if (!pendingBakayiseSignup) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-lg items-center justify-center px-4 py-12 lg:px-6">
        <section className="panel w-full space-y-5 border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
          <Logo className="mx-auto" />
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-lime-400">{portalConfig.label} portal</p>
          <h1 className="text-2xl font-bold text-white">Create your Examifying account</h1>
          <p className="text-sm leading-6 text-slate-300">Start with your shared account. After you return, Examifying will ask for the profile details needed for this portal.</p>
          <button type="button" className="btn-secondary w-full" onClick={() => void handleBakayiseSignUp()} disabled={creating}>
            {creating ? 'Please wait…' : 'Create or use your shared account'}
          </button>
          {status ? <p role="alert" className="text-sm text-rose-300">{status}</p> : null}
          <p className="text-xs leading-5 text-slate-400">Your sign-in details are managed in the shared account. Examifying keeps its own profile, role, and access checks.</p>
          <p className="text-sm text-slate-400">Already have an account? <Link to={`/login${location.search}`} className="font-semibold text-lime-400 underline">Continue to your account</Link>.</p>
          <p className="text-xs leading-5 text-slate-400">By continuing, you agree to the <Link to="/policies#terms" className="text-lime-400 underline">Terms of Use</Link> and acknowledge the <Link to="/policies#privacy" className="text-lime-400 underline">Privacy Policy</Link>.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-2xl items-center justify-center px-4 py-12 lg:px-6">
      <form onSubmit={handleSubmit} className="panel w-full grid gap-5 p-8 md:grid-cols-2 border border-slate-800 bg-slate-900/90 shadow-2xl">
        <div className="md:col-span-2">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-lime-400">
            Account setup
          </p>
          <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-white">
            {pendingBakayiseSignup ? 'Complete your account' : 'Create your account'}
          </h2>
          <Logo className="mt-4" />
          {pendingBakayiseSignup ? <p className="mt-3 text-sm leading-6 text-slate-300">Your Bakayise account is ready. Complete your Examifying account by filling in the details below.</p> : null}
          {pendingDiscountCode ? <p className="mt-4 rounded-xl border border-lime-400/20 bg-lime-400/5 p-3 text-sm text-lime-200">Discount code <span className="font-mono font-bold">{pendingDiscountCode}</span> will be checked securely in checkout after account setup.</p> : null}
        </div>

        <div className="md:col-span-2 space-y-4">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-700 bg-slate-950/40 p-4 text-xs text-slate-300 sm:text-sm">
            <input
              type="checkbox"
              checked={form.marketingEmailOptIn}
              onChange={(event) => setForm((current) => ({ ...current, marketingEmailOptIn: event.target.checked }))}
              className="mt-1 accent-lime-400"
            />
            <span>Email me occasional discount offers and product updates. This is optional and off by default; your choice is saved when you sign up and can be changed later in Settings. Essential account and payment emails are separate.</span>
          </label>
          <p className="text-xs leading-5 text-slate-400">
            By {pendingBakayiseSignup ? 'completing your account' : 'creating your account'}, you agree to Examifying{' '}
            <Link to="/policies#terms" className="font-semibold text-lime-400 hover:text-lime-300 hover:underline">Terms of Use</Link>,{' '}
            <Link to="/policies#refunds" className="font-semibold text-lime-400 hover:text-lime-300 hover:underline">Refund Policy</Link>, and acknowledge our{' '}
            <Link to="/policies#privacy" className="font-semibold text-lime-400 hover:text-lime-300 hover:underline">Privacy Policy</Link>.
          </p>
          {form.role === ROLES.STUDENT ? <p className="text-xs leading-5 text-slate-400">If a parent has already created a managed Examifying student profile for you, use the invitation link they sent; creating another account will not claim that profile. If you are under 18, your parent, legal guardian, or another competent person must have given the consent or other lawful basis required to process your information before you create an account.</p> : null}
          <p className="rounded-xl border border-lime-400/20 bg-lime-400/5 p-3 text-sm text-lime-100">
            Bakayise manages your name and email{bakayiseIdentity?.displayName ? ` (${bakayiseIdentity.displayName})` : ''}{bakayiseIdentity?.email ? ` · ${bakayiseIdentity.email}` : ''}. Choose the Examifying details for this profile. Your Examifying role and access are managed here.
          </p>
        </div>

        <div className="md:col-span-2 rounded-xl border border-lime-400/20 bg-lime-400/5 p-4 text-sm text-lime-100">
          <span className="block text-xs font-semibold uppercase tracking-wide text-lime-300">Account type</span>
          <span className="mt-1 block font-semibold">{portalConfig.label} account</span>
        </div>

        {form.role === ROLES.STUDENT ? (
          <>
            <label className="block">
              <span className="label">School name</span>
              <input className="input" placeholder="e.g. Pretoria High School" value={form.school} onChange={handleChange('school')} required />
            </label>

            <label className="block">
              <span className="label">WhatsApp number</span>
              <input type="tel" inputMode="tel" autoComplete="tel" className="input" placeholder="082 123 4567 or +27 82 123 4567" value={form.whatsappNumber} onChange={handleChange('whatsappNumber')} required />
              <span className="mt-1 block text-xs text-slate-400">Required for lesson coordination. A South African number is saved with +27.</span>
            </label>

            <label className="block">
              <span className="label">Grade</span>
              <select className="input" value={form.grade} onChange={handleChange('grade')}>
                {SOUTH_AFRICAN_GRADES.map((grade) => <option key={grade}>{grade}</option>)}
              </select>
            </label>

            <label className="block">
              <span className="label">Province</span>
              <select className="input" value={form.province} onChange={handleChange('province')}>
                {REGIONS.map((region) => <option key={region}>{region}</option>)}
              </select>
            </label>

          </>
        ) : null}

        {form.role === 'teacher' ? (
          <>
            <label className="block">
              <span className="label">WhatsApp number</span>
              <input type="tel" inputMode="tel" autoComplete="tel" className="input" placeholder="+27 82 123 4567 or +44 20 1234 5678" value={form.whatsappNumber} onChange={handleChange('whatsappNumber')} required />
              <span className="mt-1 block text-xs text-slate-400">Include your country code. This is saved privately for assigned students.</span>
            </label>
            <label className="block">
              <span className="label">School teaching in</span>
              <input className="input" placeholder="e.g. Johannesburg Secondary School" value={form.school} onChange={handleChange('school')} required />
            </label>
          </>
        ) : null}

        {form.role === ROLES.TUTOR ? (
          <label className="block md:col-span-2">
            <span className="label">WhatsApp number</span>
            <input type="tel" inputMode="tel" autoComplete="tel" className="input" placeholder="+27 82 123 4567 or +44 20 1234 5678" value={form.whatsappNumber} onChange={handleChange('whatsappNumber')} required />
            <span className="mt-1 block text-xs text-slate-400">Include your country code. This is saved privately for assigned students.</span>
          </label>
        ) : null}

        <div className="md:col-span-2">
          <button
            type="submit"
            className="btn-primary w-full"
            disabled={(form.role === ROLES.STUDENT && (form.grade.trim() === 'Select Grade' || form.province.trim() === 'National' || !form.school.trim() || !form.whatsappNumber.trim())) || ([ROLES.TUTOR, 'teacher'].includes(form.role) && !form.whatsappNumber.trim()) || (form.role === 'teacher' && !form.school.trim()) || creating}
          >
            {creating ? (pendingBakayiseSignup ? 'Saving your details…' : 'Creating account…') : (pendingBakayiseSignup ? 'Complete account' : 'Create account')}
          </button>

          {status ? <p className="mt-3 text-sm text-rose-500">{status}</p> : null}
          {existingProfileNeedsLink ? (
            <button
              type="button"
              className="btn-secondary mt-3 w-full"
              onClick={() => navigate('/login?linkExisting=1', {
                state: { bakayiseReturnTo: `${location.pathname}${location.search}` },
              })}
            >
              Link my existing Examifying account
            </button>
          ) : null}
          <p className="mt-4 text-sm text-slate-400 text-center">
            Already have an account?{' '}
            <Link to={`/login${location.search}`} className="font-semibold text-lime-400 hover:text-lime-300 hover:underline">
              Log in
            </Link>.
          </p>
        </div>
      </form>
    </main>
  );
};
