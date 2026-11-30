# Decisions Log

| # | Decision | Status | Date | Source |
|---|---|---|---|---|
| D1 | The MD's keywords are grouped by stage **inside** Strategy & Analytics (Rails/Analyze/Design/Develop/Implement), plus a print one-pager. The page keeps the title "Strategy & Analytics"; "MD Operating Model" is not used. | Locked | 2026-11-28 | User + Claude A1 |
| D2 | Feasibility gate is **per initiative**, rolled up per SBU. | Locked | 2026-11-28 | User |
| D3 | Law of Large Numbers is the statistical rail (n≥400; ±4.9% at 95%). | Locked | 2026-11-28 | User |
| D4 | CLV = **Customer Lifetime Value** (standard wording). | Locked | 2026-11-28 | User |
| D5 | Reward or Punish = **incentive/SLA consequences**, not a metric. | Locked | 2026-11-28 | User |
| D6 | Brand OS sets price/demand/volume; MMS analyses and reports variance. Corrective action sits with the Brand OS. **Withdrawn by D33.** | Superseded (D33) | 2026-11-28 | User + Claude A2 |
| D7 | MD's keywords are **input to the MMS**, not a separate “MD operating model”; file named `06_MD_BRAIN.md`. | Locked | 2026-11-28 | User |
| D8 | Claude integration = **context pack only** (no API); folder + MD, uploaded to Claude. | Locked | 2026-11-28 | User |
| D9 | Collaboration = round-trip handoff (`collab/PROTOCOL.md`); Claude **co-builds** (authors artifacts in its own way) and reviews; opencode integrates, verifies, deploys. | Locked | 2026-11-28 | User |
| D10 | "[U] Unlabelled" in Claude's answer is an audit label, not a data label. Until `04_SBU_SNAPSHOT.csv` has status/source columns, [U] figures count as **Estimate**. | Applied | 2026-11-28 | Claude A3 |
| D11 | Survey sample sizes (~435–720) are **Estimate** (two-sample, 95%). The pack's n≥400 single-wave validity rule is unchanged. | Applied | 2026-11-28 | Claude A4 |
| D12 | Page fixes applied: ENOVAR figures corrected to **402.14 Cr / 3.9→8.7% / 108.73 Cr YTD**. Weight handling is superseded by D14/D15. | Applied | 2026-11-28 | Claude A5 |
| D13 | Flagged, not changed: `pages/amalgamated.html` ACCL trajectory tops at **8.87%** vs snapshot **8.5%** (cement model); the page carries a visible flag. | Open | 2026-11-28 | Claude A5 |
| D14 | **Dimension weights = CBDO framework 25/15/10/20/15/5/10** (D1 Brand Equity 25, D2 Brand Health 15, D3 Positioning & Competitive Strength 10, D4 Market Performance & Penetration 20, D5 Brand Financial Value 15, D6 Digital Brand Strength 5, D7 Execution & Governance 10). Index split **BEI 25 / BHI 30 (D2+D3+D6) / BPI 45 (D4+D5+D7)**. The earlier MMS weight set is **withdrawn**; this supersedes D12's weight change. | **Locked** | 2026-11-28 | User |
| D15 | **KPI weights inside each dimension follow the CBDO method:** each KPI gets a % of its dimension (KPIs in a dimension sum to 100%), set per SBU by strategic importance. Group default until SBUs set their own: equal split within each dimension (D1: 7 KPIs ≈14.29% each; D2: 2 at 50%; D3: 2 at 50%; D4: 3 ≈33.33%; D5: 3 ≈33.33%; D6: 1 at 100%; D7: 3 ≈33.33%). Rounding remainder is assigned to the last KPI so each dimension sums to **100.00%**. A KPI's points = dimension weight × its %. Any SBU-specific split is a proposal for MD approval. This resolves the D3/D6 KPI-weight mismatch. | **Locked** | 2026-11-28 | User |
| D16 | The 13-SBU dashboard scores KPIs outside the 21 (Numeric distribution, Repeat purchase, Price premium) with its own weighting — single-model consolidation is backlog. | Open | 2026-11-28 | Claude R4 |
| D17 | Round 02 recorded. R1 fixed (baseline 136.39, target 402.14); R3 fixed (Benzol/Tyres nulled → Gap); R2 resolved by D15; R4 backlog; R5 resolved. | Applied | 2026-11-28 | Claude Round 02 |
| D18 | The D3/D6 mismatch is resolved by D15 (percent-of-dimension model). The earlier proposal to rebalance SOV/SOS is **withdrawn**. | Superseded | 2026-11-28 | User + Claude R2 |
| D19 | SBU-specific / archetype weight vectors are **not adopted**; dimension weights stay CBDO and KPI splits stay at the equal-split default. Pending MD approval. | Open | 2026-11-28 | User |
| D20 | Share basis unresolved: ENOVAR 2.8% whole-SBU vs 3.9% Electricals; Tyres/Readymix/Feed/AIR revenue÷share does not reconcile. Needs `share_basis` (value/volume, scope, period) + TAM. | Open | 2026-11-28 | Claude R1 #3/#9 |
| D21 | ORCA and AIR both show YTD 2.24 Cr — suspected copy error. Not changed (no source); ORCA YTD to be verified (~1.5% of a 144.6 Cr year). | Open | 2026-11-28 | Claude R1 #11 |
| D22 | Two-builder model: Claude authors build artifacts (component/spec/copy) against a minimal contract; opencode integrates and enforces the contract, acceptance and boundary — Claude's design/judgement is preserved. | Locked | 2026-11-28 | User |
| D23 | Migration applied everywhere: dimension weights **25/15/10/20/15/5/10**, KPI weights as **percent of dimension** (D15), in `02`, `03`, `00`, `01`, `05`, `07`, `measurement`, `alel-scorecard`, `amalgamated`, `brand-kpi-dashboard`, and root sources. Verification passed (see Round 03). | Applied | 2026-11-28 | User |
| D24 | **Verbatim records are immutable:** never edit `collab/ROUND_*_FROM_CLAUDE.md` or `collab/builds/claude_*` files. They are pasted records and are excluded from every find-and-replace. A superseded note may be added only as a single line at the top. | **Locked** | 2026-11-28 | User |
| D25 | **SBU-specific KPI splits (Q2) — User-approved for shadow build (D29); official switch reserved to MD; not applied to the official model.** Cement, Ispat, Feed, ENOVAR, Benzol, Essential, ORCA, AIR, Nextjobz, Pharmacy, Mediplex (splits as listed in `ROUND_03_FROM_CLAUDE.md` §Q2). **Readymix and Tyres stay on the default**; D5/D6/D7 stay on the default for every SBU. | Shadow build approved; official switch reserved to MD | 2026-11-28 | Claude Q2 |
| D26 | **Single scoring model (Q3) migration plan — User-approved for shadow build (D29); official switch reserved to MD.** (1) lock slot definitions in `02`/`03`; (2) extend `mms-ctx.js` with `kpis` + `context`; (3) parallel run and per-SBU delta table; (4) switch and remove private KPI arrays; (5) apply approved Q2 splits. **The official model is untouched; net profit margin and budget efficiency remain in the official model until MD approval.** | Shadow build approved; official switch reserved to MD | 2026-11-28 | Claude Q3 |
| D27 | Round 03 patches **P1.1–P3.5** applied to `pages/strategy-analytics.html` and `mms/` (hosted density, active-topic sync, a11y + 390 px scroll). Host snapshot now reads `window.MMS_CTX` (field `name`), so Mediplex shows "new entrant", not "new%". The non-weight CSS `width:26%` was restored. The `d.n` regression was fixed by the D() patch in Round 04. Verified in `collab/builds/REVIEW.md`. | Applied | 2026-11-28 | User + Claude Q1 |
| D28 | **Official scorecard FROZEN** at the current live model (D14 weights, D15 equal split). Changes to scores used for Reward or Punish go live only with **CEO/CBO approval** (D50). | **Locked (approver: CEO/CBO per D50)** | 2026-11-28 | User |
| D29 | **SHADOW MODEL approved by the user for build and parallel run:** Q2 SBU splits (all 11 SBUs in `ROUND_03_FROM_CLAUDE.md` §Q2; Readymix and Tyres on default) + Q3 step 1 slot definitions (`ROUND_04_FROM_CLAUDE.md` §2). Shadow scores are labelled "Shadow — not official, not for incentives" and are **never** shown as the score of record. | **Locked** | 2026-11-28 | User |
| D30 | When a KPI definition changes, its **old baseline and target are not carried over** — they become **Gap** until measured. | **Locked** | 2026-11-28 | User |
| D31 | MD decision pack (`ROUND_04_FROM_CLAUDE.md` §4) is **DRAFT and HELD**; it is not sent until the user releases it. | **Locked** | 2026-11-28 | User |
| D32 | The **MD-derived context** (`FOUNDATION.md`, from `06_MD_BRAIN.md`) is the **governing foundation** for all MMS work going forward. Every page, feature, report and decision must map to a lens/stage/rail; anything that cannot be mapped is out of scope. Changes to the foundation require user/MD approval. | **Locked** | 2026-11-28 | User |
| D33 | The former **Brand-OS boundary is withdrawn** as a governance constraint (supersedes D6 and all boundary clauses in the pack). Scope is set by the user; the MMS may analyse or own commercial data as directed. Technical separation where it exists is an integration choice, not a rule. | **Locked** | 2026-11-28 | User |
| D34 | **FOUNDATION.md §3 wording (D33 alignment):** Price/Demand/Volume → "analyse and control per user scope, D33"; Pricing → "MMS-owned or integrated per user scope, D33". | Locked | 2026-11-29 | User |
| D35 | Boundary-based passages in `ROUND_05_FROM_CLAUDE.md` (F2, Q2 "Boundary: read-only", Q3 "Brand-OS envelope", Q1 context read-only) are **superseded by D33**. The file is not edited (D24). | Locked | 2026-11-29 | User |
| D36 | **Health-derived BEI/BHI/BPI/composite withdrawn from display** for the 12 SBUs without KPI-level data; they show "Gap — no KPI-level data" + coverage. Health, if shown, is "Health (Estimate, source undefined)". | Locked | 2026-11-29 | User |
| D37 | **Shadow D5 net profit margin: Option A** — kept as unscored context (no target). D5 shadow = revenue 50 / ROMI 50. | Locked | 2026-11-29 | User |
| D38 | **Data lineage & staging controls:** every pulled figure carries system, MCP tool, BU id / GL account, period, extraction date; Actual only with lineage; staging + reconciliation before 02/04/pages; conflicts flagged, never silently overwritten; aggregates only, no personal data; no write-back to source systems unless directed. | Locked | 2026-11-29 | User |
| D39 | **MD-pack release criteria** = `ROUND_05_FROM_CLAUDE.md` Q3 (9 criteria). | Open | 2026-11-29 | User + Claude |
| D40 | **Positioning workstream purpose:** market–positioning fit through 4P positioning → earned premium through differentiation, built on existing work + foundation. | Locked | 2026-11-29 | User |
| D41 | **Positioning-fit KPIs and the Premium Readiness Ladder are shadow-only diagnostics** until MD approval (D28/D29). | Locked | 2026-11-29 | User |
| D42 | **Shadow D3 = ESOV, share of search, differentiation score, relative perceived quality** (25% each; all Gap per D30). | Locked | 2026-11-29 | User |
| D43 | **MDMF v1 built** (`mms/mdmf.html`, ALEL pilot): 6 tabs; 7 recurring decisions; RAPID incl. Finance/HR/SCM; T1–T5 evidence; 3 ALEL decision briefs; quantitative People/Process/Technology readiness **31/100 → target 54**; gap register; reuse map. | Applied | 2026-11-29 | User |
| D44 | **RAPID map and readiness weights (40/30/30) were drafts** pending user approval. **Phase-2 tools (CRM, tracker, MMM) are not built** and remain Gap. | Superseded (D45–D48) | 2026-11-29 | User |
| D45 | **MD approved the 7-decision RAPID map.** Roles approved; named holders to be assigned by the SBU Head; Finance, HR and SCM included where required. | **Locked** | 2026-11-29 | MD |
| D46 | **MD approved the readiness model:** People 40 / Process 30 / Technology 30; 1–5 scores → 0–100 (`score ÷ 5 × 100`). ALEL baseline **31/100**; Phase-1 target **54**. | **Locked** | 2026-11-29 | MD |
| D47 | **MD approved the 3 ALEL pilot decisions:** (1) Electrician + value pack — **Techno-commercially viable, run first**; (2) Distribution expansion — **Hold** pending Finance/SCM cost and fill-rate; (3) SOV/differentiation — **Hold** pending tracker baseline. Decision log opened (`collab/DECISION_LOG.md`). | **Locked** | 2026-11-29 | MD |
| D48 | **Phase-2 tools (CRM, brand tracker, MMM/incrementality) deferred / not funded by the MD.** They remain Gap; only the tracker specification is produced now. | **Locked** | 2026-11-29 | MD |
| D49 | **Phase 1 (evidence foundation) commenced:** data inventory, ERP reconciliation, ALEL decision log, tracker spec, 90-day decision calendar. | Applied | 2026-11-29 | User |
| D50 | **RAPID update:** **CEO/CBO replaces MD** as **Decide** for decision 1 (portfolio allocation) and decision 7 (scorecard consequences). Official score/incentive approval authority moves to CEO/CBO; D28 updated. The source design `MARKETING_DECISION_FRAMEWORK.md` is not edited (D24); D45 remains the approval record. | **Locked** | 2026-11-29 | User |

