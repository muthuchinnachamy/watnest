/**
 * real_estate industry pack (INDUSTRY_FLOW_PACKS.md Part C.2) — a
 * lead business. Three entry flows (first_message / qr_tag /
 * ad_referral) share the identical qualify→brochure→site-visit→
 * follow-up tail, built once by `buildTail()` and reused per flow
 * (node_key is only unique within a flow — migration 010 — so the
 * same ids are safe to reuse across all three). Each flow differs
 * only in its trigger, its welcome line, and the lead's
 * `lead_source`.
 *
 * Known gaps (flagged, not silently dropped):
 * - "Tag 'hot' when the timeline is Now" needs a conditional branch
 *   on a collected value. `pack-schema.ts`'s step vocabulary has no
 *   condition/branch step (unlike the hand-built flow engine's own
 *   `condition` node type) — the timeline is still captured as a
 *   lead field (`fields_from_collected`), just not auto-tagged.
 * - "preferred location (list, editable)" / budget list editable per
 *   business (Part D3 settings) isn't wired — this v1 default uses a
 *   free-text location prompt and a fixed budget choice list.
 * - `schedule_template` jobs (day-2/day-7 follow-ups, the site-visit
 *   reminder) are NOT auto-cancelled on a later customer reply the
 *   way a `wait` node's job is, and nothing yet cancels them when a
 *   lead's stage moves to Won/Lost — that's Part D4's job ("change
 *   stage → cancels pending follow-ups"), and the "replied" half of
 *   the same requirement most naturally lives with it (one shared
 *   cancellation helper), not duplicated here.
 */

import type { PackDefinition, PackStep } from "@/lib/flows/pack-schema";
import type { IndustryPackManifest } from "./types";

type LeadSource = "flow" | "ad" | "qr";

