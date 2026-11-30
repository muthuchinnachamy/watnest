# Demo: WhatsApp product catalog flow (dress shop), English + Tamil

Do not commit or push. Keep the final report short.
Goal: an impressive live demo for shop owners TODAY. The owner scans the QR on their own phone, browses products on WhatsApp, taps Interested / Ask details / Visit shop, and sees the enquiry appear live in the WACRM dashboard.

No template approval is needed: everything happens inside the 24-hour customer-service window opened by the customer's first message, using free-form **interactive messages** (reply buttons, list messages, image messages, location messages).

First check whether the existing flows engine (src/lib/flows/*) can express this (interactive list + reply buttons + images + location + branching on button/list ids). If it can, build the demo as a flow on top of it. If it cannot, build a small dedicated module `src/lib/catalog/*` driven by the products table below. Report which approach you took and why.

## 1. Data: products (real feature, reused later for every shop)
Migration (next number): table `products`:
business_id NOT NULL + membership RLS (per CLAUDE.md), category_key text, name_en, name_ta, description_en, description_ta, mrp integer, offer_price integer, colours text, image_url text (Supabase storage, bucket `product-images`), is_active bool, sort_order int, created_at, updated_at.
Table `product_enquiries`: business_id, contact_id, product_id (nullable), action ('interested','ask_details','visit_shop','hold','talk_to_shop'), language ('en','ta'), note text, status ('new','contacted','closed'), created_at. RLS by membership.
Categories: a small `product_categories` table (business_id, key, name_en, name_ta, sort_order) or a JSON column on business settings; choose the simpler one.

## 2. Seed script for the demo
`scripts/seed-demo-catalog.ts --business <id> --images <folder>`: uploads the images from a local folder to `product-images` and inserts the sample catalog below for the demo business. Idempotent (re-run updates, no duplicates).
Sample catalog (I will put 12 photos in the folder named by key, e.g. saree-1.jpg):

| key | category | name_en | name_ta | MRP | Offer |
|---|---|---|---|---|---|
| saree-1 | sarees | Kanchipuram Silk Saree | காஞ்சிபுரம் பட்டுப் புடவை | 4999 | 3999 |
| saree-2 | sarees | Soft Silk Saree | மென் பட்டுப் புடவை | 2499 | 1999 |
| saree-3 | sarees | Cotton Saree | காட்டன் புடவை | 1199 | 899 |
| kurti-1 | kurtis | Anarkali Kurti | அனார்கலி குர்த்தி | 1499 | 1199 |
| kurti-2 | kurtis | Printed Cotton Kurti | பிரிண்டட் காட்டன் குர்த்தி | 799 | 599 |
| kurti-3 | kurtis | Party Wear Kurti Set | பார்ட்டி குர்த்தி செட் | 1999 | 1599 |
| kids-1 | kids | Girls Pattu Pavadai | பெண் குழந்தை பட்டுப் பாவாடை | 1299 | 999 |
| kids-2 | kids | Boys Ethnic Set | ஆண் குழந்தை எத்னிக் செட் | 1099 | 849 |
| kids-3 | kids | Kids Party Frock | குழந்தைகள் பார்ட்டி ஃப்ராக் | 899 | 699 |
| new-1 | new | Pongal Special Silk Saree | பொங்கல் ஸ்பெஷல் பட்டுப் புடவை | 3999 | 3299 |
| new-2 | new | Designer Lehenga | டிசைனர் லெஹங்கா | 5999 | 4999 |
| new-3 | new | Linen Co-ord Set | லினன் கோ-ஆர்ட் செட் | 1799 | 1399 |

Categories: new = New Arrivals / புதிய வரவுகள்; sarees = Sarees / புடவைகள்; kurtis = Kurtis / குர்த்திகள்; kids = Kids Wear / குழந்தைகள் உடை.

## 3. The conversation flow (demo business only; later configurable per business)
WhatsApp limits to respect: reply buttons max 3 per message, button title max 20 characters; list message max 10 rows, row title max 24, row description max 72, list button text max 20; image caption max 1024. Check every Tamil string against these limits (count characters, not bytes) and shorten if needed.

**Step 0: entry.** Triggers: "Hi", the existing greeting triggers, "OFFERS #demo" and "MENU". Existing demo video behaviour stays for the first contact; then continue to Step 1.

**Step 1: language** (reply buttons): body "Please choose your language / மொழியைத் தேர்ந்தெடுக்கவும்". Buttons: `English` | `தமிழ்`. Store the choice on the contact (contacts.language) and skip this step next time.

**Step 2: main menu** (list message).
- EN body: "Welcome to Sri X Textiles 👗 What would you like to see today?" · list button: "View options"
- TA body: "ஸ்ரீ X டெக்ஸ்டைல்ஸ்-க்கு வரவேற்கிறோம் 👗 இன்று என்ன பார்க்க விரும்புகிறீர்கள்?" · list button: "பார்க்க"
- Rows (EN / TA):
  - new: "New Arrivals" / "புதிய வரவுகள்" (desc: "Latest collection this week" / "இந்த வார புதிய கலெக்ஷன்")
  - sarees: "Sarees" / "புடவைகள்"
  - kurtis: "Kurtis" / "குர்த்திகள்"
  - kids: "Kids Wear" / "குழந்தைகள் உடை"
  - offers: "Today's Offers" / "இன்றைய சலுகைகள்"
  - visit: "Visit our shop" / "கடைக்கு வருக"
  - talk: "Talk to shop" / "கடையுடன் பேச"
The business name comes from the business record, not hard-coded.

**Step 3: category → product cards.** For each active product in the category (max 3, then a "See more" button if more exist): one image message with caption, followed by reply buttons for that product:
- Caption EN: "*{name_en}*\nMRP ~₹{mrp}~ → *Offer ₹{offer_price}* ({pct}% off)\nColours: {colours}"
- Caption TA: "*{name_ta}*\nMRP ~₹{mrp}~ → *சலுகை ₹{offer_price}* ({pct}% தள்ளுபடி)\nநிறங்கள்: {colours}"
- Buttons (id carries the product id): EN `❤️ Interested` | `Ask details` | `Visit shop` · TA `❤️ விருப்பம்` | `விவரம் வேண்டும்` | `கடைக்கு வர`
Send messages sequentially (await each send) so they arrive in order.

**Step 4: actions.**
- Interested → create enquiry (interested) + issue/reuse the welcome coupon (existing coupon logic and validity). Reply EN: "Great choice! ❤️ We've noted your interest in {name}. Show code *{code}* at the counter for your offer. Valid till {date}." then buttons `Hold for me` | `Main menu`. TA: "அருமையான தேர்வு! ❤️ {name} உங்களுக்காக குறித்துக்கொண்டோம். கவுண்டரில் *{code}* காட்டி சலுகை பெறுங்கள். {date} வரை செல்லும்." Buttons: `எனக்காக வை` | `மெனு`.
- Hold for me → enquiry (hold). Reply EN: "Done ✅ We'll keep {name} aside for you for 24 hours." TA: "சரி ✅ {name} உங்களுக்காக 24 மணி நேரம் வைத்திருப்போம்."
- Ask details → enquiry (ask_details), conversation tagged "enquiry" with the product name. Reply EN: "Sure! Type your question (size, colour, stock). Our team will reply within 10 minutes during shop hours." TA: "நிச்சயமாக! உங்கள் கேள்வியை டைப் செய்யுங்கள் (சைஸ், நிறம், ஸ்டாக்). கடை நேரத்தில் 10 நிமிடத்தில் பதில் அளிப்போம்." Pause the bot for this contact for 2 hours so the staff can reply by hand.
- Visit shop → enquiry (visit_shop). Send a WhatsApp **location message** (business latitude, longitude, name, address from business settings) + text EN "Open 10 AM – 9 PM, all days. See you soon! 🙏" TA "காலை 10 முதல் இரவு 9 வரை, எல்லா நாட்களும். விரைவில் சந்திப்போம்! 🙏". Add lat/long/address/hours fields to business settings if missing.
- Today's Offers → the 3 products with the highest discount %, as product cards.
- Talk to shop → enquiry (talk_to_shop), pause the bot for 2 hours, reply EN "Connecting you to our team 🙂" TA "எங்கள் குழுவுடன் இணைக்கிறோம் 🙂".
- "MENU" or "மெனு" typed at any time → Step 2.
- Any message while the bot is paused → goes to the inbox only.
- Opted-out (STOP) contacts get nothing.

## 4. Dashboard: Enquiries (live)
- New page /enquiries (owner + staff): a live list (Supabase realtime) of product_enquiries: time, customer name/phone (masked except the last 4 digits for staff), product thumbnail + name, action badge, language, status dropdown (new/contacted/closed), "Open chat" link to the inbox conversation.
- Badge count of "new" enquiries in the sidebar.
- In the inbox conversation header, show the latest enquiry product as a chip.
This is the "wow" moment: the shop owner taps on their phone and the enquiry appears on the laptop within a second or two.

## 5. Catalog management (minimal, owner only)
Settings → Catalog: list products (thumbnail, name EN/TA, MRP, offer, category, active toggle), add/edit form with image upload to `product-images`, drag or number sort. Keep it simple; no variants or stock in this version.

## 6. Tests
Language selection is persisted; list/buttons built within WhatsApp limits (title lengths, max rows, max buttons) for both languages; product card caption formatting and % calculation; each action creates the right enquiry; bot pause/resume after 2 hours; STOP blocks everything; business isolation for products and enquiries.

## 7. Report back
Approach (flows engine vs. catalog module), migration number, files changed (one line each), the seed command, and a 2-minute demo script to follow live.
