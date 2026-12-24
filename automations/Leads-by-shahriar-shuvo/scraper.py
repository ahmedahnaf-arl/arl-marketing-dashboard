"""
Google Maps lead scraper.

Opens a browser (Playwright), searches Google Maps for a keyword, scrolls the
results feed to load every listing, then opens each listing to pull out:
    - Name
    - Phone
    - Website
    - Address
Finally it visits each business website to look for a public contact email.

Google Maps does NOT expose business emails, so email is best-effort: we scrape
it from the business's own website. Businesses without a website, or without an
email shown on their site, will have a blank email field.
"""

import re
import time
import random
import requests
from urllib.parse import quote_plus, urljoin, unquote
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

# --- email helpers ---------------------------------------------------------

# Note: '%' is intentionally excluded so URL-encoded junk like "%20foo@x.com"
# doesn't get captured as an email.
EMAIL_RE = re.compile(r"[a-zA-Z0-9._+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")

# Catches obfuscated emails like "name [at] domain [dot] com" / "name(at)x dot org".
OBFUSCATED_RE = re.compile(
    r"([a-zA-Z0-9._+\-]+)\s*(?:\[at\]|\(at\)|\{at\}|\sat\s)\s*"
    r"([a-zA-Z0-9.\-]+)\s*(?:\[dot\]|\(dot\)|\{dot\}|\sdot\s)\s*([a-zA-Z]{2,})",
    re.IGNORECASE)


def _deobfuscated_emails(text):
    out = []
    for m in OBFUSCATED_RE.finditer(text or ""):
        out.append(f"{m.group(1)}@{m.group(2)}.{m.group(3)}".lower())
    return out

# substrings that almost always mean it is NOT a real contact email
EMAIL_BLOCKLIST = (
    "example.com", "domain.com", "yourdomain", "email.com", "your@", "name@",
    "sentry.io", "sentry-next", "wixpress.com", "@2x", ".png", ".jpg", ".jpeg",
    ".gif", ".webp", ".svg", "user@", "info@example",
)

CONTACT_PATHS = ("", "/contact", "/contact-us", "/contact-us/", "/about", "/about-us")

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    )
}


def _clean_emails(text):
    """Return de-duplicated, plausible emails found in a blob of html/text."""
    # URL-decode first so "%20foo@x.com" (encoded leading space) and "a%40b.com"
    # are handled correctly.
    try:
        text = unquote(text or "")
    except Exception:
        text = text or ""
    found = []
    for raw in EMAIL_RE.findall(text):
        e = raw.strip().strip(".").lower()
        if any(bad in e for bad in EMAIL_BLOCKLIST):
            continue
        if e not in found:
            found.append(e)
    return found


def find_email(website, timeout=8):
    """Best-effort: fetch the site (and a couple of contact pages) for an email."""
    if not website:
        return ""
    base = website.rstrip("/")
    for path in CONTACT_PATHS:
        url = base + path if path else base
        try:
            resp = requests.get(url, headers=BROWSER_HEADERS, timeout=timeout)
        except requests.RequestException:
            continue
        if resp.status_code >= 400:
            continue
        emails = _clean_emails(resp.text)
        # also pull mailto: links, which the regex usually already covers
        try:
            soup = BeautifulSoup(resp.text, "html.parser")
            for a in soup.select('a[href^="mailto:"]'):
                href = a.get("href", "")[7:].split("?")[0]
                emails.extend(_clean_emails(href))
        except Exception:
            pass
        emails = list(dict.fromkeys(emails))  # de-dup, keep order
        if emails:
            return emails[0]
    return ""


# --- decision-maker + deeper contact extraction ----------------------------

# Email local-parts that are generic (we prefer a personal-looking one).
GENERIC_LOCALPARTS = (
    "info", "contact", "hello", "support", "admin", "office", "sales", "hr",
    "career", "careers", "jobs", "noreply", "no-reply", "mail", "help", "team",
    "marketing", "service", "services", "enquiry", "enquiries", "inquiry",
    "general", "hi", "ask", "booking", "order", "orders", "accounts",
)

