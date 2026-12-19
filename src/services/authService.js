import {
  GoogleAuthProvider,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPopup,
  sendEmailVerification,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { deleteField, doc, getDoc as firebaseGetDoc, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, isFirebaseConfigured } from '../firebase/config';
import { collections } from '../firebase/schema';
import { mockUsers } from '../data/mockData';
import { normalizeWhatsAppNumber } from '../utils/whatsapp';
import { LEGAL_POLICY_VERSION } from '../lib/legalPolicyVersion';
import { trackFirestoreRead } from './performanceTelemetry';
import { redeemManagedStudentInvite as redeemManagedStudentInviteToken } from './parentFamilyService';
import { getPortal, getPortalConfig } from '../utils/portal';
import {
  autoConnectBakayiseIdentity,
  cancelBakayiseSessionConnections,
  centralAuth,
  exchangeProductSignIn,
  getBakayiseAccountProfile,
  hasExistingExamifyingProfileForBakayiseIdentity,
  isBakayiseBrokerConfigured,
  persistBakayiseIdentityClaims,
  signOutBakayiseAccount,
  updateBakayiseDisplayName,
} from './bakayiseAccountService';

const profileRequests = new Map();
const BAKAYISE_CALLBACK_STATE_KEY = 'examifying-bakayise-callback-state';
const BAKAYISE_CALLBACK_STATE_TTL_MS = 60 * 60 * 1000;
const BAKAYISE_ACCOUNT_URL = 'https://bakayise.com/account';
const BAKAYISE_PRODUCT_ID = 'bakayise-examifying';
const googleProvider = isFirebaseConfigured ? new GoogleAuthProvider() : null;
googleProvider?.addScope('email');

const createRandomState = () => {
  if (!globalThis.crypto?.getRandomValues) throw new Error('Secure browser randomness is not available. Please use a supported browser.');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
};

export const beginBakayiseSignIn = ({ role = '', returnTo = '', intent = 'signin', migration = false, switchAccount = false } = {}) => {
  if (!auth) throw new Error('Examifying Firebase is not configured. Please contact the Examifying administrator.');
  if (!isBakayiseBrokerConfigured) throw new Error('Shared account access is not configured for this Examifying build. Set the public VITE_BAKAYISE_FIREBASE_* values.');
  const state = createRandomState();
  const flowIntent = intent === 'signup' ? 'signup' : 'signin';
  const safeReturnTo = new URL(returnTo || '/', window.location.origin);
  if (safeReturnTo.origin !== window.location.origin) throw new Error('The account switch must return to this Examifying site.');
  sessionStorage.setItem(BAKAYISE_CALLBACK_STATE_KEY, JSON.stringify({ state, role, returnTo: `${safeReturnTo.pathname}${safeReturnTo.search}${safeReturnTo.hash}`, intent: flowIntent, switchAccount: Boolean(switchAccount && !migration), createdAt: Date.now() }));
  const accountUrl = new URL(BAKAYISE_ACCOUNT_URL);
  accountUrl.searchParams.set('product', BAKAYISE_PRODUCT_ID);
  accountUrl.searchParams.set('state', state);
  accountUrl.searchParams.set('origin', window.location.origin);
  accountUrl.searchParams.set('intent', flowIntent);
  if (migration) accountUrl.searchParams.set('migration', '1');
  if (switchAccount && !migration) accountUrl.searchParams.set('switchAccount', '1');
  window.location.assign(accountUrl.toString());
};

export const getBakayiseIdentity = async (user) => {
  if (!user) return null;
  const { claims } = await user.getIdTokenResult();
  if (typeof claims.bakayiseUid !== 'string' || !claims.bakayiseUid) return null;
  return {
    uid: claims.bakayiseUid,
    displayName: typeof claims.bakayiseDisplayName === 'string' ? claims.bakayiseDisplayName : '',
    email: typeof claims.bakayiseEmail === 'string' ? claims.bakayiseEmail : '',
    photoURL: typeof claims.bakayisePhotoURL === 'string' ? claims.bakayisePhotoURL : '',
  };
};

export const consumeBakayiseCallback = async () => {
  if (!auth) throw new Error('Examifying Firebase is not configured.');
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code') || '';
  const returnedState = params.get('state') || '';
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(BAKAYISE_CALLBACK_STATE_KEY) || 'null'); } catch { /* Treat malformed transient state as missing. */ }
  const stateAge = Date.now() - Number(pending?.createdAt || 0);
  const stateMatches = Boolean(pending?.state && returnedState && pending.state === returnedState
    && Number.isFinite(stateAge) && stateAge >= 0 && stateAge <= BAKAYISE_CALLBACK_STATE_TTL_MS);
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`);
  sessionStorage.removeItem(BAKAYISE_CALLBACK_STATE_KEY);
  if (!stateMatches) throw new Error('The account handoff could not be verified. Start again from Examifying.');
  if (!code) throw new Error('The shared account handoff did not return a code. Start again from Examifying.');

  const existingProductIdToken = auth.currentUser && pending.switchAccount !== true ? await auth.currentUser.getIdToken(true) : '';
  const exchangeResult = await exchangeProductSignIn(code, existingProductIdToken);
  if (exchangeResult?.linkRequired === true) {
    if (!centralAuth || typeof exchangeResult?.centralCustomToken !== 'string'
      || typeof exchangeResult?.centralUid !== 'string' || !exchangeResult.centralUid) {
      throw new Error('Bakayise could not prepare the existing-account link. Start again from Examifying.');
    }
    const centralCredential = await signInWithCustomToken(centralAuth, exchangeResult.centralCustomToken);
    if (centralCredential.user.uid !== exchangeResult.centralUid) {
      await signOut(centralAuth);
      throw new Error('The existing-account link returned a different Bakayise identity. Start again.');
    }
    return { user: null, profile: null, needsExistingAccountLink: true, centralUid: exchangeResult.centralUid, intent: pending };
  }
  if (typeof exchangeResult?.customToken !== 'string' || !exchangeResult.customToken
    || typeof exchangeResult?.centralCustomToken !== 'string' || !exchangeResult.centralCustomToken
    || typeof exchangeResult?.centralUid !== 'string' || !exchangeResult.centralUid) {
    throw new Error('The shared account handoff did not return an Examifying session. Start again or contact support.');
  }
  if (!centralAuth) throw new Error('Bakayise account access is not configured for this Examifying build.');
  const centralCredential = await signInWithCustomToken(centralAuth, exchangeResult.centralCustomToken);
  if (centralCredential.user.uid !== exchangeResult.centralUid) {
    await signOut(centralAuth);
    throw new Error('The shared account handoff returned a different Bakayise identity. Start again.');
  }
  const credential = await signInWithCustomToken(auth, exchangeResult.customToken);
  const bakayiseIdentity = await getBakayiseIdentity(credential.user);
  if (!bakayiseIdentity || bakayiseIdentity.uid !== exchangeResult.centralUid) {
    await signOut(auth);
    await signOut(centralAuth);
    throw new Error('The account handoff is missing its identity claims. No Examifying profile was created. Contact support.');
  }
  await persistBakayiseIdentityClaims(credential.user, bakayiseIdentity.uid);
  const profile = await getUserProfile(credential.user.uid);
  const centralProfile = await getBakayiseAccountProfile(bakayiseIdentity.uid).catch(() => null);
  if (!profile && pending.intent === 'signup'
    && await hasExistingExamifyingProfileForBakayiseIdentity(credential.user)) {
    return {
      user: null,
      profile: null,
      bakayiseIdentity,
      centralProfile,
      needsExistingAccountLink: true,
      intent: pending,
    };
  }
  return { user: credential.user, profile, bakayiseIdentity, centralProfile, intent: pending };
};

// Existing Examifying users can still use their former product sign-in during
// migration. The profile stays on its current UID; Central connection starts
// only after an explicit Central sign-in or the migration prompt.
export const loginWithEmail = async ({ email, password, linkExisting = false }) => {
  if (!auth) throw new Error('Examifying Firebase is not configured.');
  const credential = await signInWithEmailAndPassword(auth, String(email || '').trim(), password);
  const profile = await getUserProfile(credential.user.uid);
  if (!profile) {
    await signOut(auth);
    throw new Error('This Examifying sign-in has no existing profile. Try the Bakayise account flow or contact support.');
  }
  const identity = await getBakayiseIdentity(credential.user).catch(() => null);
  const bakayiseConnection = identity || (linkExisting && centralAuth?.currentUser)
    ? autoConnectBakayiseIdentity({
      user: credential.user,
      interactive: true,
      force: true,
      allowLegacyAccountRemap: linkExisting,
    })
    : null;
  return { user: credential.user, profile, bakayiseConnection, needsBakayiseMigration: !identity };
};

export const signInWithGoogle = async ({ linkExisting = false } = {}) => {
  if (!auth || !googleProvider) throw new Error('Examifying Firebase is not configured.');
  const credential = await signInWithPopup(auth, googleProvider);
  const profile = await getUserProfile(credential.user.uid);
  if (!profile) {
    await signOut(auth);
    throw new Error('This Google sign-in has no existing Examifying profile. New accounts must start through Bakayise.');
  }
  const identity = await getBakayiseIdentity(credential.user).catch(() => null);
  const bakayiseConnection = identity || (linkExisting && centralAuth?.currentUser)
    ? autoConnectBakayiseIdentity({
      user: credential.user,
      interactive: true,
      force: true,
      allowLegacyAccountRemap: linkExisting,
    })
    : null;
  return { user: credential.user, profile, bakayiseConnection, needsBakayiseMigration: !identity };
};

export const resendExistingAccountVerificationEmail = async () => {
  const user = auth?.currentUser;
  if (!user?.email) throw new Error('Sign in to your existing Examifying account before requesting email verification.');
  if (user.emailVerified) return { email: user.email, alreadyVerified: true };
  await sendEmailVerification(user);
  return { email: user.email, alreadyVerified: false };
};

export const retryExistingAccountBakayiseMigration = async () => {
  const user = auth?.currentUser;
  if (!user) throw new Error('Sign in to your existing Examifying account before retrying migration.');
  await user.reload();
  await user.getIdToken(true);
  const connection = await autoConnectBakayiseIdentity({
    user,
    interactive: true,
    force: true,
    allowLegacyAccountRemap: true,
  });
  return { verified: true, email: user.email || '', connection, profile: await getUserProfile(user.uid) };
};

export const completeBakayiseSignup = async ({ fullName, role, extraProfile = {}, legalAcceptance } = {}) => {
  const user = auth?.currentUser;
  if (!user || !db) throw new Error('Continue through the shared account before setting up your Examifying account.');
  if (!['student', 'tutor', 'teacher', 'parent'].includes(role)) throw new Error('Choose a valid account type.');
  const signupRole = getPortalConfig(getPortal()).signupRole;
  const isTeacherPortalTutor = signupRole === 'teacher' && role === 'tutor' && extraProfile.isTeacher === true;
  if (role !== signupRole && !isTeacherPortalTutor) throw new Error('Choose the account type for this Examifying portal.');
  const bakayiseIdentity = await getBakayiseIdentity(user);
  if (!bakayiseIdentity) throw new Error('This account has not completed the shared account handoff.');
  if (legalAcceptance?.termsAccepted !== true || legalAcceptance?.privacyNoticeAcknowledged !== true || !legalAcceptance?.version) {
    throw new Error('Please accept the current Terms of Use and acknowledge the Privacy Policy before creating an account.');
  }
  const centralProfile = await getBakayiseAccountProfile(bakayiseIdentity.uid).catch(() => null);
  const cleanName = String(centralProfile?.displayName || bakayiseIdentity.displayName || fullName || user.displayName || '').trim();
  if (!cleanName) throw new Error('Enter your full name.');
  if (await hasExistingExamifyingProfileForBakayiseIdentity(user)) {
    const error = new Error('An Examifying profile already uses this Bakayise email. No new profile was created. Link your existing Examifying account first.');
    error.code = 'bakayise/existing-product-profile';
    throw error;
  }
  const isTutorRole = role === 'tutor' || role === 'teacher';
  const email = user.email || bakayiseIdentity.email || '';
  const profileRef = doc(db, collections.users, user.uid);
  const marketingEmailOptIn = extraProfile.marketingEmailOptIn === true;
  const whatsappNumber = role === 'student' ? normalizeWhatsAppNumber(extraProfile.whatsappNumber) : '';
  const tutorWhatsAppNumber = isTutorRole ? normalizeWhatsAppNumber(extraProfile.whatsappNumber) : '';
  const studentDefaults = role === 'student' ? {
    paymentCompleted: false,
    subscriptionStatus: 'pending',
    profileCompletionStatus: 'unpaid_incomplete',
  } : {};
  const safeExtraProfile = Object.fromEntries(Object.entries(extraProfile)
    .filter(([key]) => ['grade', 'province', 'school'].includes(key)));
  const profile = Object.fromEntries(Object.entries({
    ...safeExtraProfile,
    ...studentDefaults,
    uid: user.uid,
    bakayiseUid: bakayiseIdentity.uid,
    email,
    emailLowercase: email.toLowerCase(),
    displayName: cleanName,
    role,
    accountSetupStatus: 'completed',
    marketingEmailOptIn,
    termsAccepted: true,
    termsAcceptedAt: serverTimestamp(),
    termsVersion: legalAcceptance.version,
    privacyNoticeAcknowledged: true,
    privacyNoticeAcknowledgedAt: serverTimestamp(),
    privacyNoticeVersion: legalAcceptance.version,
    ...(isTutorRole ? { subject: null, subjects: [], profileCompletionStatus: 'incomplete' } : {}),
    isTeacher: role === 'teacher' || extraProfile.isTeacher === true || extraProfile.isTeacher === 'true',
    createdAt: serverTimestamp(),
    ...(role === 'student' ? { whatsappNumber } : {}),
  }).filter(([, value]) => value !== undefined));
  const created = await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(profileRef);
    if (existing.exists()) return false;
    transaction.set(profileRef, profile);
    return true;
  });
  let completedProfile = profile;
  if (!created) {
    const existingProfile = await getUserProfile(user.uid);
    if (!existingProfile || existingProfile.role !== role || existingProfile.uid !== user.uid) {
      throw new Error('An Examifying profile already exists for this sign-in. Sign in to that account or contact support.');
    }
    completedProfile = existingProfile;
  }
  await updateProfile(user, { displayName: cleanName });
  if (isTutorRole) {
    if (!functions) throw new Error('Firebase Functions are not configured. Tutor WhatsApp setup is temporarily unavailable.');
    await httpsCallable(functions, 'saveTutorWhatsAppNumber')({ whatsappNumber: tutorWhatsAppNumber });
  }
  // A signup handoff keeps the product UID unlinked until the product profile
  // is successfully saved. Finalize the Central mapping now, without making
  // an account-connection failure block the user's product access.
  const bakayiseConnection = await autoConnectBakayiseIdentity({ user, force: true });
  return { user, profile: completedProfile, bakayiseConnection };
};

export const updateStudentOnboarding = async ({ uid, previousYearMark }) => {
  if (!isFirebaseConfigured) {
    return { uid, previousYearMark, latestMark: previousYearMark, paymentCompleted: false, subscriptionStatus: 'pending' };
  }

  const payload = {
    previousYearMark: Number(previousYearMark),
    latestMark: Number(previousYearMark),
    updatedAt: serverTimestamp(),
  };

  await updateDoc(doc(db, collections.users, uid), payload);
  return { uid, ...payload };
};

export const completeManagedStudentInvite = async ({ token, email, password, displayName, marketingEmailOptIn = false }) => {
  if (!auth || !functions) throw new Error('Firebase is not configured. Please try again later.');
  const invitation = await redeemManagedStudentInviteToken({
    token,
    email,
    password,
    displayName,
    marketingEmailOptIn: marketingEmailOptIn === true,
    termsAccepted: true,
    privacyNoticeAcknowledged: true,
    legalVersion: LEGAL_POLICY_VERSION,
  });
  const credential = await signInWithEmailAndPassword(auth, invitation.email || email.trim(), password);
  const profile = await getUserProfile(credential.user.uid);
  if (!profile || profile.role !== 'student' || credential.user.uid !== invitation.studentId) {
    await signOut(auth);
    throw new Error('The student account was created, but its profile could not be loaded. Sign in with the chosen email to continue.');
  }
  const bakayiseConnection = autoConnectBakayiseIdentity({ user: credential.user });
  return { user: credential.user, profile, bakayiseConnection };
};

export const completeAccountSetup = async ({ uid, displayName, grade, province, school, whatsappNumber } = {}) => {
  if (!isFirebaseConfigured || !auth?.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('Sign in to the account you are setting up.');
  }
  const profile = await getUserProfile(uid);
  if (!profile || profile.accountSetupStatus !== 'required') throw new Error('This account does not need setup details.');
  const isStudent = profile.role === 'student';
  const isTutor = profile.role === 'tutor' || profile.role === 'teacher' || profile.isTeacher === true || profile.isTeacher === 'true';
  if (!isStudent && !isTutor) throw new Error('This account does not support additional setup details.');

  const cleanName = String(displayName || '').trim();
  if (!cleanName) throw new Error('Enter your full name.');
  const normalizedWhatsAppNumber = normalizeWhatsAppNumber(whatsappNumber);
  const updates = {
    displayName: cleanName,
    accountSetupStatus: 'completed',
    updatedAt: serverTimestamp(),
  };

  if (isStudent) {
    if (!grade || grade === 'Select Grade') throw new Error('Choose your grade.');
    if (!province || province === 'National') throw new Error('Choose your province.');
    const cleanSchool = String(school || '').trim();
    if (!cleanSchool) throw new Error('Enter your school name.');
    if (!functions) throw new Error('Firebase Functions are not configured. Please try again later.');
    await httpsCallable(functions, 'changeStudentGrade')({ studentId: uid, newGrade: grade, restoreSubjectInstanceIds: [] });
    updates.province = province;
    updates.school = cleanSchool;
    updates.whatsappNumber = normalizedWhatsAppNumber;
  } else {
    if (profile.isTeacher === true || profile.isTeacher === 'true' || profile.role === 'teacher') {
      const cleanSchool = String(school || '').trim();
      if (!cleanSchool) throw new Error('Enter the school you teach at.');
      updates.school = cleanSchool;
    }
    if (!functions) throw new Error('Firebase Functions are not configured. Please try again later.');
    await httpsCallable(functions, 'saveTutorWhatsAppNumber')({ whatsappNumber: normalizedWhatsAppNumber });
  }

  await updateBakayiseDisplayName(cleanName);
  await updateProfile(auth.currentUser, { displayName: cleanName });
  await updateDoc(doc(db, collections.users, uid), updates);
  return { uid, ...updates };
};

export const getUserProfile = async (uid) => {
  if (!isFirebaseConfigured) {
    return Object.values(mockUsers).find((user) => user.uid === uid) ?? null;
  }

  const existingRequest = profileRequests.get(uid);
  if (existingRequest) return existingRequest;

  const request = trackFirestoreRead('getUserProfile', () => firebaseGetDoc(doc(db, collections.users, uid)))
    .then((snapshot) => snapshot.exists() ? snapshot.data() : null);
  profileRequests.set(uid, request);
  try {
    return await request;
  } finally {
    if (profileRequests.get(uid) === request) profileRequests.delete(uid);
  }
};

export const logout = async () => {
  if (!isFirebaseConfigured) return true;
  cancelBakayiseSessionConnections();
  await signOut(auth);
  await signOutBakayiseAccount();
  return true;
};

export const updateUserProfileDetails = async ({ uid, displayName, grade, whatsappNumber, role, restoreSubjectInstanceIds = [] }) => {

  const normalizedWhatsAppNumber = whatsappNumber === undefined ? undefined : normalizeWhatsAppNumber(whatsappNumber);
  let gradeChangeResult = null;

  if (isFirebaseConfigured && auth?.currentUser) {
    if (displayName) {
      await updateBakayiseDisplayName(displayName);
      await updateProfile(auth.currentUser, { displayName });
    }
    
    if (grade) {
      if (!functions) throw new Error('Firebase Functions are not configured. Grade changes are temporarily unavailable.');
      const changeGrade = httpsCallable(functions, 'changeStudentGrade');
      gradeChangeResult = (await changeGrade({ studentId: uid, newGrade: grade, restoreSubjectInstanceIds })).data;
    }

    const payload = { updatedAt: serverTimestamp() };
    if (displayName) payload.displayName = displayName;
    if (role === 'tutor' || role === 'teacher') {
      if (normalizedWhatsAppNumber) {
        if (!functions) throw new Error('Firebase Functions are not configured. Tutor WhatsApp setup is temporarily unavailable.');
        await httpsCallable(functions, 'saveTutorWhatsAppNumber')({ whatsappNumber: normalizedWhatsAppNumber });
      }
      await updateDoc(doc(db, collections.users, uid), { ...payload, whatsappNumber: deleteField() });
    } else {
      if (normalizedWhatsAppNumber) payload.whatsappNumber = normalizedWhatsAppNumber;
      await updateDoc(doc(db, collections.users, uid), payload);
    }
    return { uid, ...payload, gradeChangeResult };
  } else {
    // Demo mode bypass
    return { uid, displayName, grade, whatsappNumber: normalizedWhatsAppNumber };
  }
};


export const scheduleCurrentUserAccountDeletion = async () => {
  if (!auth?.currentUser) throw new Error('Sign in before scheduling account deletion.');
  if (!functions) throw new Error('Firebase Functions are not configured. Account deletion is temporarily unavailable.');
  const schedule = httpsCallable(functions, 'scheduleAccountDeletion');
  return (await schedule({})).data;
};

export const cancelCurrentUserAccountDeletion = async () => {
  if (!auth?.currentUser) throw new Error('Sign in before cancelling account deletion.');
  if (!functions) throw new Error('Firebase Functions are not configured. Account deletion is temporarily unavailable.');
  const cancel = httpsCallable(functions, 'cancelAccountDeletion');
  return (await cancel({})).data;
};
