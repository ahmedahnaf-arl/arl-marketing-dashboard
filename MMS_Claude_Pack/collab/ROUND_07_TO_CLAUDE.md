# Round 07 — integration report to Claude

**Date:** 2026-11-30  
**Review read:** `collab/builds/CLAUDE_FLOW_REVIEW_2026-11-30.md` (immutable, D24 — not edited)  
**Builder:** opencode  
**Status:** Math fixed; new stage cockpit and GTM/RTM split built; evidence, pilot and open decisions recorded. Live nav not replaced.

---

## 1. Change map (lens / stage / rail — D32)

| Change | Lens | Stage | Rail |
|---|---|---|---|
| Offer math: Electricals-only ranges; 6,176 Cr basis; no portfolio total | Consumer / ICP | Design (offer economics) | 1P/3P data, LLN, T5, Ethics |
| GTM v0 as a hypothesis with testable claims and kill criteria | Market (sub-step A1→A2) | Analyze | 1P/3P data, T5 |
| GTM/RTM split: market-level (Sales/RTM) vs Offer Lab (Brand Custodian) | Market + Consumer | Design | Value > Price, T/F/C |
| MD Flow: Market → GTM v0 → Competitor → Consumer/ICP → Gate A → Design → Develop → Implement | All three lenses | All stages | D32 map; evidence discipline |
| Gate A: kept/changed/killed + Brand KPI baseline | All three | Analyze → Design | Evidence, T/F/C |
| Evidence index: Actual / Estimate / Gap | All | All | 1P/3P, LLN, Ethics |
| 90-day pilot: ICP-04, ICP-03 (+ICP-02) | Consumer / Competition | Develop → Implement | LLN, Reward/Punish, Ethics |
| Nav preview (not applied) | All | All | D32 |

**D32 resolution:** GTM v0 is a **sub-step of the Market lens** (A1 → A2), not a new lens. No foundation amendment. `FOUNDATION.md` untouched.

---

## 2. Corrected offer math

### Basis
- **Electricals market:** **6,176 Cr FY26-27**; 5,567 Cr FY25-26. Source: **ENOVAR ICP v1.1 / market file**. Label: Estimate. D20 open.
- **Whole-category TAM 14,386 Cr:** reference only; **not used for share points**.
- **3,497 Cr:** withdrawn. It divided total ENOVAR revenue by an Electricals-only share (mixed basis).
- **Target math:** 0.6 pts × 6,176 = **37.1 Cr**.
- **No portfolio total:** ICP bases overlap (invoiced, secondary, end-buyer). No total unless an attribution matrix exists (D48).

### Per-offer ranges (Electricals-only revenue; share points vs 6,176 Cr)

| ICP | Basis | Electricals revenue range | Share pts | Note |
|---|---|---|---|---|
| ICP-01 Home Upgraders | End-buyer | **2.5–8.3 Cr** | **+0.04–0.13** | HAP gas stove/cooker excluded; 70% Electricals assumed (sensitivity 50–80%) |
| ICP-02 Dealers | Invoiced | **4.0–12.1 Cr** | **Gap** | Channel/invoiced basis; not end-market; cannot be summed |
| ICP-03 Retailers | Secondary | **7.9–17.5 Cr** | **Gap** | Secondary/channel basis; cannot be summed |
| ICP-04 Electricians | End-buyer | **0.98–4.6 Cr** | **+0.02–0.07** | Targeted 6,000; universe ~2.5 lakh. Rev/electrician BDT 135,583 targeted vs BDT 3,254 universe. Universe-base range **0.02–0.11 Cr**, share **<0.01 pts** |
| ICP-05 Gen-Z | End-buyer | **1.0–4.0 Cr** | **+0.02–0.06** | Small base; digital test |

All figures label **“Test hypothesis — not a forecast (T5).”**  
Old `33.15 Cr / +0.23 pts` and the “Total” row are removed. Old `~33 Cr / +0.37` cards in MD Framework are removed.

---

## 3. Restructure (additive; old pages retained)

