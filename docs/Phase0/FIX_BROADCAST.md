# Fix: failed broadcast diagnosis, template v2, local worker

Do the steps in order. Do not commit or push. Keep the final report short (tables, max 20 lines).

## STEP 1: Capture Meta's error detail on failed statuses
- In the webhook status handler, when status = 'failed', save errors[0].code, errors[0].title, errors[0].message, errors[0].error_data.details and the raw errors JSON on the message row and on the broadcast_recipient row. If needed, add these columns through a migration: error_code int, error_title text, error_detail text, error_raw jsonb.
- UI: the broadcast detail page shows a "Failed" count and the reason per recipient; a failed message in the inbox shows a red "Failed: <title>" tooltip.
- Map common codes to plain-English hints:
  131047 re-engagement window, 131026 undeliverable, 132000 param count mismatch, 132001 template does not exist in that language, 132012 param format mismatch / missing header, 131049 Meta chose not to deliver, 131056 rate limit, 131050 user stopped marketing messages.
- Tests for parsing and mapping (no network).

## STEP 2: Diagnose the last broadcast and templates (read-only Graph API; never print the token)
- Last broadcast: id, template name + language, recipients, status per recipient, wamid, error.
- GET /{WABA_ID}/message_templates?fields=name,language,status,category,components for offer_image_v1, offer_image_ta_v1, new_arrivals_v1 and site_visit_v1. Per template, report: status, language code, whether the HEADER is IMAGE, the body variable count, and the buttons.
- Compare with what our send code builds for each template (header image param, language code, number of body params). List every mismatch.

## STEP 3: Fix based on the findings
- If offer_image_ta_v1 in Meta has no IMAGE header or the wrong language: do NOT edit it. Create offer_image_ta_v2 (language "ta", IMAGE header, same body/footer/button as the spec in scripts/create-templates.ts) with the script, and point the Tamil option in the app to v2.
- If our send code is wrong (language code, header param, param count), fix the code.
- The broadcast composer's template picker shows only APPROVED templates, with their language.

## STEP 4: Local worker
- Add "npm run worker:dev": runs the broadcast worker every 15 seconds (the local equivalent of the production cron), with clean shutdown on Ctrl+C. Document in README how the production cron triggers the worker.
- Do NOT start the dev server or the worker in this session. Tell me the commands to run in my own terminal.

## Report
1. The STEP 2 table
2. What you fixed (file list, one line each)
3. Retest steps
