# Bakayise Firebase broker for Examifying web

The Examifying browser apps now use the central account page at `https://bakayise.com/account` through product-scoped callable functions. Examifying keeps its own Firebase Auth, Firestore data, roles, payment state, and onboarding. This implementation does not use OIDC and does not change the Examifying Firebase project. Nothing was deployed and no Firebase Console settings were changed.

## Confirmed Examifying projects and origins

`.firebaserc` maps the student, tutor, teacher, parent, and admin Hosting sites to one Firebase project: `examifying`. Their current production custom origins are:

| Surface | Custom origin | Firebase Hosting origin |
| --- | --- | --- |
| Student | `https://examifying.bakayise.com` | `https://examifying.web.app` |
| Tutor | `https://tutors.examifying.bakayise.com` | `https://examifying-tutors.web.app` |
| Teacher | `https://teachers.examifying.bakayise.com` | `https://examifying-teachers.web.app` |
| Parent | `https://parents.examifying.bakayise.com` | `https://examifying-parents.web.app` |
| Admin | `https://admin.examifying.bakayise.com` | `https://examifying-admin.web.app` |

The callback route is `/auth/bakayise/callback` and the Firebase Hosting SPA rewrite serves it on each surface. Register these exact callback origins with the central broker if all listed origins remain enabled. The product request intentionally sends only `product=bakayise-examifying` and random `state`; it never sends a callback URL. The central broker must select and validate the originating callback against its server-controlled product integration. Its current documented registry contract describes one integration per product, so support for this multi-origin allowlist must be confirmed or added centrally before rollout.

## Central Firebase Functions configuration

Set the public web configuration in the Examifying web build environment:

- `VITE_BAKAYISE_FIREBASE_API_KEY`
- `VITE_BAKAYISE_FIREBASE_AUTH_DOMAIN`
- `VITE_BAKAYISE_FIREBASE_PROJECT_ID=bakayise-company`
- `VITE_BAKAYISE_FIREBASE_STORAGE_BUCKET`
- `VITE_BAKAYISE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_BAKAYISE_FIREBASE_APP_ID`

These values initialize a named, separate Firebase app and `getFunctions(centralApp, 'us-central1')`. Examifying's default Firebase app and Auth instance remain product-local. No private key, signer secret, or custom token is included in the web configuration.

The broker returns a setup-required error until the central Firebase project has a server-controlled `productIntegrations/bakayise-examifying` record bound to the verified product Firebase project ID `examifying`, its custom-token signer is configured, and cross-project IAM signing permission is in place. Confirm the central broker's callback-origin and callable CORS allowlists and the exact production origin selection for each web surface as part of that setup. Do not send project IDs, callback URLs, UIDs, or roles from the browser.

## Sign-in and existing-account linking

The new sign-in path stores a cryptographically random state in `sessionStorage`, then navigates to `https://bakayise.com/account?product=bakayise-examifying&state=...`. The callback compares the returned state before exchanging the one-use code, removes the code from the browser URL before the exchange, calls `exchangeProductSignIn`, and passes the returned custom token directly to Examifying's `signInWithCustomToken`. The code and custom token are not written to local storage or app logs/analytics.

The login and signup pages put **I already have an Examifying account** before the new Bakayise account path. Existing users sign in again with their local email/password or Google method. That fresh product sign-in produces the product ID token sent to `startProductLink`; the returned one-use `linkCode` is placed only in the fragment of `https://bakayise.com/account#linkCode=...`. The product never searches or links by email, name, or phone number. The local Firebase UID and all existing profile, parent/child, assignment, billing, and permission data stay attached to that UID.

For a new Examifying profile, the broker token's `bakayiseUid`, `bakayiseDisplayName`, and `bakayiseEmail` claims provide only identity/default values. The selected Examifying portal role, terms acceptance, tutor/student onboarding, managed-student invitation flow, and payment checks remain product controlled. Claims do not grant a role, parent link, paid access, or admin access. Existing Google and email/password sign-in remain available.

If a person already has a legacy Examifying account, they must use the link route before completing a new broker sign-in, or the central UID could create a second local UID. The UI cannot discover ownership through email equality; the person must prove control of the existing account through its current sign-in method. A managed student without an Auth user remains unclaimed until the existing invitation flow creates the account with that student's existing UID.

If one Bakayise identity is linked to a different Examifying UID, the broker must stop with a non-destructive conflict response. No duplicate-account merge is implemented. Before a same-product merge, both accounts need fresh proof and an audited server-side migration. That migration must inventory `users/{uid}` and nested `subjects/{episodeId}` records (`topics/{topicKey}/understandingScores`, `lessons`, `reports`, `generationRuns`, and `exercises/{exerciseId}` with submissions and peer-marking records), `subscriptions/current`, `subscriptionAuthorizations/current`, `payments`, `guideQuizResults`, `notifications`, `notificationTokens`, `notificationLogs`, `private` invite/checkout records, `familyCheckoutDrafts`, and `tutorMarksDocuments`. It must also reconcile `parentId`, `studentId`, and `tutorId` references, payment and discount history, and Storage ownership under `users/{studentId}/subjects/{episodeId}/exercises/{exerciseId}/{submissions,tutor-marking,peer-reviews}`, `users/{tutorId}/tutorMarksDocuments`, and `questionPapers/{uploaderId}/{paper,memo}`. Decisions are still needed for ownership of overlapping records, parent-child links, payment history, and shared papers/submitted work.

## Firestore access

User profile reads remain limited to the owner, the linked parent, admins, and currently assigned tutor/teacher UIDs in the server-maintained `staffProfileReaders` index. The staff picker/roster and assigned-tutor display use authorized callables; historical assignment screens use stored snapshots rather than reading current full profiles. Assignment functions maintain the index. The browser cannot write `staffProfileReaders`.

Before a future Firestore rules rollout, run `functions/scripts/backfill-staff-profile-readers.mjs` against `examifying` first without `--apply`, review the count, then explicitly rerun with `--apply`. Publish the matching composite indexes in `firestore.indexes.json` with the rules. No backfill, rules deployment, function deployment, or hosting deployment was run for this change.

## Verification status

The build and lint checks are reported with the code changes. Broker end-to-end sign-in still depends on the central integration record, custom-token signer/IAM setup, callback-origin support, and central public web config being supplied. A code or setup-required response is expected until that setup exists.
