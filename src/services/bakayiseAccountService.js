import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  sendEmailVerification,
  signInWithCustomToken,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, getFirestore, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { auth as productAuth, db as productDb, functions as productFunctions } from '../firebase/config';

const PRODUCT_ID = 'bakayise-examifying';
const CREDENTIAL_MIGRATION_HANDOFF_KEY = 'examifying-bakayise-credential-migration';
const CREDENTIAL_MIGRATION_COMPLETE_KEY = 'examifying-bakayise-credential-migration-complete';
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
export const centralAuth = centralApp ? getAuth(centralApp) : null;
export const centralDb = centralApp ? getFirestore(centralApp) : null;
const connectedProductSessions = new Set();
const connectingProductSessions = new Map();
const attemptedProductSessions = new Map();
let connectionGeneration = 0;

async function requestProductEmailVerification(user) {
  if (!user?.email) {
    return { connected: false, verificationRequired: true, warning: 'This Examifying account has no email address to verify.' };
  }
  try {
    await sendEmailVerification(user);
    return {
      connected: false,
      verificationRequired: true,
      verificationEmailSent: true,
      email: user.email,
      warning: `We sent a verification email to ${user.email}. Verify it, return here, then select “I’ve verified”.`,
    };
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'unknown';
    console.warn('Could not send the existing Examifying account verification email.', { code });
    return {
      connected: false,
      verificationRequired: true,
      verificationEmailSent: false,
      email: user.email,
      warning: `We could not send a verification email (${code}). Use Resend email to try again.`,
    };
  }
}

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

export async function getBakayiseAccountProfile(uid) {
  if (!centralDb || !centralAuth || centralAuth.currentUser?.uid !== uid) return null;
  const snapshot = await getDoc(doc(centralDb, 'accounts', uid));
  return snapshot.exists() ? snapshot.data() : null;
}

export function subscribeToBakayiseAccountProfile(uid, callback, onError = () => {}) {
  if (!centralDb || !centralAuth || centralAuth.currentUser?.uid !== uid) return () => {};
  return onSnapshot(doc(centralDb, 'accounts', uid), (snapshot) => {
    callback(snapshot.exists() ? snapshot.data() : null);
  }, onError);
}

export async function updateBakayiseDisplayName(displayName) {
  const user = centralAuth?.currentUser;
  if (!user) throw new Error('Your Bakayise account session is not available. Sign in again through Bakayise.');
  const normalizedName = String(displayName || '').trim();
  if (!normalizedName || normalizedName.length > 100) throw new Error('Enter a name of 1 to 100 characters.');
  await updateProfile(user, { displayName: normalizedName });
  await user.getIdToken(true);
  await callCentralFunction('getAccountSummary', {});
  return { displayName: normalizedName };
}

export async function persistBakayiseIdentityClaims(productUser, centralUid) {
  const centralUser = centralAuth?.currentUser;
  if (!productUser?.uid || !centralUser || centralUser.uid !== centralUid || !productFunctions) {
    throw new Error('The shared account session is not ready. Sign in again through Bakayise.');
  }

  const centralIdToken = await centralUser.getIdToken(true);
  const response = await httpsCallable(productFunctions, 'syncBakayiseIdentityClaims')({ centralIdToken });
  if (response.data?.productUid !== productUser.uid || response.data?.centralUid !== centralUid) {
    throw new Error('The account connection could not be verified.');
  }

  await productUser.reload();
  await productUser.getIdToken(true);
  const tokenResult = await productUser.getIdTokenResult();
  if (tokenResult.claims.bakayiseUid !== centralUid) {
    throw new Error('The Examifying session is not connected to the shared account.');
  }

  if (productDb) {
    const profileRef = doc(productDb, 'users', productUser.uid);
    const profileSnapshot = await getDoc(profileRef);
    if (profileSnapshot.exists()) {
      const linkedCentralUid = profileSnapshot.data()?.bakayiseUid;
      if (linkedCentralUid && linkedCentralUid !== centralUid) {
        throw new Error('This Examifying profile is already connected to a different shared account. Contact support.');
      }
      const claims = tokenResult.claims;
      const profileUpdates = { updatedAt: serverTimestamp() };
      if (!linkedCentralUid) profileUpdates.bakayiseUid = centralUid;
      if (typeof claims.bakayiseDisplayName === 'string' && claims.bakayiseDisplayName) {
        profileUpdates.displayName = claims.bakayiseDisplayName;
      }
      if (typeof claims.bakayiseEmail === 'string' && claims.bakayiseEmail) {
        profileUpdates.email = claims.bakayiseEmail;
      }
      if (typeof claims.bakayiseEmailLowercase === 'string' && claims.bakayiseEmailLowercase) {
        profileUpdates.emailLowercase = claims.bakayiseEmailLowercase;
      }
      if (typeof claims.bakayisePhotoURL === 'string') profileUpdates.photoURL = claims.bakayisePhotoURL;
      if (Object.keys(profileUpdates).length > 1) await updateDoc(profileRef, profileUpdates);
    }
  }
  connectedProductSessions.add(productUser.uid);
  return { productUid: productUser.uid, centralUid };
}

