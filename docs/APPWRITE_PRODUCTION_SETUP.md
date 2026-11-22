# Roundup: Appwrite production setup

This is the console checklist for the mobile code currently in this repository.
Do not add API keys to `.env`: the mobile app contains public identifiers only.

## Release blockers outside the schema checklist

This checklist prepares backend resources; it does **not** certify the app for
store release. Roundup offers a private in-app deletion request and separate
account deactivation, but not a verified permanent purge yet. Before release,
implement and verify a real deletion
workflow for the Appwrite account and its posts, media, messages, location,
tokens, and other account-bound rows, with an explicit retention policy for any
data that must legally remain. Provide an in-app request path and an external
web request resource for users who no longer have the app. Google Play says
deactivation alone does not qualify, and Apple requires account deletion to be
initiated in-app:

- https://support.google.com/googleplay/android-developer/answer/13327111
- https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/

The Privacy Policy screen has provisional factual copy and still needs an
owner-approved legal/privacy review covering precise location, user content,
retention, and the real support/deletion process.
Appearance palettes are available in Settings. Language preferences are not
currently supported and should not be presented as an active control.
A local passing test suite does not verify the remote Appwrite
schema or permissions; audit those against this checklist before deployment.

## Function deployment

The current source-matched archive is `functions/send-roundup-push-recommendations.tar.gz`.

Recommendation actions `recommend_content` (home/discover/vids) and `recommend_people`
are backend-only hybrid ranking. Include `recommendations.mjs` and `editorial-topics.json`
alongside index.js/package.json. See [recommendation design](RECOMMENDATIONS.md).

v117 activated on 2026-11-17: `6afc4c5cc2ff80179d44`. Adds followed-author
new-post activity and push alerts with deterministic per-recipient/post IDs,
self/block filtering, delivery-time follow/post validation, and a separate
`postNotifications` preference. FCM includes actor name/avatar metadata; the
companion Android app downloads private avatars and updates the large icon
silently, keeping Android's required small app icon. Six narrow events are
configured, including post creation; timeout is 60 seconds for background fanout.
Also includes the pending message-delivery receipt and foreground GPS accuracy
guards from the local source. All 81 backend tests pass. Physical two-account
notification/appearance verification is still pending; no native build was made.

v116 activated on 2026-11-16: `6afacdaf2c3a087ad148`. Adds deduplicated
comment-like and pinned-comment activity with exact post/comment targets;
prioritizes replies over redundant parent mentions. Self-actions, dislikes,
and blocked-user interactions do not generate these alerts. Brief-post excerpts
use their readable title instead of internal caption markers. Existing table
columns, function settings, and notification create-event delivery are unchanged.
All 71 backend tests and 33 targeted app tests pass, together with TypeScript
and scoped lint. App changes add distinct activity copy/badges and batched,
permission-checked thumbnails for visible notifications (including video posters
and brief-text previews). Device event delivery still needs a two-account check;
no new native build was made for this change.

v115 supports opt-in background proximity uploads, enforcing authenticated
ownership, Show enabled, GPS accuracy <= 50 m, and samples no older than 90 s.
Older samples cannot replace a newer stored fix. The owner presence rate limit
is 360/hour to allow moving fixes (at most every 20 s), stationary heartbeats,
and foreground refreshes. No table/column or secret changes are required.
The companion native app must be rebuilt before this feature works; Fast Refresh
and old APKs cannot register the Android location service.

v114 adds opt-in last-known People results for up to 24 hours, with a location
timestamp for the companion app's stale-location label. Fresh coordinates outside
100 m, Hide, and blocks still exclude a profile. Each fresh location renews the
window. No background GPS service is added: a closed/offline phone cannot prove
the person is still nearby. Nearby alerts still require a fresh location.
Older APKs without `includeLastKnown: true` retain the 10-minute cutoff; install
the companion app update to enable the labelled last-known display.

v114 activated on 2026-11-16: `6afaa012d065a2f69884`. All 65 backend tests,
TypeScript, scoped lint, and 8 nearby app tests pass. No replacement APK built.

v113 normalizes current TablesDB event rows before notification dispatch and
accepts both trusted databases/tablesdb event prefixes. Without this, nested
notification columns were silently skipped before FCM delivery. The companion
app update normalizes Realtime row payloads before recipient filtering, so new
activity updates without restarting the app. Existing APKs need that app update
for the Realtime correction; the server push correction applies immediately.
The companion app also invalidates its notification-page cache on a push receipt
before requesting fresh activity, rather than serving its 45-second old page.

Activated on 2026-11-15: `6af97ba59c343c7be9be`. Automated notification/event
tests pass; physical-device push receipt is pending a new cross-account action.

v112 gives activity notifications stable actor/recipient/action/target IDs, so
repeated follow/unfollow, like/unlike and retagging do not create fresh alerts.
Separate comments/replies remain separate, and existing read states are preserved.
Previously generated duplicate activity is not deleted by this deployment.

System notifications: Android receives high-priority data-only FCM payloads and
the app displays them through Notifee in foreground/background. Chat alerts have
Reply and Mark as read actions; the handler checks the active recipient account,
uses an idempotent reply request, and clears that conversation's displayed alerts
only after the read update succeeds. Other activity alerts retain their exact
navigation targets. iOS alerts use the registered `roundup-chat` category.
Chat alerts use Android MessagingStyle with bounded recent history in one card
per account/conversation, separate Messages/silent Messages channels, timestamps
and private lock-screen visibility. Opening a conversation clears its system
alerts. Logout clears displayed notifications. Actor names are resolved on the
server; comment/post excerpts remain excluded from lock-screen payloads.
Deploy v112 together with the updated app: older Android builds with a no-op
background FCM handler cannot display these data-only alerts. Device notification
permission, valid device token, enabled category and an unmuted conversation are
still required. Android force-stop and iOS notification permissions/system delivery
restrictions cannot be bypassed. Test foreground, background and cold-start alerts,
reply/read actions, offline retry and account-switch isolation on physical devices.
It has automated tests but must be validated before production activation; the
currently deployed Function may still be v107. Deploy the candidate to the existing
`send_roundup_push` Function, make it active, and keep public execution off.
Authenticated users may execute it. The Function needs its existing server-side
environment variables (`APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`,
`APPWRITE_DATABASE_ID`, Firebase Admin JSON, and
Mux secrets). Signed video playback also requires `MUX_SIGNING_KEY_ID` and the
base64 PEM value in `MUX_SIGNING_PRIVATE_KEY`. Add `APPWRITE_MEDIA_BUCKET_ID`
with the same bucket ID used by
the mobile app so unsent chat attachments can be deleted. The Function key
must have database row read/write and storage file read/write/delete access. Never copy
server API keys or Firebase Admin credentials into the Android app. Do not add
`APPWRITE_FUNCTION_API_KEY` as a runtime secret: Appwrite supplies a scoped,
ephemeral key through the trusted `x-appwrite-key` header on every execution.

