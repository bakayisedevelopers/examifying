import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  setPersistence,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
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

const callCentralFunction = async (name, payload) => {
  if (!centralFunctions) {
    throw new Error('Bakayise sign-in is not configured for this Examifying build. Set the public VITE_BAKAYISE_FIREBASE_* values.');
  }
  const response = await httpsCallable(centralFunctions, name)(payload);
  return response.data;
};

export const exchangeProductSignIn = (code, existingProductIdToken = '') => callCentralFunction('exchangeProductSignIn', {
  productId: PRODUCT_ID,
  code,
  ...(existingProductIdToken ? { existingProductIdToken } : {}),
});

function connectionWarning(error) {
  const code = String(error?.code || '');
  if (code === 'auth/email-already-in-use' || code === 'auth/account-exists-with-different-credential') {
    return 'You are signed in to Examifying. Your Bakayise account uses a different sign-in method or password, so the accounts were not connected. Sign in to Bakayise with its existing method to resolve this.';
  }
  if (code === 'functions/already-exists') {
    return 'You are signed in to Examifying, but this account is already connected to a different Bakayise identity. No product data was changed. Contact support to resolve it.';
  }
  return 'You are signed in to Examifying. Bakayise could not connect this account yet; it will retry the next time you sign in.';
}

export async function autoConnectBakayiseIdentity({ user, email = '', password = '', googleCredential = null } = {}) {
  try {
    if (!centralApp || !centralFunctions) throw new Error('Bakayise central configuration is unavailable.');
    if (!user) throw new Error('The Examifying user is not signed in.');
    const centralAuth = getAuth(centralApp);
    await setPersistence(centralAuth, browserLocalPersistence);

    if (googleCredential) {
      await signInWithCredential(centralAuth, googleCredential);
    } else {
      if (!email.trim() || !password) throw new Error('The current sign-in credential is unavailable.');
      try {
        await signInWithEmailAndPassword(centralAuth, email.trim(), password);
      } catch (signInError) {
        if (!['auth/user-not-found', 'auth/invalid-credential'].includes(String(signInError?.code || ''))) throw signInError;
        try {
          const created = await createUserWithEmailAndPassword(centralAuth, email.trim(), password);
          const displayName = user.displayName?.trim();
          if (displayName) await updateProfile(created.user, { displayName });
          await sendEmailVerification(created.user).catch(() => null);
        } catch (createError) {
          if (createError?.code === 'auth/email-already-in-use') throw createError;
          throw createError;
        }
      }
    }

    const centralUser = centralAuth.currentUser;
    if (!centralUser?.email || centralUser.email.trim().toLowerCase() !== String(user.email || '').trim().toLowerCase()) {
      throw new Error('The signed-in Examifying and Bakayise accounts do not match.');
    }

    const productIdToken = await user.getIdToken(true);
    await callCentralFunction('linkAuthenticatedProductAccount', { productId: PRODUCT_ID, productIdToken });
    return { connected: true, warning: '' };
  } catch (error) {
    console.warn('Bakayise account connection did not complete.', error);
    return { connected: false, warning: connectionWarning(error) };
  }
}

export async function signOutBakayiseAccount() {
  if (!centralApp) return;
  await signOut(getAuth(centralApp)).catch(() => null);
}
