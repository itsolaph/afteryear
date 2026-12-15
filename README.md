# Afteryear

**Pre-purchase hardware survival workbench built with [OpenUI Lang 1.0](https://www.openui.com) and [Monid](https://monid.ai).**

Launch-week reviews tell you how a product feels on Day 1. Afteryear pulls what happens at Month 14: broken-unit eBay sold comps, working resale medians, Chinese repair-shop teardowns on Bilibili and Xiaohongshu, Reddit long-term failure threads, App Store firmware-regression reviews, and aftermarket spare-part listings — then streams a live OpenUI Lang 1.0 workbench with a zero-LLM interactive True Cost of Ownership (TCO) simulator.

## What makes this an OpenUI + Monid application (not a chat wrapper)

1. **Runtime Monid discovery, route selection, and failover:** Before running queries, Afteryear calls `POST /v1/discover` and `POST /v1/inspect` against Monid, scores routes on uptime and per-call price (for example selecting `anyapi /ebay.sold_listings_thin` route `badger` at 100% uptime / $0.003 over a 0% uptime route), enforces an integer-microdollar workflow cap across parallel runs, and automatically fails over when an upstream endpoint returns `503` at $0.00 failed-call charge.
2. **Category-driven cross-silo fan-out:** Headphones route to eBay Sold + Reddit + Bilibili + Xiaohongshu + Alibaba spare parts; robot vacuums add App Store firmware-regression monitoring; espresso machines route to pump/gasket/scale failure tracking and retail replacement parts.
3. **Interactive OpenUI Lang 1.0 workbench:** Seven custom Zod-typed OpenUI components (`AuditSheet`, `CategoryCallout`, `FailureMilestone`, `TcoSimulator`, `EvidenceQuote`, `SpareLead`, `RivalLead`) render directly from a positional OpenUI Lang 1.0 document streamed line-by-line into `@openuidev/react-lang`.
4. **Zero-LLM reactive TCO math:** Dragging ownership horizon (12–48m), purchase path (New vs Refurb), usage intensity (Light/Daily/Heavy), repair mode (OEM vs DIY Spare vs Replace), and exit strategy (Keep vs Resell vs For Parts after 13.25% eBay fees) recalculates everything locally in integer cents — and updates both primary and head-to-head rival units simultaneously with `LLM calls: 0`.
5. **Inline Monid follow-up probes:** Click **Verify spare price** or **Pit against Rival** inside the rendered OpenUI screen to trigger a single targeted Monid call (`~$0.003`–`$0.015`) that merges directly into the active timeline and simulator.
6. **Zero-key Recorded Replay + real Live Monid mode:** Ships with four hardware audits (`Sony WH-1000XM5`, `Bose QuietComfort Ultra`, `Roborock Qrevo S`, `Breville Barista Express`) captured verbatim from live Monid runs on 2026-12-15 (complete with real `01M9...` `runId`s, billed microdollar costs, and clickable external sources). Flip to **Live Monid** with your own `MONID_API_KEY` to audit any arbitrary hardware model live.

## Verified Monid Silos & Real Run Costs

Measured directly against `https://api.monid.ai/v1/run`:

| Silo | Provider & Endpoint | Route / Notes | Measured Cost |
| --- | --- | --- | --- |
| eBay Sold (For Parts & Working) | `anyapi /ebay.sold_listings_thin` | `route: "badger"` (100% uptime, ~1.3s) | $0.0030 / call |
| Reddit owner threads | `scrapecreators /reddit/search` | Auto-failover from `litescrape` 503 ($0) | $0.00188 / call |
| Bilibili CN repair teardowns | `everyinfra /bilibili/search` | Chinese repair-shop diagnosis | $0.000556 / call |
| Xiaohongshu CN owner notes | `everyinfra /xiaohongshu/search` | Toggleable `[Original CN / English]` | $0.005556 / call |
| App Store firmware regressions | `dataforseo /app-store/app-reviews` | Companion app bricking / battery drain | $0.0015 / call |
| Aftermarket spare parts (CN) | `anyapi /alibaba.search` | Verified swivel hinges, docks, seals | $0.00084 / call |
| Retail spare parts (US) | `serpapi /amazon/search` | Silicone grouphead gaskets, filters | $0.0150 / call |

Total cost for a full 5-silo live hardware audit: **~$0.014–$0.025** under a configurable $0.03–$0.08 workflow cap.

## Local Setup

Requires Node.js 22+ (tested on Node 24).

```bash
npm install
cp .env.example .env.local
```

- **Zero-key Replay Mode:** Works immediately without setting any environment variables.
- **Live Monid Mode:** Add your `MONID_API_KEY` from [app.monid.ai](https://app.monid.ai) to `.env.local` (server-side only; never exposed to the browser).

```bash
npm run dev
```

Open `http://localhost:3000`.

### Scripts

- `npm run generate` — Compiles the OpenUI Lang 1.0 schema from `src/lib/openui/library.tsx` into `src/generated/spec.json`
- `npm run typecheck` — Strict TypeScript check
- `npm test` — Unit tests covering integer-cents TCO invariants, parallel `WorkflowBudget` reservation/refunds, route failover policy, citation index integrity, and `@openuidev/lang-core` parser validation across every fixture
- `npm run verify` — Full `generate && typecheck && test && build` gate

## Architecture

```text
User SKU Input
  │
  ├─ Recorded Replay ──► Real captured Monid bundles (zero keys, instant OpenUI stream)
  │
  └─ Live Monid Mode ──► /api/audit (server-side MONID_API_KEY)
                           ├─ WorkflowBudget (integer microdollar parallel cap)
                           ├─ POST /v1/discover + /v1/inspect (uptime & cost routing)
                           ├─ Parallel POST /v1/run across category silos + 503 failover
                           └─ Deterministic OpenUI Lang 1.0 program synthesis
                                  │
                                  ▼
                      @openuidev/react-lang <Renderer>
                      ├─ 24-Month Failure Timeline (CN/EN evidence citations)
                      ├─ Shared-State TCO Simulator (integer cents, LLM calls: 0)
                      ├─ Targeted Spare / Rival Follow-Up Probes (/api/spare, /api/audit)
                      └─ Native <dialog> Monid Receipts & OpenUI Lang Inspector
```

## Credits & License

- Built with [OpenUI](https://www.openui.com) (`@openuidev/react-lang`, `@openuidev/lang-core`, `@openuidev/cli`, MIT)
- Powered by [Monid](https://monid.ai) multi-provider data routing API
- Icons by [Lucide](https://lucide.dev) (ISC); typography by [Archivo](https://fonts.google.com/specimen/Archivo), [DM Sans](https://fonts.google.com/specimen/DM+Sans), and [IBM Plex Mono](https://fonts.google.com/specimen/IBM+Plex+Mono) (SIL OFL 1.1)
- Licensed under [MIT](./LICENSE)
