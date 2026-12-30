/**
 * grocery industry pack (INDUSTRY_FLOW_PACKS.md Part C.3).
 *
 * Known gaps (flagged, not silently dropped):
 * - `collect_input` only validates a TEXT reply — "type your items or
 *   send a photo of your list" (photo accepted too) isn't something
 *   the current step vocabulary can express; the items prompt here
 *   asks for typed text only.
 * - Delivery-area matching against a business-configured list, and
 *   showing the business's own UPI ID/QR (Part D3 settings fields),
 *   aren't wired — this v1 default just collects the area as free
 *   text and tells the customer to check the shop's configured
 *   payment details.
 * - "monthly_kit_reminder on the 1st of every month to contacts
 *   tagged 'monthly_kit'" is a recurring BROADCAST, not a per-run
 *   flow step — `flow_scheduled_jobs` only schedules jobs relative to
 *   one flow run (`wait`/`schedule_template`), there's no "run this
 *   on the 1st of every month for every tagged contact" primitive
 *   yet. The flow still has the opt-in button (tags 'monthly_kit');
 *   the actual monthly send needs a new recurring-campaign mechanism,
 *   deferred.
 */

import type { PackDefinition } from "@/lib/flows/pack-schema";
import type { IndustryPackManifest } from "./types";

const definition: PackDefinition = {
  key: "grocery",
  name: { en: "Grocery Store", ta: "மளிகை கடை" },
  description: {
    en: "Weekly offers, ordering, monthly kit opt-in and delivery info for grocery/kirana stores.",
    ta: "வாராந்திர சலுகைகள், ஆர்டர், மாதாந்திர கிட் சேர்க்கை மற்றும் டெலிவரி தகவல் மளிகை கடைகளுக்கு.",
  },
  flows: [
    {
      key: "grocery_main",
      name: { en: "Grocery — Main Menu", ta: "மளிகை — முதன்மை மெனு" },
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
            { id: "offers", title: { en: "This week's offers", ta: "இந்த வார சலுகைகள்" }, next: "show_offer" },
            { id: "order_now", title: { en: "Order now", ta: "இப்போது ஆர்டர் செய்யவும்" }, next: "collect_items" },
            { id: "monthly_kit", title: { en: "Monthly kit", ta: "மாதாந்திர கிட்" }, next: "monthly_kit_prompt" },
            { id: "delivery_info", title: { en: "Delivery areas & timings", ta: "டெலிவரி பகுதிகள் & நேரம்" }, next: "delivery_info_text" },
            { id: "talk_to_shop", title: { en: "Talk to shop", ta: "கடையிடம் பேசவும்" }, next: "talk_to_shop" },
          ],
        },
        { id: "show_offer", type: "send_offer", offer_key: "weekly10", next: "main_menu" },
        {
          id: "collect_items",
          type: "collect_input",
          field: "items",
          prompt: {
            en: "Type your shopping list, one item per line.",
            ta: "உங்கள் பொருட்களின் பட்டியலை ஒவ்வொரு வரியிலும் தட்டச்சு செய்யவும்.",
          },
          validation: "any",
          max_retries: 2,
          next: "delivery_or_pickup",
        },
        {
          id: "delivery_or_pickup",
          type: "buttons",
          text: { en: "Delivery or pickup?", ta: "டெலிவரியா அல்லது பிக்அப்பா?" },
          options: [
            { id: "delivery", title: { en: "Delivery", ta: "டெலிவரி" }, next: "collect_area" },
            { id: "pickup", title: { en: "Pickup", ta: "பிக்அப்" }, next: "notify_order_pickup" },
          ],
        },
        {
          id: "collect_area",
          type: "collect_input",
          field: "area",
          prompt: {
            en: "Which area should we deliver to? (we'll confirm if it's outside our usual zone)",
            ta: "எந்த பகுதிக்கு டெலிவரி செய்ய வேண்டும்? (எங்கள் வழக்கமான பகுதிக்கு வெளியே என்றால் உறுதிப்படுத்துவோம்)",
          },
          validation: "text",
          max_retries: 2,
          next: "notify_order_delivery",
        },
        {
          id: "notify_order_delivery",
          type: "notify_owner",
          text: {
            en: "New delivery order from {{contact.name}} ({{contact.phone}}), area: {{vars.area}}. Items: {{vars.items}}",
            ta: "{{contact.name}} ({{contact.phone}}) இடமிருந்து புதிய டெலிவரி ஆர்டர், பகுதி: {{vars.area}}. பொருட்கள்: {{vars.items}}",
          },
          next: "order_received_delivery",
        },
        {
          id: "notify_order_pickup",
          type: "notify_owner",
          text: {
            en: "New pickup order from {{contact.name}} ({{contact.phone}}). Items: {{vars.items}}",
            ta: "{{contact.name}} ({{contact.phone}}) இடமிருந்து புதிய பிக்அப் ஆர்டர். பொருட்கள்: {{vars.items}}",
          },
          next: "order_received_pickup",
        },
        {
          id: "order_received_delivery",
          type: "send_text",
          text: {
            en: "Order received! 🛒 Pay via our UPI (ask us for the QR) or pay on delivery. We'll confirm the delivery time shortly.",
            ta: "ஆர்டர் பெறப்பட்டது! 🛒 எங்கள் UPI மூலம் (QR கேளுங்கள்) அல்லது டெலிவரியின் போது செலுத்தலாம். டெலிவரி நேரத்தை விரைவில் உறுதிப்படுத்துவோம்.",
          },
          next: "tag_customer",
        },
        {
          id: "order_received_pickup",
          type: "send_text",
          text: {
            en: "Order received! 🛒 We'll let you know once it's ready for pickup.",
            ta: "ஆர்டர் பெறப்பட்டது! 🛒 பிக்அப்பிற்கு தயாரானதும் தெரிவிப்போம்.",
          },
          next: "tag_customer",
        },
        { id: "tag_customer", type: "tag_contact", tag: "customer", next: "main_menu" },
        {
          id: "monthly_kit_prompt",
          type: "buttons",
          text: {
            en: "Would you like to join our Monthly Kit — a fixed grocery kit delivered every month?",
            ta: "எங்கள் மாதாந்திர கிட்டில் சேர விரும்புகிறீர்களா — ஒவ்வொரு மாதமும் டெலிவரி செய்யப்படும் நிலையான மளிகை கிட்?",
          },
          options: [
            { id: "yes", title: { en: "Yes, sign me up", ta: "ஆம், சேர்க்கவும்" }, next: "tag_monthly_kit" },
            { id: "no", title: { en: "Not now", ta: "இப்போது வேண்டாம்" }, next: "main_menu" },
          ],
        },
        { id: "tag_monthly_kit", type: "tag_contact", tag: "monthly_kit", next: "monthly_kit_confirm" },
        {
          id: "monthly_kit_confirm",
          type: "send_text",
          text: { en: "You're in! We'll remind you every month. 🎉", ta: "நீங்கள் சேர்க்கப்பட்டீர்கள்! ஒவ்வொரு மாதமும் நினைவூட்டுவோம். 🎉" },
          next: "main_menu",
        },
        {
          id: "delivery_info_text",
          type: "send_text",
          text: {
            en: "We deliver daily, 9 AM – 8 PM. Ask us for our exact delivery areas.",
            ta: "நாங்கள் தினமும் காலை 9 முதல் இரவு 8 வரை டெலிவரி செய்கிறோம். சரியான டெலிவரி பகுதிகளுக்கு எங்களிடம் கேளுங்கள்.",
          },
          next: "main_menu",
        },
        {
          id: "talk_to_shop",
          type: "handover_to_staff",
          text: { en: "Connecting you to our team now.", ta: "உங்களை எங்கள் குழுவிடம் இணைக்கிறோம்." },
        },
      ],
    },
  ],
};