| D51 | **OPEN REQUEST H1:** Confirm GTM at the Market stage is a **hypothesis with a gate** (kept/changed/killed at Gate A), not a decision. | Open — not approved | 2026-11-30 | MD (direction) |
| D52 | **OPEN REQUEST H2:** Confirm **Brand KPI baseline measured in Analyze**; targets in Design; scoreboard after Implement. | Open — not approved | 2026-11-30 | MD (direction) |
| D53 | **OPEN REQUEST H3:** Confirm ENOVAR share basis: Electricals (3.9% → 4.5%) or whole-SBU (~0.95%). The new offer math uses Electricals market 6,176 Cr FY26-27. | Open — not approved | 2026-11-30 | MD / CEO-CBO |
| D54 | **OPEN REQUEST H4:** Confirm **two speeds:** monitoring and decision logging for all 13 SBUs now; offer-design depth ENOVAR first. | Open — not approved | 2026-11-30 | MD / CEO-CBO |
| D55 | **OPEN REQUEST H5:** Pilot approval for ICP-04 + ICP-03 (+ ICP-02) with control territories, budget cap and the five stop rules in `PILOT_ENOVAR_90D.md`. | Open — not approved | 2026-11-30 | SBU Head; CEO-CBO if outside budget |
| D56 | **OPEN REQUEST H6:** Accept the ERP reconciliation as source of truth for YTD revenue and marketing spend. | Open — not approved | 2026-11-30 | CEO-CBO + Finance |
| D57 | **OPEN REQUEST H7:** Tracker: keep deferred (D48) or fund **one ENOVAR wave**. | Open — not approved | 2026-11-30 | MD / CEO-CBO |
| D58 | **OPEN — custodian conflict:** ENOVAR Brand Custodian is **Naymur Rahman** in `mms/icp-data.js` and **Ariful Islam** in `mms-backend/db.js`. Do not change either until the user confirms. Pages show "to confirm". | Open — not approved | 2026-11-30 | User |