# Pages worth visiting to find owner/email. "" means the homepage itself.
CRAWL_PATHS = (
    "", "/about", "/about-us", "/team", "/our-team", "/contact", "/contact-us",
    "/leadership", "/management", "/company", "/who-we-are",
)

# Decision-maker titles, longest/most specific first so "Managing Director"
# wins over "Director", etc.
DECISION_TITLES = (
    "Chief Executive Officer", "Managing Director", "Managing Partner",
    "Co-Founder", "Co Founder", "Cofounder", "Founder & CEO", "Founder and CEO",
    "Founder", "Proprietor", "Chairman", "President", "Owner", "CEO", "COO",
    "CTO", "CMO", "Director",
)

NAME_TOKEN = r"(?:Md\.?|Mr\.?|Mrs\.?|Ms\.?|Dr\.?|[A-Z][a-zA-Z]+|[A-Z]\.)"
NAME_RE = re.compile(NAME_TOKEN + r"(?:\s+" + NAME_TOKEN + r"){1,3}")

# Words that mean a "capitalised phrase" is not actually a person's name.
NAME_STOP = {
    "our", "the", "we", "about", "team", "read", "more", "home", "meet",
    "services", "service", "contact", "company", "limited", "ltd", "agency",
    "digital", "marketing", "solutions", "solution", "best", "get", "free",
    "call", "now", "view", "all", "privacy", "policy", "terms", "founder",
    "ceo", "owner", "director", "managing", "chief", "executive", "officer",
    "co", "cofounder", "chairman", "president", "proprietor", "welcome",
    "message", "story", "vision", "mission", "why", "choose", "us", "what",
    # org / noise words that are not personal names
    "institute", "technical", "technology", "technologies", "request", "support",
    "academy", "school", "university", "college", "bank", "ltd", "inc", "bd",
    "bangladesh", "dhaka", "group", "foundation", "association", "society",
    "network", "media", "studio", "lab", "labs", "hub", "center", "centre",
    "world", "global", "online", "web", "it", "software", "systems", "system",
    "limited", "industries", "enterprise", "enterprises", "corporation",
    "consultancy", "consultant", "consultants", "ventures", "partners",
}


def _best_email(emails):
    """Prefer a personal-looking email over generic ones like info@/contact@."""
    if not emails:
        return ""
    for e in emails:
        local = e.split("@", 1)[0]
        if not any(local == g or local.startswith(g + ".") for g in GENERIC_LOCALPARTS):
            return e
    return emails[0]


def _valid_name(cand):
    tokens = cand.split()
    if len(tokens) < 2:
        return False
    if all(len(t.strip(".")) <= 2 for t in tokens):  # just initials
        return False
    for t in tokens:
        if t.strip(".").lower() in NAME_STOP:
            return False
    return True


def _name_in(snippet, prefer):
    """Find a plausible person name in a short text window."""
    matches = [m.group(0).strip() for m in NAME_RE.finditer(snippet)]
    matches = [m for m in matches if _valid_name(m)]
    if not matches:
        return ""
    return matches[0] if prefer == "start" else matches[-1]


def _canon_title(title):
    t = title.lower()
    if "chief executive" in t or t == "ceo":
        return "CEO"
    if "co" in t and "founder" in t:
        return "Co-Founder"
    if "founder" in t:
        return "Founder"
    if "managing director" in t:
        return "Managing Director"
    return title


def find_decision_maker(text):
    """Best-effort: locate a 'Name + Title' pair (e.g. owner/CEO) in page text."""
    text = re.sub(r"\s+", " ", text or "")
    for title in DECISION_TITLES:
        # whole-word match so short titles (CTO/CEO) don't hit inside words
        # like "factory" or "doctor".
        pattern = re.compile(r"\b" + re.escape(title) + r"\b", re.IGNORECASE)
        for m in pattern.finditer(text):
            after = text[m.end(): m.end() + 18]
            before = text[max(0, m.start() - 18): m.start()]
            name = _name_in(after, "start") or _name_in(before, "end")
            if name:
                return name, _canon_title(title)
    return "", ""


