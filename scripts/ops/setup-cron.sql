-- scripts/ops/setup-cron.sql
--
-- Idempotent: safe to re-run after rotating CRON_SECRET or changing a
-- schedule. Run via scripts/ops/run-setup-cron.sh, which supplies
-- -v cron_secret=<value> from ~/app/.env.production — never hardcode
-- the secret here, and never commit a copy of this file with a real
-- value substituted in.
--
-- Covers the 5 jobs this VPS deploy runs via pg_cron (watnest-reports,
-- watnest-automations, watnest-flows, watnest-flow-jobs,
-- watnest-coupon-expiry). The 6th job in supabase/bootstrap.md,
-- watnest-broadcast-worker, is deliberately NOT scheduled here — on
-- this deploy it runs as a persistent PM2 process instead
-- (watnest-worker, see deploy/ecosystem.config.js and
-- docs/DEPLOY_VPS.md step 2).

\set ON_ERROR_STOP on

-- 1. Vault secret: create it on a first run, update it in place on
--    every later run (vault.create_secret errors if the name already
--    exists, so this can't just call it unconditionally).
do $$
declare
  v_id uuid;
begin
  select id into v_id from vault.secrets where name = 'cron_secret';
  if v_id is null then
    perform vault.create_secret(
      :'cron_secret',
      'cron_secret',
      'Shared secret for every /api/cron/* scheduled job (src/lib/cron-auth.ts)'
    );
  else
    perform vault.update_secret(v_id, :'cron_secret');
  end if;
end $$;

-- 2. Defensively unschedule watnest-broadcast-worker in case it was
--    ever scheduled against this project by mistake (e.g. someone ran
--    bootstrap.md's full step 5c, which is written for the Vercel
--    deploy target, against this VPS project instead). cron.unschedule
--    is a safe no-op when the name doesn't exist.
select cron.unschedule('watnest-broadcast-worker');

-- 3. The four jobs this deploy does need. Unschedule-then-reschedule
--    each one so a second run (secret rotation, URL change, schedule
--    tweak) is always safe — cron.schedule errors on a duplicate name,
--    cron.unschedule on a name that isn't there yet is a no-op.

select cron.unschedule('watnest-reports');
select cron.schedule(
  'watnest-reports',
  '30 0 * * *', -- 06:00 IST daily
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/reports',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.unschedule('watnest-automations');
select cron.schedule(
  'watnest-automations',
  '*/2 * * * *', -- every 2 min
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/automations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.unschedule('watnest-flows');
select cron.schedule(
  'watnest-flows',
  '*/15 * * * *', -- every 15 min
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/flows',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.unschedule('watnest-flow-jobs');
select cron.schedule(
  'watnest-flow-jobs',
  '* * * * *', -- every 1 min — wait/schedule_template nodes need a tight cadence
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/flow-jobs',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.unschedule('watnest-coupon-expiry');
select cron.schedule(
  'watnest-coupon-expiry',
  '0 2 * * *', -- 07:30 IST daily
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/coupon-expiry',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);
