import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  signOut,
} from 'firebase/auth';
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
const connectedProductSessions = new Set();
const connectingProductSessions = new Map();
const attemptedProductSessions = new Map();

const callCentralFunction = async (name, payload) => {
  if (!centralFunctions) {
    throw new Error('Shared account access is not configured for this Examifying build. Set the public VITE_BAKAYISE_FIREBASE_* values.');
  }
  const response = await httpsCallable(centralFunctions, name)(payload);
  return response.data;
};

export const exchangeProductSignIn = (code, existingProductIdToken = '') => callCentralFunction('exchangeProductSignIn', {
  productId: PRODUCT_ID,
  code,
  ...(existingProductIdToken ? { existingProductIdToken } : {}),
});

export function autoConnectBakayiseIdentity({ user } = {}) {
  if (!user?.uid || !user.email || !user.emailVerified || connectedProductSessions.has(user.uid)) {
    return { connected: false, warning: '' };
  }
  if (connectingProductSessions.has(user.uid)) return { connected: false, warning: '' };
  const now = Date.now();
  if (now - (attemptedProductSessions.get(user.uid) || 0) < 10_000) return { connected: false, warning: '' };
  attemptedProductSessions.set(user.uid, now);

  const task = (async () => {
    try {
      if (!centralFunctions) return;
      const productIdToken = await user.getIdToken(true);
      const result = await callCentralFunction('connectAuthenticatedProductSession', { productId: PRODUCT_ID, productIdToken });
      if (result?.connected) connectedProductSessions.add(user.uid);
    } catch {
      // This background migration must never interrupt existing Examifying access.
    }
  })().finally(() => connectingProductSessions.delete(user.uid));
  connectingProductSessions.set(user.uid, task);
  return { connected: false, warning: '' };
}

export async function signOutBakayiseAccount() {
  if (!centralApp) return;
  await signOut(getAuth(centralApp)).catch(() => null);
}
