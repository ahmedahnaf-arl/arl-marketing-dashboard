# Leads by Shahriar Shuvo

> Google Maps lead collector — keyword diye business er Name, Phone, WhatsApp, Email, Website.

**Logo:** tomar avatar/logo ti `static/logo.png` name e rakhle dashboard er upore dekha jabe.


Ekta keyword (e.g. `Pet shop in Uttara, Dhaka 1230`) diye search korle eta
Google Maps theke shob business er **Name, Phone, Website** tule ane, ar
proti business er website e gie public **Email** khoje. Result ekta dashboard e
dekha jay ar **CSV** download kora jay. Kono API key ba taka lage na.

## Features

- **Google Maps scrape** — Name, Phone, Website, Address, Category, Rating
- **Email + decision-maker** — business website crawl kore email + CEO/Founder/Owner naam
- **Social links** — Facebook / Instagram / LinkedIn (website theke)
- **WhatsApp** — proti mobile number e click-to-chat link (+ message template `{name}`)
- **Permanent database** — leads `leads.db` te save, auto de-duplicate, crash-resume
- **Batch search** — ek sathe onek keyword (ek line e ekta)
- **Lead tracking (mini-CRM)** — status (New/Contacted/Interested/Closed) + notes
- **Filters** — status / has-email / has-WhatsApp / text search
- **Export** — CSV, Excel (.xlsx), ar "Copy for Google Sheets"
- **Daily scheduler** — nirdishto time e auto-collect (app khola thakte hobe)
- **Anti-block** — slow mode + random delay (Google captcha risk kombায়)

## Kibhabe cholbe (data flow)

```
Keyword  →  Chrome (auto) Google Maps e search  →  feed scroll kore shob listing
         →  proti listing open kore Name/Phone/Website/Address tole
         →  business website e gie email khoje  →  Dashboard + CSV
```

## Setup (ekbar matro)

1. Python install thakte hobe — https://python.org (install er somoy **"Add Python to PATH"** tick dao).
2. `setup.bat` double-click koro. Eta sob library + Chrome (Playwright) install korbe.

## Cholানो

1. `run.bat` double-click koro.
2. Browser e dashboard khulbe: http://127.0.0.1:5000
3. Keyword likho → **Search** → leads ashte thakbe → **Download CSV**.

## Settings

- **Max results** — koto gulo business porjonto anbe (default 60).
- **Find emails** — off korle dut hobe (website visit kore na), kintu email pabe na.
- **Show browser** — on thakle Chrome dekhte pabe kaaj korche; off korle background e chole (faster).

## Mone rakhbe

- **Email Google Maps e thake na** — tai jader website nei ba website e email nei, tader email blank thakbe. Eta normal.
- Google Maps scrape kora Google er Terms strictly mene cholena. Beshi/fast use korle Google **captcha ba temporary block** dite pare. **Dhire, choto batch e** use koro.
- Google maje maje page design change kore. Erokom hole `scraper.py` er upore thaka selector (`a.hfpxzc`, `h1.DUwDvf`, `data-item-id`) update korte hobe — bolo, ami thik kore debo.

## File gulo

| File | Ki kore |
|------|---------|
| `app.py` | Flask web server + dashboard |
| `scraper.py` | Google Maps + email scraping logic |
| `templates/index.html` | Dashboard UI |
| `setup.bat` / `run.bat` | Windows e easy setup ar run |