function buildTail(source: LeadSource): PackStep[] {
  return [
    {
      id: "qualify_type",
      type: "collect_input",
      field: "property_type",
      prompt: {
        en: "What are you looking for? Reply: Plot, Villa, Apartment or Commercial",
        ta: "நீங்கள் என்ன தேடுகிறீர்கள்? பதில்: Plot, Villa, Apartment அல்லது Commercial",
      },
      validation: "choice",
      choices: ["Plot", "Villa", "Apartment", "Commercial"],
      max_retries: 2,
      next: "qualify_location",
    },
    {
      id: "qualify_location",
      type: "collect_input",
      field: "location",
      prompt: { en: "Which area/location do you prefer?", ta: "நீங்கள் விரும்பும் பகுதி/இடம் எது?" },
      validation: "text",
      max_retries: 2,
      next: "qualify_budget",
    },
    {
      id: "qualify_budget",
      type: "collect_input",
      field: "budget",
      prompt: {
        en: "What's your budget range? Reply: Under 20L, 20L to 50L, 50L to 1Cr or 1Cr+",
        ta: "உங்கள் பட்ஜெட் எவ்வளவு? பதில்: Under 20L, 20L to 50L, 50L to 1Cr அல்லது 1Cr+",
      },
      validation: "choice",
      choices: ["Under 20L", "20L to 50L", "50L to 1Cr", "1Cr+"],
      max_retries: 2,
      next: "qualify_timeline",
    },
    {
      id: "qualify_timeline",
      type: "collect_input",
      field: "timeline",
      prompt: {
        en: "When are you planning to buy? Reply: Now, Within 3 months or 6+ months",
        ta: "எப்போது வாங்க திட்டமிட்டுள்ளீர்கள்? பதில்: Now, Within 3 months அல்லது 6+ months",
      },
      validation: "choice",
      choices: ["Now", "Within 3 months", "6+ months"],
      max_retries: 2,
      next: "qualify_name",
    },
    {
      id: "qualify_name",
      type: "collect_input",
      field: "name",
      prompt: { en: "What's your name?", ta: "உங்கள் பெயர் என்ன?" },
      validation: "text",
      max_retries: 2,
      next: "set_lead_new",
    },
    {
      id: "set_lead_new",
      type: "set_lead",
      stage: "New",
      source,
      fields_from_collected: ["property_type", "location", "budget", "timeline", "name"],
      next: "send_brochure",
    },
    {
      id: "send_brochure",
      type: "send_media",
      media_type: "document",
      asset_key: "brochure.pdf",
      caption: { en: "Here's our brochure 📄", ta: "இதோ எங்கள் விவரக்குறிப்பு 📄" },
      next: "send_location_map",
    },
    {
      id: "send_location_map",
      type: "send_text",
      text: {
        en: "Ask our team for the exact location & Google Maps link anytime.",
        ta: "சரியான இடம் மற்றும் Google Maps இணைப்பிற்கு எங்கள் குழுவிடம் எப்போது வேண்டுமானாலும் கேளுங்கள்.",
      },
      next: "schedule_followup_day2",
    },
    {
      id: "schedule_followup_day2",
      type: "schedule_template",
      template_key: "brochure_follow_up",
      after: { days: 2 },
      variables_from_collected: ["name"],
      next: "schedule_followup_day7",
    },
    {
      id: "schedule_followup_day7",
      type: "schedule_template",
      template_key: "price_offer_update",
      after: { days: 7 },
      variables_from_collected: ["name"],
      next: "book_visit_prompt",
    },
    {
      id: "book_visit_prompt",
      type: "buttons",
      text: { en: "Would you like to book a site visit?", ta: "நீங்கள் தள பார்வைக்கு வர விரும்புகிறீர்களா?" },
      options: [
        { id: "yes", title: { en: "Yes, book a visit", ta: "ஆம், முன்பதிவு செய்யுங்கள்" }, next: "collect_visit_date" },
        { id: "no", title: { en: "Not now", ta: "இப்போது வேண்டாம்" }, next: "end_thanks" },
      ],
    },
    {
      id: "collect_visit_date",
      type: "collect_input",
      field: "visit_date",
      prompt: { en: "Which date works for you? (YYYY-MM-DD)", ta: "எந்த தேதி உங்களுக்கு வசதி? (YYYY-MM-DD)" },
      validation: "date",
      max_retries: 2,
      next: "collect_visit_time",
    },
    {
      id: "collect_visit_time",
      type: "collect_input",
      field: "visit_time",
      prompt: {
        en: "Preferred time slot? Reply: Morning, Afternoon or Evening",
        ta: "விருப்பமான நேரம்? பதில்: Morning, Afternoon அல்லது Evening",
      },
      validation: "choice",
      choices: ["Morning", "Afternoon", "Evening"],
      max_retries: 2,
      next: "set_lead_visit_booked",
    },
    {
      id: "set_lead_visit_booked",
      type: "set_lead",
      stage: "Visit booked",
      source,
      fields_from_collected: ["visit_date", "visit_time"],
      next: "notify_owner_visit",
    },
    {
      id: "notify_owner_visit",
      type: "notify_owner",
      text: {
        en: "Site visit booked: {{contact.name}} ({{contact.phone}}) on {{vars.visit_date}} ({{vars.visit_time}}).",
        ta: "தள பார்வை முன்பதிவு: {{contact.name}} ({{contact.phone}}) {{vars.visit_date}} ({{vars.visit_time}}).",
      },
      next: "schedule_visit_reminder",
    },
    {
      id: "schedule_visit_reminder",
      type: "schedule_template",
      template_key: "site_visit_reminder",
      at_collected_date_offset: { field: "visit_date", days: -1 },
      variables_from_collected: ["name", "visit_time"],
      next: "end_visit_booked",
    },
    {
      id: "end_visit_booked",
      type: "end",
      text: {
        en: "Great! Our team will confirm your visit shortly. See you soon!",
        ta: "அருமை! எங்கள் குழு விரைவில் உங்கள் பார்வையை உறுதிப்படுத்தும். விரைவில் சந்திப்போம்!",
      },
    },
    {
      id: "end_thanks",
      type: "end",
      text: {
        en: "No problem! Our team will reach out with more details soon.",
        ta: "பரவாயில்லை! எங்கள் குழு விரைவில் மேலும் விவரங்களுடன் தொடர்பு கொள்ளும்.",
      },
    },
  ];
}