Post display locations are user-written labels stored in `posts.locationName`.
The picker suggests labels previously used by the signed-in account, using
the existing `author_created` index. Google Places is not required for this
display feature. Now Feed still uses separately obtained foreground location
coordinates when the user grants location access; the display label does not
change proximity filtering. The legacy `GOOGLE_PLACES_API_KEY` Function variable
is optional and is not used by the current mobile location picker.

Create a random 32-byte-or-longer Function secret named
`ROUNDUP_MAINTENANCE_TOKEN` and mark it **Secret**. It protects one-time repair
actions even if Function execute access is accidentally widened. Appwrite
requires a redeploy after changing Function variables; never place this value
in the repository, mobile `.env`, screenshots, or execution body.

Configure only these six Function events, replacing `<DATABASE_ID>` with the
actual database ID:

```text
databases.<DATABASE_ID>.tables.notifications.rows.*.create
databases.<DATABASE_ID>.tables.posts.rows.*.create
databases.<DATABASE_ID>.tables.follows.rows.*.create
databases.<DATABASE_ID>.tables.follows.rows.*.delete
databases.<DATABASE_ID>.tables.nearby_presence.rows.*.create
databases.<DATABASE_ID>.tables.nearby_presence.rows.*.update
```

Remove a broad `databases.*` / `databases.*.tables.*` trigger if one is still
configured. It executes this Function for unrelated row changes, consumes the
free execution allowance, and also wakes it for unrelated rows written by the
Function itself. These
narrow triggers still cover notification delivery, follower audience sync, and
nearby-arrival processing and followed-author post alerts without waking the Function for every table.

`user_settings.postNotifications`: optional boolean, default `true`. Controls
phone alerts for posts from followed accounts; in-app activity remains available.

## Media bucket

Keep **File Security** enabled on the bucket named by
`APPWRITE_MEDIA_BUCKET_ID`. Grant authenticated users bucket-level **create**
access only; do not leave bucket-level read, update, or delete enabled because
Appwrite treats bucket and file permissions as additive, which would bypass
private-post file permissions. Files created by a signed-in client retain that
uploader's file-level rights. The current Function verifies those rights, then assigns file-level
read access to the exact post audience, chat participants, or all signed-in
users for a public avatar. Never grant public `any` write access.

For an existing bucket, deploy the current Function before removing its broad authenticated-read
permission. The mobile app calls `sync_owned_media_access` once per signed-in
account to migrate legacy avatars, post images, and direct-chat attachments.
Confirm that active accounts have completed this migration, then remove the
bucket-level read grant. New uploads are secured inline and do not depend on the
migration.

Account privacy changes also call `sync_owned_post_media_privacy` after post
audiences change. The Function reconciles owned file read grants with legitimate
post and chat references, rejects private media reused by public items, and
requires private Mux assets to have only signed playback IDs. Unknown media or
ownership fails the update rather than claiming the account is private. This
is not an atomic, scalable background migration: a large account can exceed
the Function timeout, and a previously issued signed Mux URL remains usable
until its token expires. Production release still needs staging tests, a
resumable migration for large accounts, and an explicit token-revocation policy.

Chat image and video attachments stay private at file level. Roundup's native
image/video viewers attach a short-lived user JWT plus the project ID only to
URLs that match the configured Appwrite media bucket. Do not replace this with
public bucket reads or permanent file tokens; doing so would let a copied chat
attachment URL bypass the conversation's participant permissions. Never attach
the Appwrite JWT to Mux or any third-party URL.

Allow the image/video file extensions used by the app plus `m4a` for iOS chat
voice messages (Android records `mp4`; both use `audio/mp4`), and set the bucket file-size
limit high enough for the compressed chat attachment limit. Feed videos upload
directly to Mux and must never be copied into Appwrite Storage. The Function API
key needs Storage file read/write/delete scopes so audience updates, post deletion, and Unsend can remove
only verified, unreferenced owner files. Unsend explicitly preserves media from
shared posts.

The current Function adds server-side per-account rate limits for direct messages,
read/typing updates, posts, comments, reactions, follows, reports, blocks,
profile edits, Nearby refresh/presence, push-token changes, and new Mux video
uploads. Limits use atomic increments and deterministic rows, so concurrent
devices cannot bypass them. It also removes the obsolete client-requested
notification endpoint; notification rows now originate only from verified
server mutations.

Push fan-out is isolated per device: one expired FCM token no longer
marks delivery to every other signed-in phone as failed. FCM `UNREGISTERED`
tokens are removed from `push_tokens` automatically, limiting repeated failed
requests and wasted Function/network usage.

It also owns save/unsave operations. The Function validates post visibility,
keeps save history private, removes legacy duplicate rows when unsaving, and
uses a deterministic ID so simultaneous devices cannot create duplicate saves.
Remove client table-level create permission from `saved_posts`; signed-in users
only need row-level read access to their existing rows.

Safety filtering is also two-way. Feed, Vids, search and chats request a
server-derived hidden-user set containing both accounts the current user
blocked and accounts that blocked them. Incoming private block rows remain
unreadable to the mobile client; the Function returns only IDs required to
hide content and interactions.

It stores engagement totals directly on each post and updates
them with Appwrite's atomic increment/decrement endpoints. Feed, Vids, profile
and post detail pages no longer download other users' reaction/view rows just
to calculate counts. It also owns comment deletion so `commentCount` cannot
drift. `shareCount` increments when an accessible post is sent through Roundup
chat or successfully handed to the native system share sheet. Self-views are
rejected, and raw reaction/view rows are readable only by their owner.

It also owns profile create/update, precise nearby-presence
upserts/removal, message read receipts, typing presence, and push-token
registration. It derives every identity from the authenticated execution and
validates profile fields, username uniqueness, avatar source, conversation
membership, message IDs, and coordinates. Remove client table-level write
permissions from `profiles`, `nearby_presence`, `message_reads`,
`typing_status`, and `push_tokens`. Existing profile rows should be migrated to
public read-only row permissions; edits now go through the Function.

The current Function also removes residual client mutation rights from Function-owned
`nearby_presence`, `message_reads`, `typing_status`, `comments`,
`post_reactions`, `post_views`, `saved_posts`, `post_tags`, and `blocks` rows.
Migrate existing rows to the same read-only row permissions before release;
table-level create/update/delete must remain disabled for these tables.

It also makes block/unblock and report submission server-owned.
It derives the actor from the authenticated execution, verifies report targets,
deduplicates open reports, and removes both follow directions plus pending
requests when somebody is blocked. Remove all client table-level write
permissions from `blocks` and `reports`; report status is moderation-owned.

