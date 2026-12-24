# Social Watch

A local tool that tracks what people say about your products and what competitors post on social media, sorts the feedback, ranks competitor content by engagement, and tells you what to do next.

## What it does

1. **Social Listening** - collects comments and mentions about your products from your Facebook page and the web, in one dashboard, with email alerts for new ones.
2. **Feedback to Action** - sorts page comments into positive, complaints, leads, and spam, and suggests what to do next.
3. **Competitor Intelligence** - pulls competitors' top Facebook and YouTube videos and posts, ranked by engagement, with links.
4. **Auto and Dynamic** - runs hourly on its own, exports a CSV report, and lets you add any new product or competitor by updating the Knowledge Base or Config.

## Project layout

```
monitor/
  server.py              Local dashboard (http://localhost:8787) - pure Python stdlib
  engine.py              Hourly engine: pulls FB + YouTube data, writes results.json, emails new comments
  competitor_fb.json     Competitor Facebook data (best-effort, refreshed with Claude + Chrome)
  config.example.json    Template config - copy to config.json and fill your own keys
  run.bat                Runs the hourly engine (used by Windows Task Scheduler)
  run-dashboard.bat      Starts the dashboard server
REQUIREMENTS-APIS.md     Full API / permission checklist to run both features
.claude/launch.json      Dev-server launch config
```

Files kept out of git (see `.gitignore`): `config.json` (holds tokens/keys), `knowledgebase/` (confidential), and transient run data (`results.json`, `seen.json`, logs).

## Setup

1. Requires Python 3.11+ and (for GitHub KB sync) `git`.
2. Copy `monitor/config.example.json` to `monitor/config.json`.
3. Start the dashboard: double-click `monitor/run-dashboard.bat` (or `python monitor/server.py`), then open http://localhost:8787
4. In the dashboard, open **Config / KB** and fill in:
   - Meta (Facebook) Page Access Token with `pages_read_user_content` + `pages_read_engagement`
   - YouTube Data API v3 key
   - (optional) Gmail App Password for email alerts
   - Knowledge Base: sync a GitHub repo or upload a zip
5. See `REQUIREMENTS-APIS.md` for exactly which APIs/permissions each feature needs.

## Hourly run (Windows)

The engine runs on a schedule via Windows Task Scheduler (task name `MentionMonitor`) using `monitor/run.bat`. It refreshes Facebook comments, competitor YouTube, and own-page data every hour, and emails new comments if SMTP is configured.

## Notes

- No paid LLM is used. Analysis and the deeper competitor-Facebook pass are done with Claude.
- Competitor Facebook data is best-effort (Meta has no public API for other pages); YouTube uses the official Data API.
