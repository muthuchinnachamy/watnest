export interface Profile {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  avatar_url?: string;
  role: string;
  /**
   * Opted-in beta feature keys for this account. The column survives
   * for future beta gates; no current feature reads it (Flows was
   * the last user and went to soft-GA in PR #134). Defaults to `[]`
   * for every profile; toggled per-account via a direct UPDATE on
   * the `profiles` row.
   */
  beta_features?: string[];
  created_at: string;
}

export type OptInStatus = 'pending' | 'yes' | 'no';

/** Where a contact's consent decision was captured — kept in sync with
 *  CONSENT_SOURCES in src/lib/contacts/consent.ts. */
export type OptInSource =
  | 'qr'
  | 'link'
  | 'keyword'
  | 'broadcast_yes'
  | 'import'
  | 'manual'
  | 'bill'
  | 'referral';

export interface Contact {
  id: string;
  user_id: string;
  phone: string;
  name?: string;
  email?: string;
  company?: string;
  avatar_url?: string;
  opt_in_status: OptInStatus;
  opt_in_at?: string;
  opt_out_at?: string;
  opt_in_source?: OptInSource;
  /** Placement within opt_in_source — e.g. which QR standee
   *  (counter/bill/poster/instagram/custom) for source='qr'. See
   *  migration 016. */
  opt_in_channel?: string;
  consent_text?: string;
  tenant_id?: string;
  created_at: string;
  updated_at: string;
}

export type ConsentEventType = 'opt_in' | 'opt_out' | 'reset';

export interface ContactConsentEvent {
  id: string;
  user_id: string;
  tenant_id?: string;
  contact_id: string | null;
  event: ConsentEventType;
  source?: string;
  channel?: string;
  consent_text?: string;
  raw_message_id?: string;
  created_at: string;
}