def _pick_socials(soup, found):
    """Collect first plausible Facebook / Instagram / LinkedIn profile links."""
    for a in soup.select("a[href]"):
        h = (a.get("href") or "").strip()
        low = h.lower()
        clean = h.split("?")[0]
        if "facebook.com" in low and not found.get("facebook"):
            if not any(x in low for x in ("/sharer", "/share", "plugins",
                                          "intent", "/tr?", "login", "dialog")):
                found["facebook"] = clean
        elif "instagram.com" in low and not found.get("instagram"):
            if "/p/" not in low and "sharer" not in low and "accounts" not in low:
                found["instagram"] = clean
        elif "linkedin.com" in low and not found.get("linkedin"):
            if any(x in low for x in ("/company/", "/in/", "/school/")):
                found["linkedin"] = clean
    return found


def extract_contacts(website, timeout=8, max_pages=6):
    """
    Crawl a business website's homepage + about/team/contact pages to pull:
        - best_email (prefers a personal address over info@)
        - all emails found (incl. de-obfuscated "name [at] x dot com")
        - a decision-maker name + title (best-effort)
        - facebook / instagram / linkedin links
    Everything here is public website data.
    """
    blank = {"email": "", "emails": [], "contact_name": "", "contact_title": "",
             "facebook": "", "instagram": "", "linkedin": ""}
    if not website:
        return blank
    base = website.rstrip("/")
    all_emails, dm_name, dm_title = [], "", ""
    socials = {}

    for path in CRAWL_PATHS[:max_pages]:
        url = base + path if path else base
        try:
            r = requests.get(url, headers=BROWSER_HEADERS, timeout=timeout)
        except requests.RequestException:
            continue
        if r.status_code >= 400:
            continue
        html = r.text
        for e in _clean_emails(html):
            if e not in all_emails:
                all_emails.append(e)
        try:
            soup = BeautifulSoup(html, "html.parser")
            for a in soup.select('a[href^="mailto:"]'):
                href = a.get("href", "")[7:].split("?")[0]
                for e in _clean_emails(href):
                    if e not in all_emails:
                        all_emails.append(e)
            text = soup.get_text(" ", strip=True)
            _pick_socials(soup, socials)
        except Exception:
            text = html
        for e in _deobfuscated_emails(text):
            if e not in all_emails:
                all_emails.append(e)
        if not dm_name:
            dm_name, dm_title = find_decision_maker(text)

    return {
        "email": _best_email(all_emails),
        "emails": all_emails,
        "contact_name": dm_name,
        "contact_title": dm_title,
        "facebook": socials.get("facebook", ""),
        "instagram": socials.get("instagram", ""),
        "linkedin": socials.get("linkedin", ""),
    }


# --- phone / whatsapp ------------------------------------------------------

def normalize_phone(raw, default_cc="880"):
    """
    Turn a Google Maps phone string into (international_digits, wa_me_link).

    Defaults to Bangladesh (+880). Local mobiles like "01727942597" become
    "8801727942597". Returns ("", "") if it doesn't look like a real number.
    The wa.me link is click-to-chat only — it does NOT verify registration.
    """
    if not raw:
        return "", ""
    digits = re.sub(r"[^\d+]", "", raw)
    if digits.startswith("+"):
        digits = digits[1:]
    elif digits.startswith("00"):
        digits = digits[2:]
    # local BD mobile: 01XXXXXXXXX (11 digits) -> drop the 0, add country code
    if digits.startswith("0") and len(digits) == 11:
        digits = default_cc + digits[1:]
    elif len(digits) == 10 and digits.startswith("1"):
        digits = default_cc + digits
    if len(digits) < 11 or len(digits) > 15:
        return "", ""
    return digits, "https://wa.me/" + digits


# --- google maps -----------------------------------------------------------