It also makes public follow/unfollow server-owned. It derives
the follower from the authenticated execution, rejects blocked/private targets,
uses deterministic relationship IDs, and never grants update permission on a
follow row. The Function makes follow rows read-only to both participants; follow and
unfollow both go through the rate-limited Function. Remove all client
table-level writes from `follows`; private-account approvals use the same
Function.

Follower/following counts and paginated connection lists also go through the
Function. This lets another signed-in user see accurate profile counts without
making the complete social graph table-readable. The Function removes accounts
blocked in either direction before returning list items. Keep follow rows
readable only by their two participants.

It makes post creation server-owned: it derives the author from
the authenticated execution, derives visibility and row permissions from the
account's privacy setting, validates captions/articles, locations and media
URLs, and creates tags with the same audience. A deterministic request ID
makes composer retries idempotent instead of creating duplicate posts. The
mobile upload queue retains already prepared image/Mux results after a failed
submission, so Retry resumes without uploading the same media again. Mobile
clients must not receive table-level create permission for `posts` or
`post_tags`; authenticated users create them through the Function.

It also removes legacy community-room notification handling, adds secure multi-device push-token registration, paginates nearby-friend checks, and fixes post deletion so it also removes `comments`,
`post_reactions`, `post_views`, `saved_posts`, and `post_tags` rows. It also owns private
follow request approval: clients cannot create an approved private follow row
by themselves. Creating a request and approving it both create recipient-only
notification rows, which trigger the existing FCM push event.
The Function also verifies that a target account is private before accepting a
follow request, preventing clients from using the request endpoint to spam
public accounts.
For newly uploaded videos it also removes an unreferenced Mux asset when its
post is deleted, without deleting an asset still used by another post.
It validates post and follow relationships before creating
a client-requested notification row, preventing authenticated notification
spam against unrelated users.
It validates post-tag relationships before sending mention notifications, so
an authenticated client cannot fabricate a tag notification.
It also reacts to private-account `follows` create/delete events and grants or
removes that follower's read permission on existing follower-only posts.
Direct messages are created through the Function with deterministic conversation
IDs, so two simultaneous first messages cannot create duplicate rooms. The
  mobile client also sends a stable per-attempt request ID, and the Function derives a
deterministic message row ID from it. Text and media retries are therefore
idempotent when the original Function response is lost, while media retries
reuse the completed upload instead of consuming storage bandwidth twice. The
Function validates the recipient and message length, grants message reads to
  both participants with no client write permission. It also
owns “Unsend for everyone”, removes associated read receipts, refreshes the
conversation preview, and cleans up an Appwrite chat attachment when possible.
Privacy checks fail closed: if required settings or block data cannot be read,
the Function rejects direct-message delivery instead of bypassing a user's
preference. Post deletion likewise stops if required relationship cleanup
fails, preventing invisible orphan rows.
Notification pushes are emitted only for notification-row create events, so
marking rows read cannot resend a phone notification. Opening Notifications
uses one authenticated batched Function action instead of one mobile request
per unread row.
Private-account requests use the distinct `follow_request` notification type,
so both cold-start push taps and in-app taps open the Followers approval inbox
instead of an unrelated profile. Android 13+ notification permission and iOS
authorized/provisional/ephemeral states are handled after sign-in; the app no
longer attempts token registration from the logged-out screen.
Nearby discovery is Function-owned: mobile clients receive only sanitized
profile fields and distance, never another account's latitude/longitude. It
filters stale or hidden presence and blocks in both directions, shows visible
users within 100 m, and paginates the full bounding-box query. The Near Me
toggle controls whether other accounts can see the owner; it does not disable
the owner's People or Now Feed queries. The owner sees their own card when
visible. Fresh owner-only presence is maintained across all signed-in screens
while Roundup is in the foreground and location permission is granted; it is
not tied to keeping Home or Nearby open. Follower-arrival alerts still
use the separate 1 km trigger. Now Feed selects the latest posts created
within 20 km using automatically captured posting coordinates, whether or
not the author chose a visible place label. Public post coordinates are
rounded to approximately 100 m before storage. Posts created without location
permission still publish, but cannot appear in Now Feed. Client-side duplicate arrival notifications were removed;
the presence event is the single push source. A server-only pair-state row
tracks outside/inside transitions, so continuous presence does not resend an
alert every cooldown interval. Alerts use a deterministic ID for each recorded
entry so retries/concurrent presence events do not create duplicate rows.
Opt-in background proximity now uses a user-started Android location foreground
service (ongoing visible system notification), started only while the app is
visible. It does not request ACCESS_BACKGROUND_LOCATION, auto-start at boot, or
restart after force-stop. iOS uses the existing Core Location watch with the
location background mode, an Always-authorization request, and visible location
indicator. Hide stops native tracking before its remote settings write; sign-out
and account switching invalidate queued fixes. A remotely hidden account's next
background upload is rejected. Owner-only coordinates are never broadcast to all
clients. Focused People rechecks the filtered Function every 15 s, independently
of its 60 s foreground GPS refresh. Offline/force-stop/OS restrictions and GPS
accuracy prevent a hard real-time 100 m guarantee. Unverified last-known profiles
retain the consented 24-hour bound and timestamp label. Arrival notifications
still require fresh positions for both accounts.

Before distribution, rebuild the native app, review location disclosure/privacy
copy and Play Console foreground-service declarations, then verify on two devices:
Show enabled + app backgrounded/locked, movement out of 100 m and back, Hide,
permission revocation, offline recovery, and logout/account switch. Do not label
these physical-device or iOS checks passed on the basis of unit/native compile
checks alone. iOS compilation/signing must be verified using Xcode on a Mac.
Comment creation is Function-owned. It validates post visibility and blocks,
limits text to 1000 characters, and copies only the parent post's read audience
onto the comment. A notification failure is non-fatal after a message or
comment write, preventing a retry from duplicating already-created content.
Post reactions and unique views are also Function-owned. The authenticated user
ID comes from the Function request, parent-post audience and block state are
verified, and deterministic view IDs prevent duplicate view inflation.
Text/article posts shared through Roundup chat are validated server-side and
now increment `shareCount` without requiring a media URL; media posts still
must reference one of their own stored URLs to prevent forged share inflation.
Private-profile follow requests can also be cancelled through the Function;
the pending row and its stale inbox notification are removed together. Request
and report rows no longer grant client-side mutation permissions.

## New tables required by the current app

Create these in the existing Appwrite database. Use the exact IDs shown below.
Enable row/document security on every table listed here.

### `app_config`

This small read-only table provides controlled feature flags and UI tuning.
It is not arbitrary server-driven UI: the mobile app accepts only known keys
and merges their JSON payload with safe built-in defaults.

- `key` — String (64), required, unique
- `enabled` — Boolean, required
- `payload` — String (2000), optional JSON
- `minVersion` — String (24), optional

