/**
 * digital_marketing_agency industry pack (INDUSTRY_FLOW_PACKS.md
 * Part C.5) — the agency's own lead flow. "Agency mode" for the
 * agency to manage ITS clients' Watnest accounts is explicitly out
 * of scope per the spec; this pack is just a normal lead-business
 * pack like real_estate/restaurant_catering.
 */

import type { PackDefinition } from "@/lib/flows/pack-schema";
import type { IndustryPackManifest } from "./types";

const definition: PackDefinition = {
  key: "digital_marketing_agency",
  name: { en: "Digital Marketing Agency", ta: "டிஜிட்டல் மார்க்கெட்டிங் ஏஜென்சி" },
  description: {
    en: "Service menu, portfolio, lead qualification and free-call booking for marketing agencies.",
    ta: "மார்க்கெட்டிங் ஏஜென்சிகளுக்கு சேவை மெனு, போர்ட்ஃபோலியோ, வழிகாட்டி தகுதி மற்றும் இலவச அழைப்பு முன்பதிவு.",
  },
  flows: [
    {
      key: "digital_marketing_agency_main",
      name: { en: "Digital Marketing Agency — Main Menu", ta: "டிஜிட்டல் மார்க்கெட்டிங் ஏஜென்சி — முதன்மை மெனு" },
      trigger: { type: "first_message" },
      active_default: true,
      steps: [
        {
          id: "welcome",
          type: "send_text",
          text: { en: "Hi! 👋 Welcome. How can we help grow your business?", ta: "வணக்கம்! 👋 உங்கள் வணிகத்தை வளர்க்க எப்படி உதவலாம்?" },
          next: "main_menu",
        },
        {
          id: "main_menu",
          type: "list",
          text: { en: "Please choose an option:", ta: "தயவுசெய்து ஒரு விருப்பத்தைத் தேர்ந்தெடுக்கவும்:" },
          button_label: { en: "Menu", ta: "மெனு" },
          rows: [
            { id: "our_services", title: { en: "Our services", ta: "எங்கள் சேவைகள்" }, next: "our_services" },
            { id: "see_our_work", title: { en: "See our work", ta: "எங்கள் வேலையைப் பார்க்க" }, next: "see_our_work" },
            { id: "pricing", title: { en: "Pricing", ta: "விலை" }, next: "pricing" },
            { id: "book_call", title: { en: "Book a free call", ta: "இலவச அழைப்பை முன்பதிவு செய்யவும்" }, next: "qualify_business_type" },
            { id: "talk_to_us", title: { en: "Talk to us", ta: "எங்களிடம் பேசவும்" }, next: "talk_to_us" },
          ],
        },
        {
          id: "our_services",
          type: "send_text",
          text: {
            en: "We offer: Social media management, Google/Meta ads, Website development, WhatsApp automation, and SEO.",
            ta: "நாங்கள் வழங்குவது: சமூக ஊடக மேலாண்மை, Google/Meta விளம்பரங்கள், இணையதள உருவாக்கம், WhatsApp ஆட்டோமேஷன், மற்றும் SEO.",
          },
          next: "main_menu",
        },
        {
          id: "see_our_work",
          type: "send_media",
          media_type: "document",
          asset_key: "portfolio.pdf",
          caption: { en: "Here's a look at our recent work 📂", ta: "இதோ எங்கள் சமீபத்திய வேலையைப் பாருங்கள் 📂" },
          next: "main_menu",
        },
        {
          id: "pricing",
          type: "send_text",
          text: {
            en: "Starting prices: Social media from ₹8,000/mo, Ads management from ₹6,000/mo, Websites from ₹15,000, WhatsApp automation from ₹5,000/mo. Final pricing depends on scope — book a free call for an exact quote.",
            ta: "தொடக்க விலைகள்: சமூக ஊடகம் ₹8,000/மாதம் முதல், விளம்பர மேலாண்மை ₹6,000/மாதம் முதல், இணையதளம் ₹15,000 முதல், WhatsApp ஆட்டோமேஷன் ₹5,000/மாதம் முதல். இறுதி விலை வேலையின் அளவைப் பொறுத்தது — சரியான மதிப்பீட்டிற்கு இலவச அழைப்பை முன்பதிவு செய்யுங்கள்.",
          },
          next: "main_menu",
        },
        {
          id: "qualify_business_type",
          type: "collect_input",
          field: "business_type",
          prompt: { en: "What type of business do you run?", ta: "நீங்கள் எந்த வகையான வணிகம் நடத்துகிறீர்கள்?" },
          validation: "text",
          max_retries: 2,
          next: "qualify_service",
        },
        {
          id: "qualify_service",
          type: "collect_input",
          field: "service_needed",
          prompt: {
            en: "Which service do you need? Reply: Social media, Google/Meta ads, Website, WhatsApp automation or SEO",
            ta: "உங்களுக்கு எந்த சேவை தேவை? பதில்: Social media, Google/Meta ads, Website, WhatsApp automation அல்லது SEO",
          },
          validation: "choice",
          choices: ["Social media", "Google/Meta ads", "Website", "WhatsApp automation", "SEO"],
          max_retries: 2,
          next: "qualify_budget",
        },
        {
          id: "qualify_budget",
          type: "collect_input",
          field: "monthly_budget",
          prompt: {
            en: "What's your monthly budget? Reply: Under ₹10k, ₹10k-25k, ₹25k-50k or ₹50k+",
            ta: "உங்கள் மாத பட்ஜெட் எவ்வளவு? பதில்: Under ₹10k, ₹10k-25k, ₹25k-50k அல்லது ₹50k+",
          },
          validation: "choice",
          choices: ["Under ₹10k", "₹10k-25k", "₹25k-50k", "₹50k+"],
          max_retries: 2,
          next: "qualify_city",
        },
        {
          id: "qualify_city",
          type: "collect_input",
          field: "city",
          prompt: { en: "Which city are you in?", ta: "நீங்கள் எந்த நகரத்தில் உள்ளீர்கள்?" },
          validation: "text",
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
          source: "flow",
          fields_from_collected: ["business_type", "service_needed", "monthly_budget", "city", "name"],
          next: "book_call_prompt",
        },
        {
          id: "book_call_prompt",
          type: "buttons",
          text: { en: "Would you like to book a free call?", ta: "இலவச அழைப்பை முன்பதிவு செய்ய விரும்புகிறீர்களா?" },
          options: [
            { id: "yes", title: { en: "Yes, book a call", ta: "ஆம், முன்பதிவு செய்யுங்கள்" }, next: "collect_call_date" },
            { id: "no", title: { en: "Not now", ta: "இப்போது வேண்டாம்" }, next: "end_thanks" },
          ],
        },
        {
          id: "collect_call_date",
          type: "collect_input",
          field: "call_date",
          prompt: { en: "Which date works for the call? (YYYY-MM-DD)", ta: "அழைப்புக்கு எந்த தேதி வசதியாக இருக்கும்? (YYYY-MM-DD)" },
          validation: "date",
          max_retries: 2,
          next: "collect_call_time",
        },
        {
          id: "collect_call_time",
          type: "collect_input",
          field: "call_time",
          prompt: { en: "Preferred time slot? Reply: Morning, Afternoon or Evening", ta: "விருப்பமான நேரம்? பதில்: Morning, Afternoon அல்லது Evening" },
          validation: "choice",
          choices: ["Morning", "Afternoon", "Evening"],
          max_retries: 2,
          next: "set_lead_call_booked",
        },
        {
          id: "set_lead_call_booked",
          type: "set_lead",
          stage: "Call booked",
          source: "flow",
          fields_from_collected: ["call_date", "call_time"],
          next: "notify_owner_call",
        },
        {
          id: "notify_owner_call",
          type: "notify_owner",
          text: {
            en: "Free call booked: {{contact.name}} ({{contact.phone}}) on {{vars.call_date}} ({{vars.call_time}}). Service: {{vars.service_needed}}, budget {{vars.monthly_budget}}.",
            ta: "இலவச அழைப்பு முன்பதிவு: {{contact.name}} ({{contact.phone}}) {{vars.call_date}} ({{vars.call_time}}). சேவை: {{vars.service_needed}}, பட்ஜெட் {{vars.monthly_budget}}.",
          },
          next: "schedule_call_reminder",
        },
        {
          id: "schedule_call_reminder",
          type: "schedule_template",
          template_key: "call_reminder",
          at_collected_date_offset: { field: "call_date", days: -1 },
          variables_from_collected: ["name", "call_time"],
          next: "schedule_case_study",
        },
        {
          id: "schedule_case_study",
          type: "schedule_template",
          template_key: "case_study_share",
          after: { days: 2 },
          variables_from_collected: ["name"],
          next: "schedule_free_audit",
        },
        {
          id: "schedule_free_audit",
          type: "schedule_template",
          template_key: "free_audit_offer",
          after: { days: 7 },
          variables_from_collected: ["name"],
          next: "end_call_booked",
        },
        {
          id: "end_call_booked",
          type: "end",
          text: { en: "Great! We'll call you at the time you picked. Talk soon! 📞", ta: "அருமை! நீங்கள் தேர்ந்தெடுத்த நேரத்தில் உங்களை அழைப்போம். விரைவில் பேசுவோம்! 📞" },
        },
        {
          id: "end_thanks",
          type: "end",
          text: { en: "No problem! Feel free to reach out whenever you're ready.", ta: "பரவாயில்லை! நீங்கள் தயாரானதும் எங்களைத் தொடர்பு கொள்ளுங்கள்." },
        },
        {
          id: "talk_to_us",
          type: "handover_to_staff",
          text: { en: "Connecting you to our team now.", ta: "உங்களை எங்கள் குழுவிடம் இணைக்கிறோம்." },
        },
      ],
    },
  ],
};

