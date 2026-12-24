# API & Permission checklist — to fully deliver both features

Goal:
- **Feature 1** — see everywhere people mention/comment about us + read the comment text, treat as feedback, suggest actions.
- **Feature 2** — competitors' Facebook AND YouTube content (all posts/videos) with links + which performs best (engagement), with links.

Legend: ✅ working · ⚠️ partial / best-effort · ❌ blocked (needs your action) · 💰 paid · 🆓 free

---

## A. FACEBOOK / INSTAGRAM (Meta)

### A1. Our OWN page — posts, engagement, and comment TEXT  → Feature 1
Create/manage a **Meta App** (you're doing this) and grant it:
- `pages_show_list` 🆓 — list pages you manage
- `pages_read_engagement` 🆓 — posts + reactions/shares/comment counts  ✅ (already working via smm)
- `pages_read_user_content` 🆓 — **the actual comment text + who mentioned/tagged the page** ❌ (missing now — THIS unlocks Feature 1 comments)
- `pages_manage_metadata` 🆓 — enables real-time webhooks for new comments/mentions (near-instant)
- A **long-lived Page Access Token** per page (PeopleDesk, Managerium)
- **App Review + Business Verification** — required to use `pages_read_user_content` in production. (Works immediately for app admins/testers while the app is in "development" mode — so we can test before review.)
- If Instagram matters: `instagram_basic`, `instagram_manage_comments` 🆓

### A2. COMPETITORS' Facebook pages — their posts + engagement  → Feature 2 (the hard one)
Reading a page you do NOT manage is **not** granted by the permissions above. One of:
- **Meta Page Public Content Access** 🆓 but ❌ hard — separate App Review + Business Verification; Meta rarely approves. Gives public posts/engagement of other pages.
- **Meta Content Library API** 🆓 but ❌ restricted — research/academic access via Meta Content Library.
- **Browser best-effort** ⚠️ — logged-in browser reads what the page shows publicly; unreliable, no exact numbers. (No API; what we can do today.)
> ⚠️ Important: even after you grant ALL permissions on your own app, competitor Facebook data still needs one of the three above. Plan for browser best-effort unless Meta grants PPCA.

---

## B. YOUTUBE

### B1. Competitor + any public channel — all videos, views, likes, comments  → Feature 2 ✅ clean
- **YouTube Data API v3 — API key** 🆓 (10,000 units/day free)
  - Reads ANY public channel's videos + statistics (views/likes/comment counts) + comment threads.
  - Covers competitor YouTube fully, by key alone (no need to own the channel).

### B2. Our OWN channel — private analytics  → Feature 1/2
- **YouTube Data API — OAuth** (`youtube.readonly`) 🆓 — re-authorise (the smm token is expired).

---

## C. MENTIONS ACROSS THE WEB  → Feature 1 ("where people talk about us")
- **Claude Code built-in WebSearch** 🆓 ✅ — active, no key. Finds indexed mentions (G2, directories, blogs, news).
- **Reddit API** 🆓 (optional) — brand mentions on Reddit (client_id + secret).
- **SerpAPI / Serper.dev** 💰 (optional) — deeper Google results / discussion scraping.
- Review sites (G2, Capterra, Trustpilot) — no free API; read public pages via browser.

---

## D. APP STORES (own-app reviews = richest first-party feedback)  → Feature 1
- **Google Play Developer API** (`androidpublisher.googleapis.com`) 🆓 — ❌ currently DISABLED on Google Cloud project `66345309507`. Enable it + the existing service account gives PeopleDesk reviews.
- **App Store Connect API** 🆓 (optional) — Managerium iOS ratings/reviews.

---

## Minimum set to make YOUR two features work

| Need | Get | Effort |
|---|---|---|
| F1 — own FB page comment text | `pages_read_user_content` + page token (your Meta app) | low (dev mode) / App Review for prod |
| F1 — web mentions | WebSearch | ✅ done |
| F1 — Play reviews | enable androidpublisher API | 1 click |
| F2 — competitor YouTube (all content+engagement) | YouTube Data API v3 key | low |
| F2 — competitor Facebook content+engagement | Page Public Content Access (hard) OR browser best-effort | high / unreliable |

### The one honest gap
**Competitor Facebook engagement** is the only item that no amount of your-own-app permissions unlocks — it needs Meta's Page Public Content Access (hard approval) or stays browser best-effort. Everything else on this list is straightforward once you grant the permissions / enable the APIs.

---

## Where to paste keys/tokens
`monitor/config.json → integrations` has slots for: `meta.app_id/app_secret/page_tokens`, `youtube.data_api_key`, `google_play`, `reddit`. (config.json is gitignored so secrets stay local.)
