import type { SupabaseClient } from '@supabase/supabase-js';
import type { Broadcast, ButtonAction, Contact } from '@/types';
import { engineSendText, engineSendImage } from '@/lib/automations/meta-send';
import {
  type Lang,
  parseButtonPayload,
  isActionExpired,
  claimOrCreateButtonResponse,
  createBookVisitDeal,
  buildReplyText,
} from './button-actions';

/**
 * Kept separate from button-actions.ts specifically because this
 * function (and only this one) depends on
 * @/lib/automations/meta-send, which pulls in decrypt() and real
 * Meta-sending code — fine in the webhook route (server-only
 * already), but importing it from a 'use client' page (e.g. /redeem,
 * /responses, which only need button-actions.ts's lookup/redeem
 * helpers) would drag that server-only module graph into the client
 * bundle. Splitting the file keeps those pages' imports bundle-safe.
 */

export interface HandleButtonTapArgs {
  db: SupabaseClient;
  userId: string;
  contactId: string;
  conversationId: string;
  contact: Contact;
  businessName: string;
  /** The raw message.button.payload / interactive reply id from Meta. */
  payload: string;
  lang: Lang;
  now?: Date;
  /** Injectable for tests — defaults to the real Meta senders. */
  sendText?: typeof engineSendText;
  sendImage?: typeof engineSendImage;
}

export interface HandleButtonTapResult {
  /** False when `payload` isn't a well-formed BTN:... payload, or
   *  doesn't resolve to one of this user's own broadcasts — the
   *  caller should fall through to normal message handling. */
  handled: boolean;
  action?: ButtonAction;
  responseId?: string;
  /** Set only on the FIRST book_visit tap (the one that created the deal). */
  dealId?: string;
  replyText?: string;
}

/**
 * Orchestrates the whole tap → tracked response → reply → (for
 * book_visit) deal pipeline. Never throws for a send failure — the
 * button_response row (and any deal) is the durable record; losing
 * the reply is recoverable (staff can follow up from /responses),
 * losing the tracking row would not be. Same reasoning as
 * handleConsentKeywordMessage's try/catch around its own reply send.
 */
export async function handleButtonTap(args: HandleButtonTapArgs): Promise<HandleButtonTapResult> {
  const {
    db,
    userId,
    contactId,
    conversationId,
    contact,
    businessName,
    payload,
    lang,
    now = new Date(),
    sendText = engineSendText,
    sendImage = engineSendImage,
  } = args;

  const parsed = parseButtonPayload(payload);
  if (!parsed) return { handled: false };
  const { action, broadcastId } = parsed;

  // Never trust the payload's broadcastId alone — scope by user_id so
  // a payload referencing another account's broadcast (crafted, or a
  // stale id from a deleted broadcast) can't be actioned here.
  const { data: broadcast } = await db
    .from('broadcasts')
    .select('*')
    .eq('id', broadcastId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!broadcast) return { handled: false };
  const broadcastRow = broadcast as Broadcast;

  const allowNewCode = !(action === 'claim_offer' && isActionExpired(broadcastRow, now));
  const { response, created } = await claimOrCreateButtonResponse(db, {
    userId,
    broadcastId,
    contactId,
    action,
    offerCodePrefix: broadcastRow.offer_code_prefix,
    allowNewCode,
  });

  let dealId: string | undefined;
  if (action === 'book_visit' && created) {
    dealId = await createBookVisitDeal(db, {
      userId,
      contactId,
      conversationId,
      contactName: contact.name,
    });
    await db.from('button_responses').update({ status: 'booked' }).eq('id', response.id);
  }

  const replyText = buildReplyText({
    action,
    broadcast: broadcastRow,
    businessName,
    contact,
    code: response.code,
    lang,
    now,
  });

  try {
    await sendText({ userId, conversationId, contactId, text: replyText });

    if ((action === 'get_details' || action === 'price_list') && broadcastRow.header_image_url) {
      await sendImage({
        userId,
        conversationId,
        contactId,
        imageUrl: broadcastRow.header_image_url,
      });
    }
  } catch (err) {
    console.error('[button-action] reply send failed:', err);
  }

  return { handled: true, action, responseId: response.id, dealId, replyText };
}