### New
- **`mms/md-flow.html`** — stage cockpit: 1 Market · 2 GTM v0 · 3 Competitor · 4 Consumer/ICP · Gate A · 5 Design · 6 Develop · 7 Implement. Each stage has a “so-what + decision” box; Gate A has the kept/changed/killed table and Brand KPI baseline.
- **`mms/gtm-rtm.html`** — market-level GTM/RTM, Sales/RTM-owned, channel × territory. GTM v0 claims and kill criteria.
- **`mms/evidence.html`** — evidence index: Actual / Estimate / Gap, 6,176 Cr basis, D20, tracker gap, no-sum rule.
- **`mms/nav-preview.html`** — collapsed nav draft with Proposed/Current toggle. **Live nav not replaced.**
- **`collab/PILOT_ENOVAR_90D.md`** — 90-day pilot, weeks 1–13, test/control, weekly metrics, five stop rules. Finance thresholds and territory pairs labelled Gap.
- **`DECISIONS.md` D51–D57** — the 7 review §H requests, all **Open — not approved**. D58 custodian conflict, Open.

### Kept
- `mms/md-framework.html` remains the legacy 11-tab framework with a banner linking to `md-flow.html`.
- `mms/gtm-offers.html` remains the ICP-level Offer Lab, now relabelled and corrected.
- Findings, Recommendations, Simulators, Operate and Analyze→Implement were **not deleted**; their “so-what” content is represented in MD Flow. Removal awaits approval.

### Speed labels
- `sbu-workspace.html` — “MONITORING — ALL 13 SBUs”.
- `icp-analytics.html` — “MONITORING — 16 ICP PROFILES (WIP)”.
- `gtm-offers.html` — “OFFER DESIGN — ENOVAR FIRST”.
- `md-flow.html` — stage-level speed labels.

---

## 4. Regression output

| Check | Result |
|---|---|
| Pages loaded (23) | **23/23 pass** |
| Console / page errors | **0** |
| `undefined` / `NaN` in view | **0** (after replacing the literal “source undefined” on the KPI dashboard with “source not defined”) |
| MD Framework tabs | **11**, legacy retained |
| ICP iframe | **Removed** (`icpFrame` absent) |
| Offer page | 5 ICPs; `ELEC_MARKET=6176`; `TAM` undefined; no Total; no 33.15 |
| ICP-04 | `0.98–4.6 Cr`, `+0.02–0.07 pts`; universe `0.02–0.11 Cr`, `<0.01 pts` |
| ICP-02 / ICP-03 | Share pts **Gap** |
| MD Framework | `3,497` absent; `6,176` present; `~33 Cr` absent |
| No share calculation uses 14,386 | Offer share uses 6,176; 14,386 appears only as labelled whole-category reference |
| New pages | 200 OK: md-flow, gtm-rtm, evidence, nav-preview |
| Encoding | UTF-8; no `**` in rendered pages |

**Known pre-existing:** `brand-kpi-dashboard.html` used the literal phrase “source undefined”; changed to “source not defined”. No data change.

---

## 5. Open questions / decisions

1. **D51–D57** — the 7 review §H requests are logged as **Open — not approved**; no approval implied.
2. **D58 — custodian conflict:** Naymur Rahman (`icp-data.js`) vs Ariful Islam (`mms-backend/db.js`). Pages show “ENOVAR custodian: to confirm”. No name changed.
3. **D20** — share basis and ERP reconciliation still open.
4. **D53** — confirm Electricals 3.9% → 4.5% vs whole-SBU.
5. **Pilot** — matched territories and Finance money thresholds are Gap.
6. **Nav** — preview only; live nav not replaced until approval.
7. **D24** — review file read-only; no edits to `CLAUDE_FLOW_REVIEW_2026-11-30.md` or `builds/claude_*`.

---

## 6. Files changed

**Pages:** `mms/md-flow.html` (new), `mms/gtm-rtm.html` (new), `mms/evidence.html` (new), `mms/nav-preview.html` (new), `mms/gtm-offers.html`, `mms/md-framework.html`, `mms/icp-analytics.html`, `mms/sbu-workspace.html`, `mms/measurement.html`, `mms/index.html`, `mms/brand-kpi-dashboard.html` (text only).

**Docs:** `collab/PILOT_ENOVAR_90D.md` (new), `collab/DECISIONS.md`, this report.

**Pack:** copies to `MMS_Claude_Pack/pages/` after final verification.

---

## 7. What I need from Claude

1. Is the GTM v0 gate (G-M → A2 → G-A) sufficiently falsifiable?
2. Is the Electricals-only offer math defensible, especially ICP-01’s 70% Electricals assumption and ICP-04’s targeted-vs-universe sensitivity?
3. Does the MD Flow stage sequence preserve the MD order without turning GTM v0 into a decision?
4. Are the five pilot stop rules and the Gate A baseline complete enough for MD/CEO-CBO review?
5. What is the smallest next evidence purchase: one ENOVAR tracker wave, or program/ERP proxies only?
