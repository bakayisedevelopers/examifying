export const getLinkedParentIds = (student = {}) => [...new Set([
  student.parentId,
  ...(Array.isArray(student.parentIds) ? student.parentIds : []),
].filter((value) => typeof value === 'string' && value.trim()))];

export const isParentLinkedToStudent = (student, parentId) => Boolean(
  parentId && getLinkedParentIds(student).includes(parentId),
);
