# M1 regression test (after M1-7 business_id scoping)

Run this after any change to RLS, tenancy or the webhook. Part A is automated (Claude Code). Part B is manual (Muthu, real phones).

## Part A: Automated checks (Claude Code)
Write `scripts/regression-m1.ts` (+ `npm run test:regression`) against the LOCAL/dev Supabase using real auth sessions (not the service role) for the user checks. Create temporary test users and businesses, and clean everything up at the end, even on failure. Never print tokens or keys. Report PASS/FAIL per step in a table.

| # | Check | Expected |
|---|---|---|
| A1 | Owner of business A reads contacts, conversations, broadcasts, coupons | Sees all of A's rows |
| A2 | Staff of business A reads contacts, inbox messages, coupons (for /redeem) | Sees A's rows |
| A3 | Staff of A reads/updates consent_settings, whatsapp_accounts, business settings | Denied (RLS or 403 from the API) |
| A4 | Staff of A calls /api/reports | 403 |
| A5 | Staff of A creates a contact | Row has business_id = A, user_id = staff; owner of A can see it |
| A6 | Owner of business B reads any of A's tables | 0 rows |
| A7 | Staff of A marks a coupon redeemed; a second attempt | First succeeds (redeemed_by = staff); second is rejected as already redeemed |
| A8 | Report metrics for A include the staff-created contact and the redeemed coupon | Counts match |
| A9 | Simulated signed webhook "OFFERS #<A tag>" to A's phone_number_id | Contact + coupon created with business_id = A |
| A10 | Same webhook delivered twice (same wamid) | Exactly one coupon |

## Part B: Manual checks on real phones (Muthu)
| # | Do | Expected |
|---|---|---|
| B1 | Owner login → Contacts, Inbox, Broadcasts | Old data all visible |
| B2 | Staff login → Inbox, /redeem | Owner's data visible; Settings and /reports blocked |
| B3 | From another phone, send `Hi` to the demo number | Welcome text, demo video, business-type buttons |
| B4 | Send `OFFERS #<shop tag>` | Coupon with the shop's offer and "Valid till" |
| B5 | Staff /redeem → that code → Mark redeemed; try again | Success; then "Already redeemed on <date> by <staff name>" |
| B6 | Owner → broadcast with an approved template → tap Claim offer on the phone | Entry appears in /responses |
| B7 | Owner → /reports | The test opt-in, broadcast and redemption are counted |
| B8 | Test Shop owner login | Demo business data is NOT visible |
