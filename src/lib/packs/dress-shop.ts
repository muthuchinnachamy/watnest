/**
 * dress_shop industry pack (INDUSTRY_FLOW_PACKS.md Part C.1).
 *
 * Known simplification: the spec describes a fully nested browse —
 * tap a category, see that category's products, tap a specific
 * product, then "Interested". `show_catalog` (Part B) is v1-flat: one
 * flat list per call, every row advancing to the same `next`, no
 * per-product branching. So "Shop by category" and "New arrivals"
 * both just show a catalog list and then ask "interested in
 * something you saw?" generically, rather than branching per item —
 * same limitation already flagged in STATUS.md for Part B, not new
 * here. The photo-enquiry path the spec also describes ("customer
 * sends a photo with no active session" triggers a tag+reply+
 * handoff) needs an image-kind entry trigger, which `findEntryFlow`
 * doesn't support yet (only text/button_id) — deferred, flagged in
 * STATUS.md rather than silently dropped.
 */

import type { PackDefinition } from "@/lib/flows/pack-schema";
import type { IndustryPackManifest } from "./types";

const definition: PackDefinition = {
  key: "dress_shop",
  name: { en: "Dress Shop", ta: "துணிக்கடை" },
  description: {
    en: "New arrivals, catalog browsing, offers and staff handoff for clothing & boutique stores.",
    ta: "புதிய வரவுகள், கேட்லாக் பார்வை, சலுகைகள் மற்றும் பணியாளர் உதவி ஆடை கடைகளுக்கு.",
  },
  flows: [
    {
      key: "dress_shop_main",
      name: { en: "Dress Shop — Main Menu", ta: "துணிக்கடை — முதன்மை மெனு" },
      trigger: { type: "first_message" },
      active_default: true,
      steps: [
        {
          id: "welcome",
          type: "send_text",
          text: { en: "Welcome! 👋 How can we help you today?", ta: "வணக்கம்! 👋 இன்று நாங்கள் உங்களுக்கு எப்படி உதவலாம்?" },
          next: "main_menu",
        },
        {
          id: "main_menu",
          type: "list",
          text: { en: "Please choose an option:", ta: "தயவுசெய்து ஒரு விருப்பத்தைத் தேர்ந்தெடுக்கவும்:" },
          button_label: { en: "Menu", ta: "மெனு" },
          rows: [
            { id: "new_arrivals", title: { en: "New arrivals", ta: "புதிய வரவுகள்" }, next: "show_new_arrivals" },
            { id: "shop_by_category", title: { en: "Shop by category", ta: "வகை வாரியாக பார்க்க" }, next: "show_categories" },
            { id: "offers", title: { en: "Offers", ta: "சலுகைகள்" }, next: "show_offer" },
            { id: "store_info", title: { en: "Store location & timings", ta: "கடை முகவரி & நேரம்" }, next: "store_info_text" },
            { id: "talk_to_staff", title: { en: "Talk to staff", ta: "பணியாளரிடம் பேசவும்" }, next: "handoff_talk_staff" },
          ],
        },
        { id: "show_new_arrivals", type: "show_catalog", category: "new_arrivals", next: "interested_prompt" },
        { id: "show_categories", type: "show_catalog", next: "interested_prompt" },
        {
          id: "interested_prompt",
          type: "buttons",
          text: { en: "Interested in something you saw?", ta: "நீங்கள் பார்த்தது பிடித்திருக்கிறதா?" },
          options: [
            { id: "yes", title: { en: "Yes, tell me more", ta: "ஆம், மேலும் சொல்லுங்கள்" }, next: "collect_size" },
            { id: "no", title: { en: "Just browsing", ta: "வெறும் பார்வை தான்" }, next: "main_menu" },
          ],
        },
        {
          id: "collect_size",
          type: "collect_input",
          field: "size",
          prompt: { en: "What size do you need?", ta: "உங்களுக்கு என்ன அளவு வேண்டும்?" },
          validation: "choice",
          choices: ["XS", "S", "M", "L", "XL", "XXL", "Free size"],
          max_retries: 2,
          next: "collect_colour",
        },
        {
          id: "collect_colour",
          type: "collect_input",
          field: "colour",
          prompt: { en: "Any preferred colour?", ta: "விருப்பமான நிறம் ஏதேனும் உள்ளதா?" },
          validation: "text",
          max_retries: 2,
          next: "notify_staff_enquiry",
        },
        {
          id: "notify_staff_enquiry",
          type: "notify_owner",
          text: {
            en: "New enquiry from {{contact.name}} ({{contact.phone}}) — size {{vars.size}}, colour {{vars.colour}}.",
            ta: "{{contact.name}} ({{contact.phone}}) இடமிருந்து புதிய விசாரணை — அளவு {{vars.size}}, நிறம் {{vars.colour}}.",
          },
          next: "handoff_enquiry",
        },
        {
          id: "handoff_enquiry",
          type: "handover_to_staff",
          text: {
            en: "Thanks! Our staff will get back to you shortly with details and pricing.",
            ta: "நன்றி! எங்கள் பணியாளர் விரைவில் விவரங்கள் மற்றும் விலையுடன் உங்களைத் தொடர்பு கொள்வார்.",
          },
        },
        { id: "show_offer", type: "send_offer", offer_key: "welcome10", next: "main_menu" },
        {
          id: "store_info_text",
          type: "send_text",
          text: {
            en: "📍 Visit us during 10 AM – 9 PM, Mon–Sat. Ask the team for our exact address and Google Maps link.",
            ta: "📍 திங்கள்–சனி காலை 10 முதல் இரவு 9 வரை எங்களை சந்திக்கலாம். முகவரி மற்றும் Google Maps இணைப்பிற்கு எங்கள் குழுவிடம் கேளுங்கள்.",
          },
          next: "main_menu",
        },
        {
          id: "handoff_talk_staff",
          type: "handover_to_staff",
          text: { en: "Connecting you to our team now.", ta: "உங்களை எங்கள் குழுவிடம் இணைக்கிறோம்." },
        },
      ],
    },
  ],
};

