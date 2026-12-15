import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveExamifyingAuthDomain } from '../src/firebase/authDomain.js';

test('Examifying uses the Firebase OAuth callback registered for its project on every role site', () => {
  for (const hostname of [
    'examifying.bakayise.com',
    'tutors.examifying.bakayise.com',
    'teachers.examifying.bakayise.com',
    'parents.examifying.bakayise.com',
    'admin.examifying.bakayise.com',
  ]) {
    assert.equal(resolveExamifyingAuthDomain(hostname, 'examifying.firebaseapp.com'), 'examifying.firebaseapp.com');
  }
  assert.equal(resolveExamifyingAuthDomain('localhost', 'examifying.firebaseapp.com'), 'examifying.firebaseapp.com');
});
