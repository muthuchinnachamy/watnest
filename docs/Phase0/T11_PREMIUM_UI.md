# T11: Watnest premium UI (Claude Code prompt)

Before you start:
1. Unzip `watnest-design-system.zip` into the repo, so you have `docs/design-system/` (README.md, tokens.json, tokens.css, components/, assets/, screens/).
2. Start a fresh Claude Code session and paste the prompt below.

```text
Task T11: PREMIUM UI REDESIGN of the whole Watnest app from docs/design-system/.
Read in this order before touching code:
- docs/design-system/README.md: brand book, the source of truth;
- tokens.json and tokens.css;
- components/*/README.md (14 components) and components/bundle.css, the reference styles;
- screens/README.md and the screens/*.html mockups (approved layouts).
Also read docs/Phase0/STATUS.md and CLAUDE.md, and follow the repo rules (no secrets, local commits per step, push when green, update STATUS.md).

PART A: AUDIT (report as a table, then continue)
- Every route/page/layout and which mockup or pattern it maps to.
- Drift: components that duplicate a canonical one (buttons, badges, cards, list rows, empty states, dialogs, menus, inputs).
- Every raw colour usage (slate-*, gray-*, zinc-*, green-*, red-*, bg-white, text-white, hex in className/style).
- Every per-page status colour map (e.g. statusColors in template-manager.tsx).
- Current icon usage (Lucide?), fonts, theme handling, and where logout lives today.

PART B: FOUNDATION
1. globals.css: copy the tokens.css values; light on :root, dark on .dark (and [data-theme="dark"]).
2. Tailwind v4 `@theme inline`:
   - colours: bg, canvas, panel, surface, surface-sunken, surface-hover, border, border-control, ink, ink-secondary, ink-muted, brand, brand-hover, on-brand, brand-tint, brand-tint-ink, wa, on-wa, wa-tint, wa-tint-ink, marigold, marigold-tint, marigold-tint-ink, danger, on-danger, danger-tint, danger-tint-ink, warning, warning-tint, info, info-tint, info-tint-ink, focus-ring, overlay;
   - radius-sm/md/lg/xl/full;
   - shadow-card/raised/panel/overlay;
   - fonts sans/tamil/mono.
3. shadcn variables mapped exactly as in the README "Implementing in the app" section.
4. Fonts via next/font/google: Geist (UI), Noto Sans Tamil (all WhatsApp message content), JetBrains Mono (IDs, coupon codes, template names).
5. Theme: light default, dark, system. Toggle in the user menu and in Settings → Appearance; persisted per user (and in localStorage to avoid a flash); no flash on load.
6. Icons: Lucide only, stroke 1.75; sizes 16/20/24 as in the README. Replace any other icon set and any emoji in UI chrome.
7. Global focus-visible ring, reduced-motion handling, and the motion timings/easing from the README.

PART C: SHELL
1. AppShell (≥768px), per the README:
   - sidebar on `canvas` with the exact nav order + icons, unread pill on Inbox, plan usage card, and the account button at the bottom;
   - floating `panel` (margin 8px 8px 8px 0, radius-xl, border, shadow-panel);
   - 64px panel top bar: title / breadcrumb, status badge, actions, the ⌘K button.
2. User Menu from the account button:
   - header (avatar, name, role · business);
   - Profile, Settings, Plan & billing (owner only), Dark theme toggle, Help & WhatsApp support;
   - separator, Log out (danger).
   - Platform admins also get Switch business + Admin console.
   - Log out → sign out → /login + toast "You're signed out".
3. MobileShell (<768px): top bar + 5-tab bottom bar (Home, Inbox, Broadcast, Contacts, More). More opens a sheet with the rest of the nav + the user menu items incl. Log out. Safe-area insets. Tap targets ≥44px.
4. Command palette (⌘K / Ctrl+K): pages, contacts, templates and actions (New broadcast, Switch theme, Log out).
5. Login / reset-password / accept-invite pages: centred card on `bg` with the logo; same inputs and buttons.

PART D: COMPONENTS (shadcn-based, reading tokens only)
- Build or refactor the 14 canonical components: AppShell, Button, IconChip, StatusBadge, ListRowToggle, StatCard, EmptyState, QuickStartTile, InboxRow, ChatBubble, MobileShell, FormControls, Menu, DialogToast.
- Also build Tabs, Table, Avatar, Skeleton and Tooltip per "Screen patterns".
- ONE StatusBadge helper (src/lib/ui/status.ts) mapping every raw status to the README table: template statuses, broadcast statuses (incl. blocked_payment), link_status, business status (trial/active/suspended/archived), plan names, coupon states, opt-in/opt-out, lead stages. Delete the per-page maps.
- ChatBubble:
  - template/interactive buttons render as pills;
  - "↩ Tapped: …" for button replies;
  - "Sent from phone" for coexistence echoes;
  - delivery ticks;
  - message text in the tamil font.
- Toasts for every save / send / error. Confirm dialogs for destructive and paid actions (broadcast send shows recipients + estimated Meta cost).

PART E: PAGES (match screens/*.html for layout, hierarchy and copy)
1. Home dashboard (Main.html).
2. Inbox: 3-pane on desktop (InboxDesktop.html); list → full-screen thread on phone (InboxMobile.html, ChatMobile.html).
   - Assign, Resolve, the reply-window indicator;
   - quick-reply chips;
   - customer details panel (tags, coupon, activity, note).
3. Broadcasts list (BroadcastsDesktop.html) and the New broadcast composer (BroadcastNew.html):
   - 4 steps;
   - live WhatsApp preview;
   - summary with estimated Meta cost;
   - Send test to me.
4. Automations + industry packs (AutomationsDark.html; must look right in BOTH themes).
5. Contacts (table → cards on phone, import, tags, opt-in status), Templates, Offers & coupons, Redeem, Reports, Leads.
6. Settings with the left section list and per-card save, per README "Screen patterns". Sections:
   - Profile, Business, WhatsApp number, Team, Plan & billing, Templates, Tags, Consent, Opt-in QR, Offers, Appearance, Activity;
   - a danger zone card at the end.
7. Admin console (platform admin):
   - same shell;
   - businesses table with filters;
   - business detail tabs;
   - Errors, Support view banner (red, read-only), debug panel.
8. Empty states and skeletons for every list.

PART F: QUALITY
- Replace all raw palette classes; add an ESLint rule (or a test) that fails on new slate-/gray-/zinc-/bg-white/text-white or hex colours in className.
- Every page checked at 375px and 1440px, light and dark; text contrast ≥4.5:1 (the README tokens already pass; don't invent new colours).
- No layout shift on theme load; Lighthouse accessibility ≥95 on Home, Inbox and Broadcasts.
- Lint, typecheck, full tests, test:regression and build all green.
- One commit per part (A–F). Update STATUS.md.
- Report: per page what changed, what is left, and screenshots or notes for anything you could not match.

PART G: ALL-DEVICE SUPPORT (laptop, tablet, Android, iPhone)
1. Breakpoints:
   - <768px: MobileShell.
   - 768–1023px (tablet): sidebar collapses to a 64px icon rail with tooltips; inbox becomes 2-pane (customer details opens as a sheet); tables become horizontally scrollable or cards.
   - ≥1024px: full AppShell with floating panel.
   - Test at 375, 390, 768, 1024, 1280 and 1440px, portrait and landscape.
2. iOS Safari:
   - every input/textarea/select is font-size 16px below 768px (prevents auto-zoom on focus);
   - use 100dvh, never 100vh, for full-height layouts;
   - env(safe-area-inset-*) on the top bar, bottom tab bar, sheets and chat composer; viewport meta has viewport-fit=cover;
   - the chat composer stays visible above the keyboard (visualViewport resize handling);
   - no position:fixed jumps while scrolling.
3. Touch and low-end Android:
   - tap targets ≥44px; no hover-only actions (row actions always visible or in a ⋯ menu on touch);
   - swipe-safe: no accidental horizontal scroll on any page at 375px;
   - long lists virtualised (inbox, contacts, broadcast recipients);
   - no backdrop-filter blur below 1024px; lighter shadows on mobile;
   - images lazy-loaded with fixed dimensions (no layout shift).
4. Browsers: latest 2 versions of Chrome, Safari (macOS + iOS 16+), Edge, Firefox and Samsung Internet. Graceful fallback where :has(), container queries or dvh are unsupported.
5. PWA (installable "Add to Home screen"):
   - public/manifest.json: name "Watnest", short_name "Watnest", icons 192/512 + maskable from the logo, theme_color = brand, background_color = bg, display standalone, start_url /dashboard;
   - apple-touch-icon 180px and iOS meta tags; theme-color meta for light and dark;
   - minimal service worker for the app shell only; never cache private API data or messages.
6. Performance:
   - Lighthouse mobile (Moto G Power, 4G throttling) performance ≥85 and accessibility ≥95 on Home, Inbox and Broadcasts;
   - first-route JS ≤200KB gzip; heavy parts (flow builder, charts, emoji picker) loaded with dynamic import.
7. Report: a table of every device size × light/dark checked, pass/fail, and fixes for anything that failed.
```

## Order to run
1. Part A (audit): send me the report before continuing.
2. Parts B + C: deploy and check on your phone and laptop.
3. Parts D + E: pages.
4. Parts F + G: quality, all devices, PWA. Deploy again.

## Final device check after deploy
Open https://watnest.homebutton.tech on:
- your iPhone/Android in Safari/Chrome; also "Add to Home screen" and open from the icon;
- an Android phone (a low-cost one if possible);
- an iPad or tablet, portrait and landscape;
- a laptop in Chrome and Safari, light and dark.

Check login, inbox chat with the keyboard open, sending a broadcast, settings save, and log out.

## Notes
- The design system lives in Claude, under the Watnest design system artifact. If you change a token there later, download it again and re-run Part B only.
- Mockups use inline colours for speed. The app must use tokens.
