-- ============================================================
-- 060_deals_currency_inr.sql — deals.currency defaults to INR.
--
-- WACRM is an India-only product (Indian shops, E.164 +91 numbers);
-- deals.currency's original default ('USD', migration 001) was never
-- intentional — the UI's old multi-currency selector has been removed
-- in favour of a single INR amount everywhere (dashboard, pipelines,
-- contact deal lists, reports already used INR). Backfill existing
-- rows too: any non-INR value here is this default-value artifact,
-- not a real user choice, since the product has never actually
-- supported billing/charging in another currency.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE deals ALTER COLUMN currency SET DEFAULT 'INR';

UPDATE deals SET currency = 'INR' WHERE currency IS DISTINCT FROM 'INR';
