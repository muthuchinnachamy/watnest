import type { SupabaseClient } from '@supabase/supabase-js'

export type ActorRole = 'platform_admin' | 'owner' | 'manager' | 'staff' | 'system'

export interface WriteAuditLogInput {
  actorUserId: string | null
  actorEmail: string | null
  actorRole: ActorRole
  action: string
  businessId?: string | null
  targetType?: string | null
  targetId?: string | null
  metadata?: Record<string, unknown>
  /** True for platform-admin-internal rows an owner must never see in
   *  their own Settings → Activity tab (migration 055). */
  adminOnly?: boolean
}

/**
 * P0 admin/client management Part F: the one place new audit_log
 * writes go through, so every caller doesn't re-decide how to map
 * {actor, action, target} onto admin_user_id/admin_email/
 * target_business_id (migration 026) plus the new actor_role/
 * target_type/target_id/admin_only columns (migration 055).
 *
 * Deliberately does NOT replace the direct `.insert()` calls already
 * scattered across Part B/C/D/G's admin routes — retrofitting those
 * was out of scope for this pass; this is for new, non-admin-action
 * log points (login, member invited/removed, broadcast lifecycle,
 * template submitted, WhatsApp connected) going forward.
 *
 * Never throws — a failed audit write must not break the action it's
 * describing.
 */
export async function writeAuditLog(db: SupabaseClient, input: WriteAuditLogInput): Promise<void> {
  try {
    await db.from('audit_log').insert({
      admin_user_id: input.actorUserId,
      admin_email: input.actorEmail,
      actor_user_id: input.actorUserId,
      actor_role: input.actorRole,
      action: input.action,
      target_business_id: input.businessId ?? null,
      target_type: input.targetType ?? null,
      target_id: input.targetId ?? null,
      metadata: input.metadata ?? {},
      admin_only: input.adminOnly ?? false,
    })
  } catch {
    // Swallowed by design — see the function comment.
  }
}