export async function hasExistingExamifyingProfileForBakayiseIdentity(productUser) {
  const centralUser = centralAuth?.currentUser;
  if (!productUser?.uid || !centralUser || !productFunctions) {
    throw new Error('The shared account session is not ready. Sign in again through Bakayise.');
  }
  const centralIdToken = await centralUser.getIdToken(true);
  const response = await httpsCallable(productFunctions, 'hasExistingExamifyingProfileForBakayiseIdentity')({ centralIdToken });
  return response.data?.hasExistingProfile === true;
}

export function autoConnectBakayiseIdentity({
  user,
  interactive = false,
  force = false,
  allowLegacyAccountRemap = false,
} = {}) {
  if (!user?.uid) {
    return { connected: false, warning: '' };
  }
  const activeConnection = connectingProductSessions.get(user.uid);
  if (activeConnection) {
    if (!interactive) return activeConnection;
    // The Auth state listener can start a silent attempt before the explicit
    // legacy sign-in finishes. Retry interactively if that attempt did not
    // connect, so verification and broker errors reach the login screen.
    return activeConnection.catch(() => null)
      .then((result) => result?.connected || result?.verificationRequired || result?.warning
        ? result
        : autoConnectBakayiseIdentity({ user, interactive, force: true }));
  }
  if (connectedProductSessions.has(user.uid) && !force) {
    return { connected: true, alreadyConnected: true };
  }
  const now = Date.now();
  if (!interactive && !force
    && now - (attemptedProductSessions.get(user.uid) || 0) < 10_000) {
    return Promise.resolve({ connected: false, warning: '' });
  }
  attemptedProductSessions.set(user.uid, now);
  const generation = connectionGeneration;

  const task = (async () => {
    try {
      if (!centralFunctions) {
        return interactive
          ? { connected: false, warning: 'Examifying signed you in, but Bakayise could not be reached to complete the account connection.' }
          : { connected: false, warning: '' };
      }
      const productTokenResult = await user.getIdTokenResult(true);
      const centralUidClaim = typeof productTokenResult.claims.bakayiseUid === 'string'
        ? productTokenResult.claims.bakayiseUid : '';
      const hasBrokerIdentity = Boolean(centralUidClaim);
      const isNewCentralUidProductSession = hasBrokerIdentity
        && user.uid === centralUidClaim
        && productTokenResult.claims.firebase?.sign_in_provider === 'custom';
      const mayRepairLegacyMapping = allowLegacyAccountRemap
        || Boolean(centralAuth?.currentUser && !isNewCentralUidProductSession);
      if (!hasBrokerIdentity && !centralAuth?.currentUser) {
        return { connected: false, needsBakayiseMigration: true, warning: '' };
      }
      if (!hasBrokerIdentity && !user.email) {
        return interactive
          ? { connected: false, warning: 'This Examifying account does not have an email address to connect to Bakayise.' }
          : { connected: false, warning: '' };
      }
      const requestData = { productId: PRODUCT_ID, productIdToken: productTokenResult.token };
      let result;
      if ((mayRepairLegacyMapping && centralAuth?.currentUser)
        || (!hasBrokerIdentity && centralAuth?.currentUser)
        || isNewCentralUidProductSession) {
        // For a legacy-account link, Central has already authenticated the
        // user. For a new same-UID account, finalize the mapping only after
        // its Examifying profile exists. Both return tokens for this UID.
        result = await callCentralFunction('linkAuthenticatedProductAccount', {
          productId: PRODUCT_ID,
          productIdToken: productTokenResult.token,
          ...(mayRepairLegacyMapping ? { allowLegacyAccountRemap: true } : {}),
        });
      } else {
        result = await callCentralFunction('connectAuthenticatedProductSession', requestData);
      }
      if (result?.connected === false) {
        if (interactive && result?.reason === 'verified-email-required' && user.email && !user.emailVerified) {
          return requestProductEmailVerification(user);
        }
        return interactive
          ? { connected: false, verificationRequired: result?.reason === 'verified-email-required', warning: result?.reason === 'verified-email-required'
            ? 'Verify the email on your existing Examifying account before connecting it to Bakayise.'
            : 'Examifying signed you in, but Bakayise could not restore the account. Select Retry account restoration to try again.' }
          : { connected: false, warning: '' };
      }
      if (result?.customToken && result?.centralCustomToken) {
        if (generation !== connectionGeneration || productAuth?.currentUser?.uid !== user.uid
          || result.productUid !== user.uid || !centralAuth) {
          return { connected: false, warning: '' };
        }
        const centralCredential = await signInWithCustomToken(centralAuth, result.centralCustomToken);
        if (centralCredential.user.uid !== result.centralUid) throw new Error('The broker returned a different Bakayise identity.');
        if (generation !== connectionGeneration || productAuth?.currentUser?.uid !== user.uid) {
          await signOut(centralAuth).catch(() => null);
          return { connected: false, warning: '' };
        }
        if (!productAuth) return { connected: false, warning: '' };
        const productCredential = await signInWithCustomToken(productAuth, result.customToken);
        await persistBakayiseIdentityClaims(productCredential.user, result.centralUid);
        return { connected: true, centralUid: result.centralUid };
      } else if (result?.connected && !result.pendingCentralAccount) {
        connectedProductSessions.add(user.uid);
        return { connected: true };
      }
      return interactive
        ? { connected: false, warning: 'Examifying signed you in, but Bakayise could not complete the account connection. Please try signing in again.' }
        : { connected: false, warning: '' };
    } catch (error) {
      if (interactive) {
        const code = typeof error?.code === 'string' ? error.code : 'unknown';
        const errorMessage = typeof error?.message === 'string' ? error.message.trim() : '';
        const detail = errorMessage && !errorMessage.includes(code)
          ? ` ${errorMessage}` : '';
        console.warn('Bakayise credential migration failed after Examifying sign-in.', { code });
        return { connected: false, warning: `Examifying signed you in, but Bakayise could not finish linking this account.${detail} Select Retry account restoration to try again.` };
      }
      // Background account connection must never interrupt existing product access.
      return { connected: false, warning: '' };
    }
  })().finally(() => connectingProductSessions.delete(user.uid));
  connectingProductSessions.set(user.uid, task);
  return task;
}

