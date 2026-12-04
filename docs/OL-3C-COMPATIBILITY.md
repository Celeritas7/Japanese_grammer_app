# OL-3C — Japanese Grammar compatibility preparation

This branch prepares the existing inline React application for the Technical
shared-access correction. It is repository-only work and is not approval to
merge, deploy, enroll/activate an account, change provider settings, install
policies, alter content visibility, or change General_apps.

## Verified access in the existing application

The existing Technical project and password sign-in remain. Supabase JS is pinned
to the tested 2.120.0; Babel is pinned to 7.23.9. `js/technical-session.mjs` is the
byte-identical shared language-app SDK guard. A confirmed, non-anonymous user is
verified against Auth before data access. Each logical operation uses one
original-account scope, including the streak read followed by update/insert.
The wrapper uses the user's JWT, disables SDK retries, rejects stale builders,
and fences buffered results after account/token changes. A failed verification
or HTTP denial also clears the visible identity without requiring an Auth event.

All data calls in `index.html` now use this boundary; no bare alternate data
client remains. The private React subtree is hidden immediately at a boundary
and recreated for the verified account. Async reads carry a final owner and UI
generation check before publishing their results. Existing password sign-in has
no signup/enrollment action. Local sign-out holds presentation before awaiting
Auth; a retained session can be deliberately verified again.

| Existing source | Preserved application contract |
| --- | --- |
| `japanese_grammer_points` | Grammar data and JLPT counts; existing group relationship |
| `japanese_grammer_groups` | Groups ordered by week/day/sort order |
| `japanese_grammer_conjunctions` | Conjunction study data |
| `japanese_grammer_quiz_questions` | Existing quiz questions/group relationship |
| `japanese_grammer_user_card_marks` | Current UID filtering; original compound conflict keys and mark columns |
| `japanese_grammer_user_quiz_results` | Current UID filtering and existing quiz-result payload |
| `japanese_grammer_user_streaks` | Existing date/activity rows; same UID across read and mutation |

There is no historical identity remapping or guessed owner attribution. These
client checks do not replace RLS, trust membership, or separate source and
public-content classification review.

## Records, pending results, and local recovery

Card marks, complete quiz inputs, and quiz selections are retained before
network dispatch or navigation in unique recovery documents under
`jp-grammar:technical-recovery:v1:*`. Each document records its original verified
UID. A returning matching account can restore its quiz and export a private JSON
backup; another account cannot open that recovery through the app. Separate tab
documents have separate keys. Existing unrelated storage is not cleared.

An interrupted mutation keeps its original payload, attempt ID, owner, and
uncertain state. Another call for that operation is held, rather than silently
replaying a non-idempotent quiz insert or partially completed streak update.
Quiz attempt IDs remain local bookkeeping: no new server column or server
idempotency guarantee is invented. A new quiz has a different attempt ID and
does not delete the earlier receipt. Readback/reconciliation remains a separate
review task when the database provides no reviewed atomic receipt contract.

Every mutation requests a representation and checks the original UID and target values. Empty, null, or mismatched rows stay unconfirmed. An already-recorded streak activity is accepted only after its verified read matches the UID, date, and activity. The flashcard UI advances and updates its session score only after a confirmed mark. Quiz completion distinguishes saved results from retained, unconfirmed
answers. Original quiz answers are checkpointed before a sign-out can unmount
the private page. Storage failure blocks dispatch and advancement while an owner-bound in-memory copy stays available for recovery/export in the open tab. Existing
source has no CSV import, handwriting canvas, service worker, offline pack store,
or pending synchronization implementation to migrate; none is removed.

## Automated verification and release holds

Run `npm ci --ignore-scripts --no-audit --no-fund` and `npm test`.

The 30 tests cover the shared guard protocol, installed SDK query/bearer behavior,
original-owner scopes, denied access without Auth events, unique recovery
documents, storage-failure blocking, and uncertain-write retention. They also
parse the entire actual inline page with pinned Babel and execute its mark,
streak, quiz-result, and quiz-selection handlers with fictional Auth/HTTP. They
assert the existing owner fields and conflict keys, prohibit cross-account
continuation, and show that an uncertain quiz attempt dispatches only once.
No real hosted data request, account change, or provider operation is used. Full
browser and hosted acceptance remain separate rollout gates.

The PR-only workflow uses Ubuntu 24.04, Node 22, and a dependency lock.
`vercel.json` suppresses Git deployment for `ol3c-technical-compatibility`;
publication commits need the Cloudflare Pages skip marker. These safeguards are
for a repository preparation branch, not permission to merge into deployment.
Private identity, trust-membership policy, per-source/public classification,
production compatibility, and coordinated activation remain separate owner
decisions on hold.