Grant table-level read access to signed-in users only. Do not grant client
create, update, or delete permissions. Current row IDs are `feed_composer`,
`vids`, `nearby`, and `media_uploads`.

### `user_settings`

Columns:

- `userId` — String, required
- `privateAccount` — Boolean, required, default `false`
- `showOnlineStatus` — Boolean, required, default `true`
- `allowMessages` — Boolean, required, default `true`
- `showLocation` — Boolean, required, default `false` (location sharing is opt-in)
- `showActivity` — Boolean, required, default `true`
- `pushNotifications` — Boolean, required, default `true`
- `messageNotifications` — Boolean, required, default `true`
- `likeNotifications` — Boolean, required, default `true`
- `commentNotifications` — Boolean, optional, no default
- `mentionNotifications` — Boolean, optional, no default
- `nearbyNotifications` — Boolean, optional, no default
- `followNotifications` — Boolean, required, default `true`
- `soundVibration` — Boolean, required, default `true`

The mobile app uses the Appwrite account ID as the row ID. The authenticated
`update_user_settings` Function action creates and updates the owner's row.
For older rows, an unset comment or mention preference inherits the previous
`likeNotifications` choice. When Likes is first changed, the Function stores
those inherited choices so they do not change unexpectedly. An unset nearby
preference defaults to enabled. These settings control push delivery; they do
not delete existing in-app activity notifications.
Grant each row read access only to `user:<userId>`; remove row-level client
update/delete permissions from legacy rows and remove table-level client create
permission after the Function deployment is active. The Function's server API
key reads this table to honour notification and direct-message preferences.

### `blocks`

Columns:

- `blockerId` — String, required
- `blockedUserId` — String, required

Only the Function creates/deletes rows. Do not grant table-level client write
or public read access; block relationships are private. Function-created rows
  grant read only to `user:<blockerId>` for the blocked accounts screen.

### `reports`

Columns:

- `reporterId` — String, required
- `targetId` — String, required
- `targetType` — String, required (`user`, `post`, `comment`, or `message`)
- `reason` — String, required
- `status` — String, required, default `open`

Only the Function creates or updates reports. Rows are readable by the reporter
and moderation admins, but the reporter receives no update/delete permission.
Existing report rows should have reporter delete permission removed.

The Function also exposes operator-only `moderation_list_reports` and
`moderation_update_report_status` actions for the moderation queue. Execute
them manually/through trusted server tooling with no `x-appwrite-user-id` and
the `x-roundup-maintenance-token` header; never put that token in the mobile
app. Listing accepts optional `status` (`open`, `reviewing`, `resolved`, or
`dismissed`), `limit` (1–50), and `cursor`, and returns a page plus
`nextCursor`. Updating requires a `reportId` and a status of `reviewing`,
`resolved`, or `dismissed`. These actions only change the report status;
they do not delete the reported content or suspend an account. Review each
case before taking a separate moderation action. Add a `status` index to the
`reports` table if Appwrite requires one for the filtered queue query.

### `support_requests`

Columns:

- `userId` — String, required
- `category` — String, required (`contact`, `bug`, `feature`, or `deletion`)
- `subject` — String (100), required
- `message` — String (2000), required
- `status` — String, required, default `open`

Only the Function creates support requests. Do not grant table-level client
create, update, or delete access. Function-created rows grant read only to the
requesting `user:<userId>`; support staff manage status using trusted tooling.
The authenticated `request_account_deletion` action uses a deterministic
owner-bound row ID, so retries cannot create duplicate requests. The
`get_account_deletion_request` action reads only that owner's request. A row
with category `deletion` is **not** proof that data has been purged. The new
authenticated `delete_account` action requires `confirmDeletion: true`, derives
the owner from the session and records `queued`. Only that explicitly confirmed
state activates automatic cleanup. Legacy `open` requests remain untouched until
the owner confirms again. The mobile app signs out after automatic cleanup is
accepted; it must not claim that all data was purged at that moment.

The maintenance-only `account_deletion_inventory` action is a read-only
preflight for this workflow. It requires a console/manual execution (no
`x-appwrite-user-id`), the existing `x-roundup-maintenance-token` header, and
`{"action":"account_deletion_inventory","userId":"<requested-account-id>"}`.
It first verifies that a deterministic deletion request belongs to that user,
then returns only counts of account-linked rows across posts, engagement,
chats, relationships, notifications, location, media-upload trackers, and
support/security tables. It does **not** remove the Appwrite user, storage
files, Mux assets, or any rows. Do not call it from the mobile app or treat a
zero count as proof of full deletion; file and Mux ownership still need audit.

Deletion policy chosen for the restricted worker: retain delivered text
messages in the recipient's conversation, replace the deleted sender's
identity with a non-reversible display identity, and remove that sender's
chat photo/video/voice attachments. A message may itself contain names or
other personal information, so this is pseudonymization rather than a promise
of complete anonymization. The worker must also remove the Appwrite Auth user,
profile, posts and media, precise presence, tokens, relationships and other
account-bound rows, then verify the result before marking the request done.
It must have its own narrowly scoped deployment and tests; do not grant
`users.write` to the main `send_roundup_push` Function. A candidate
private worker is in `functions/delete-roundup-account/`. Its local
tests cover recipient text retention, attachment removal, counter retries,
share-row cleanup, pagination, and rooms whose other participant was already deleted.
The worker now refuses to remove a post whose Mux playback URL has no
owner-matching upload tracker. This fail-closed guard preserves the post for
manual ownership review; it does not identify every orphaned Mux asset. It is
configured as `delete_roundup_account`, with no client execute access, and only
support-request row create/update events. The handler verifies a deterministic
owner-bound queued request, acquires a private lease, processes bounded phases
and requeues continuation after releasing the lease. Processing events and
duplicate events cannot start a parallel purge. Repeated failures stop at
`needs_review`; unknown ownership is never guessed. A stale lease after a hard
runtime kill needs operator inspection before retry. No real account is used for
destructive verification by the coding agent.

