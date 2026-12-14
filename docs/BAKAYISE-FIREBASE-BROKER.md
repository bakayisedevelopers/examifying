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

## Automatic background account connection

Examifying keeps its Firebase Auth project, existing user IDs, Firestore profiles, parent/child relationships, tutor/student roles, billing records, and authorization rules. When a verified product session is restored or created, the app sends a refreshed Examifying ID token to `connectAuthenticatedProductSession`. It never sends the user's password or Google credential to the central project.

The central function verifies the token against the fixed `examifying` project and requires a verified email. If a central Auth identity already exists for that email, it records the UID mapping immediately. Otherwise it stores a pending product UID under a hash of the verified email. When the person later creates or opens the shared account, the central handoff consumes that pending mapping and keeps the original Examifying UID. The pending record is server-only; Firestore client rules deny its access.

Connection failures do not interrupt Examifying access or change product roles. Different legacy passwords do not need to be copied between projects: mapped product accounts receive product-scoped custom tokens. Product passwords remain unchanged for legacy sign-in. Accounts with different verified email addresses, or an existing conflicting UID mapping, cannot be silently merged.

## Shared account handoff from Examifying

Each surface redirects to `https://bakayise.com/account` with product ID `bakayise-examifying`, a random state, its origin, and a sign-in or sign-up intent. Callback state is checked before exchanging the one-use code. If a product session already exists, its refreshed token is sent to the exchange so the original UID is retained. A pending background migration is also attached before the code is issued. Each portal continues to enforce its own profile, role, parent/child, and onboarding checks; central claims do not grant those permissions.

## Central deployment setup still needed

- Set `VITE_BAKAYISE_FIREBASE_*` in the build environment for every surface.
- Add all production and Hosting origins to the central Firebase Authentication authorized domains.
- Create `productIntegrations/bakayise-examifying` in the central project with `enabled: true`, `firebaseProjectId: examifying`, and an Examifying custom-token signer service account.
- Configure the central Functions runtime's cross-project token-signing permission on the Examifying signer.

The central Functions deployment must include `connectAuthenticatedProductSession`, `beginProductSignIn`, and `exchangeProductSignIn`. The enabled integration record, custom-token signer, and cross-project token-signing permission must also remain configured for the Examifying project. Deploy the central function before deploying the product clients that call it.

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