export const digitalMarketingAgencyPack: IndustryPackManifest = {
  key: "digital_marketing_agency",
  name: definition.name,
  description: definition.description!,
  icon: "megaphone",
  isLeadBusiness: true,
  definition,
  templates: [
    {
      key: "free_audit_offer",
      category: "MARKETING",
      header: "none",
      body: {
        en: "Hi {{1}}, we'd love to do a free marketing audit for your business. Reply YES to claim it.",
        ta: "வணக்கம் {{1}}, உங்கள் வணிகத்திற்கு இலவச மார்க்கெட்டிங் ஆடிட் செய்ய விரும்புகிறோம். பெற YES என பதிலளியுங்கள்.",
      },
      sampleValues: ["Arun"],
    },
    {
      key: "case_study_share",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Hi {{1}}, thought you'd like this case study on how we grew a business like yours. Want to see it?",
        ta: "வணக்கம் {{1}}, உங்களைப் போன்ற வணிகத்தை நாங்கள் எப்படி வளர்த்தோம் என்ற இந்த கேஸ் ஸ்டடி உங்களுக்குப் பிடிக்கும் என நினைக்கிறேன். பார்க்க விரும்புகிறீர்களா?",
      },
      sampleValues: ["Arun"],
    },
    {
      key: "call_reminder",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Reminder: your free call with us is tomorrow ({{1}}) at {{2}}. Reply if you need to reschedule.",
        ta: "நினைவூட்டல்: எங்களுடனான உங்கள் இலவச அழைப்பு நாளை ({{1}}) {{2}} மணிக்கு. மாற்ற வேண்டுமானால் பதிலளியுங்கள்.",
      },
      sampleValues: ["12 Jan", "Morning"],
    },
    {
      key: "new_service_launch",
      category: "MARKETING",
      header: "image",
      body: {
        en: "New service launch! 🚀 We now offer {{1}}. Reply to learn more.",
        ta: "புதிய சேவை தொடக்கம்! 🚀 இப்போது {{1}} வழங்குகிறோம். மேலும் அறிய பதிலளியுங்கள்.",
      },
      sampleValues: ["AI-powered WhatsApp automation"],
      assetFile: "new_service_launch.jpg",
    },
  ],
  defaultOffers: [],
  quickReplies: [
    { en: "Can you share some case studies?", ta: "சில கேஸ் ஸ்டடிகளைப் பகிர முடியுமா?" },
    { en: "What's included in the package?", ta: "தொகுப்பில் என்ன அடங்கியுள்ளது?" },
    { en: "How soon can you start?", ta: "எவ்வளவு சீக்கிரம் தொடங்க முடியும்?" },
  ],
  catalogCategories: [],
  leadStages: ["New", "Call booked", "Proposal sent", "Won", "Lost"],
  seasonalIdeas: [
    { occasion: "New financial year", month: 4, suggestedTemplateKey: "free_audit_offer", idea: { en: "New-year marketing audit push", ta: "புதிய ஆண்டு மார்க்கெட்டிங் ஆடிட் பிரச்சாரம்" } },
    { occasion: "Festive season", month: 10, suggestedTemplateKey: "new_service_launch", idea: { en: "Festive-season ad campaign offer", ta: "பண்டிகை பருவ விளம்பர பிரச்சார சலுகை" } },
  ],
  assetPlaceholders: ["portfolio.pdf", "new_service_launch.jpg"],
};
