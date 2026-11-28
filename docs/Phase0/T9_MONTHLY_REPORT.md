# T9: Monthly (and weekly) results report per business

Do not commit or push. Keep the final report short (tables, max 20 lines).

## Goal
Every business gets a results report: a dashboard page plus a WhatsApp summary to the owner. The Starter plan promises a monthly report; Growth adds a weekly WhatsApp summary (plan feature flags from M1-5).

## 1. Metrics (one SQL function or view per business and date range, RLS-safe)
For a business and a period (month or week, Asia/Kolkata time zone):
- New opt-ins (by source/channel: QR tag, keyword, #expo, etc.), total active contacts, opt-outs (STOP)
- Broadcasts sent: count, recipients, delivered, read, failed (with top failure reasons from the error capture)
- Button clicks by action (claim_offer, get_details, book_visit, price_list)
- Coupons: welcome coupons issued, redeemed, expired; broadcast claims issued and redeemed; redemption rate %
- Inbox: inbound messages, conversations, median first-reply time (if timestamps allow)
- Meta cost estimate: marketing messages × ₹0.8631 + utility × ₹0.115 (rates in one config constant, labelled "estimate")
- Comparison with the previous period (± change)

## 2. Dashboard page: /reports
- Period picker (this month, last month, this week, last week, custom).
- KPI cards: new opt-ins, active contacts, broadcasts, claims, redeemed, redemption rate, estimated Meta cost.
- Charts: opt-ins per day (line), broadcast funnel sent → delivered → read → clicked → redeemed (bar).
- Table: each broadcast in the period with template, recipients, delivered, read, clicked, redeemed.
- Owner and platform admin can see it; staff cannot. Platform admin can view any business from /admin/businesses/[id].
- "Download PDF" is out of scope; add a "Print" stylesheet so the browser's print-to-PDF looks clean.

## 3. WhatsApp summary to the owner
- Monthly (all plans): on the 1st at 10:00 IST, for the previous month. Weekly (Growth/Pro, and during trial): Monday 10:00 IST, for the previous week.
- Sent to the business owner's phone FROM the Watnest business number (our own number, not the shop's), as a UTILITY template "results_summary_v1" (create it with the template script; body variables: owner name, business name, period, opt-ins, broadcasts, claims, redeemed, link to /reports).
- Skip a business if it had no activity in the period; never send twice for the same business + period (report_runs table with a unique key).
- Runs from the existing cron route (x-cron-secret), idempotent.
- A manual "Send summary now" button for platform admins on the business page (for testing).

## 4. Tests
Metric calculations on seeded data (including the time zone boundary at midnight IST), plan gating (weekly only for Growth/Pro/trial), no duplicate send, staff cannot open /reports, empty period → skipped.

## 5. Report back
Migration number, files changed (one line each), how to trigger a test summary manually.
