// Firebase's Google OAuth client currently has its project callback registered
// on examifying.firebaseapp.com. Use that callback until custom-host callbacks
// are added to the Google OAuth client in Cloud Console.
export const resolveExamifyingAuthDomain = (_hostname, configuredAuthDomain) => configuredAuthDomain;
