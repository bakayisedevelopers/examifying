import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Logo } from '../../components/common/Logo';
import { completeBakayiseCredentialMigrationCallback } from '../../services/bakayiseAccountService';

export const BakayiseMigrationCallbackPage = () => {
  const navigate = useNavigate();
  const task = useRef(false);
  const [message, setMessage] = useState('Confirming your Bakayise password update…');
  const [error, setError] = useState('');

  useEffect(() => {
    if (task.current) return;
    task.current = true;
    const params = new URLSearchParams(window.location.search);
    const state = params.get('state') || '';
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`);
    void completeBakayiseCredentialMigrationCallback(state).then((returnTo) => {
      setMessage('Your Bakayise password is set. Your Examifying account migration is complete.');
      window.setTimeout(() => navigate(returnTo, { replace: true }), 1600);
    }).catch((cause) => {
      setMessage('');
      setError(cause?.message || 'We could not confirm the password update. Please sign in and try again.');
      task.current = false;
    });
  }, [navigate]);

  return (
    <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4 py-12">
      <section className="panel w-full space-y-5 border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
        <Logo className="mx-auto" />
        {message ? <p role="status" className="text-sm text-slate-300">{message}</p> : null}
        {error ? <p role="alert" className="text-sm text-rose-300">{error}</p> : null}
        {error ? <a className="btn-secondary inline-block" href="/login">Return to Examifying sign-in</a> : null}
      </section>
    </main>
  );
};