Worker environment: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`,
`APPWRITE_DATABASE_ID`, `APPWRITE_MEDIA_BUCKET_ID`, server-only secrets
`ROUNDUP_DELETION_OPERATOR_TOKEN` and `ROUNDUP_DELETION_PSEUDONYM_KEY`, and
`ROUNDUP_MEDIA_FUNCTION_ID=send_roundup_push`. Preserve the pseudonym key across
deployments. Scopes: `users.read`, `users.write`, `tables.read`, `rows.read`,
`rows.write`, `files.read`, `files.write`, `executions.write`. Timeout: 60 seconds.
The main function has the matching operator token and
`ROUNDUP_DELETION_ENABLED=true`, but never `users.write`. Its restricted
`account_deletion_mux` endpoint verifies the processing request and tracker
ownership before using the existing Mux credentials. Chat share preview URLs
for a deleted post are cleared without deleting the recipient's text.
The worker archive is `functions/delete-roundup-account-v1.tar.gz`.

### `account_deletion_receipts`

Appwrite table ID `account_deletion_receipts` exists in the `roundup`
database. Row Security is enabled; table permissions are empty. Its required
columns are `status` (String/Varchar, size 16) and `completedAt` (DateTime).
The worker writes private `working` lease rows and one `complete` row per completed deletion, keyed by a server-
side HMAC pseudonym rather than the deleted account ID. Do not give clients
read or write access or expose the pseudonym key in the mobile app. This
receipt is a retry checkpoint, not a replacement for a post-deletion audit.

### `follow_requests`

Create this table before enabling approval-only follows for private accounts.

- `requesterId` — String, required
- `recipientId` — String, required
- `status` — String, required, default `pending` (`pending`, `approved`, or `declined`)

The Function alone creates, cancels, approves, or declines requests. Rows grant
read access to requester and recipient, but no client update/delete access.
The Function is also the only component that creates the matching `follows`
row after approval, so clients cannot grant themselves private-profile access.

### `media_uploads`

This is an internal Function-only table used to make a Mux retry return the
same upload or playback URL instead of creating duplicate video assets.

It also tracks trimmed-video jobs with a deterministic fingerprint. The current Function
resumes or recovers the same Mux clip after a retry instead of creating another
billable asset. The `status` column must also allow `creating`, `preparing`, and
`deleted`; keep `uploadId` and `uploadUrl` long enough for the `clip_...` and
`mux://clip` sentinel values.

The same deployment exposes the authenticated `discard_mux_upload` cleanup
action. Account switches and cancelled uploads remove their unreferenced Mux
asset and tracking row; trimmed uploads also discard their temporary source
asset. Before deletion, the Function verifies row ownership and scans the
owner's posts, so an asset already referenced by a published post is retained.
For a Direct Upload still in Mux's `waiting` state, the Function calls Mux's
official cancel endpoint before deleting the tracker; completing a device PUT
after that cancellation cannot create a new asset.
The mobile queue stores pending Mux fingerprints and Appwrite Storage URLs
(never an auth token or local media path) in account-scoped AsyncStorage. After
a process crash, the next authenticated refresh asks the Function to discard
those uploads. This covers post media plus photo/video chat attachments.
Published media remains safe because the Function refuses deletion while any
post or message still references it.

The authenticated `discard_storage_upload` action performs the equivalent
reference-safe cleanup for Appwrite files after an ambiguous post/message
create timeout. It verifies ownership and checks both posts and messages before
deleting, so cleanup cannot remove media that the Function already committed.

- `ownerId` — String, required
- `fingerprint` — String, required (SHA-256 from the selected video)
- `status` — String, required (`waiting`, `asset_created`, `ready`, `errored`, or `cancelled`)
- `uploadId` — String, required
- `uploadUrl` — String, required
- `assetId` — String, optional
- `playbackUrl` — String, optional
- `thumbnailUrl` — String, optional
- `playbackPolicy` — String (16), optional (`public` or `signed`)

Keep this table inaccessible to mobile users; only the Function server API key
needs it. Add a unique composite index on `ownerId` + `fingerprint` to prevent
two simultaneous retry requests from creating duplicate tracking rows.

### `post_tags` (Appwrite ID: `6aaf73a5002a552202b2`)

Appwrite Table ID: `6aaf73a5002a552202b2` (the console display name remains
`post_tags`). Mobile and Function requests must use this immutable ID.

Columns:

- `postId` — String, required
- `userId` — String, required

Only the Function creates and deletes these rows. Grant each row the same read
audience as its parent post; do not grant broad table-level read or any client
write access. Add a unique composite index on `postId` + `userId` so the same
person cannot be tagged twice in one post. The Function uses this relation to
validate mention notifications and deletes these rows with their post.

### `push_tokens`

- `userId` — String, required
- `token` — String, required (allow at least 4096 characters)
- `platform` — String, required (`android` or `ios`)

Create a key index on `token` and a key index on `userId`. The latest Function
owns registration and logout cleanup, removes a token from its previous account,
and keeps a separate row for every signed-in device. Keep Function-created rows
inaccessible to mobile clients; FCM registration tokens must never be public.

### `nearby_alert_state`

- `moverId` — String, required
- `recipientId` — String, required
- `inside` — Boolean, required, default `false`
- `lastAlertAt` — String, optional (allow at least 40 characters)

Keep this table completely inaccessible to mobile clients. The Function uses a
deterministic row ID for each mover/recipient pair and is the only writer. No
manual seed rows are required.

### `rate_limits`

Create this table before activating the current Function. Keep it completely inaccessible to
mobile clients; only the Function key may read or write it.

- `userId` — String, required
- `action` — String, required
- `windowStart` — DateTime, required
- `count` — BigInt, required, default `0`, minimum `0`

Rows use a deterministic hash of `userId + action`, so no manual seed rows are
required. Add a key index on `userId` for deletion inventory. The Function resets each counter when its configured window
expires and uses Appwrite atomic increments inside the active window.

## Existing table column contract

Use these exact column keys. “String” means Appwrite `varchar` unless a larger
size is explicitly noted. System fields such as `$id`, `$createdAt`, and
`$updatedAt` are provided by Appwrite and must not be recreated as columns.

### `profiles`

- `name` — String (80), required
- `username` — String (32), required
- `bio` — String (500), required, default empty string
- `previousUsername` — String (32), optional; maintained by the profile Function
- `avatarUrl` — String (2048), required, default empty string
- `isPrivate` — Boolean, required, default `false`

### `follows`

- `followerId` — String, required
- `followingId` — String, required

### `posts`

- `authorId` — String, required
- `caption` — String (allow at least 4000), required, default empty string
- `mediaUrl` — String (2048), required, default empty string
- `mediaUrls` — String (2048) array, optional
- `mediaType` — String, required (`text`, `image`, or `video`)
- `mediaTypes` — String array, optional
- `visibility` — String, required (`public` or `followers`)
- `thumbnailUrl` — String (2048), optional
- `latitude` — Float, optional
- `longitude` — Float, optional
- `locationName` — String (200), optional
- `playbackRate` — Float, optional, default `1`
- `videoMuted` — Boolean, optional, default `false`
- `videoOverlayText` — String (80), optional
- `interactionSettings` — String (255), optional; compact JSON controlling
  comments and per-post metric visibility. Missing values keep every option enabled.
- `likeCount`, `dislikeCount`, `commentCount`, `viewCount`, `shareCount`,
  `saveCount` —
  BigInt, required, default `0`, minimum `0`

