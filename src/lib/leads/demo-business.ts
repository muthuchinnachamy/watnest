/**
 * M1-3 item 5 / M1-5 item 3: the lead pipeline (and the #demo/
 * plain-greeting demo flow) only runs on "the Watnest Demo business" —
 * a single, explicitly configured business id, not whichever business
 * happens to own the 'demo' qr_tag. Env-based like PLATFORM_ADMIN_EMAILS
 * (src/lib/admin/platform-admin.ts): no migration needed to set/change it.
 */
export function getDemoBusinessId(): string | null {
  return process.env.DEMO_BUSINESS_ID || null
}

export function isDemoBusiness(businessId: string | null | undefined): boolean {
  const demoId = getDemoBusinessId()
  return !!demoId && !!businessId && businessId === demoId
}
