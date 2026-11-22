# Ready-made image post revision

The owner supplied Instagram examples and explicitly requested downloaded finished image posts, not AI-generated images, standalone stock photographs or long captions. This supersedes the previous photo/brief format. Only starter posts with `rq_ed_` IDs are in scope.

## Initial four-post batch (superseded by full replacement)

Four existing image posts were downloaded unchanged and visually inspected: a PIB Constitution information graphic, a PHI Learning Venus fact graphic, a George Orwell portrait/quote graphic, and the Mozart/Cinderella/mozzarella meme matching the supplied example.

- Download/source ledger: `artifacts/editorial-ready-posts-2026-11-21/manifest.json`.
- Publisher: `scripts/publish-editorial-ready-posts.cjs` (`--apply` or read-only `--verify`).
- Live post IDs: `rq_ed_civicnotes_01`, `rq_ed_orbitnotes_02`, `rq_ed_clearthinking_01`, `rq_ed_scrollbreak_01`.
- New deterministic file IDs: `rqrd1_<topic>_<index>`.
- Captions are empty. Existing post identity, timestamps, counters, ownership, visibility and interaction settings are preserved.
- Original watermarks, publisher marks and text remain intact. Local before-snapshots allow recovery; old storage objects are not deleted.

Quote provenance: Orwell Foundation, “In Front of Your Nose.” The selected quote is verified there, rather than repeating the unverified attribution in the supplied screenshot. Venus's hottest-planet claim was cross-checked with NASA. The PIB graphic contains historical information, not a claim of a new event.

These are third-party graphics, not original Roundup artwork. Their availability online is not proof of a blanket reuse license; the manifest records source and rights status without inventing permission or claiming ownership. Do not remove credits or represent them as newly created reporting.

## Complete collection replacement — 2026-11-21

All **250 existing editorial starter posts** have now been replaced with downloaded, finished image posts: 125 news/public-affairs graphics, 63 facts/other graphics, 50 memes/jokes, and 12 quote/mixed graphics. Captions are empty. No real-user posts were changed. The editorial profiles retain their Roundup-run page disclosures; no fake engagement was added.

- Reviewed collection: `artifacts/editorial-ready-posts-2026-11-21/collection-manifest.json` (source URLs, original creator credits, local hashes and file metadata).
- Publication: `scripts/publish-editorial-ready-collection.cjs --apply`; deterministic hash-based files, resumable ledger and per-row before-snapshots.
- Live verification: `collection-verification.json`: 250 posts, 250 image posts, 250 blank captions, 250 files, **zero problems**. Like counts remain hidden.
- Download check: 250 successful downloads, zero failed URLs, zero identical image-byte duplicates. Broken links, known inaccurate facts, low-quality ads and visually repeated source images found during review were replaced.
- Original publisher marks and dates remain intact. Historical news is not newly reported current news. Online availability does not establish redistribution rights; rights clearance remains necessary before public commercial distribution.
- The previous photo/brief manifest and four-post verification are historical only. Do not rerun old publishers, which would restore rejected content/captions.
