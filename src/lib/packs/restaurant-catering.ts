/**
 * restaurant_catering industry pack (INDUSTRY_FLOW_PACKS.md Part
 * C.4) — a lead business for the catering side only (pre-order/
 * takeaway doesn't create a lead, just a notify_owner).
 *
 * Known gap: the spec calls for a catering lead's `lead_source` to
 * be `'catering'`, but `leads.lead_source`'s CHECK (migration 061,
 * not yet applied anywhere) only allows `flow`/`ad`/`qr`/`manual` —
 * widening it would mean editing that still-unapplied migration, out
 * of place for Part C's own data-only scope. Recorded as `'flow'`
 * instead; the `catering_lead` tag is what actually distinguishes a
 * catering enquiry from a pre-order in the UI.
 */

import type { PackDefinition } from "@/lib/flows/pack-schema";
import type { IndustryPackManifest } from "./types";

const definition: PackDefinition = {
  key: "restaurant_catering",
  name: { en: "Restaurant & Catering", ta: "உணவகம் & கேட்டரிங்" },
  description: {
    en: "Menu browsing, pre-order/takeaway, and catering lead capture with follow-ups for restaurants.",
    ta: "மெனு பார்வை, முன்பதிவு/டேக்அவே, மற்றும் கேட்டரிங் வழிகாட்டி சேகரிப்பு தொடர் நடவடிக்கைகளுடன் உணவகங்களுக்கு.",
  },
  flows: [
    {
      key: "restaurant_catering_main",
      name: { en: "Restaurant & Catering — Main Menu", ta: "உணவகம் & கேட்டரிங் — முதன்மை மெனு" },
      trigger: { type: "first_message" },
      active_default: true,
      steps: [
        {
          id: "welcome",
          type: "send_text",
          text: { en: "Welcome! 👋 How can we help today?", ta: "வணக்கம்! 👋 இன்று எப்படி உதவலாம்?" },
          next: "main_menu",
        },
        {
          id: "main_menu",
          type: "list",
          text: { en: "Please choose an option:", ta: "தயவுசெய்து ஒரு விருப்பத்தைத் தேர்ந்தெடுக்கவும்:" },
          button_label: { en: "Menu", ta: "மெனு" },
          rows: [
            { id: "view_menu", title: { en: "View menu", ta: "மெனுவைப் பார்க்க" }, next: "view_menu" },
            { id: "preorder", title: { en: "Pre-order / Takeaway", ta: "முன்பதிவு / டேக்அவே" }, next: "preorder_items" },
            { id: "catering", title: { en: "Catering enquiry", ta: "கேட்டரிங் விசாரணை" }, next: "catering_event_type" },
            { id: "festival_specials", title: { en: "Festival specials", ta: "பண்டிகை சிறப்புகள்" }, next: "festival_specials_text" },
            { id: "location_timings", title: { en: "Location & timings", ta: "முகவரி & நேரம்" }, next: "location_timings_text" },
          ],
        },
        {
          id: "view_menu",
          type: "send_media",
          media_type: "image",
          asset_key: "menu.jpg",
          caption: { en: "Here's our menu 🍽️", ta: "இதோ எங்கள் மெனு 🍽️" },
          next: "main_menu",
        },
        {
          id: "preorder_items",
          type: "collect_input",
          field: "preorder_items",
          prompt: { en: "What would you like to order?", ta: "நீங்கள் என்ன ஆர்டர் செய்ய விரும்புகிறீர்கள்?" },
          validation: "any",
          max_retries: 2,
          next: "preorder_pickup_date",
        },
        {
          id: "preorder_pickup_date",
          type: "collect_input",
          field: "pickup_date",
          prompt: { en: "Pickup date? (YYYY-MM-DD)", ta: "பிக்அப் தேதி? (YYYY-MM-DD)" },
          validation: "date",
          max_retries: 2,
          next: "preorder_pickup_time",
        },
        {
          id: "preorder_pickup_time",
          type: "collect_input",
          field: "pickup_time",
          prompt: { en: "Pickup time? (HH:MM, 24-hour)", ta: "பிக்அப் நேரம்? (HH:MM, 24-மணி)" },
          validation: "time",
          max_retries: 2,
          next: "preorder_name",
        },
        {
          id: "preorder_name",
          type: "collect_input",
          field: "name",
          prompt: { en: "What's your name?", ta: "உங்கள் பெயர் என்ன?" },
          validation: "text",
          max_retries: 2,
          next: "notify_preorder",
        },
        {
          id: "notify_preorder",
          type: "notify_owner",
          text: {
            en: "New pre-order from {{contact.name}} ({{contact.phone}}) for {{vars.pickup_date}} {{vars.pickup_time}}: {{vars.preorder_items}}",
            ta: "{{contact.name}} ({{contact.phone}}) இடமிருந்து புதிய முன்பதிவு {{vars.pickup_date}} {{vars.pickup_time}}: {{vars.preorder_items}}",
          },
          next: "preorder_confirm",
        },
        {
          id: "preorder_confirm",
          type: "send_text",
          text: {
            en: "Your order is noted! We'll have it ready at the time you picked. See you then! 🙂",
            ta: "உங்கள் ஆர்டர் பதிவு செய்யப்பட்டது! நீங்கள் தேர்ந்தெடுத்த நேரத்தில் தயாராக இருக்கும். அப்போது சந்திப்போம்! 🙂",
          },
          next: "main_menu",
        },
        {
          id: "catering_event_type",
          type: "collect_input",
          field: "event_type",
          prompt: {
            en: "What's the occasion? Reply: Wedding, Birthday, Corporate, House function or Other",
            ta: "நிகழ்வு என்ன? பதில்: Wedding, Birthday, Corporate, House function அல்லது Other",
          },
          validation: "choice",
          choices: ["Wedding", "Birthday", "Corporate", "House function", "Other"],
          max_retries: 2,
          next: "catering_date",
        },
        {
          id: "catering_date",
          type: "collect_input",
          field: "event_date",
          prompt: { en: "Event date? (YYYY-MM-DD)", ta: "நிகழ்வு தேதி? (YYYY-MM-DD)" },
          validation: "date",
          max_retries: 2,
          next: "catering_guests",
        },
        {
          id: "catering_guests",
          type: "collect_input",
          field: "guest_count",
          prompt: { en: "How many guests?", ta: "எத்தனை பேர் வருவார்கள்?" },
          validation: "number",
          max_retries: 2,
          next: "catering_food_pref",
        },
        {
          id: "catering_food_pref",
          type: "collect_input",
          field: "food_pref",
          prompt: { en: "Food preference? Reply: Veg, Non-veg or Both", ta: "உணவு விருப்பம்? பதில்: Veg, Non-veg அல்லது Both" },
          validation: "choice",
          choices: ["Veg", "Non-veg", "Both"],
          max_retries: 2,
          next: "catering_budget",
        },
        {
          id: "catering_budget",
          type: "collect_input",
          field: "budget_per_plate",
          prompt: {
            en: "Budget per plate? Reply: Under ₹150, ₹150-300, ₹300-500 or ₹500+",
            ta: "ஒரு தட்டுக்கு பட்ஜெட்? பதில்: Under ₹150, ₹150-300, ₹300-500 அல்லது ₹500+",
          },
          validation: "choice",
          choices: ["Under ₹150", "₹150-300", "₹300-500", "₹500+"],
          max_retries: 2,
          next: "catering_area",
        },
        {
          id: "catering_area",
          type: "collect_input",
          field: "area",
          prompt: { en: "Which area is the event in?", ta: "நிகழ்வு எந்த பகுதியில் நடைபெறும்?" },
          validation: "text",
          max_retries: 2,
          next: "catering_name",
        },
        {
          id: "catering_name",
          type: "collect_input",
          field: "name",
          prompt: { en: "What's your name?", ta: "உங்கள் பெயர் என்ன?" },
          validation: "text",
          max_retries: 2,
          next: "set_lead_catering",
        },
        {
          id: "set_lead_catering",
          type: "set_lead",
          stage: "New",
          source: "flow",
          fields_from_collected: ["event_type", "event_date", "guest_count", "food_pref", "budget_per_plate", "area", "name"],
          next: "notify_catering",
        },
        {
          id: "notify_catering",
          type: "notify_owner",
          text: {
            en: "New catering enquiry from {{contact.name}} ({{contact.phone}}): {{vars.event_type}} on {{vars.event_date}}, {{vars.guest_count}} guests, {{vars.food_pref}}, {{vars.budget_per_plate}}/plate, area {{vars.area}}.",
            ta: "{{contact.name}} ({{contact.phone}}) இடமிருந்து புதிய கேட்டரிங் விசாரணை: {{vars.event_type}} {{vars.event_date}}, {{vars.guest_count}} பேர், {{vars.food_pref}}, {{vars.budget_per_plate}}/தட்டு, பகுதி {{vars.area}}.",
          },
          next: "catering_quote_text",
        },
        {
          id: "catering_quote_text",
          type: "send_text",
          text: { en: "Thanks! Our team will send a quote shortly.", ta: "நன்றி! எங்கள் குழு விரைவில் ஒரு மதிப்பீட்டை அனுப்பும்." },
          next: "tag_catering_lead",
        },
        { id: "tag_catering_lead", type: "tag_contact", tag: "catering_lead", next: "schedule_catering_followup" },
        {
          id: "schedule_catering_followup",
          type: "schedule_template",
          template_key: "catering_follow_up",
          after: { days: 2 },
          variables_from_collected: ["name"],
          next: "schedule_feedback_request",
        },
        {
          id: "schedule_feedback_request",
          type: "schedule_template",
          template_key: "feedback_request",
          at_collected_date_offset: { field: "event_date", days: 1 },
          variables_from_collected: ["name"],
          next: "end_catering",
        },
        {
          id: "end_catering",
          type: "end",
          text: { en: "We'll be in touch soon. Thank you! 🙏", ta: "நாங்கள் விரைவில் தொடர்பு கொள்வோம். நன்றி! 🙏" },
        },
        {
          id: "festival_specials_text",
          type: "send_text",
          text: { en: "Check out our latest festival specials! Ask our staff for today's menu.", ta: "எங்கள் புதிய பண்டிகை சிறப்புகளைப் பாருங்கள்! இன்றைய மெனுவிற்கு எங்கள் பணியாளரிடம் கேளுங்கள்." },
          next: "main_menu",
        },
        {
          id: "location_timings_text",
          type: "send_text",
          text: { en: "📍 We're open 11 AM – 10 PM, all days. Ask our team for our exact address.", ta: "📍 நாங்கள் தினமும் காலை 11 முதல் இரவு 10 வரை திறந்திருக்கிறோம். முகவரிக்கு எங்கள் குழுவிடம் கேளுங்கள்." },
          next: "main_menu",
        },
      ],
    },
  ],
};

