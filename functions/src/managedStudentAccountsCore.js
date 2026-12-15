import { isParentLinkedToStudent } from './parentStudentAccess.js';

export const isManagedStudentInviteProfileEligible = (student, parentId) => (
  student?.role === 'student' && isParentLinkedToStudent(student, parentId)
);