export const dressShopPack: IndustryPackManifest = {
  key: "dress_shop",
  name: definition.name,
  description: definition.description!,
  icon: "shirt",
  isLeadBusiness: false,
  definition,
  templates: [
    {
      key: "new_arrivals",
      category: "MARKETING",
      header: "image",
      body: {
        en: "New arrivals just in! 🛍️ Check out our latest {{1}} collection — visit us or reply to this message.",
        ta: "புதிய வரவுகள் வந்துள்ளன! 🛍️ எங்கள் புதிய {{1}} தொகுப்பைப் பாருங்கள் — எங்களைச் சந்தியுங்கள் அல்லது இந்த செய்திக்கு பதிலளியுங்கள்.",
      },
      sampleValues: ["saree"],
      assetFile: "new_arrivals.jpg",
    },
    {
      key: "festival_sale",
      category: "MARKETING",
      header: "image",
      body: {
        en: "🎉 Festival Sale is on! Flat {{1}}% off storewide till {{2}}. Don't miss out.",
        ta: "🎉 பண்டிகை தள்ளுபடி தொடங்கியது! {{2}} வரை அனைத்து பொருட்களிலும் {{1}}% தள்ளுபடி. தவறவிடாதீர்கள்.",
      },
      sampleValues: ["20", "31 Jan"],
      assetFile: "festival_sale.jpg",
    },
    {
      key: "back_in_stock",
      category: "UTILITY",
      header: "none",
      body: {
        en: "Good news {{1}}! The {{2}} you asked about is back in stock. Reply to reserve yours.",
        ta: "{{1}}, நல்ல செய்தி! நீங்கள் கேட்ட {{2}} மீண்டும் கிடைக்கிறது. ஒதுக்க வைக்க பதிலளியுங்கள்.",
      },
      sampleValues: ["Priya", "blue saree"],
    },
    {
      key: "wedding_collection_invite",
      category: "MARKETING",
      header: "image",
      body: {
        en: "Wedding season is here! 💍 Explore our new wedding collection — visit the store or reply for a catalog.",
        ta: "திருமண பருவம் வந்துவிட்டது! 💍 எங்கள் புதிய திருமண தொகுப்பைப் பாருங்கள் — கடைக்கு வாருங்கள் அல்லது கேட்லாக் கேட்க பதிலளியுங்கள்.",
      },
      assetFile: "wedding_collection.jpg",
    },
  ],
  defaultOffers: [
    {
      key: "welcome10",
      title: { en: "Welcome offer", ta: "வரவேற்பு சலுகை" },
      discountText: { en: "10% off your first purchase", ta: "உங்கள் முதல் வாங்குதலில் 10% தள்ளுபடி" },
      expiryDays: 30,
    },
  ],
  quickReplies: [
    { en: "What's the price?", ta: "விலை என்ன?" },
    { en: "Do you have this in my size?", ta: "இது என் அளவில் இருக்கிறதா?" },
    { en: "Can I get a video of this?", ta: "இதன் வீடியோ கிடைக்குமா?" },
    { en: "Do you deliver?", ta: "டெலிவரி செய்வீர்களா?" },
    { en: "Is this available in other colours?", ta: "வேறு நிறங்களில் கிடைக்குமா?" },
    { en: "Thank you!", ta: "நன்றி!" },
  ],
  catalogCategories: ["Sarees", "Kurti/Chudidar", "Kids wear", "Men's wear", "Wedding collection"],
  seasonalIdeas: [
    { occasion: "Pongal", month: 1, suggestedTemplateKey: "festival_sale", idea: { en: "Pongal sale on traditional wear", ta: "பொங்கல் சலுகை பாரம்பரிய ஆடைகளில்" } },
    { occasion: "Aadi sale", month: 7, suggestedTemplateKey: "festival_sale", idea: { en: "Aadi month discount sale", ta: "ஆடி மாத தள்ளுபடி சலுகை" } },
    { occasion: "Deepavali", month: 10, suggestedTemplateKey: "festival_sale", idea: { en: "Deepavali new collection launch", ta: "தீபாவளி புதிய தொகுப்பு வெளியீடு" } },
    { occasion: "Wedding season", month: 11, suggestedTemplateKey: "wedding_collection_invite", idea: { en: "Wedding collection push", ta: "திருமண தொகுப்பு பிரச்சாரம்" } },
    { occasion: "School reopening", month: 6, suggestedTemplateKey: "new_arrivals", idea: { en: "Kids wear for school reopening", ta: "பள்ளி திறப்புக்கான குழந்தைகள் ஆடைகள்" } },
  ],
  assetPlaceholders: ["new_arrivals.jpg", "festival_sale.jpg", "wedding_collection.jpg"],
};