export interface Tag {
  id: string;
  user_id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface ContactTag {
  id: string;
  contact_id: string;
  tag_id: string;
}

export interface CustomField {
  id: string;
  user_id: string;
  field_name: string;
  field_type: string;
  field_options?: Record<string, unknown>;
  created_at: string;
}

export interface ContactCustomValue {
  id: string;
  contact_id: string;
  custom_field_id: string;
  value?: string;
}

export interface ContactNote {
  id: string;
  contact_id: string;
  user_id: string;
  note_text: string;
  created_at: string;
}

export type ConversationStatus = 'open' | 'pending' | 'closed';

export interface Conversation {
  id: string;
  user_id: string;
  contact_id: string;
  status: ConversationStatus;
  assigned_agent_id?: string;
  last_message_text?: string;
  last_message_at?: string;
  unread_count: number;
  created_at: string;
  updated_at: string;
  contact?: Contact;
}

export type SenderType = 'customer' | 'agent' | 'bot';
export type ContentType =
  | 'text'
  | 'image'
  | 'document'
  | 'audio'
  | 'video'
  | 'location'
  | 'template'
  /** Customer tapped a reply button or list row on a message we sent. */
  | 'interactive';
export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface Message {
  id: string;
  conversation_id: string;
  sender_type: SenderType;
  sender_id?: string;
  content_type: ContentType;
  content_text?: string;
  media_url?: string;
  template_name?: string;
  message_id?: string;
  status: MessageStatus;
  created_at: string;
  reply_to_message_id?: string;
  /**
   * Only set when `content_type === 'interactive'` — the stable id of
   * the button or list row the customer tapped. The Flows engine uses
   * this to route the next node; the inbox bubble uses it as a styling
   * cue (renders with a "↩ button reply" affordance).
   */
  interactive_reply_id?: string;
  /**
   * Only set on an OUTBOUND interactive message (sender_type='bot') —
   * the button/list-row labels it offered, for rendering as read-only
   * chips (migration 043). NULL for an inbound tap, which has no
   * options of its own to show (interactive_reply_id covers that).
   */
  interactive_options?: string[] | null;
  /** Meta's error detail on a 'failed' status — migration 025. */
  error_code?: string | null;
  error_title?: string | null;
  error_detail?: string | null;
  error_raw?: unknown;
}

export type ReactionActor = 'customer' | 'agent';

export interface MessageReaction {
  id: string;
  message_id: string;
  conversation_id: string;
  actor_type: ReactionActor;
  actor_id?: string;
  emoji: string;
  created_at: string;
}

export interface WhatsAppConfig {
  id: string;
  user_id: string;
  phone_number_id: string;
  waba_id?: string;
  access_token: string;
  verify_token?: string;
  status: 'connected' | 'disconnected';
  connected_at?: string;
  /** Shown in built-in consent reply templates (e.g. "You're
   *  unsubscribed from {shop} offers"). Falls back to the profile's
   *  full_name, then a generic string, when unset — see
   *  src/lib/contacts/consent-settings.ts. */
  business_name?: string;
}

/** Per-user overrides for the built-in STOP/START keyword lists and
 *  reply texts (Settings → Consent). Empty array / null column means
 *  "use the platform default" — see DEFAULT_CONSENT_KEYWORDS in
 *  src/lib/contacts/consent-keywords.ts and DEFAULT_CONSENT_REPLIES
 *  in src/lib/contacts/consent-settings.ts. */
export interface ConsentSettings {
  id: string;
  user_id: string;
  tenant_id?: string;
  opt_out_keywords: string[];
  opt_in_keywords: string[];
  opt_out_reply_en?: string;
  opt_out_reply_ta?: string;
  opt_in_reply_en?: string;
  opt_in_reply_ta?: string;
  /** QR standee opt-in flow (T4) — see migration 016. */
  qr_welcome_en?: string;
  qr_welcome_ta?: string;
  qr_already_subscribed_en?: string;
  qr_already_subscribed_ta?: string;
  standee_headline_en?: string;
  standee_headline_ta?: string;
  /** Broadcast consent guard (T5) — see migration 017. */
  broadcast_frequency_cap: number;
  marketing_rate: number;
  /** Default worker send rate (msg/s), snapshotted onto new
   *  broadcasts' rate_per_second at creation (T6). 1-20, default 10.
   *  See migration 018. */
  send_rate_per_second: number;
  created_at: string;
  updated_at: string;
}

export interface MessageTemplate {
  id: string;
  user_id: string;
  name: string;
  category: 'Marketing' | 'Utility' | 'Authentication';
  language?: string;
  header_type?: 'text' | 'image' | 'video' | 'document';
  header_content?: string;
  body_text: string;
  footer_text?: string;
  buttons?: Record<string, unknown>[];
  status?: 'Draft' | 'Pending' | 'Approved' | 'Rejected' | 'Paused' | 'Disabled' | 'Pending_deletion';
  meta_template_id?: string | null;
  rejection_reason?: string | null;
  quality_score?: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN' | null;
  created_at: string;
}

export interface Pipeline {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
}

export interface PipelineStage {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  color: string;
  created_at: string;
}

export type DealStatus = 'open' | 'won' | 'lost';

export interface Deal {
  id: string;
  user_id: string;
  pipeline_id: string;
  stage_id: string;
  /**
   * Nullable after migration 004 — becomes NULL when the referenced
   * contact is deleted (ON DELETE SET NULL). History preserved.
   */
  contact_id: string | null;
  conversation_id?: string;
  assigned_to?: string;
  title: string;
  value: number;
  currency?: string;
  notes?: string;
  expected_close_date?: string;
  status?: DealStatus;
  created_at: string;
  updated_at?: string;
  contact?: Contact;
  stage?: PipelineStage;
  assignee?: Profile;
}

/** 'queued'/'paused'/'cancelled' (T6) — queue-backed worker send.
 *  See migration 018. */
export type BroadcastStatus =
  | 'draft'
  | 'scheduled'
  | 'queued'
  | 'sending'
  | 'paused'
  | 'cancelled'
  | 'sent'
  | 'failed';
/** 'skipped_no_consent' (T5) — the send-time guard refused to send
 *  because the contact's opt_in_status wasn't 'yes' at send time
 *  (e.g. a mid-broadcast STOP). See migration 017.
 *  'queued'/'sending'/'cancelled' (T6) — queue-backed worker send,
 *  claimed via claim_broadcast_recipients(). See migration 018. */
export type RecipientStatus =
  | 'pending'
  | 'queued'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'replied'
  | 'failed'
  | 'skipped_no_consent'
  | 'cancelled';

export interface Broadcast {
  id: string;
  user_id: string;
  name: string;
  template_name: string;
  template_language: string;
  template_variables?: Record<string, unknown>;
  audience_filter?: Record<string, unknown>;
  scheduled_at?: string;
  /** The image chosen in the wizard for an IMAGE-header template,
   *  uploaded once at broadcast creation (T7) — see migration 019.
   *  Supabase Storage public URL, kept for preview/history. */
  header_image_url?: string;
  /** Meta's media id for the same image, reused for every
   *  recipient's send (T7). See migration 019. */
  header_media_id?: string;
  /** Quick-reply button config (T8) — NULL means no button attached.
   *  See migration 020 and src/lib/broadcasts/button-actions.ts. */
  button_action?: ButtonAction;
  /** claim_offer only — codes are "<prefix>-<4 digits>". */
  offer_code_prefix?: string;
  /** claim_offer only — a tap after this time gets a polite
   *  "offer ended" reply instead of a new code. */
  action_valid_until?: string;
  /** Reply template — {name}/{shop}/{code}/{date} placeholders.
   *  Falls back to a sensible per-action default when unset. */
  action_reply_en?: string;
  action_reply_ta?: string;
  status: BroadcastStatus;
  /** Snapshotted from consent_settings.send_rate_per_second at
   *  creation (T6) — a later Settings change doesn't retroactively
   *  move an in-flight broadcast's throttle. 1-20. See migration 018. */
  rate_per_second: number;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  replied_count: number;
  failed_count: number;
  created_at: string;
}

export interface BroadcastRecipient {
  id: string;
  broadcast_id: string;
  /**
   * Nullable after migration 004 — becomes NULL when the referenced
   * contact is deleted (ON DELETE SET NULL). History preserved; the
   * UI renders "Unknown" for orphaned rows.
   */
  contact_id: string | null;
  status: RecipientStatus;
  /** When this row becomes claimable — "now" for an immediate send,
   *  or the retry backoff target. See migration 018. */
  run_at: string;
  /** Number of send attempts made so far (bumped on claim). T6. */
  attempt_count: number;
  /** Meta's numeric error code/subcode from the last failed attempt. T6. */
  error_code?: string;
  sent_at?: string;
  delivered_at?: string;
  read_at?: string;
  replied_at?: string;
  error_message?: string;
  /** Meta's error title/detail/raw on an async 'failed' status — migration 025. */
  error_title?: string | null;
  error_detail?: string | null;
  error_raw?: unknown;
  /**
   * Meta's message id, persisted when the broadcast send succeeds so
   * the webhook can mirror status updates back onto the recipient row.
   * Added in migration 003.
   */
  whatsapp_message_id?: string;
  created_at: string;
  updated_at: string;
  contact?: Contact;
}

// ============================================================
// Button actions (migration 020, T8)
// ============================================================

export type ButtonAction = 'claim_offer' | 'book_visit' | 'get_details' | 'price_list';
export type ButtonResponseStatus = 'new' | 'contacted' | 'redeemed' | 'booked' | 'closed';

export interface ButtonResponse {
  id: string;
  user_id: string;
  tenant_id?: string;
  broadcast_id: string;
  contact_id: string | null;
  action: ButtonAction;
  /** claim_offer only — "<prefix>-<4 digits>", globally unique. */
  code?: string;
  responded_at: string;
  status: ButtonResponseStatus;
  redeemed_at?: string;
  redeemed_by?: string;
  bill_amount?: number;
  notes?: string;
  created_at: string;
  contact?: Contact;
  broadcast?: Broadcast;
}

// ============================================================
// Product catalog (migration 038 — docs/phase0/DEMO_CATALOG_FLOW.md)
// ============================================================

export type EnquiryAction = 'interested' | 'ask_details' | 'visit_shop' | 'hold' | 'talk_to_shop';
export type EnquiryStatus = 'new' | 'contacted' | 'closed';

export interface ProductEnquiry {
  id: string;
  business_id: string;
  contact_id: string;
  product_id: string | null;
  action: EnquiryAction;
  language: 'en' | 'ta';
  note?: string | null;
  status: EnquiryStatus;
  created_at: string;
  contact?: Contact;
  product?: { id: string; name_en: string; name_ta: string; image_url: string | null } | null;
}

// ============================================================
// Automations (migration 006)
// ============================================================

export type AutomationTriggerType =
  | 'new_message_received'
  | 'first_inbound_message'
  | 'keyword_match'
  | 'new_contact_created'
  | 'conversation_assigned'
  | 'tag_added'
  | 'time_based';

export type AutomationStepType =
  | 'send_message'
  | 'send_template'
  | 'add_tag'
  | 'remove_tag'
  | 'assign_conversation'
  | 'update_contact_field'
  | 'create_deal'
  | 'wait'
  | 'condition'
  | 'send_webhook'
  | 'close_conversation';

export type AutomationLogStatus = 'success' | 'partial' | 'failed';

export interface KeywordMatchTriggerConfig {
  keywords: string[];
  match_type: 'exact' | 'contains';
  case_sensitive?: boolean;
}

export interface TagTriggerConfig {
  tag_id: string;
}

export interface TimeBasedTriggerConfig {
  /** Cron expression or simple HH:mm string; engine can accept either. */
  schedule: string;
  timezone?: string;
}

export type AutomationTriggerConfig =
  | Record<string, never>
  | KeywordMatchTriggerConfig
  | TagTriggerConfig
  | TimeBasedTriggerConfig
  | Record<string, unknown>;

export interface SendMessageStepConfig {
  text: string;
}

export interface SendTemplateStepConfig {
  template_name: string;
  language?: string;
  variables?: Record<string, string>;
}

export interface TagStepConfig {
  tag_id: string;
}

export interface AssignConversationStepConfig {
  mode: 'specific' | 'round_robin';
  agent_id?: string;
}

export interface UpdateContactFieldStepConfig {
  field: string;
  value: string;
}

export interface CreateDealStepConfig {
  pipeline_id: string;
  stage_id: string;
  title: string;
  value?: number;
}

export interface WaitStepConfig {
  amount: number;
  unit: 'minutes' | 'hours' | 'days';
}

export type ConditionSubject =
  | 'contact_field'
  | 'tag_presence'
  | 'message_content'
  | 'time_of_day';

export interface ConditionStepConfig {
  subject: ConditionSubject;
  /** e.g. field name, tag id, substring, or "HH:mm-HH:mm" depending on subject */
  operand?: string;
  /** For contact_field equals / message_content contains — comparison value */
  value?: string;
}

export interface SendWebhookStepConfig {
  url: string;
  headers?: Record<string, string>;
  body_template?: string;
}

export type AutomationStepConfig =
  | SendMessageStepConfig
  | SendTemplateStepConfig
  | TagStepConfig
  | AssignConversationStepConfig
  | UpdateContactFieldStepConfig
  | CreateDealStepConfig
  | WaitStepConfig
  | ConditionStepConfig
  | SendWebhookStepConfig
  | Record<string, never>
  | Record<string, unknown>;

export interface Automation {
  id: string;
  user_id: string;
  business_id: string;
  name: string;
  description?: string;
  trigger_type: AutomationTriggerType;
  trigger_config: AutomationTriggerConfig;
  is_active: boolean;
  execution_count: number;
  last_executed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationStep {
  id: string;
  automation_id: string;
  parent_step_id?: string | null;
  branch?: 'yes' | 'no' | null;
  step_type: AutomationStepType;
  step_config: AutomationStepConfig;
  position: number;
  created_at: string;
}

export interface AutomationLogStepResult {
  step_id: string;
  step_type: AutomationStepType;
  status: 'success' | 'skipped' | 'failed';
  detail?: string;
}

export interface AutomationLog {
  id: string;
  automation_id: string;
  user_id: string;
  contact_id: string | null;
  trigger_event: string;
  steps_executed: AutomationLogStepResult[];
  status: AutomationLogStatus;
  error_message?: string | null;
  created_at: string;
  contact?: Contact;
}