- `pinnedCommentId` — String (36), optional, default empty string; the
  first pinned comment retained for backward compatibility.
- `pinnedCommentIds` — String (36) array, optional; up to four top-level
  comments pinned by the post owner, in pin order.

### `comments`

- `postId` — String, required
- `authorId` — String, required
- `text` — String (1000), required
- `parentId` — String (36), optional; points to the comment being replied to
- `likeCount` — BigInt, optional, default `0`, minimum `0`
- `dislikeCount` — BigInt, optional, default `0`, minimum `0`
- `edited` — Boolean, optional, default `false`

- `likedByAuthor` — Boolean, optional, default `false`; maintained by the
  Function when the post author likes or unlikes the comment.

### `comment_reactions`

- `commentId` — String (36), required
- `userId` — String (36), required
- `reaction` — String (8), required (`like` or `dislike`)

Keep this Function-only table free of client permissions. Add a unique
`commentId` + `userId` index and a lookup index on `commentId`.
Post deletion removes each comment's reaction rows before the comment, then
removes notifications whose `resourceId` is that post ID. If this cleanup
fails, the post is left in place so deletion can be retried; the cascade is
not an Appwrite transaction and a periodic orphan audit is still advisable.

### `post_reactions`

- `postId` — String, required
- `userId` — String, required
- `reaction` — String, required (`like` or `dislike`)

### `post_views` and `saved_posts`

Each table needs:

- `postId` — String, required
- `userId` — String, required

### `post_shares`

Function-only table for one share per account per post (chat, copied link, or external share).
Enable row security and grant no direct client permissions. Required columns:

- `postId` - String (36), required
- `userId` - String (36), required

The Function uses a deterministic row ID for each `postId` + `userId` pair.
Add indexes on `postId` and `userId` for post and account deletion cleanup. Deploy
this table before deploying the updated `send-roundup-push` Function. Existing
share counters counted sends, not unique accounts, so historical counts need
a separate backfill if they must be corrected.

### `conversations`

- `participantA` — String, required
- `participantB` — String, required
- `lastMessage` — String (180), required, default empty string
- `lastMessageAt` — DateTime, optional
- `lastSenderId` — String, optional
- `participantAReadAt` — DateTime, optional
- `participantBReadAt` — DateTime, optional
- `participantAFolder` — String (16), optional, default `chats`
- `participantBFolder` — String (16), optional, default `chats`

Also create `participantAMuted` and `participantBMuted` as optional Boolean
columns defaulting to `false`, plus optional DateTime columns
`participantADeletedAt` and `participantBDeletedAt`.

Folders are private to each participant on the shared conversation row. The
Function places a new inbound chat in `requests` when the recipient does not
follow the sender; outgoing chats start in `chats`. Accept/restore and archive
go through authenticated `set_conversation_folder`, which verifies room
membership and updates only the caller's folder column. New messages move an
archived conversation back to Chats. Long-press actions use authenticated
`update_conversation_state`: mute suppresses push only for the caller, and
delete hides earlier messages only for the caller without deleting the peer's
copy. Create these columns before deploying v77. Backfill existing rows to
`chats` for both participant folder columns
before enabling folder-filtered pagination; a missing value is treated as
Chats only by the legacy client fallback, not by Appwrite's equality query.

`lastMessageAt` is intentionally separate from `$updatedAt`: opening a chat
updates a read cursor and therefore `$updatedAt`, but must not move an old room
to the top of the inbox. Existing rows may stay empty until their next message.

### `messages`

- `roomId` — String, required
- `roomType` — String, required (`direct`)
- `senderId` — String, required
- `text` — String (4000), optional
- `mediaUrl` — String (2048), optional

Replies are stored as a `[roundup-reply:<messageId>]` prefix in `text`; do not
add a `replyToId` column. Deploy the updated message Function so it validates
that the referenced message belongs to the same conversation and strips the
marker from inbox previews.

In the `messages` table's Indexes tab, create a `fulltext` index with key
`message_text_search` on the `text` column. In-chat keyword search combines
this index with the existing `roomId` + `$createdAt` history index; do not
grant broader read permissions to make search work. The index must reach
`available` before enabling search in the app.

### `message_reactions`

Create this table with ID `message_reactions` and Row Security enabled. No
table-level permissions for `all users` or `users`; the Function owns all
writes. Columns:

- `roomId` — String (64), required
- `messageId` — String (64), required
- `userId` — String (64), required
- `emoji` — String (16), required

Add an index on `messageId` for loading reactions beside visible messages and
an index on `roomId` for realtime room updates. The Function gives each row
read permission only to the two conversation participants. Reactions are one
per user per message; selecting the same emoji again removes it.

### `notifications`

- `recipientId` — String, required
- `actorId` — String, optional
- `type` — String, required (`like`, `dislike`, `comment`, `mention`,
  `follow`, `follow_request`, `message`, `nearby`, or `trending`)
- `text` — String (500), required
- `resourceId` — String, optional
- `targetType` — String (24), optional (`post`, `vid`, `brief`, or `comments`)
- `commentId` — String (36), optional; set for comment/reply/mention alerts
- `read` — Boolean, required, default `false`

Message rows remain for phone push delivery but are excluded from the in-app
Activity list and its unread badge; direct messages live in Chats. New dislike
actions do not create notifications. `targetType` and `commentId` let both
Activity rows and phone pushes open the related post, Vid, Brief, or comment.

### `message_reads`

- `messageId` — String, required
- `userId` — String, required
- `readAt` — DateTime, required

### `typing_status`

- `roomId` — String, required
- `userId` — String, required
- `updatedAt` — DateTime, required

### `nearby_presence`

- `name` — String (80), required
- `username` — String (32), required
- `avatarUrl` — String (2048), required, default empty string
- `latitude` — Float, required
- `longitude` — Float, required
- `lastSeenAt` — DateTime, optional; written by the Function on each presence refresh

The account ID is the row ID. Freshness uses `lastSeenAt` when present and
falls back to Appwrite’s system `$updatedAt` for older rows. A stationary
user may PATCH unchanged coordinates without advancing `$updatedAt`, so the
Function writes `lastSeenAt` explicitly on each refresh.

## Existing-table permission requirements

- `saved_posts`: each row must be readable only by its owner. It contains a
  private save history. Do not grant client table-level write access; the Function
  creates and removes saves through the Function.
- `notifications`, `push_tokens`, `messages`, `conversations`,
  `message_reads`, and `typing_status`: restrict each row to its owner or
  conversation participants. `message_reads` and `typing_status` are
  client-read-only; their writes go through the Function.
- `conversations`, `messages`, and `follows`: Function-created rows are
  client read-only. Do not grant table-level client write access. Existing
  conversation/follow rows should have participant update/delete permissions
  removed; existing message rows should have sender update/delete permissions
  removed. New messages and Unsend are Function-owned.