export const groceryPack: IndustryPackManifest = {
  key: "grocery",
  name: definition.name,
  description: definition.description!,
  icon: "shopping-basket",
  isLeadBusiness: false,
  definition,
  templates: [
    {
      key: "weekly_offers",
      category: "MARKETING",
      header: "image",
      body: {
        en: "This week's offers are here! 🛒 {{1}} — valid till {{2}}. Reply ORDER to place your order.",
        ta: "இந்த வார சலுகைகள் வந்துள்ளன! 🛒 {{1}} — {{2}} வரை செல்லுபடியாகும். ஆர்டர் செய்ய ORDER என பதிலளியுங்கள்.",
      },
      sampleValues: ["10% off on rice & oils", "Sunday"],
      assetFile: "weekly_offers.jpg",
    },
    {
      key: "order_ready",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Hi {{1}}, your order is ready for {{2}}. Total: {{3}}.",
        ta: "வணக்கம் {{1}}, உங்கள் ஆர்டர் {{2}}க்கு தயாராக உள்ளது. மொத்தம்: {{3}}.",
      },
      sampleValues: ["Kumar", "pickup", "₹450"],
    },
    {
      key: "monthly_kit_reminder",
      category: "MARKETING",
      header: "none",
      body: {
        en: "It's that time of the month! 📦 Reply YES to confirm your Monthly Kit delivery this week.",
        ta: "இந்த மாதத்திற்கான நேரம் வந்துவிட்டது! 📦 இந்த வாரம் உங்கள் மாதாந்திர கிட் டெலிவரியை உறுதிப்படுத்த YES என பதிலளியுங்கள்.",
      },
    },
    {
      key: "festival_special",
      category: "MARKETING",
      header: "image",
      body: {
        en: "Festival special offers! 🎉 {{1}} — grab yours before stock runs out.",
        ta: "பண்டிகை சிறப்பு சலுகைகள்! 🎉 {{1}} — கையிருப்பு தீருவதற்கு முன் வாங்குங்கள்.",
      },
      sampleValues: ["Pongal sweets & oil combo"],
      assetFile: "festival_special.jpg",
    },
  ],
  defaultOffers: [
    {
      key: "weekly10",
      title: { en: "Weekly offer", ta: "வார சலுகை" },
      discountText: { en: "10% off this week's selected items", ta: "இந்த வார தேர்ந்தெடுக்கப்பட்ட பொருட்களில் 10% தள்ளுபடி" },
      expiryDays: 7,
    },
  ],
  quickReplies: [
    { en: "Is this in stock?", ta: "இது கையிருப்பில் உள்ளதா?" },
    { en: "What's today's price?", ta: "இன்றைய விலை என்ன?" },
    { en: "Can you deliver today?", ta: "இன்று டெலிவரி செய்ய முடியுமா?" },
    { en: "Thank you!", ta: "நன்றி!" },
  ],
  catalogCategories: [],
  seasonalIdeas: [
    { occasion: "Pongal", month: 1, suggestedTemplateKey: "festival_special", idea: { en: "Pongal grocery kit", ta: "பொங்கல் மளிகை கிட்" } },
    { occasion: "Aadi", month: 7, suggestedTemplateKey: "weekly_offers", idea: { en: "Aadi month offers", ta: "ஆடி மாத சலுகைகள்" } },
    { occasion: "Deepavali", month: 10, suggestedTemplateKey: "festival_special", idea: { en: "Deepavali sweets & oil", ta: "தீபாவளி இனிப்புகள் & எண்ணெய்" } },
    { occasion: "Christmas/New Year", month: 12, suggestedTemplateKey: "festival_special", idea: { en: "Year-end stock-up offers", ta: "ஆண்டு இறுதி கையிருப்பு சலுகைகள்" } },
  ],
  assetPlaceholders: ["weekly_offers.jpg", "festival_special.jpg"],
};
