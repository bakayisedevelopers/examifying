import { getApps, initializeApp } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';

const PRODUCT_ID = 'bakayise-examifying';
const centralFirebaseConfig = {
  apiKey: import.meta.env.VITE_BAKAYISE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_BAKAYISE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_BAKAYISE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_BAKAYISE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_BAKAYISE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_BAKAYISE_FIREBASE_APP_ID,
};

const hasCentralFirebaseConfig = Boolean(
  centralFirebaseConfig.apiKey && centralFirebaseConfig.authDomain
  && centralFirebaseConfig.projectId === 'bakayise-company' && centralFirebaseConfig.appId,
);
const appName = 'bakayise-company-central-client';
const centralApp = hasCentralFirebaseConfig
  ? getApps().find((candidate) => candidate.name === appName) || initializeApp(centralFirebaseConfig, appName)
  : null;
const centralFunctions = centralApp ? getFunctions(centralApp, 'us-central1') : null;
export const isBakayiseBrokerConfigured = Boolean(centralFunctions);

const callCentralFunction = async (name, payload) => {
  if (!centralFunctions) {
    throw new Error('Bakayise sign-in is not configured for this Examifying build. Set the public VITE_BAKAYISE_FIREBASE_* values.');
  }
  const response = await httpsCallable(centralFunctions, name)(payload);
  return response.data;
};

export const exchangeProductSignIn = (code) => callCentralFunction('exchangeProductSignIn', {
  productId: PRODUCT_ID,
  code,
});

export const startProductLink = (legacyIdToken) => callCentralFunction('startProductLink', {
  productId: PRODUCT_ID,
  legacyIdToken,
});
