import { OPEN_COOKIE_PREFERENCES_EVENT } from '../../services/cookieConsentService';

export const CookiePreferencesButton = ({ className = 'text-xs text-slate-400 transition hover:text-lime-300' }) => (
  <button
    type="button"
    onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COOKIE_PREFERENCES_EVENT))}
    className={`cursor-pointer bg-transparent p-0 font-normal ${className}`.trim()}
  >
    Cookie Preferences
  </button>
);
