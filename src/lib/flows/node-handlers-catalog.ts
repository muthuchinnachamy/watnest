/**
 * `show_catalog` node — the generic engine's v1 slice of catalog
 * browsing. Deliberately NOT full parity with the existing demo
 * catalog module (src/lib/catalog/catalog-webhook.ts): that module's
 * own header comment explains why a plain node graph doesn't fit
 * nested category→product→action browsing with pagination. This node
 * instead renders ONE interactive list (categories, or one
 * category's products when `config.category` is set) sourced live
 * from `product_categories`/`products`, and every row tap advances to
 * the SAME `next_node_key` with the tapped key captured into
 * `flow_runs.vars.show_catalog_selection` — enough for a pack to
 * branch on what was picked with a `condition` node afterward, not
 * enough for per-product Interested/Hold/Ask-details actions inside
 * the node itself. A pack that needs that full UX should chain into
 * the catalog module directly instead (Part C decision, not Part B's).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { engineSendInteractiveList } from "./meta-send";
import { getCategories, getProductsByCategory } from "@/lib/catalog/catalog-data";
import type { FlowRunRow, FlowNodeRow, ShowCatalogNodeConfig } from "./types";

type AdminClient = SupabaseClient;

export async function sendShowCatalogList(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  businessId: string,
): Promise<{ whatsapp_message_id: string } | null> {
  const cfg = node.config as unknown as ShowCatalogNodeConfig;
  const rows = cfg.category
    ? (await getProductsByCategory(db, businessId, cfg.category)).products.map((p) => ({
        id: `SHOWCAT:${p.id}`,
        title: p.name_en.slice(0, 24),
        description: `₹${p.offer_price ?? p.mrp}`,
      }))
    : (await getCategories(db, businessId)).map((c) => ({
        id: `SHOWCAT:${c.key}`,
        title: c.name_en.slice(0, 24),
      }));
  if (!rows.length) return null;
  const { whatsapp_message_id } = await engineSendInteractiveList({
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: cfg.category ? "Pick a product:" : "Pick a category:",
    buttonLabel: "View",
    sections: [{ rows }],
  });
  return { whatsapp_message_id };
}

/** Pure — given the tapped reply_id, is it one of this node's own
 *  `SHOWCAT:*` rows? If so, return the captured selection key. */
export function matchShowCatalogReply(replyId: string): string | null {
  if (!replyId.startsWith("SHOWCAT:")) return null;
  return replyId.slice("SHOWCAT:".length);
}