export const restaurantCateringPack: IndustryPackManifest = {
  key: "restaurant_catering",
  name: definition.name,
  description: definition.description!,
  icon: "utensils",
  isLeadBusiness: true,
  definition,
  templates: [
    {
      key: "festival_special",
      category: "MARKETING",
      header: "image",
      body: {
        en: "Festival special menu is here! 🎉 {{1}} — order now for your celebration.",
        ta: "பண்டிகை சிறப்பு மெனு வந்துவிட்டது! 🎉 {{1}} — உங்கள் கொண்டாட்டத்திற்கு இப்போதே ஆர்டர் செய்யுங்கள்.",
      },
      sampleValues: ["Pongal special thali"],
      assetFile: "festival_special.jpg",
    },
    {
      key: "weekend_special",
      category: "MARKETING",
      header: "image",
      body: {
        en: "This weekend's special: {{1}}. Reply to pre-order.",
        ta: "இந்த வார இறுதி சிறப்பு: {{1}}. முன்பதிவு செய்ய பதிலளியுங்கள்.",
      },
      sampleValues: ["Chicken biryani combo"],
      assetFile: "weekend_special.jpg",
    },
    {
      key: "catering_follow_up",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Hi {{1}}, following up on your catering enquiry. Any questions about the quote?",
        ta: "வணக்கம் {{1}}, உங்கள் கேட்டரிங் விசாரணையை பின்தொடர்கிறோம். மதிப்பீடு பற்றி ஏதேனும் கேள்விகள் உள்ளதா?",
      },
      sampleValues: ["Suresh"],
    },
    {
      key: "feedback_request",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Hi {{1}}, hope your event went well! We'd love your feedback on our catering.",
        ta: "வணக்கம் {{1}}, உங்கள் நிகழ்வு நன்றாக நடந்திருக்கும் என நம்புகிறோம்! எங்கள் கேட்டரிங் பற்றிய உங்கள் கருத்தை அறிய விரும்புகிறோம்.",
      },
      sampleValues: ["Suresh"],
    },
  ],
  defaultOffers: [],
  quickReplies: [
    { en: "What time do you close?", ta: "எத்தனை மணிக்கு மூடுவீர்கள்?" },
    { en: "Do you deliver?", ta: "டெலிவரி செய்வீர்களா?" },
    { en: "Can you do a custom menu?", ta: "தனிப்பயன் மெனு செய்ய முடியுமா?" },
    { en: "Thank you!", ta: "நன்றி!" },
  ],
  catalogCategories: [],
  leadStages: ["New", "Quote sent", "Confirmed", "Completed", "Lost"],
  seasonalIdeas: [
    { occasion: "Wedding season", month: 11, suggestedTemplateKey: "festival_special", idea: { en: "Wedding catering packages", ta: "திருமண கேட்டரிங் தொகுப்புகள்" } },
    { occasion: "Pongal", month: 1, suggestedTemplateKey: "festival_special", idea: { en: "Pongal special thali promo", ta: "பொங்கல் சிறப்பு தாலி விளம்பரம்" } },
  ],
  assetPlaceholders: ["menu.jpg", "festival_special.jpg", "weekend_special.jpg"],
};
