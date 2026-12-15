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

Bakayise owns the user's sign-in credentials. Examifying still needs its Firebase Authentication service because Examifying's Firestore and Storage rules require a token for the `examifying` project. The broker therefore signs the user into Bakayise Auth and issues a separate, short-lived Examifying custom token for the mapped Examifying UID. Firebase Auth creates or reuses that product Auth record when the token is redeemed. It does not create a second password or Google credential in Examifying.

The Examifying login page redirects to Bakayise. The Examifying project no longer exposes its own email/password or Google login screen. New account creation starts in Bakayise, then the broker opens the product session and the selected portal creates its Examifying profile. Existing UIDs, Firestore profiles, parent/child relationships, tutor/student roles, billing records, and local authorization checks remain in Examifying.

The product session includes a broker-signed `bakayiseUid` claim. Examifying's callable `syncBakayiseIdentityClaims` verifies the central ID token, persists the central UID in the Examifying Auth user's custom claims without changing existing role claims, and stamps the matching UID into an existing product profile. Product Firestore and Storage rules require that claim for linked profiles; unlinked legacy profiles retain a temporary compatibility path until their mapping is completed. New self-created product profiles require a broker claim. Do not remove the compatibility path or disable legacy sign-in providers until the active user migration and managed-student invite migration have been reviewed.

The central function verifies the token against the fixed `examifying` project and requires a verified email. If the product UID already has a link, that mapping remains authoritative even if the central email later changes. If a central Auth identity exists for the verified email, it records the UID mapping. Otherwise it creates a central Auth identity using the existing Examifying UID when available, then links it. No password or provider credential is copied. The broker issues a central session and retains the existing Examifying UID and profile.

Connection failures do not interrupt an unlinked legacy Examifying session or change product roles. Different legacy passwords do not need to be copied between projects: mapped product accounts receive product-scoped custom tokens. The old product password is not moved to Bakayise; users need a Bakayise sign-in method before the old product provider can be retired. Accounts with different verified email addresses, or an existing conflicting UID mapping, cannot be silently merged.

## Shared account handoff from Examifying

Each surface redirects to `https://bakayise.com/account` with product ID `bakayise-examifying`, a random state, its origin, and a sign-in or sign-up intent. Callback state is checked before exchanging the one-use code. If a product session already exists, its refreshed token is sent to the exchange so the original UID is retained. On a role-specific portal, an unlinked central account can start that portal's product setup; the portal role and profile requirements remain local. Each portal continues to enforce its own profile, role, parent/child, and onboarding checks; central claims do not grant those permissions.

## Central deployment setup still needed

- Set `VITE_BAKAYISE_FIREBASE_*` in the build environment for every surface.
- Add all production and Hosting origins to the central Firebase Authentication authorized domains.
- Create `productIntegrations/bakayise-examifying` in the central project with `enabled: true`, `firebaseProjectId: examifying`, and an Examifying custom-token signer service account.
- Configure the central Functions runtime's cross-project token-signing permission on the Examifying signer.

The central Functions deployment must include `connectAuthenticatedProductSession`, `beginProductSignIn`, and `exchangeProductSignIn`. The Examifying Functions deployment must include `syncBakayiseIdentityClaims`. The enabled integration record, custom-token signer, and cross-project token-signing permission must also remain configured for the Examifying project. Deploy both callable sets and the account read rule before deploying the product clients that call them.

Managed student invitations are a legacy exception: they currently create an Examifying Auth account using the invitation email and password so the student keeps the existing parent-linked profile UID. Do not disable that path until it has a migration that preserves the student UID, parent links, and subcollection data.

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
