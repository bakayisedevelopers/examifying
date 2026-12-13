import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import process from 'node:process';
import console from 'node:console';

const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
const databaseId = process.env.FIRESTORE_DATABASE_ID?.trim() || '(default)';
const applyChanges = process.argv.includes('--apply');

if (!projectId) throw new Error('Set GCLOUD_PROJECT or GOOGLE_CLOUD_PROJECT to the Examifying Firebase project ID.');
const app = getApps()[0] || initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(app, databaseId === '(default)' ? undefined : databaseId);
const users = await db.collection('users').get();
let updated = 0;

for (const user of users.docs) {
  if (user.data().role !== 'student') continue;
  const subjects = await user.ref.collection('subjects').get();
  const staffIds = new Set();
  for (const subject of subjects.docs) {
    const data = subject.data();
    if (data.status !== 'active') continue;
    if (data.primaryTutorId) staffIds.add(data.primaryTutorId);
    for (const uid of data.activeStaffIds || []) {
      if (typeof uid === 'string' && uid) staffIds.add(uid);
    }
  }
  const ids = [...staffIds].sort();
  const currentIds = [...new Set(user.data().staffProfileReaders || [])].sort();
  if (ids.length === currentIds.length && ids.every((uid, index) => uid === currentIds[index])) continue;
  updated += 1;
  if (applyChanges) await user.ref.update({ staffProfileReaders: ids });
}

console.log(`${applyChanges ? 'Updated' : 'Would update'} ${updated} student profile(s) in ${projectId}/${databaseId}.`);
if (!applyChanges) console.log('Review this count, then rerun with --apply to write the staff access index.');