# Pulled from the open listing panel. data-item-id attributes have been stable
# for a long time; if Google changes them, update these selectors.
JS_EXTRACT_DETAIL = r"""
() => {
  const pick = (sel) => document.querySelector(sel);
  const name = pick('h1.DUwDvf')?.textContent?.trim() || '';
  const website = pick('a[data-item-id="authority"]')?.href || '';
  let phone = '';
  const phoneEl = pick('button[data-item-id^="phone:tel:"]');
  if (phoneEl) phone = phoneEl.getAttribute('data-item-id').replace('phone:tel:', '');
  let address = '';
  const addrEl = pick('button[data-item-id="address"]');
  // aria-label looks like "Address: ..." (or localised, e.g. "ঠিকানা: ...").
  // Strip whatever label precedes the first colon.
  if (addrEl) address = (addrEl.getAttribute('aria-label') || '').replace(/^[^:：]*[:：]\s*/, '').trim();
  let category = '';
  const catEl = pick('button[jsaction*="category"]');
  if (catEl) category = catEl.textContent.trim();
  let rating = '', reviews = '';
  const rNode = pick('span.MW4etd');           // rating number
  if (rNode) rating = (rNode.textContent || '').trim().replace(',', '.');
  const cNode = pick('span.UY7F9');            // "(123)" review count
  if (cNode) {
    const cm = (cNode.textContent || '').match(/([0-9][0-9,]*)/);
    if (cm) reviews = cm[1].replace(/,/g, '');
  }
  if (!rating || !reviews) {                   // fallback: parse the F7nice block
    const rEl = pick('div.F7nice');
    if (rEl) {
      const txt = rEl.textContent || '';
      const rm = txt.match(/([0-9]+[.,][0-9]+)/);
      if (rm) rating = rm[1].replace(',', '.');
      const cm = txt.match(/([0-9][0-9,]*)\s*review/i) || txt.match(/\(([0-9,]+)\)/);
      if (cm && !reviews) reviews = cm[1].replace(/,/g, '');
    }
  }
  let hours = '';
  const hEl = pick('div.t39EBf') || pick('[aria-label*="Hours"]');
  if (hEl) hours = (hEl.getAttribute('aria-label') || '').trim();
  return { name, website, phone, address, category, rating, reviews, hours };
}
"""

END_OF_LIST_TEXT = "You've reached the end of the list"


def _maybe_accept_consent(page):
    """Click Google's cookie/consent dialog if it shows up."""
    for label in ("Accept all", "I agree", "Accept", "Reject all"):
        try:
            btn = page.get_by_role("button", name=label)
            if btn.count() > 0:
                btn.first.click(timeout=3000)
                page.wait_for_timeout(1000)
                return
        except Exception:
            continue


