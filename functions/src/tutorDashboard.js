import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { getDb } from './admin.js';

const isTutorProfile = (profile = {}) => ['tutor', 'teacher'].includes(profile.role)
  || profile.isTeacher === true || profile.isTeacher === 'true';

const DASHBOARD_PROFILE_FIELDS = [
  'displayName', 'name', 'email', 'grade', 'gradeLevel', 'province', 'subjects', 'subject',
  'paymentCompleted', 'latestPaymentReference', 'subscriptionStatus', 'subscriptionPlanId',
  'subscriptionBillingPeriod', 'subscriptionSubjectCount', 'subscriptionRenewalDate', 'graceEndsAt',
];
const callableValue = (value) => value?.toDate ? value.toDate().toISOString() : value;

export const listTutorDashboardStudentContexts = onCall({ cpu: 'gcf_gen1' }, async (request) => {
  const tutorId = request.auth?.uid;
  if (!tutorId) throw new HttpsError('unauthenticated', 'Sign in as a tutor to load assigned students.');
  const studentId = String(request.data?.studentId ?? '').trim();
  if (studentId && !/^[A-Za-z0-9_-]{1,128}$/.test(studentId)) {
    throw new HttpsError('invalid-argument', 'The student account ID is invalid.');
  }

  const db = getDb();
  const tutorSnapshot = await db.collection('users').doc(tutorId).get();
  if (!tutorSnapshot.exists || !isTutorProfile(tutorSnapshot.data())) {
    throw new HttpsError('permission-denied', 'Only a tutor or teacher can load assigned student details.');
  }

  const subjectCollection = studentId
    ? db.collection('users').doc(studentId).collection('subjects')
    : db.collectionGroup('subjects');
  const [staffSnapshot, primaryTutorSnapshot] = await Promise.all([
    subjectCollection.where('activeStaffIds', 'array-contains', tutorId).get(),
    subjectCollection.where('primaryTutorId', '==', tutorId).get(),
  ]);
  const episodeSnapshots = new Map();
  [...staffSnapshot.docs, ...primaryTutorSnapshot.docs].forEach((snapshot) => {
    const episode = snapshot.data();
    const ownerId = episode.studentId || snapshot.ref.parent.parent?.id || '';
    if (ownerId && episode.status === 'active'
      && (episode.primaryTutorId === tutorId || episode.activeStaffIds?.includes(tutorId))) {
      episodeSnapshots.set(`${ownerId}/${snapshot.id}`, { snapshot, studentId: ownerId, episode });
    }
  });

  const contexts = [...episodeSnapshots.values()];
  const studentIds = [...new Set(contexts.map((item) => item.studentId))];
  const studentSnapshots = await Promise.all(studentIds.map((id) => db.collection('users').doc(id).get()));
  const profiles = new Map(studentSnapshots.map((snapshot, index) => [
    studentIds[index], snapshot.exists && snapshot.data()?.role === 'student' ? snapshot.data() : null,
  ]));

  return contexts.flatMap(({ snapshot, studentId: ownerId, episode }) => {
    const profile = profiles.get(ownerId);
    if (!profile) return [];
    const primary = episode.primaryTutorId === tutorId;
    const safeProfile = Object.fromEntries(DASHBOARD_PROFILE_FIELDS
      .filter((field) => Object.prototype.hasOwnProperty.call(profile, field))
      .map((field) => [field, callableValue(profile[field])]));
    return [{
      ...safeProfile,
      uid: ownerId,
      studentId: ownerId,
      subject: episode.subjectKey || '',
      subjectInstanceId: snapshot.id,
      grade: episode.grade || episode.gradeLevel || profile.grade || profile.gradeLevel || '',
      accessRole: primary ? 'co-owner' : episode.staffByUid?.[tutorId] || 'viewer',
      isPrimaryTutor: primary,
    }];
  });
});
