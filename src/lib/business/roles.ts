export type BusinessRole = 'owner' | 'staff';

/**
 * Staff get inbox/contacts/redeem only — no settings, no billing
 * (M1-2 spec). Owner has full access. Kept as a pure function so the
 * same rule drives both the settings page UI and any future API-side
 * check without duplicating the list of roles.
 */
export function canAccessSettings(role: BusinessRole | null | undefined): boolean {
  return role === 'owner';
}

export function isOwner(role: BusinessRole | null | undefined): boolean {
  return role === 'owner';
}

export function isStaff(role: BusinessRole | null | undefined): boolean {
  return role === 'staff';
}