## Round status
Round 01 and Round 02 answers are in the pack. Round 03 carries the corrected weight model and the verification output.

## Round 01/02 audit (opencode)
Legend: **F** fixed · **A** accepted · **R** rejected (reason) · **O** open/deferred.

| # | Claude claim (source) | Verdict | Reason / action |
|---|---|---|---|
| 1 | Benzol share target "#10→#3" vs CSV "DATA GAP" (R1 #1) | A (O) | 02 holds a rank target; 04 holds a share target — different concepts. Add a `rank_target` column. |
| 2 | D3/D6 KPI weights don't sum (R1 #2; R2 R2) | R | Not a calc error: KPI weights were relative. **Resolved by D15** — KPI weights are now % of dimension (each dimension sums to 100%). |
| 3 | Weight set unapproved vs CBDO (R1 #3) | A (O) | **D14 locks the CBDO set.** No further change. |
| 4 | measurement cards stale (R1 #4) | F | Cards now 25/30/45. |
| 5 | ENOVAR 319 / 0.1→1.0 / 70.3 (R1 #5–6) | F | 402.14 / 3.9→8.7 / 108.73; verified. |
| 6 | Benzol/Tyres unsourced (R1 #7; R2 R3) | F | Set null → Gap; 2 rows. |
| 7 | ACCL 8.87 vs 8.5 (R1 #8) | F | D13; visible flag on the amalgamated page. |
| 8 | ENOVAR share basis 2.8 vs 3.9 Electricals (R1 #9) | A (O) | Real; D20. |
| 9 | Cement TAM derivation (R1 #10) | A (O) | Gap; derive from audited market file (D20). |
| 10 | ORCA & AIR YTD both 2.24 (R1 #11) | A (O) | Suspected copy error; D21. |
| 11 | Revenue base 137.80 vs 136.39 (R1 #12) | A | ICP plan vs ERP actual; 03 baseline 136.39 (scoring), 04 rev_base 137.8 (plan). |
| 12 | Revenue÷share implied markets don't reconcile (R1) | A (O) | Share basis/TAM missing; D20. |
| 13 | MD-brain challenges (control, pricing, value KPI, CLV/CAC, 4P, demand, feasibility placement) | A (O) | Backlog; boundary unchanged; feasibility in the Stage Navigator. |
| 14 | Framework critique (penetration, ESOV, price premium, repeat, influencer KPI, D6 light, NPM boundary, 0–5 band) | A (O) | Backlog; no KPI changes without approval. |
| 15 | Red-team 3 risks | A | Mitigations: labels, share_basis, LLN sizing. |
| 16 | Top-5 #1 one source of truth | F (part) | DIMS/weights/baseline fixed; `MMS_CTX` generated from 02. Other pages still hold local values (backlog). |
| 17 | Top-5 #2 status/source columns | O | Backlog (04/07). |
| 18 | Top-5 #3 share_basis/TAM | O | D20. |
| 19 | Top-5 #4 KPI set fixes | A (part) | D15 applied (KPI % model); other KPI additions backlog. |
| 20 | Top-5 #5 survey sizing | A | D11. |
| 21 | A1 D1 vs D7 | F | D1 reworded. |
| 22 | A2 controls variance | F | D6 reworded. |
| 23 | A3 [U] label | A | D10. |
| 24 | A4 sample sizes | A | D11. |
| 25 | A5 page checks 5–8 | F/A | 5–7 fixed; 8 flagged on page (D13). |
| 26 | R4 13-SBU KPI-set divergence | A (O) | D16 backlog; DIMS aligned, KPI set not merged. |
| 27 | R5 Round 01 not in pack | F | Recorded. |
| 28 | Weight migration + verification | F | D23; all checks pass (Round 03). |
