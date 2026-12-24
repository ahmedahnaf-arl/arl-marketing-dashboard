# BrandPilot AI

Role-ভিত্তিক agentic marketing content platform। একটা brief (বা শুধু keyword) দিলে
AI agent-রা ধারাবাহিকভাবে চলে — প্রত্যেকে আগের agent-এর output নিয়ে কাজ করে — আর
শেষে shippable content বের হয়: social post, SEO blog, paid-ad campaign plan, কিংবা
সরাসরি WordPress-এ publish হওয়া blog।

Next.js 15 + React 19, PostgreSQL-backed, multi-user, **bring-your-own-key** (প্রতিটা
user নিজের Claude / OpenAI / DeepSeek / Ahrefs key বসান)।

## Tracks (dashboard tab)

| Tab | কী করে |
|---|---|
| **Studio** | এক brief-এ যা যা deliverable চান বেছে নিন (blog, social post, caption, creative copy, keyword research) — শুধু দরকারি agent-গুলোই চলে |
| **Social** (`/`) | ORIGIN → SCOUT → SPARK → FORGE / ECHO বা SCRIBE → SENTRY → SEAL |
| **SEO Blog** (`/seo`) | ORIGIN → QUARRY → RECON → SCRIBE → POLISH → SENTRY → HERALD (WordPress draft package) |
| **Autopilot** (`/autopilot`) | keyword থেকে পুরোপুরি automated, scheduled WordPress publishing — [নিচে দেখুন](#autopilot--fully-automated-scheduled-publishing) |
| **Knowledge** (`/knowledge`) | company knowledge folder upload → product + output বেছে brief ছাড়াই লেখা — [নিচে দেখুন](#knowledge-base--write-from-your-company-brain) |
| **Link Health** (`/content-graph`) | WordPress site-এর semantic content graph + internal-link health |
| **Planner** (`/planner`) | Paid-ad campaign blueprint: ARCHITECT → MAPPER → BRIEFER → ROADMAP |
| **History** | সব run, step-by-step output, export |
| **Logs** (`/logs`) | সব activity-র live log + প্রতিটা published blog-এর live link — [নিচে দেখুন](#logs--activity-panel) |
| **Settings** | API key, brand profile + knowledge file, WordPress site, Google, Gmail report, agent model |

### Social track

```
                 ORIGIN  (human)   Initial Brief
                    ↓
                 SCOUT   AGENT     Research + Final Brief    [live web search]
                    ↓
                 SPARK   AGENT     Content Ideas
                    ↓
        ┌───────────┴───────────┐
   long-form                 social
        ↓                       ↓
   SCRIBE AGENT           FORGE  AGENT   on-creative copy
   full article           ECHO   AGENT   post caption
        └───────────┬───────────┘
                    ↓
                 SENTRY  AGENT     QC review + corrections
                    ↓
                 SEAL    AGENT     Approved package
```

**Long-form track** চালু হয় format-এ blog / article / newsletter / landing page /
case study থাকলে — তখন SCRIBE একাই পুরো লেখাটা লেখে, FORGE আর ECHO চলে না।
বাকি সব format-এ (Static, Carousel, Reel, Story) social track চলে, SCRIBE চলে না।
এতে এক run-এ দুটো প্রতিদ্বন্দ্বী deliverable তৈরি হয় না।

## চালু করা

```bash
npm install
npm run dev
```

`.env.example` কপি করে env সেট করুন:

| Env | লাগবে? | কাজ |
|---|---|---|
| `DATABASE_URL` | হ্যাঁ | PostgreSQL connection string (non-localhost host-এ TLS auto; local dev-এ `DATABASE_SSL=disable`) |
| `AUTH_SECRET` | হ্যাঁ | login session cookie sign করে |
| `ENCRYPTION_KEY` | না | stored API key/password AES-256-GCM encryption key (না দিলে `AUTH_SECRET` থেকে derive হয়) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | না | "Sign in with Google" |
| `SCHEDULER_SECRET` | Autopilot schedule-এর জন্য | `POST /api/scheduler/tick` secure করে |
| `WP_DNS_OVER_HTTPS` / `WP_DOH_ENDPOINT` | না | যে network-এ DNS ভুল record দেয় সেখানে WP host resolve করতে |

Schema app নিজেই প্রথম query-তে তৈরি করে (idempotent)। User `/signup` (বা Google
sign-in) দিয়ে, অথবা `scripts/create-user.mjs` দিয়ে বানানো যায়; পুরনো JSON-file
data থাকলে `scripts/migrate-to-postgres.mjs`।

তারপর **Settings** পেজে:

1. **API key** — Anthropic / OpenAI / DeepSeek (+ চাইলে Ahrefs, OpenSEO, Magnific)।
   প্রতিটা user-এর নিজের, DB-তে encrypted থাকে, browser-এ কখনো পাঠানো হয় না।
2. **Brand profile** — structured field (tone, do's, don'ts, product info) অথবা
   **knowledge file** upload ([নিচে দেখুন](#brand-knowledge-files))। এই block-টা
   প্রতিটা agent context হিসেবে পায় এবং তাদের নিজস্ব stylistic instinct-এর উপরে থাকে।
3. **WordPress site** (publish/linking-এর জন্য) আর চাইলে **Google** (GA4 + Search Console)।
4. প্রতিটা agent-এর **provider / model / effort** ঠিক করুন।

## Default model choice — কেন

| Agent | Default | কারণ |
|---|---|---|
| SCOUT — Research Analyst | Claude Opus 4.8 + web search | live competitor research; deep multi-step reasoning |
| SPARK — Content Ideator | Claude Opus 4.8 | research থেকে non-obvious angle বের করতে গভীর reasoning লাগে |
| FORGE — Creative Copywriter | Claude Opus 4.8 | on-canvas copy-তে শব্দ কম, প্রতিটার ওজন বেশি |
| ECHO — Caption Writer | Claude Sonnet 5 | কাঠামো fixed, দ্রুত মডেলেই মান ঠিক থাকে |
| SCRIBE (long-form) | Claude Opus 4.8 | ১৫০০+ শব্দে শুরু থেকে শেষ পর্যন্ত যুক্তি ও সুর ধরে রাখা |
| QUARRY / RECON | Claude Opus 4.8 + web search | keyword ও SERP research-এ live data লাগে |
| STRATEGIST | GPT-5.5 + web search | competitor tactics + brand learnings থেকে strategy brief |
| POLISH / HERALD | Claude Sonnet 5 | structured on-page SEO / publish package |
| SENTRY — Quality Checker | **GPT-5** | আগের ধাপ Claude লিখেছে — আলাদা মডেল দিয়ে চেক করলে self-bias কমে |
| SEAL — Content Approver | Claude Sonnet 5 | নতুন কিছু লেখে না, শুধু packaging + risk flagging |
| Planner (ARCHITECT/MAPPER/BRIEFER) | GPT-5 | ROADMAP DeepSeek |

Autopilot এই default মানে না — তার নিজের cost-based policy আছে (নিচে)।

**Provider auto-failover** — কোনো step-এ 401 / invalid key / credit বা quota শেষ
হলে সেই step পরের যে provider-এর key আছে সেটায় নিজে থেকে আবার চলে
(DeepSeek ↔ OpenAI ↔ Claude)। DeepSeek-এ fall over হলে web search বাদ যায়। কোন
provider আসলে চলেছে সেটা step-এ রেকর্ড থাকে, run page-এ "failover" badge দেখায়।

## Web search

দুই provider-এই কাজ করে, আলাদা কোনো search API key লাগে না:

- **Anthropic** — server-side `web_search` tool (`client.messages.stream`)।
  Server tool iteration limit-এ পৌঁছালে (`pause_turn`) কোড নিজে থেকেই request
  resume করে, সর্বোচ্চ ৫ বার।
- **OpenAI** — hosted `web_search` tool, **Responses API**-এর মাধ্যমে
  (`client.responses.create`)। Chat Completions-এ এই tool নেই, তাই OpenAI path
  পুরোটাই Responses API ব্যবহার করে।
- **DeepSeek** — web search নেই; তাই search লাগে এমন step DeepSeek-এ দেওয়া হয় না।

দুই ক্ষেত্রেই ব্যবহৃত প্রতিটা URL output-এর নিচে clickable source হিসেবে দেখানো হয়
(Anthropic: `web_search_tool_result` block; OpenAI: `url_citation` annotation)।

## Content language

Brief form-এ **Content language** dropdown আছে — তিনটা option:

| Option | Output | উদাহরণ |
|---|---|---|
| English | সব copy ইংরেজিতে | "Book a demo" |
| বাংলা (Bangla script) | আসল বাংলা হরফে | "ডেমো বুক করুন" |
| Banglish (Roman script) | রোমান হরফে বাংলা | "Demo book korun" |

এটা শুধু **customer-facing deliverable**-এ প্রযোজ্য — headline, card copy, script,
caption, hashtag, CTA। Section heading, research note, QC analysis আর internal
commentary সবসময় ইংরেজিতেই থাকে, যাতে team পড়তে পারে আর পরের agent output parse
করতে পারে।

QC agent-এর একটা আলাদা dimension আছে যেটা language mismatch ধরে — বাংলা চাওয়া
হলে Banglish বেরোলে সেটা Blocker হিসেবে flag হয় এবং CORRECTED CONTENT-এ ঠিক করে দেয়।

**docx-এ বাংলা font** — Bengali একটা complex script, তাই docx-এ `cs` (complex
script) font হিসেবে **Nirmala UI** সেট করা আছে; Latin text Calibri-তেই থাকে।
ফলে এক ফাইলে বাংলা আর ইংরেজি দুটোই ঠিকভাবে render হয়।

## Brand knowledge files

Settings-এ প্রতিটা brand-এর জন্য **একাধিক document** upload করা যায় (যেমন প্রতি
product-এর জন্য একটা) — **Markdown, TXT, PDF, Word .docx** (পুরনো `.doc` নয়)।

- Text server-এ extract হয় (`lib/extract-doc.ts` — PDF: `pdf-parse`, DOCX:
  `mammoth`), প্রতি file সর্বোচ্চ ১২০k character। Scanned/image-only PDF থেকে
  text পড়া যায় না।
- Text থাকে আলাদা **`brand_documents`** table-এ — config-এ শুধু metadata। Upload /
  remove সাথে সাথে save হয় (Save bar লাগে না)। API: `GET/POST /api/brand-docs`,
  `DELETE /api/brand-docs/[id]`।
- Document থাকলে সেগুলোই brand context (structured field-এর উপরে); website URL
  auto-detect হয়। পুরনো single `rawMarkdown` fallback হিসেবে এখনো পড়া হয়।
- Run তৈরির সময় brand snapshot-এ document text load হয় (`resolveBrandWithDocs`)।
- **Prompt budget** — সব document মিলিয়ে prompt-এ সর্বোচ্চ ~৬০k character যায়।
  Budget সব document-এ **সমানভাবে ভাগ** হয়; কোনো doc তার ভাগের চেয়ে ছোট হলে
  বাকিটা অন্যরা পায় — তাই একটা বড় doc বাকিগুলোকে বাদ দিতে পারে না।

## Knowledge Base — write from your company brain

`/knowledge` tab-e apnar company-r puro knowledge folder (markdown units, YAML
frontmatter shoho) ekbar **.zip kore upload** korun. Tarpor shudhu ekta **product**
ar **output type** (Blog / Creative copy / Caption) bachle — **kono brief lage na** —
agent oi product-er knowledge theke likhe dey. Optional angle/keyword deya jay.

- **Ingest** — `lib/knowledge.ts` protita `.md`-r frontmatter (`product`, `domain`,
  `confidence`, `confidentiality` …) + body parse kore `knowledge_units` table-e
  rakhe (per-user; re-upload = puro corpus replace)। OpenAI key thakle protita unit
  embed hoy (semantic selection); na thakle keyword/domain heuristic.
- **Source: zip ba GitLab** — zip upload, othoba ekta **GitLab repo** connect kora
  jay (self-hosted-o, jemন `gitlab.ibos.io`; `lib/knowledge-gitlab.ts`)। Host repo
  URL theke neya hoy। Repo-r `archive.zip` ek API request-e download hoy (auth:
  `PRIVATE-TOKEN` header) → ekই parser। Private repo-r jonno personal/project
  access token (config-e encrypted)। Commit **SHA** check kore shudhu poriborton
  holei re-ingest (embedding khoroch bache)। Optional branch + subfolder
  (`/-/tree/branch/subdir` URL-o chole)। **Auto-sync** on thakle scheduler tick
  prati din (SHA-gated) nije pull kore। API `/api/knowledge/gitlab`
  (connect/disconnect) + `/gitlab/sync`।
- **Product-scoped** — frontmatter `product` diye group; tab-e per-product unit count.
- **Publish-safe (guruttopurno)** — corpus prai purota `confidential_internal`, tai
  outward content-er jonno risk/legal/security/HR/finance/pending domain, `restricted`
  unit, ar defect/client/roadmap-jatiyo title baad diye shudhu marketing-upojogi unit
  neya hoy; agent-ke marketing-safe likhte instruct kora hoy (internal fact/client/
  number verbatim quote na)।
- **Token-bounded** — nirbachito unit ~28k char budget-e; product boro hole embeddings
  (ba heuristic) diye shobcheye relevant unit bachai.
- **Generation (agent chains)** — blog → **SCRIBE → POLISH → SENTRY**, creative copy →
  **FORGE → SENTRY**, caption → **ECHO → SENTRY**. POLISH on-page SEO package
  (slug/meta/links/schema) dey; SENTRY (QC) KB-r against fact-check kore, brand tone
  ও language enforce kore, ar internal/confidential leak thakle dhore ঠik kore
  (CORRECTED CONTENT-i final deliverable)। KB block + auto-derived brief `extraContext`-e
  jay. Endpoint `/api/knowledge/*` (upload / summary / units / generate)। Result run
  hishebe History-te thake.
- **SEO inputs** (generate ও plan-item write, dutototei): **search intent**
  (informational/commercial/navigational/transactional — structure + CTA thik kore),
  **target keyword** (natural, ~1–1.5% soft density), **content length**, **web research**
  toggle (writer-er webSearch on → authoritative dofollow external link + citation), ar
  **WordPress site** bachle real page inventory (`site-index`) inject hoy → internal link
  asol URL-e hoy। **E-E-A-T** ekta standing directive (real proof, cited claim, no
  fabricated stat)। **Brand tone** brand profile theke ase (alada input lage na)। Egula
  "production directive" — KB-te thake na (KB = fact), tai `buildDirectivesBlock`-e
  extraContext-e jay।

### Content plan + no-repeat loop

`/knowledge` tab-e ekta **Content plan** section: ekta performance-marketer agent
(`lib/content-planner.ts`) product-er KB pore ekta blog **calendar** banay — product,
koyta blog, cadence (soptahe kobar), start date, optional theme din → date-wise unique
blog-er list. Prottek item-e ekta **Write** button (KB-grounded blog generation chalay,
lekha hole History-te run + status "written")।

**No-repeat loop:** prottek candidate blog check hoy — (a) already-published post
(BrandPilot-published run + content-graph crawl), (b) past generated run (History),
(c) age-r plan item, (d) eki plan-er baki item — er against. OpenAI key thakle
embeddings (cosine ≥ 0.84) diye semantic mil dhora hoy (ghuriye-pechiye lekha-o
dhora pore); na thakle product-aware lexical containment (≥ 0.66) fallback. Duplicate
hole reject kore agent-ke abar generate korte bola hoy (max 3 round) joto khon na
chaowa shonkhok unique blog hoy। Planner protita item-e ekta **search intent**-o dey।
Endpoint `/api/knowledge/plan` (+ `/plan/[id]`, `/plan/item/[id]`)। Item "Write" korar
somoy length / web-research / WordPress-site option apply kora jay।

## Competitors — manual, token-saving research

Brand profile-এ একটা **Competitors** field আছে (এক লাইনে একটা URL)। দিলে research
agent-রা (SCOUT / QUARRY / RECON / STRATEGIST) ঐ নির্দিষ্ট site-গুলোই analyze করে —
নিজে থেকে web ঘেঁটে competitor খুঁজে বের করে না। ফলে খরচ (token) কমে আর research
focused হয়। `buildCompetitorBlock` (`lib/pipeline.ts`) এই list-টা প্রতিটা agent-এর
brand context-এ ঢুকিয়ে দেয় (knowledge-file/structured — যেটাই থাকুক)। ফাঁকা রাখলে
আগের মতোই agent নিজে competitor discover করে।

**Token saving** — competitor দিলে Autopilot-এ RECON আর STRATEGIST-এর web search
বন্ধ হয়ে যায় (broad SERP discovery-র দরকার নেই)। এছাড়া brand block এখন শুধু
**প্রথম step**-এ পুরোটা যায়; পরের step-গুলো একটা compact version পায় (structured
field + knowledge-file-এর ~৮k excerpt), তাই একই ৬০k doc প্রতি agent-এ ৫ বার
পাঠানো হয় না — পুরো chain-এ input token অনেক কমে।

## Autopilot — fully automated, scheduled publishing

`/autopilot` tab-এ শুধু **keyword** দিলে (multiple/long-tail) research → strategy →
লেখা → image → hyperlink → **WordPress publish** পর্যন্ত পুরোটা নিজে করে। Browser
বন্ধ থাকলেও schedule অনুযায়ী চলে।

```
keyword(s) → QUARRY → RECON → STRATEGIST → SCRIBE → POLISH
           → featured image (brand template, না থাকলে Magnific)
           → review window (default 5h) → publish → reverse internal links
           → performance monitoring (+10/+30/+60 দিন) → brand learnings
```

- **QC agent নেই, HERALD নেই** — publish আর reverse-linking code-এ হয়। মানুষের
  জন্য শুধু একটা ঐচ্ছিক review window আছে (নিচে)।
- **মডেল policy** — লেখা (SCRIBE/POLISH) DeepSeek-এ (সস্তা); research
  (QUARRY/RECON/STRATEGIST) web-search লাগে বলে OpenAI-তে, না থাকলে Anthropic। সব
  degrade করে যে provider-এর key আছে সেটায়। Autopilot settings card থেকে প্রতি
  step-এর model override আর default word count (explicit → setting → 1200) ঠিক করা যায়।
- **Keyword research** — Ahrefs আর OpenSEO, যেটার credit আছে সেটা (Ahrefs আগে,
  খালি/শেষ হলে OpenSEO)। দেওয়া keyword **seed** — agent নিজে long-tail সহ research
  করে। OpenSEO আসলে একটা remote **MCP server** (`lib/openseo.ts`)। Settings-এ
  "Test OpenSEO" / "Test Magnific" button key যাচাই করে।
- **STRATEGIST** — competitor-দের winning tactics + brand-এর আগের performance
  learnings মিলিয়ে একটা strategy brief বানায়, SCRIBE সেটা মেনে লেখে।
- **Internal linking** — publish target WordPress থেকে সব post/page-এর live
  inventory টেনে (`lib/site-index.ts`) SCRIBE/POLISH-কে দেওয়া হয়, তাই link হয়
  আসল, existing URL-এ। Anchor descriptive, priority money-page → feature → blog →
  comparison।
- **Reverse linking** — publish-এর পর content graph-এর embedding দিয়ে সবচেয়ে
  relevant ১–২টা পুরনো post বেছে (graph না থাকলে lexical fallback) নতুন post-এর
  দিকে একটা natural contextual link যোগ হয়। WordPress revision থাকে বলে reversible।
- **Featured image** — brand-এর **template** থাকলে (Settings-এ image upload +
  title-এর position, size, color, align, weight, uppercase) blog title সেই template-এ
  **sharp** দিয়ে render হয় (`lib/template-image.ts`) — একটাই featured image, body
  image নেই। Template না থাকলে Magnific (Freepik) দিয়ে featured + body image
  generate → upscale → WordPress media-তে upload (`lib/magnific.ts`)।
- **Category & tag** — schedule/run-এ একটা fixed category, অথবা "Auto" (POLISH-এর
  suggestion থেকে site-এর existing category-র মধ্যে সেরাটা; নতুন category কখনো
  তৈরি হয় না)। Tag আসে POLISH থেকে, না থাকলে তৈরি হয়।

### Review window

Blog + image তৈরি হওয়ার পর run **"pending review"** অবস্থায় থাকে
`config.autopilot.reviewWindowHours` (default ৫ ঘণ্টা; `0` = সাথে সাথে publish)।
Window শেষ হলে scheduler tick নিজেই publish করে (atomic claim — দুবার publish হয়
না)। Run page-এ countdown + **Publish now** / **Cancel**।

### Re-run with feedback

Run page-এ প্রতিটা step-এ **"Re-run from this step"** + ঐচ্ছিক feedback — সেই step
আর তার পরের সব আবার চলে, agent feedback মেনে লেখে। দুটো option: **Re-run &
publish now** অথবা **Re-run & keep in review**। Already-published run দুবার publish হয় না।

### Auto-retry

Run fail করলে (API balance শেষ, provider সমস্যা, publish error) **১ ঘণ্টা পর নিজে
থেকে retry** হয়, সর্বোচ্চ ৩ বার। প্রথম অসম্পূর্ণ step থেকে আবার শুরু হয় (crash-এ
আটকে থাকা step-ও), অথবা শুধু publish আবার চেষ্টা করে। Run page দেখায়
"FAILED — auto-retrying at … (attempt n/3)"।

### Scheduler

Dashboard থেকে schedule বানান — keywords, brand, WordPress site, category,
daily/weekly/interval, time + timezone। প্রতি fire-এ rotation-এর পরের একটা keyword
চলে (খরচ bounded রাখতে)। "Run one now" দিয়ে সাথে সাথেও চালানো যায় (word count সহ)।

Browser বন্ধ থাকলেও চলার জন্য একটা **k8s CronJob** (`Relese-ddd-pipeline.yml`)
প্রতি মিনিটে `POST /api/scheduler/tick` করে (`x-scheduler-secret` header-এ
`SCHEDULER_SECRET`)। প্রতি tick-এ:

1. যাদের send time পেরিয়েছে তাদের daily email report পাঠায়
2. due schedule চালায়
3. review window শেষ হওয়া run publish করে
4. due auto-retry চালায়
5. due performance check চালায়
6. (ঘণ্টায় একবার) পুরনো activity log prune করে

সবকিছু atomically claim হয়, তাই দুটো tick একই কাজ দুবার করে না।

### Learning loop — GA4 + Search Console

1. Settings-এ Google OAuth client id/secret বসিয়ে **Connect Google** করুন
   (`/api/integrations/google`)। Google Cloud-এ redirect URI register করুন:
   `{app-url}/api/integrations/google/callback`।
2. প্রতিটা WordPress site-এ **GA4 property id** আর **Search Console site URL** দিন।
3. Publish-এর পর **ANALYST** (`lib/performance.ts`) প্রতি checkpoint-এ (default
   +১০/+৩০/+৬০ দিন, Autopilot settings-এ বদলানো যায়) post-এর GSC + GA4 data টেনে
   ভালো/খারাপ আর **কেন** diagnose করে, আর `brand_learnings`-এ সেভ করে।
4. পরের run-এ সেই learnings STRATEGIST আর SCRIBE-এর prompt-এ যায়।

Google connect না থাকলে monitoring চুপচাপ skip হয় — blog pipeline যথারীতি চলে।

### Autopilot-এর key (Settings → Credentials)

| Key | কীসের জন্য |
|---|---|
| OpenSEO API (`oseo_…`) | Ahrefs-এর পাশাপাশি keyword/SERP data (credit fallback) |
| Magnific (Freepik) API | template না থাকলে blog image generate + upscale |

## Logs — activity panel

`/logs` tab-এ BrandPilot যা যা করছে আর করেছে তার একটা live log: agent step,
schedule fire, publish, WordPress draft, Link Health sync, performance check আর
email report — সব এক জায়গায় (`lib/activity.ts`, table `activity_log`, ~৯০ দিন রাখা হয়)।

- উপরে summary tile: আজ কয়টা blog publish হয়েছে, ৭ দিনে কয়টা, ২৪ ঘণ্টায় কয়টা
  action আর কয়টা error।
- **Published blogs table** — প্রতিটা publish হওয়া post-এর **live link**, কোন
  website, keyword আর publish time (today / yesterday / 7d / 30d / all filter)।
  এটা run history থেকে আসে, তাই log চালুর আগের post-ও দেখায়।
- **Activity feed** — category (Published / Autopilot / Agents / Schedules /
  WordPress / Link Health / Monitoring / Email …) দিয়ে filter, search, শুধু
  error+warning toggle, আর একটা **Live** mode যা প্রতি ১০ সেকেন্ডে নতুন entry
  টেনে আনে। প্রতিটা entry থেকে run বা live post-এ click করা যায়।

Log লেখা কখনো আসল কাজ ভাঙে না (`logActivity` নিজের error গিলে ফেলে)। API:
`GET /api/activity` (filter + `before` cursor দিয়ে pagination)।

## Daily email report — yesterday's published blogs

প্রতিদিন সকালে (default ৯টা, Asia/Dhaka) আগের দিনে publish হওয়া সব blog-এর একটা
সুন্দর email report যায়: কয়টা blog, কোন কোন website-এ, আর প্রতিটার **live link**
(`lib/email-digest.ts` — HTML + plain-text দুটোই)। কিছু publish না হলেও একটা
"nothing published" report যায়।

Settings → **Daily email report**:

1. **Gmail connect** করুন। নিজের আলাদা Google OAuth client দিতে পারেন, অথবা client
   id ফাঁকা রাখলে উপরের Analytics client-টাই reuse হয়। ঐ client-এ Gmail API enable
   করে redirect URI যোগ করুন: `{app-url}/api/integrations/gmail/callback`।
   `gmail.send` scope-এ পাঠানো হয় (`lib/gmail.ts`, Gmail REST API)।
2. **Recipients** (comma-separated; ফাঁকা রাখলে connected Gmail address), **send
   time** আর **timezone** দিন, আর "Send automatically" চালু করুন।
3. **Send a test now** দিয়ে সাথে সাথে গতকালের report ([Test] mark করা) পাঠিয়ে দেখা যায়।

Scheduler tick প্রতি মিনিটে চেক করে; send time পেরোলে ঐ user-এর সেই দিনের report
পাঠায়। Table `email_digests`-এর (user, date) primary key-ই send lock — এক দিন একবারই
যায় (replica/tick যতই হোক), আর fail করলে ৩ বার পর্যন্ত ৩০ মিনিট পর retry হয়।

## Which API key is on file

Settings-এ stored key কখনো browser-এ আসে না, কিন্তু কোন key বসানো আছে বোঝার জন্য
তার **শেষ ৫টা character** দেখানো হয় (`redactConfig` → `secretHints`; ছোট string
থেকে কিছুই দেখায় না)। Box খালি করলে stored key থাকে; আলাদা **Remove** button দিয়ে
মুছতে হয়।

## Link Health — semantic content graph

`/content-graph` tab-এ WordPress site-এর একটা **content graph** বানানো যায়: প্রতিটা
post/page, তাদের internal link, আর (OpenAI key থাকলে) একটা embedding। "Sync now"
দিলে site crawl করে (`lib/content-graph.ts`) graph DB-তে (`content_graph`) সেভ হয়।

দেখায়: **orphan post** (কোনো internal link আসছে না), **weak money page** (কম
inbound), **broken internal link** (target আর নেই), **over-used anchor**। Embedding =
OpenAI `text-embedding-3-small` (`lib/embeddings.ts`), খুব সস্তা; key না থাকলে graph
link/health তবু কাজ করে, শুধু semantic matching বন্ধ থাকে।

## Data

সব কিছু **PostgreSQL**-এ, user-ভিত্তিক। Secret (API key, WordPress password, CMS token)
encrypted at rest।

| Table | কী থাকে |
|---|---|
| `users` | account (email/password বা Google sign-in) |
| `app_config` | per-user config: key, brand profile (doc metadata), WordPress site, agent model |
| `runs` | প্রতিটা run: brief, brand snapshot, প্রতিটা step-এর output, autopilot log/review/retry/monitoring state |
| `schedules` | Autopilot schedule |
| `brand_documents` | brand knowledge file-এর extracted text |
| `brand_learnings` | ANALYST-এর distilled learning |
| `content_graph`, `content_graph_meta` | Link Health graph |
| `activity_log` | Logs panel-এর activity feed (~৯০ দিন) |
| `email_digests` | daily report send lock + status per (user, date) |
| `knowledge_units`, `knowledge_meta` | uploaded company knowledge base (per-user) |
| `api_keys`, `oauth_clients`, `oauth_codes` | public API key আর MCP OAuth |

প্রতিটা step শেষ হওয়ার সাথে সাথে সেভ হয় — মাঝপথে crash করলেও আগের কাজ হারায় না।

## Export

প্রতিটা run **.docx** হিসেবে download করা যায় (`/api/runs/<id>/export`)। ফাইলটা
তিন ভাগে সাজানো, যাতে "শেষে কোনটা publish করব" খুঁজতে না হয়:

```
[Cover]        campaign, brand, platform, format, language
[Banner]       ✓ READY TO PUBLISH  /  ⚠ NOT READY  + এক লাইনে কারণ

Part 1  Final deliverable    ← এটাই publish করার জিনিস
Part 2  Before you publish   ← sign-off checklist, open risks, QC-র ধরা issue
Part 3  Working papers       ← brief, research, ideas, draft (reference only)
Sources                      ← সব agent-এর ব্যবহৃত URL, deduplicated
```

**Part 1 কোথা থেকে আসে** — অগ্রাধিকার অনুযায়ী: SEAL-এর approved package → সেটা
blocked হলে SENTRY-র corrected draft (স্পষ্টভাবে "NOT approved" লেখা থাকে) →
তাও না থাকলে SCRIBE-এর article → শেষে FORGE/ECHO-র draft। কোনটা থেকে এসেছে
সেটা Part 1-এর ঠিক নিচেই লেখা থাকে।

Autopilot run-এ QC নেই, তাই banner QC verdict নয় — run-এর আসল অবস্থা দেখায়:
running / pending review (auto-publish সময় সহ) / published / cancelled / failed
(retry সময় সহ)।

Social/SEO run থেকে সরাসরি **WordPress** draft বা **headless CMS**-এ push করা যায়।

## Public API আর MCP

- **REST API** — Settings থেকে API key বানিয়ে `/api/v1/generate`, `/api/v1/runs`,
  `/api/v1/runs/[id]`, `/api/v1/brands`।
- **Remote MCP server** — `/mcp` (OAuth 2.1)। Tools: `listBrands`,
  `generateContent`, `listRuns`, `getRun`।

## Architecture

| File | কাজ |
|---|---|
| `lib/agents.ts` | সব agent-এর system prompt, কে কার output পায়, default model config |
| `lib/agent-meta.ts` | display metadata ও track roster (client bundle-এ prompt না ঢোকানোর জন্য আলাদা) |
| `lib/providers.ts` | Anthropic / OpenAI / DeepSeek streaming call, web search, `pause_turn` handling |
| `lib/pipeline.ts` | orchestration — ধাপে ধাপে চালায়, event stream করে, প্রতি ধাপে সেভ করে, provider failover, brand block |
| `lib/autopilot.ts` | Autopilot — pipeline → image → review/publish → reverse-link, re-run, auto-retry |
| `lib/scheduler.ts` | schedule cadence হিসাব + fire |
| `lib/performance.ts` | ANALYST — post-publish monitoring + brand learnings |
| `lib/activity.ts` | Logs panel: activity feed + published-posts query |
| `lib/email-digest.ts`, `lib/gmail.ts` | daily report (build + render) + Gmail send |
| `lib/timezone.ts` | shared IANA-timezone helpers (scheduler + email + logs) |
| `lib/google-oauth.ts`, `lib/google-analytics.ts` | Google connect, GA4 + Search Console data |
| `lib/keyword-research.ts`, `lib/ahrefs.ts`, `lib/openseo.ts` | keyword data (Ahrefs → OpenSEO fallback) |
| `lib/wordpress.ts`, `lib/site-index.ts` | WordPress REST (post, media, category/tag), site inventory |
| `lib/content-graph.ts`, `lib/embeddings.ts` | Link Health graph + semantic matching |
| `lib/template-image.ts`, `lib/magnific.ts` | featured image (template render / AI image) |
| `lib/extract-doc.ts` | brand knowledge file text extraction |
| `lib/deliverable.ts`, `lib/docx.ts` | final deliverable resolve, readiness banner, .docx export |
| `lib/store.ts`, `lib/db.ts` | PostgreSQL persistence + schema |
| `app/api/runs/[id]/run` | SSE endpoint — dashboard live token stream পায় |
| `app/api/scheduler/tick` | CronJob heartbeat — schedule, publish, retry, monitoring |