export function cancelBakayiseSessionConnections() {
  connectionGeneration += 1;
  connectedProductSessions.clear();
  connectingProductSessions.clear();
  attemptedProductSessions.clear();
}

export async function signOutBakayiseAccount() {
  cancelBakayiseSessionConnections();
  if (!centralApp) return;
  await signOut(getAuth(centralApp)).catch(() => null);
}

const createCredentialMigrationState = () => {
  if (!globalThis.crypto?.getRandomValues) throw new Error('Secure browser randomness is not available. Please use a supported browser.');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
};

export async function beginBakayiseCredentialMigration() {
  const centralUser = centralAuth?.currentUser;
  if (!centralUser || !centralFunctions) {
    throw new Error('Your Bakayise account session is not available. Sign in to Examifying again, then retry.');
  }
  const state = createCredentialMigrationState();
  const handoff = {
    state,
    uid: centralUser.uid,
    origin: window.location.origin,
    returnTo: `${window.location.pathname}${window.location.search}${window.location.hash}`,
    createdAt: Date.now(),
  };
  sessionStorage.setItem(CREDENTIAL_MIGRATION_HANDOFF_KEY, JSON.stringify(handoff));
  try {
    const result = await callCentralFunction('beginBakayiseCredentialMigration', {
      productId: PRODUCT_ID,
      state,
      origin: handoff.origin,
    });
    if (typeof result?.redirectUrl !== 'string') throw new Error('Bakayise could not start password setup. Please try again.');
    window.location.assign(result.redirectUrl);
  } catch (error) {
    sessionStorage.removeItem(CREDENTIAL_MIGRATION_HANDOFF_KEY);
    throw error;
  }
}

export async function completeBakayiseCredentialMigrationCallback(returnedState) {
  if (!centralAuth) throw new Error('Bakayise account access is not configured for this Examifying build.');
  let handoff;
  try { handoff = JSON.parse(sessionStorage.getItem(CREDENTIAL_MIGRATION_HANDOFF_KEY) || 'null'); } catch { handoff = null; }
  const age = Date.now() - Number(handoff?.createdAt || 0);
  if (!handoff?.state || !returnedState || handoff.state !== returnedState
    || handoff.origin !== window.location.origin || !Number.isFinite(age) || age < 0 || age > 20 * 60 * 1000) {
    throw new Error('The password setup return could not be verified. Sign in again and retry.');
  }

  await centralAuth.authStateReady();
  if (centralAuth.currentUser?.uid !== handoff.uid) {
    throw new Error('The Bakayise account changed during password setup. Sign in again and retry.');
  }
  const account = await getBakayiseAccountProfile(handoff.uid);
  if (account?.credentialMigrationStatus !== 'complete') {
    throw new Error('Bakayise has not confirmed the password update yet. Please retry the password setup.');
  }

  const rawReturnTo = typeof handoff.returnTo === 'string' ? handoff.returnTo : '/';
  const safeReturnTo = rawReturnTo.startsWith('/') && !rawReturnTo.startsWith('//') ? rawReturnTo : '/';
  sessionStorage.removeItem(CREDENTIAL_MIGRATION_HANDOFF_KEY);
  sessionStorage.setItem(CREDENTIAL_MIGRATION_COMPLETE_KEY, JSON.stringify({ uid: handoff.uid, completedAt: Date.now() }));
  return safeReturnTo;
}

export function consumeBakayiseCredentialMigrationCompletion() {
  const value = sessionStorage.getItem(CREDENTIAL_MIGRATION_COMPLETE_KEY);
  if (!value) return false;
  sessionStorage.removeItem(CREDENTIAL_MIGRATION_COMPLETE_KEY);
  return true;
}
