# Client setup visit — one hour, minute by minute

Part F of `docs/Phase0/INDUSTRY_FLOW_PACKS.md`. For a platform admin
(or the owner themselves) doing a done-with-you setup visit after a
new client signs up. Times are a guide, not a hard rule — a grocery
shop with 40 delivery areas to type in will run long on step 5, a
dress shop with nothing to import will run short on step 6.

| Min | Step | Where |
|---|---|---|
| 0–10 | **Connect the WhatsApp number.** Settings → Connect Number (or, behind `ES_ENABLED`, the in-app Embedded Signup flow). Platform admin can do this for the client from Admin → Businesses → the business → the same panel. | `/settings?tab=connect-number`, or Admin → Businesses → `[business]` |
| 10–15 | **Pick the industry pack** and apply it. Owner: Automation → Industry packs, pick one, hit Apply. Admin doing it on the client's behalf (a true done-with-you visit): the business detail page's "Industry pack" card does the exact same apply, reusing the same endpoint. Re-applying later is always safe — it's idempotent and preserves any text the owner has since edited or any flow they've toggled off. | `/automations/packs`, or Admin → Businesses → `[business]` → Industry pack card |
| 15–25 | **Settings the pack assumes.** Settings → Business: owner's WhatsApp test number (`owner_notify_phone` — needed for step 8), languages, UPI ID + QR image (packs that collect payment), store address/maps link/timings, delivery areas, and — for `real_estate` — the budget-range and location choice lists. Skip whatever this pack doesn't use. | `/settings?tab=business` |
| 25–35 | **Catalog** (`dress_shop`/`grocery` — packs whose flow includes `show_catalog`). Apply already provisions the pack's named categories into `product_categories` (empty, ready for products). **There is no in-app product-upload UI yet** — adding the actual products is a gap flagged in the Part F report, not something to walk the client through today. For this visit: skip this step for now, or add product rows for the client directly if you (the admin) have DB access, and come back to this once a product-management page exists. | — (gap, see report) |
| 35–45 | **Submit WhatsApp templates.** Every pack's own flow-notification templates (follow-ups, order confirmations, etc.) need Meta approval before `schedule_template`/broadcast sends can use them — approval itself can take Meta anywhere from minutes to a day, so this step is "submit now," not "wait here." Automation → Industry packs → the applied pack → "Submit all." If one comes back rejected, fix the copy and use "Fix and resubmit." | `/automations/packs/[key]` → WhatsApp templates card |
| 45–50 | **Import contacts**, if the client has an existing customer list (CSV). | `/contacts` → Import |
| 50–55 | **Test it.** Automation → Flows → open a flow's "Edit text" sheet → "Test on my phone" sends the entry node's text to the owner's own WhatsApp (needs `owner_notify_phone` from step 3). Also just message the business's number from your own phone and walk the real flow end-to-end once. | `/automations/flows` |
| 55–60 | **First broadcast.** Send one real broadcast (a welcome offer, a "we're on WhatsApp now" announcement — whatever the pack's `defaultOffers`/seasonal ideas suggest). This is also the event the platform admin's "setup time" metric measures against (Admin → Businesses → the business → Industry pack card shows pack-applied-to-first-broadcast-sent, once there is one). | `/broadcasts` |

## If something doesn't fit in an hour

- **Template approval is slow or something got rejected**: don't block
  the rest of the visit on it — finish steps 6–8 with whatever
  templates are already approved, come back to the rest later.
- **A pack's fixed choice lists don't match the client exactly**
  (delivery areas, real-estate budget ranges) — these are owner-
  editable in Settings → Business (step 3); revisit after the visit
  once the client knows their own exact list.
- **Catalog upload** — see step 4. Flagged, not fixed, in this pass.
