# Bakayise account flow for Examifying web apps

## Confirmed configuration

All five Examifying web surfaces use Firebase project `examifying` and product ID `bakayise-examifying`. Each has the callback route `/auth/bakayise/callback`.

| Surface | Production origin | Firebase Hosting origin |
| --- | --- | --- |
| Student | `https://examifying.bakayise.com` | `https://examifying.web.app` |
| Tutor | `https://tutors.examifying.bakayise.com` | `https://examifying-tutors.web.app` |
| Teacher | `https://teachers.examifying.bakayise.com` | `https://examifying-teachers.web.app` |
| Parent | `https://parents.examifying.bakayise.com` | `https://examifying-parents.web.app` |
| Admin | `https://admin.examifying.bakayise.com` | `https://examifying-admin.web.app` |

The corresponding Firebase `*.firebaseapp.com` hosting aliases are also included in the central callable origin allowlist.

## Normal sign-in connects automatically

Examifying keeps its existing Firebase Auth project, local user IDs, Firestore profiles, parent/child relationships, tutor/student roles, billing records, and authorization rules. After a successful local email/password or Google sign-in, the browser signs into the central `bakayise-company` Firebase Auth project using that same credential. If the central identity does not exist, Examifying creates it. A callable verifies the recent central and product sessions and requires matching email addresses before it records the account-to-account mapping.

A failed connection does not block Examifying login or create access. If the central identity has a different password or sign-in provider, the app reports the conflict and leaves the product account unchanged. The implementation does not search, link, or merge accounts based only on email, phone, or name.

## Bakayise sign-in from Examifying

Each surface redirects to `https://bakayise.com/account` with product ID `bakayise-examifying`, a random state, its own origin, and a sign-in or sign-up intent. The intent is stored with the state and checked after the callback. An unmapped sign-in is not routed to product signup; only an explicit sign-up intent can create the role-specific Examifying profile. The callback checks state before exchanging the one-use code and refreshes any current Examifying ID token for the exchange. The central broker must reject an unmapped sign-in without issuing a token that creates a new Examifying Auth UID. When the browser already has an Examifying user, its fresh product ID token is passed to the exchange so the server can preserve that UID. Each portal then enforces its own profile, role, parent/child, and onboarding checks. Central claims do not grant those permissions.

## Central deployment setup still needed

- Set `VITE_BAKAYISE_FIREBASE_*` in the build environment for every surface.
- Add all production and Hosting origins to the central Firebase Authentication authorized domains.
- Create `productIntegrations/bakayise-examifying` in the central project with `enabled: true`, `firebaseProjectId: examifying`, and an Examifying custom-token signer service account.
- Configure the central Functions runtime's cross-project token-signing permission on the Examifying signer.

Until these values and permissions are in place, the central callback exchange may report that the integration is not configured. Local Examifying email/password and Google sign-in remain available.

Verified against the live central project on 2026-12-13: the `productIntegrations/bakayise-examifying` document was not found in the default Firestore database. The central `linkAuthenticatedProductAccount` and `exchangeProductSignIn` callables are deployed, but the central Functions runtime service account has no `roles/iam.serviceAccountTokenCreator` binding on any Examifying service account. Full Bakayise-to-Examifying SSO remains blocked until the product integration document and cross-project signer IAM grant are configured.

## Local build variables

```dotenv
VITE_BAKAYISE_FIREBASE_API_KEY=
VITE_BAKAYISE_FIREBASE_AUTH_DOMAIN=
VITE_BAKAYISE_FIREBASE_PROJECT_ID=bakayise-company
VITE_BAKAYISE_FIREBASE_APP_ID=
VITE_BAKAYISE_FIREBASE_MESSAGING_SENDER_ID=
VITE_BAKAYISE_FIREBASE_STORAGE_BUCKET=
```

These are public web configuration values. Do not place service-account credentials or private signing keys in frontend variables.