- `notifications`: grant the recipient row read/update access so read state can
  be persisted, but no delete permission. Remove recipient delete permission
  from existing rows.
- `notifications` needs indexes on `recipientId`, `type`, `resourceId`, and
  `read` (plus the existing `recipientId` + `$createdAt` inbox index). Opening
  a conversation marks only that room's message notifications read, so
  the notification badge cannot remain stale after the messages are viewed.
- `message_reads`: required String `messageId` and `userId` columns plus a
  required DateTime `readAt` column. The
  Function grants both conversation participants read access and no client
  write access.
- `typing_status`: required String `roomId` and `userId` columns plus a
  required DateTime `updatedAt` column. The
  Function grants both participants read access and no client write access.
- `messages.text` must be a String allowing at least 4000 characters and
  `messages.mediaUrl` an optional String allowing at least 2048 characters.
  Existing message rows should grant read to both participants and no client
  write access.
- `conversations.lastMessage` must be a String allowing at least 180
  characters. Conversation rows are readable by both participants and updated
  only by the Function.
- `conversations.participantAReadAt` and `participantBReadAt` must be optional
  DateTime columns. The Function updates the appropriate cursor when a room is opened,
  so accounts with more than 50 unread messages do not retain a permanent
  unread badge. Existing per-message read rows remain supported for detailed
  read receipts and legacy conversations.
- `posts`: do **not** grant table-level read/update/delete to `users`; Appwrite
  permissions are additive, so a table-level read would bypass every private
  row restriction. Enable row security and put `read("users")` only on public
  post rows. Follower-only rows must contain only their audience reads plus
  owner update/delete.
- `nearby_presence`: a row is readable only by its owner and has no client
  write permission. Nearby discovery and presence refresh go through the
  Function, which can read and update rows with its server key.
- `comments`, `comment_reactions`, `post_reactions`, and `post_views`: enable row security and remove
  all client table-level writes. Function-created rows are client-read-only;
  comment audience permissions follow the parent post, while raw reaction and
  view rows are readable only by their owner. Do not use broad table-level read
  for comment text attached to private posts.
- `comments.text` must be a required String allowing at least 1000 characters.
  Replies, edit state, and counters use optional `parentId`, `edited`,
  `likeCount`, and `dislikeCount` columns as defined above.
- `post_tags`: rows use the same read audience as their parent post and are
  client-read-only. Tag creation and cleanup are Function-owned.
- `posts` must include optional `latitude` (Float), `longitude` (Float), and
  `locationName` (String) columns; `mediaUrls` and `mediaTypes` are optional
  String arrays used by carousel posts. Add optional `playbackRate` (Float,
  default `1`), `videoMuted` (Boolean, default `false`), and
  `videoOverlayText` (String 80, optional) so video-editor choices persist in
  Feed and Vids. Keep `mediaUrl`, `mediaType`,
  `caption`, `thumbnailUrl`, and `visibility` compatible with existing rows.
- `posts` must include BigInt columns `likeCount`, `dislikeCount`,
  `commentCount`, `viewCount`, `shareCount`, and `saveCount`, each with default `0`, minimum
  `0`. Add these columns **before** activating the current Function because it uses
  atomic numeric operations for every new engagement.
- `nearby_presence`: only the owner and the Function server key may access
  precise location rows. Do not expose latitude/longitude to general users.
- `profiles`: public profile fields only. Never store email, push tokens,
  precise location, or account settings here. Add a required Boolean
  `isPrivate` column with default `false`; it is the public routing flag that
  makes the client send a follow request instead of creating a follow row.

## Required indexes

Create single-field indexes for the fields used by mobile queries. Add
composite indexes only if Appwrite requests one in the console:

- `follows`: `followerId`, `followingId`; unique composite `followerId` +
  `followingId` to prevent duplicate relationships from simultaneous devices.
  Keep both single-field indexes because follower/following lists query either
  side independently. Add composites `followerId` + `$createdAt` and
  `followingId` + `$createdAt` (descending time order) for stable paginated
  connection lists.
- `profiles`: full-text indexes on `name` and `username`; unique index on `username`
- `posts`: `authorId`, `mediaType`, `mediaTypes`, `mediaUrl`, `mediaUrls`,
  `visibility`; the Home Following feed queries batches of `authorId` values
  ordered by `$createdAt`, so add `authorId` + `$createdAt` if Appwrite reports
  a missing compound index. Add the composite `latitude` + `longitude` range index used by
  the fixed 20 km Now Feed query. Now Feed also requests `$createdAt` descending
  order and stops scanning after its newest 60 in-radius posts; add the
  ordering/composite index Appwrite requests if that query is rejected. Until
  then the Function falls back to its older complete scan, which is correct
  but slower at scale. The `mediaTypes` key index lets Vids include a mixed carousel
  whose video is not the first item. Add composite `authorId` + `mediaType`
  for profile counts.
- `comments`: `postId`; composite `postId` + `$createdAt` for newest-first comment pagination
- `comment_reactions`: unique composite `commentId` + `userId`; `commentId`
- `post_reactions`: `postId`, `userId`, `reaction`; unique composite `postId`
  + `userId`, plus composite `postId` + `reaction` for counter backfill.
- `post_views`: `postId`, `userId`; unique composite `postId` + `userId`.
- `post_shares`: `postId`, `userId`; deterministic unique row IDs and indexes on both columns.
- `saved_posts`: `postId`, `userId`; non-unique composite `postId` + `userId`
  for legacy cleanup, plus composite `userId` + `$createdAt` for saved-post
  pagination (deterministic IDs prevent new duplicates).
- `notifications`: `recipientId`, `type`, `resourceId`, `read`; composite
  `recipientId` + `$createdAt` for notification-history pagination and
  composite `recipientId` + `read` + `type` for the exact Activity unread badge
  (which excludes message/dislike events); also add
  composite `recipientId` + `type` + `read` for the exact unread Chats badge, and
  composite `recipientId` + `type` + `resourceId` + `read` for clearing the
  message notifications belonging to an opened conversation
- `conversations`: `participantA`, `participantB`; composite `participantA` +
  `participantB` for deterministic direct-room lookup, plus composites
  `participantA` + `lastMessageAt` and `participantB` + `lastMessageAt` for
  stable inbox pagination. Keep the old `$updatedAt` composites during rollout
  so clients can fall back until the new optional columns/indexes are active.
  For folder tabs add composites `participantA` + `participantAFolder` +
  `lastMessageAt` and `participantB` + `participantBFolder` + `lastMessageAt`,
  plus equivalent `$updatedAt` fallbacks if the inbox-order migration is not
  complete. These allow server-side pagination for Requests and Archived.