const definition: PackDefinition = {
  key: "real_estate",
  name: { en: "Real Estate", ta: "ரியல் எஸ்டேட்" },
  description: {
    en: "Lead qualification, brochure + site-visit booking, and nurture follow-ups for real estate agents/builders.",
    ta: "ரியல் எஸ்டேட் முகவர்கள்/கட்டிடம் கட்டுபவர்களுக்கு வழிகாட்டி தகுதி, விவரக்குறிப்பு + தள பார்வை முன்பதிவு, தொடர் நடவடிக்கைகள்.",
  },
  flows: [
    {
      key: "real_estate_first_message",
      name: { en: "Real Estate — First Message", ta: "ரியல் எஸ்டேட் — முதல் செய்தி" },
      trigger: { type: "first_message" },
      active_default: true,
      steps: [
        {
          id: "welcome",
          type: "send_text",
          text: {
            en: "Hi! 👋 Thanks for reaching out. Let's find the right property for you.",
            ta: "வணக்கம்! 👋 தொடர்பு கொண்டதற்கு நன்றி. உங்களுக்கான சரியான சொத்தைக் கண்டுபிடிப்போம்.",
          },
          next: "qualify_type",
        },
        ...buildTail("flow"),
      ],
    },
    {
      key: "real_estate_qr",
      name: { en: "Real Estate — QR Code", ta: "ரியல் எஸ்டேட் — QR கோட்" },
      trigger: { type: "qr_tag", qr_tag: "property" },
      active_default: true,
      steps: [
        {
          id: "welcome",
          type: "send_text",
          text: {
            en: "Hi! 👋 Thanks for scanning our QR. Let's find the right property for you.",
            ta: "வணக்கம்! 👋 எங்கள் QR-ஐ ஸ்கேன் செய்ததற்கு நன்றி. உங்களுக்கான சரியான சொத்தைக் கண்டுபிடிப்போம்.",
          },
          next: "qualify_type",
        },
        ...buildTail("qr"),
      ],
    },
    {
      key: "real_estate_ad",
      name: { en: "Real Estate — Ad Referral", ta: "ரியல் எஸ்டேட் — விளம்பர பரிந்துரை" },
      trigger: { type: "ad_referral" },
      active_default: true,
      steps: [
        {
          id: "welcome",
          type: "send_text",
          text: {
            en: "Hi! 👋 Thanks for your interest in our project. Let's find the right property for you.",
            ta: "வணக்கம்! 👋 எங்கள் திட்டத்தில் ஆர்வம் காட்டியதற்கு நன்றி. உங்களுக்கான சரியான சொத்தைக் கண்டுபிடிப்போம்.",
          },
          next: "qualify_type",
        },
        ...buildTail("ad"),
      ],
    },
  ],
};

export const realEstatePack: IndustryPackManifest = {
  key: "real_estate",
  name: definition.name,
  description: definition.description!,
  icon: "building",
  isLeadBusiness: true,
  definition,
  templates: [
    {
      key: "new_project_launch",
      category: "MARKETING",
      header: "image",
      body: {
        en: "New project launch! 🏗️ {{1}} — starting at {{2}}. Reply to this message to know more.",
        ta: "புதிய திட்ட வெளியீடு! 🏗️ {{1}} — {{2}} முதல் தொடங்குகிறது. மேலும் அறிய இந்த செய்திக்கு பதிலளியுங்கள்.",
      },
      sampleValues: ["Green Valley Apartments", "₹45L"],
      assetFile: "new_project_launch.jpg",
    },
    {
      key: "site_visit_reminder",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Reminder: your site visit is tomorrow ({{1}}) at {{2}}. Reply if you need to reschedule.",
        ta: "நினைவூட்டல்: உங்கள் தள பார்வை நாளை ({{1}}) {{2}} மணிக்கு. மாற்ற வேண்டுமானால் பதிலளியுங்கள்.",
      },
      sampleValues: ["12 Jan", "Morning"],
    },
    {
      key: "price_offer_update",
      category: "MARKETING",
      header: "none",
      body: {
        en: "Hi {{1}}, we have a special price update on the property you enquired about. Reply to know more.",
        ta: "வணக்கம் {{1}}, நீங்கள் விசாரித்த சொத்தில் சிறப்பு விலை புதுப்பிப்பு உள்ளது. மேலும் அறிய பதிலளியுங்கள்.",
      },
      sampleValues: ["Ramesh"],
    },
    {
      key: "brochure_follow_up",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Hi {{1}}, did you get a chance to go through our brochure? Happy to answer any questions.",
        ta: "வணக்கம் {{1}}, எங்கள் விவரக்குறிப்பைப் பார்த்தீர்களா? உங்கள் கேள்விகளுக்கு பதிலளிக்க தயார்.",
      },
      sampleValues: ["Ramesh"],
    },
  ],
  defaultOffers: [],
  quickReplies: [
    { en: "Is this ready to move in?", ta: "இது உடனே குடியேற தயாரா?" },
    { en: "What's the price per sq.ft?", ta: "ஒரு sq.ft விலை என்ன?" },
    { en: "Is a loan available?", ta: "கடன் வசதி உள்ளதா?" },
    { en: "Can I visit this weekend?", ta: "இந்த வார இறுதியில் பார்க்க முடியுமா?" },
  ],
  catalogCategories: [],
  leadStages: ["New", "Contacted", "Visit booked", "Negotiation", "Won", "Lost"],
  seasonalIdeas: [
    { occasion: "New financial year", month: 4, suggestedTemplateKey: "new_project_launch", idea: { en: "New financial year home-buying push", ta: "புதிய நிதியாண்டு வீடு வாங்கும் பிரச்சாரம்" } },
    { occasion: "Diwali/Deepavali", month: 10, suggestedTemplateKey: "price_offer_update", idea: { en: "Festive season price offers", ta: "பண்டிகை பருவ விலை சலுகைகள்" } },
  ],
  assetPlaceholders: ["brochure.pdf", "new_project_launch.jpg"],
};
