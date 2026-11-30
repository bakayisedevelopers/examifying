import { Link } from 'react-router-dom';
import { CookiePreferencesButton } from '../privacy/CookiePreferencesButton';

export const SiteFooter = ({ compact = false }) => (
  <footer className={compact
    ? 'mt-8 border-t border-slate-800/80 pt-4 text-xs text-slate-500'
    : 'border-t border-white/10 bg-slate-950 py-5 text-xs text-slate-500'}
  >
    <div className={compact
      ? 'flex flex-wrap items-center justify-between gap-2'
      : 'mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 sm:flex-row lg:px-6'}
    >
      <span>© {new Date().getFullYear()} Examifying. All rights reserved.</span>
      <div className="flex flex-wrap items-center justify-center gap-4">
        <Link to="/policies" className="text-slate-400 transition hover:text-lime-300">
          Policies
        </Link>
        <CookiePreferencesButton />
      </div>
    </div>
  </footer>
);
