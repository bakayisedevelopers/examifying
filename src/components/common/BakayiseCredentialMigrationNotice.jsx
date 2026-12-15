import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import {
  beginBakayiseCredentialMigration,
  consumeBakayiseCredentialMigrationCompletion,
} from '../../services/bakayiseAccountService';

export const BakayiseCredentialMigrationNotice = () => {
  const { user, profile, bakayiseIdentity, centralUid, centralProfile, beginBakayiseSignIn } = useAuth();
  const location = useLocation();
  const [dismissed, setDismissed] = useState(false);
  const [success, setSuccess] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [legacyDismissed, setLegacyDismissed] = useState(false);
  const isLinkingExisting = location.pathname === '/login' && new URLSearchParams(location.search).get('linkExisting') === '1';
  const legacyMigrationRequired = Boolean(user && profile && !bakayiseIdentity && !isLinkingExisting);
  const migrationRequired = Boolean(user && centralUid && centralProfile?.credentialMigrationStatus === 'password-required');
  const isMigrationCallback = location.pathname === '/auth/bakayise/migration-callback';

  useEffect(() => {
    setLegacyDismissed(Boolean(user?.uid && sessionStorage.getItem(`bakayise-migration-dismissed:${user.uid}`) === '1'));
  }, [user?.uid]);

  useEffect(() => {
    const consumeNotice = () => {
      if (consumeBakayiseCredentialMigrationCompletion()) setSuccess(true);
    };
    consumeNotice();
    window.addEventListener('bakayise-credential-migration-complete', consumeNotice);
    return () => window.removeEventListener('bakayise-credential-migration-complete', consumeNotice);
  }, [location.pathname]);

  useEffect(() => {
    if (!success) return undefined;
    const timeout = window.setTimeout(() => setSuccess(false), 10_000);
    return () => window.clearTimeout(timeout);
  }, [success]);

  const beginMigration = async () => {
    setPending(true);
    setError('');
    try {
      await beginBakayiseCredentialMigration();
    } catch (cause) {
      setError(cause?.message || 'Could not open Bakayise password setup. Please try again.');
      setPending(false);
    }
  };

  const beginLegacyMigration = async (intent) => {
    setPending(true);
    setError('');
    try {
      const returnTo = `${location.pathname}${location.search}`;
      await beginBakayiseSignIn({
        role: profile?.role || '',
        returnTo,
        intent,
        migration: true,
      });
    } catch (cause) {
      setError(cause?.message || 'Could not open Bakayise account setup. Please try again.');
      setPending(false);
    }
  };

  const dismissLegacyMigration = () => {
    if (user?.uid) sessionStorage.setItem(`bakayise-migration-dismissed:${user.uid}`, '1');
    setLegacyDismissed(true);
  };

  return (
    <>
      {legacyMigrationRequired && !legacyDismissed && !isMigrationCallback ? (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/75 px-4 py-8" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="bakayise-link-title" className="panel w-full max-w-lg space-y-5 border border-slate-700 bg-slate-900 p-7 text-center shadow-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-400">Bakayise account update</p>
            <h2 id="bakayise-link-title" className="text-xl font-bold text-white">Connect your existing Examifying account</h2>
            <p className="text-sm leading-6 text-slate-300">
              You are signed in to your existing Examifying account. Sign in to Bakayise if you already have an account, or create one and verify its email. We’ll return here and connect it to this same Examifying profile, role, and records.
            </p>
            {error ? <p role="alert" className="rounded-lg bg-rose-950/60 p-3 text-sm text-rose-200">{error}</p> : null}
            <button type="button" className="btn-primary w-full" onClick={() => void beginLegacyMigration('signup')} disabled={pending}>
              {pending ? 'Opening Bakayise…' : 'Create a Bakayise account'}
            </button>
            <button type="button" className="btn-secondary w-full" onClick={() => void beginLegacyMigration('signin')} disabled={pending}>
              I already have a Bakayise account
            </button>
            <button type="button" className="text-sm text-slate-400 underline underline-offset-4" onClick={dismissLegacyMigration} disabled={pending}>
              Do this later
            </button>
          </section>
        </div>
      ) : null}

      {success && !isMigrationCallback ? (
        <div role="status" className="fixed inset-x-4 top-4 z-[100] mx-auto max-w-2xl rounded-xl border border-emerald-500/40 bg-emerald-950/95 px-5 py-4 text-sm text-emerald-100 shadow-xl">
          <div className="flex items-start justify-between gap-4">
            <p><strong>Migration complete.</strong> Your Bakayise password is set and your Examifying account is connected.</p>
            <button type="button" className="text-emerald-200 underline" onClick={() => setSuccess(false)}>Dismiss</button>
          </div>
        </div>
      ) : null}

      {migrationRequired && !dismissed && !isMigrationCallback ? (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/75 px-4 py-8" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="bakayise-migration-title" className="panel w-full max-w-lg space-y-5 border border-slate-700 bg-slate-900 p-7 text-center shadow-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-400">Bakayise account update</p>
            <h2 id="bakayise-migration-title" className="text-xl font-bold text-white">Finish moving your account</h2>
            <p className="text-sm leading-6 text-slate-300">
              Your existing Examifying sign-in has been connected to Bakayise. Set a Bakayise password to finish the migration and use one account across Bakayise products.
            </p>
            {error ? <p role="alert" className="rounded-lg bg-rose-950/60 p-3 text-sm text-rose-200">{error}</p> : null}
            <button type="button" className="btn-primary w-full" onClick={() => void beginMigration()} disabled={pending}>
              {pending ? 'Opening Bakayise…' : 'Set my Bakayise password'}
            </button>
            <button type="button" className="text-sm text-slate-400 underline underline-offset-4" onClick={() => setDismissed(true)} disabled={pending}>
              Do this later
            </button>
          </section>
        </div>
      ) : null}
    </>
  );
};
