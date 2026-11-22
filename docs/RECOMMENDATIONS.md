# Backend recommendations — hybrid-topics-v1

## Implemented

Authenticated `recommend_content` powers Home For You, Discover, and general Vids.
Profile-author video browsing and Following remain explicit, unranked author feeds.
`recommend_people` powers the paginated search people suggestions. The backend,
not the phone, owns ranking. Client filtering only applies immediate safety choices.

Pipeline: retrieve candidates → safety/eligibility → interests/social ranking →
creator/topic diversity and exploration → stable paginated IDs → fresh eligibility.
The cursor is viewer/surface-bound, expires after 30 minutes, and is not a permission
grant. Even a modified cursor cannot expose private/blocked posts or location.

Signals read from existing Appwrite rows: likes +3, saves +6, shares +5, passive views
+0.15, dislikes −7, Not Interested −10. History decays with a 14-day scale;
bounded topic/author affinity prevents prolific activity dominating scores. Not
Interested hides only the selected post and downranks similar topics, not every post
by the creator. Undo removes that feedback; unlikes/unsaves disappear from history.
There are no fake engagement events. Comments are not interpreted as personal
approval. Freshness, capped aggregate engagement, unseen boost, social affinity,
and a small exploration variation also contribute. One exploration opportunity
every fifth item and creator/topic diversity reduce homogeneous runs; these are
heuristics, not guarantees of content quality or relevance.

People: sampled two-hop follow graph, follows-you, positive author interactions,
optional geo, then recent-account cold-start fallback. Exclude self, already followed,
and both directions of blocks. Return public identity only, no scores or graph edges.
Nearby is a small optional coarse boost only when the viewer AND target enabled
location visibility and both location records are fresh (10 minutes). No permission
prompt, hidden location use, or returned coordinates. A geo lookup outage disables
only that boost. It does not turn off block/private filtering.

## Categories / content understanding

Multi-label taxonomy: news, public affairs, science, technology, facts, humour,
culture, sports, food, nature, lifestyle, economy, education, community, transport;
hashtags provide additional topic keys. Text uses transparent multilingual keyword
rules, not semantic ML. Reviewed import metadata labels the existing 250 image posts;
labels are bound to exact media URLs and cannot survive media replacement blindly.
`node scripts/build-editorial-topics.cjs` rebuilds that derived JSON and checks the
publication hashes. No personal political leaning or other sensitive traits are
inferred; labels describe published content only.

Unknown textless uploads remain unclassified. Automated image/video recognition,
OCR/transcripts, moderation eligibility models, learned embeddings, ANN retrieval,
trained prediction/calibration, and evaluation-driven weights are NOT implemented.
Do not advertise Instagram-equivalent AI or million-user readiness.

## Bounds / permissions / rollout

Per window: 80 recent public posts + up to 60 social/interest-author candidates;
15 returned per page. People: 60 recent profiles + up to 150 targeted IDs;
20 returned per page. Personal interaction reads are capped at 100 per signal,
history-post hydration at 300 IDs; two-hop retrieval samples 30 followed accounts
and up to 100 edges. This favors predictable costs but does not represent a complete
global recommendation index. Own follow and block eligibility is read completely,
not sampled. Large graphs need a dedicated materialized recommendation service.

Short-lived warm-instance caching only covers passive-view/history metadata, not
blocks/preferences/explicit reactions. Sensitive cached values are account-scoped;
mutations/events clear warm caches. Caches are not Redis and are not durable.
No queries or per-post scores run in scroll handlers.

No new tables/columns, native dependency, mobile API key, or users.read scope needed.
The function reads current account preferences with the platform-injected user JWT
(`/account/prefs`); a missing/invalid session fails closed. Admin table access is
filtered before response; precise coordinates and permissions are removed.
Deploy the source-matched four-file archive, keeping existing runtime/environment.
Old backends returning an unsupported action use the explicit legacy client ranking
fallback; real backend/safety errors are not silently replaced by unfiltered results.

Verification: `node --test functions/send-roundup-push/recommendations.test.mjs`,
Jest recommendation/preferences/search tests, TypeScript, ESLint, contract validator,
and `node scripts/check-recommendation-queries.cjs` (read-only live schema checks).

## Research

- Meta multi-stage retrieval/ranking, cached representations, interaction sources:
  https://engineering.fb.com/2023/08/09/ml-applications/scaling-instagram-explore-recommendations-system/
- Positive/negative feedback, graph-based cold start, diversity:
  https://engineering.fb.com/2020/12/10/web/how-instagram-suggests-new-content/
- Appwrite function-injected user JWT:
  https://appwrite.io/docs/products/functions/develop

These inform the design, not copied proprietary algorithms or matching ML capability.

## Deployment verification — 2026-11-22

Active deployment: `6b02ab474744adc945a4` (ready). Source-matched archive:
`functions/send-roundup-push-recommendations.tar.gz`. Live schema queries: 11 passed.
Local verification: 70 Jest tests + 14 backend tests passed; TypeScript, full quiet
ESLint, navigation/schema guides and archive contract passed. A console execution
without a user session returned HTTP 401 cleanly, with no runtime import errors.
Authenticated phone end-to-end ranking/latency is still unverified; no device
screenshots, native build, synthetic engagement, or destructive data changes made.
