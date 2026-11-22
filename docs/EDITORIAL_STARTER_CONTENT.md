# Roundup editorial starter collection

Collection: `roundup-editorial-2026-11-21`. Requested by the app owner to populate the live app.

## Identity and content

20 app-owned topic pages, not invented individual people. Profiles say `A Roundup-run editorial page.` in their bio; no demo badge is added. No email addresses, passwords, fake followers, comments or reactions are generated.

The 250-post mix is 125 neutral news/politics explainers, 63 facts/other explainers, 50 original humour posts, and 12 original conversation starters. These are evergreen explainers, not invented breaking-news reports. News/politics captions link to primary sources. The owner rejected the initial typographic cards; the photo revision replaces them with subject-relevant licensed photographs, with author, license and source attribution in captions. File photographs are explicitly illustrative, not evidence of a current event.

The revised manifest contains 170 photo posts and 80 brief/text posts. Each account has 12 or 13 posts. Twenty licensed topic photographs replace the initial monogram avatars. Photograph sources must be imported into our own storage before publishing; do not publish external thumbnail hotlinks. Existing interaction counters must never be reset during replacements.

Like counts are hidden per post. Real interactions are allowed; counters start at zero. Posts are public to authenticated app users. No coordinates are invented and `nowFeed` is disabled for this collection because the pages have no genuine posting location.

## Local preparation and validation

```powershell
node scripts/prepare-editorial-content.cjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/render-editorial-assets.ps1
node --test scripts/editorial-content.test.cjs
```

These commands only prepare the original local artifacts, retained for audit. Do not republish the rejected plain cards. The superseding manifest is `artifacts/editorial-2026-11-21/photo-manifest.json`.

Photo workflow (downloads respect source rate limits and are resumable):

```powershell
node scripts/download-editorial-photo-assets.cjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/optimize-editorial-photo-assets.ps1
node scripts/publish-editorial-photos.cjs
node scripts/publish-editorial-photos.cjs --apply
node scripts/publish-editorial-photos.cjs --verify
```

Without `--apply`, the publisher only reports ready posts. Its nonsecret ledger is `photo-publication.json`. Only already downloaded and optimized photos are eligible. Rerun after downloads finish to publish any remaining items. It uses deterministic file IDs, verifies ownership of existing files and patches only media/caption fields on existing posts.

If regenerating `photo-manifest.json`, also run `node scripts/refine-editorial-photo-selection.cjs` before downloading/publishing. This applies the reviewed replacements for unrelated search results and unavailable originals. Never change a selected source under an already uploaded file ID: use a new revision ID if another replacement is needed after publication. Source URLs in `photo-downloads.json` must match the manifest's photo audit.

## Publishing and safe resumption

Publishing uses the authenticated Appwrite operator connection to the existing Roundup project. No service key is stored in the scripts or manifest. The owner renewed the native Appwrite CLI login through its browser device flow. No new API key or expanded function scope is used.

Stable IDs:

- Accounts/profiles: `rq_ed_<topic>`.
- Posts: `rq_ed_<topic>_<two-digit number>`.
- Revised avatars: `rqedav2_<topic>`.
- Revised photos: `rqp2_<topic>_<two-digit number>`.
- Superseded original assets: `rqedav_<topic>` and `rqed_<topic>_<two-digit number>`; do not delete until all references have been checked.

On resume, list existing IDs first and create only missing items. Never use random IDs or backdate posts to simulate user activity. Upload and confirm files before publishing rows that reference them. Preserve existing user data. Do not disable function events or broaden table/bucket permissions for seeding. New editorial pages have no followers, so their initial posts do not generate follower notification floods.

Profile row permissions are authenticated read only, matching the app's normal server-mediated profile updates. Post and file permissions add update/delete only for their respective page account. No new table or column is required.

## Final verification

Read all collection rows back with cursor pagination and compare IDs, captions, author IDs, interaction settings and permissions against the manifest. Verify exactly 20 profiles and 250 posts, the category ratio and per-account counts, and every referenced file. Only mark the goal complete after these checks pass. Existing posts are outside this collection and must not be modified or removed.

### Completed photo revision — 21 November 2026

Final live read-back at `2026-11-21T11:56:12Z` passed with no discrepancies: 20 editorial profiles, 250 posts (170 photos, 80 briefs), and 190 referenced JPEG files (170 post photos + 20 avatars). Combined revised media size: 10,527,381 bytes. Every post photo points to our Appwrite bucket, source attribution remains in captions, like counts are hidden, and no fake coordinates were supplied. Existing row counters were preserved.

Validation artifacts: `photo-publication.json` (250 completed IDs) and `photo-verification.json` (zero problems). Seven local content/asset tests and targeted editorial-script ESLint passed. No native rebuild is required for these backend content changes.