def scrape_google_maps(query, progress=None, max_results=60, headless=False,
                       scrape_emails=True, on_lead=None, slow_mode=False):
    """
    Scrape Google Maps for `query`.

    progress: optional callback(message:str, results:list) for live updates.
    on_lead:  optional callback(lead:dict) fired as each lead is finalised, so
              the caller can persist it immediately (crash-resume friendly).
    slow_mode: add bigger random delays to reduce Google's block risk.
    Returns a list of lead dicts.
    """
    def emit(msg):
        if progress:
            progress(msg, results)

    def handle(detail):
        lead = _finalize(detail, scrape_emails, emit)
        results.append(lead)
        if on_lead:
            try:
                on_lead(lead)
            except Exception:
                pass
        return lead

    def nap(base):
        lo = base * (2.2 if slow_mode else 1.0)
        time.sleep(random.uniform(lo, lo + (1.5 if slow_mode else 0.7)))

    results = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless)
        context = browser.new_context(
            user_agent=BROWSER_HEADERS["User-Agent"],
            locale="en-US",
            viewport={"width": 1280, "height": 900},
        )
        page = context.new_page()
        try:
            emit("Opening Google Maps...")
            page.goto(
                f"https://www.google.com/maps/search/{quote_plus(query)}",
                timeout=60000,
                wait_until="domcontentloaded",
            )
            _maybe_accept_consent(page)

            # Wait for the results feed. If a single place loads directly
            # (no feed), handle that as a one-result search.
            try:
                page.wait_for_selector('div[role="feed"]', timeout=20000)
            except PWTimeout:
                if page.query_selector("h1.DUwDvf"):
                    handle(page.evaluate(JS_EXTRACT_DETAIL))
                    browser.close()
                    return results
                raise RuntimeError(
                    "Google Maps results did not load. Possibly a captcha/block "
                    "or the keyword returned nothing. Try again slowly."
                )

            # Scroll the feed until the end marker shows or the count stops growing.
            feed = 'div[role="feed"]'
            last_count, stable = -1, 0
            while True:
                count = page.locator("a.hfpxzc").count()
                emit(f"Loading list... {count} places found")
                if page.get_by_text(END_OF_LIST_TEXT).count() > 0:
                    break
                if max_results and count >= max_results:
                    break
                if count == last_count:
                    stable += 1
                    if stable >= 5:
                        break
                else:
                    stable = 0
                last_count = count
                page.evaluate(
                    f"document.querySelector('{feed}').scrollBy(0, 2500)"
                )
                page.wait_for_timeout(1400)

            # Collect listing links from the feed.
            cards = page.locator("a.hfpxzc")
            total = cards.count()
            if max_results:
                total = min(total, max_results)
            places = []
            for i in range(total):
                el = cards.nth(i)
                places.append({
                    "name": el.get_attribute("aria-label") or "",
                    "url": el.get_attribute("href") or "",
                })

            emit(f"Found {len(places)} places. Reading each listing...")

            # Open each listing and extract details.
            for idx, place in enumerate(places, start=1):
                if not place["url"]:
                    continue
                try:
                    page.goto(place["url"], timeout=45000,
                              wait_until="domcontentloaded")
                    page.wait_for_selector("h1.DUwDvf", timeout=12000)
                    detail = page.evaluate(JS_EXTRACT_DETAIL)
                except Exception:
                    detail = {"name": place["name"], "website": "", "phone": "",
                              "address": "", "category": ""}
                if not detail.get("name"):
                    detail["name"] = place["name"]
                emit(f"({idx}/{len(places)}) {detail.get('name','')}")
                handle(detail)
                nap(0.6)  # small random pause between listings (anti-block)
        finally:
            browser.close()
    emit(f"Done. {len(results)} leads collected.")
    return results


_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def _bn2en(s):
    return (s or "").translate(_BN_DIGITS)


def _finalize(detail, scrape_emails, emit):
    """Attach email (if enabled) and normalise a single result dict."""
    website = detail.get("website", "") or ""
    contacts = {"email": "", "emails": [], "contact_name": "", "contact_title": "",
                "facebook": "", "instagram": "", "linkedin": ""}
    if scrape_emails and website:
        contacts = extract_contacts(website)
    phone = _bn2en(detail.get("phone", "") or "")
    phone_intl, whatsapp = normalize_phone(phone)
    return {
        "name": detail.get("name", "") or "",
        "phone": phone,
        "phone_intl": phone_intl,
        "whatsapp": whatsapp,
        "website": website,
        "email": contacts["email"],
        "emails": contacts["emails"],
        "contact_name": contacts["contact_name"],
        "contact_title": contacts["contact_title"],
        "facebook": contacts["facebook"],
        "instagram": contacts["instagram"],
        "linkedin": contacts["linkedin"],
        "address": detail.get("address", "") or "",
        "category": detail.get("category", "") or "",
        "rating": _bn2en(detail.get("rating", "") or ""),
        "reviews": _bn2en(detail.get("reviews", "") or ""),
        "hours": (detail.get("hours", "") or "")[:160],
    }


if __name__ == "__main__":
    import sys, json
    q = sys.argv[1] if len(sys.argv) > 1 else "Pet shop in Uttara, Dhaka 1230"
    data = scrape_google_maps(q, progress=lambda m, r: print(m))
    print(json.dumps(data, indent=2, ensure_ascii=False))