- `messages`: `roomId`, `senderId`, `mediaUrl`; composite `roomId` + `$createdAt`
  for chat-history pagination, plus the `message_text_search` full-text index on
  `text` for paginated in-chat search. The `mediaUrl` index allows safe orphan
  cleanup when a profile photo is replaced.
- `message_reactions`: `messageId`, `roomId`; both are needed for paged chat
  reaction hydration and realtime updates.
- `message_reads`: `messageId`, `userId`; unique composite `messageId` + `userId`
- `typing_status`: `roomId`, `userId`; unique composite `roomId` + `userId`
- `nearby_presence`: `latitude`, `longitude`; add the composite
  range index Appwrite requests for the latitude/longitude bounding-box query
- `user_settings`: `userId`, `showLocation`; composite `userId` +
  `showLocation` for batched Nearby privacy filtering
- `blocks`: `blockerId`, `blockedUserId`; composite `blockerId` +
  `blockedUserId` for two-way message/follow/post access checks
- `reports`: `targetId`, `status`
- `support_requests`: `userId`, `category`, `status`; add composite `userId` +
  `$createdAt` for a future paginated request-history screen
- `follow_requests`: `requesterId`, `recipientId`, `status`; composite
  `requesterId` + `recipientId` + `status` for deduplication/block cleanup and
  composite `recipientId` + `status` + `$createdAt` for the approval inbox
- `media_uploads`: unique composite `ownerId`, `fingerprint`; `uploadId`,
  `playbackUrl`; composite `ownerId` + `playbackUrl` for safe clip/deletion
  ownership checks
- `post_tags`: unique composite `postId`, `userId`; single-field `userId`
- `push_tokens`: `token`, `userId`
- `posts`: `mediaUrl` (used for safe Mux asset cleanup when a video post is deleted)

The account-deletion inventory also queries each user's rows by owner/actor
field. Ensure standalone key indexes exist for `comments.authorId`,
`comment_reactions.userId`, `notifications.actorId`, `reports.reporterId`,
`blocks.blockedUserId`, `message_reads.userId`, `typing_status.userId`,
`nearby_alert_state.moverId` and `.recipientId`, and `rate_limits.userId`.
Keep standalone indexes on `follow_requests.requesterId` and `.recipientId`,
`media_uploads.ownerId`, and `support_requests.userId`; a composite index
alone may not satisfy a single-field query. Inventory failure must stop any
future purge, not be interpreted as an empty account.

### One-time engagement counter backfill

After adding the six post counter columns and activating the current Function, open the
Function's **Execute** panel. Add the custom request header
`x-roundup-maintenance-token` with the secret `ROUNDUP_MAINTENANCE_TOKEN`
value, then run this body:

```json
{"action":"rebuild_post_counters"}
```

The response processes at most 25 posts and returns `nextCursor`. If it is not
`null`, execute again with:

```json
{"action":"rebuild_post_counters","cursor":"PASTE_NEXT_CURSOR"}
```

Repeat until `nextCursor` is `null`. This action rejects mobile/user
executions and is intended only for the Appwrite Console migration. Remove the
custom header from subsequent ordinary test executions. The secret may remain
configured for future counter repair, but rotate it if it is ever exposed.

## Release gate

Before creating a release build, run `npm run verify`. It checks that every
mobile Function action has a matching `send_roundup_push` handler, then runs
the TypeScript and ESLint gates. This catches a common deployment mismatch
before a device reaches a missing backend action.

### Password recovery deep link

Roundup requests password recovery with `roundup://reset-password`. Keep the
Android package (`com.roundup.app`) and the iOS bundle identifier registered as
Appwrite platforms, and allow this callback URL in the Auth redirect/platform
configuration. Test both a warm app and a fully terminated app before release;
the link must open `ResetPassword` with Appwrite's `userId` and `secret` query
parameters intact.

### iOS identity and push setup

The Xcode target now builds as `Roundup` with bundle identifier
`com.roundup.app`, and the Push Notifications entitlement is present. Before an
iOS device build, add the iOS app with that exact bundle identifier in Firebase,
download its `GoogleService-Info.plist`, and add the file to the Roundup Xcode
target (Copy items if needed + Roundup target membership). Enable Push
Notifications and Background Modes (`Background fetch` and `Remote
notifications`) for the same explicit App ID/target in the Apple
Developer portal, regenerate the provisioning profiles, and upload an APNs
authentication key to Firebase Cloud Messaging. The project intentionally does
not commit `GoogleService-Info.plist` or Apple signing credentials. Also register
`com.roundup.app` as the iOS platform in Appwrite before testing Auth.

Complete the App Store Connect privacy questionnaire for account identifiers,
user content, precise location, diagnostics, and push tokens according to the
actual release behavior. The checked-in privacy manifest declares both the
required-reason APIs and Roundup's current linked, non-tracking collection of
account identity, precise location, user media/content, push-device identifiers,
and in-app interaction data. It does not replace the App Store privacy
questionnaire; keep the questionnaire aligned with the shipped code and this
manifest.

### Private video playback

The current Function creates signed-only playback IDs for every new upload and trim. Feed,
profiles, saved posts, post links, and Vids authorize up to 20 visible posts in
one Function request; the Function verifies post audience and block state before
issuing one-hour video and thumbnail JWTs. The mobile client keeps these tokens
in memory only and refreshes near expiry; private rows and tokenized URLs are not
written to its offline feed cache. Never place a Mux signing private key in the
mobile app.

Existing assets with public playback IDs require a coordinated migration before
production: add a signed playback ID, update `media_uploads.playbackUrl` and all
referencing post URLs, verify signed playback in Roundup, and only then delete
the old public playback ID in Mux. Deleting that ID is irreversible for old
links, so keep it as an explicit final-console migration rather than an automatic
mobile action. Do not enable private-account videos in production until this
legacy migration is complete.

### Android signing

Create a private upload keystore outside this repository and pass these Gradle
properties only through a secure CI secret store or an untracked
`~/.gradle/gradle.properties` file:

- `ROUNDUP_RELEASE_STORE_FILE`
- `ROUNDUP_RELEASE_STORE_PASSWORD`
- `ROUNDUP_RELEASE_KEY_ALIAS`
- `ROUNDUP_RELEASE_KEY_PASSWORD`

Release builds without these properties are deliberately unsigned. Never ship
an APK/AAB signed with the Android debug certificate. Release minification is
enabled; test the signed release variant before uploading it to Play Console.

For a connected physical device during development, use `npm run
android:device`. It uses React Native's `--active-arch-only` mode, avoiding
four-ABI native compilation; do not use that development shortcut for a Play
release.

Before production, test with two real accounts: follow/unfollow, message,
comment, reaction, report, block, logout/login switch, a photo upload, a Mux
video upload, post deletion, and a push notification. Confirm that a second
account cannot read the first account's saved posts, messages, notifications,
settings, or precise location.
