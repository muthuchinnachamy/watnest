-- ============================================================
-- 045_cron_schedule.sql — enable the extensions every scheduled job
-- (reports, automations, flows, coupon-expiry, and the broadcast
-- worker on a Vercel-style deployment) needs: pg_cron to run on a
-- schedule, pg_net to call this app's own HTTP routes from inside
-- Postgres.
--
-- Deliberately NOT where the jobs themselves get scheduled — that
-- needs this app's real deployed URL, which doesn't exist yet when
-- migrations run (a fresh prod project, or any local/CI `supabase db
-- reset`), and scheduling a job with a hardcoded production URL
-- inside a migration would mean every developer's local db reset
-- schedules a pg_cron job that fires real HTTP calls at
-- watnest.homebutton.tech forever after. See supabase/bootstrap.md
-- step 5 for the actual `cron.schedule(...)` calls — those are run
-- once by hand, against the production database only, after
-- deployment, exactly like the existing broadcast-worker job already
-- was before this migration existed.
--
-- Idempotent — safe to re-run, including after a partial failure.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
