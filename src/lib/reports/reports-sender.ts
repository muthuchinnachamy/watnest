/**
 * T9's "sent FROM the Watnest business number (our own number, not
 * the shop's)" requirement. Rather than inventing a second credential
 * path alongside account-resolver.ts, the sender is just an ordinary
 * `businesses` row (with its own `whatsapp_accounts` is_default row)
 * designated by this env var — getWhatsAppClient(db, { businessId })
 * already resolves it. Env-based like DEMO_BUSINESS_ID
 * (src/lib/leads/demo-business.ts) and PLATFORM_ADMIN_EMAILS: no
 * migration needed to set/change it.
 */
export function getReportsSenderBusinessId(): string | null {
  return process.env.WATNEST_REPORTS_BUSINESS_ID || null
}
