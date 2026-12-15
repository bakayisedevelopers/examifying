import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { admin, getDb } from './admin.js';

const centralProjectId = 'bakayise-company';
const centralVerifierAppName = 'bakayise-central-token-verifier';
const centralVerifierApp = getApps().find((app) => app.name === centralVerifierAppName)
  || initializeApp({ projectId: centralProjectId }, centralVerifierAppName);

export const syncBakayiseIdentityClaims = onCall({ cpu: 'gcf_gen1' }, async (request) => {
  const productUid = request.auth?.uid;
  if (!productUid) throw new HttpsError('unauthenticated', 'Sign in to the product first.');

  const expectedCentralUid = typeof request.auth.token.bakayiseUid === 'string'
    ? request.auth.token.bakayiseUid : '';
  const centralIdToken = typeof request.data?.centralIdToken === 'string'
    ? request.data.centralIdToken : '';
  if (!expectedCentralUid || !centralIdToken || centralIdToken.length > 10000) {
    console.warn('Broker identity claims sync was rejected.', { reason: 'missing-session-claim-or-central-token' });
    throw new HttpsError('permission-denied', 'A valid Bakayise account session is required.');
  }

  let centralIdentity;
  try {
    centralIdentity = await getAuth(centralVerifierApp).verifyIdToken(centralIdToken);
  } catch {
    console.warn('Broker identity claims sync was rejected.', { reason: 'central-token-verification-failed' });
    throw new HttpsError('permission-denied', 'The Bakayise account session could not be verified.');
  }

  const centralEmail = String(centralIdentity.email || '').trim();
  const centralEmailLowercase = centralEmail.toLowerCase();
  const productEmail = String(request.auth.token.bakayiseEmail || request.auth.token.email || '').trim();
  if (centralIdentity.uid !== expectedCentralUid || centralIdentity.email_verified !== true
    || !centralEmail || centralEmailLowercase !== productEmail.toLowerCase()) {
    console.warn('Broker identity claims sync was rejected.', {
      reason: centralIdentity.uid !== expectedCentralUid ? 'uid-mismatch'
        : centralIdentity.email_verified !== true ? 'central-email-unverified'
          : !centralEmail || centralEmailLowercase !== productEmail.toLowerCase() ? 'email-mismatch' : 'invalid-identity',
    });
    throw new HttpsError('permission-denied', 'The product and Bakayise sessions do not match.');
  }

  const user = await admin.auth().getUser(productUid);
  // Central owns the user's email. Mark this product session verified only
  // after checking the Central token, without copying the email into product
  // Firebase Authentication.
  if (!user.emailVerified) await admin.auth().updateUser(productUid, { emailVerified: true });
  await admin.auth().setCustomUserClaims(productUid, {
    ...(user.customClaims || {}),
    bakayiseUid: centralIdentity.uid,
    bakayiseIdentityVersion: 1,
    bakayiseEmailVerified: true,
    bakayiseDisplayName: typeof centralIdentity.name === 'string' ? centralIdentity.name : '',
    bakayiseEmail: centralEmail,
    bakayiseEmailLowercase: centralEmailLowercase,
  });

  console.info('Broker identity claims synced for the authenticated product profile.');
  return { connected: true, productUid, centralUid: centralIdentity.uid };
});

export const hasExistingExamifyingProfileForBakayiseIdentity = onCall({ cpu: 'gcf_gen1' }, async (request) => {
  const productUid = request.auth?.uid;
  const expectedCentralUid = typeof request.auth?.token?.bakayiseUid === 'string'
    ? request.auth.token.bakayiseUid : '';
  const centralIdToken = typeof request.data?.centralIdToken === 'string'
    ? request.data.centralIdToken : '';
  if (!productUid || !expectedCentralUid || !centralIdToken || centralIdToken.length > 10000) {
    throw new HttpsError('unauthenticated', 'Continue through your shared account before checking for an existing profile.');
  }

  let centralIdentity;
  try {
    centralIdentity = await getAuth(centralVerifierApp).verifyIdToken(centralIdToken);
  } catch {
    throw new HttpsError('permission-denied', 'The Bakayise account session could not be verified.');
  }

  const email = String(centralIdentity.email || '').trim();
  const emailLowercase = email.toLowerCase();
  const productEmail = String(request.auth.token.bakayiseEmail || request.auth.token.email || '').trim().toLowerCase();
  if (centralIdentity.uid !== expectedCentralUid || centralIdentity.email_verified !== true
    || !emailLowercase || emailLowercase !== productEmail) {
    throw new HttpsError('permission-denied', 'The Bakayise and Examifying sessions do not match.');
  }

  const db = getDb();
  let existingProfile = false;
  const existingAuthUser = await admin.auth().getUserByEmail(email).catch((error) => {
    if (error?.code === 'auth/user-not-found') return null;
    throw error;
  });
  if (existingAuthUser && existingAuthUser.uid !== productUid) {
    const snapshot = await db.collection('users').doc(existingAuthUser.uid).get();
    existingProfile = snapshot.exists;
  }

  if (!existingProfile) {
    const [lowercaseMatches, exactMatches] = await Promise.all([
      db.collection('users').where('emailLowercase', '==', emailLowercase).limit(5).get(),
      db.collection('users').where('email', '==', email).limit(5).get(),
    ]);
    existingProfile = [...lowercaseMatches.docs, ...exactMatches.docs]
      .some((snapshot) => snapshot.id !== productUid);
  }

  if (existingProfile) {
    console.info('An existing Examifying profile was found during Bakayise signup.', { result: 'link-required' });
  }
  return { hasExistingProfile: existingProfile };
});
