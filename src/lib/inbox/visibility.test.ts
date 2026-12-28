import { describe, it, expect } from 'vitest'
import { buildAssignmentVisibilityFilter } from './visibility'

describe('buildAssignmentVisibilityFilter', () => {
  it('returns null for an owner regardless of the business setting', () => {
    expect(buildAssignmentVisibilityFilter('owner', false, 'u1')).toBeNull()
    expect(buildAssignmentVisibilityFilter('owner', true, 'u1')).toBeNull()
  })

  it('returns null for a manager regardless of the business setting', () => {
    expect(buildAssignmentVisibilityFilter('manager', false, 'u1')).toBeNull()
  })

  it('returns null for staff when staffSeeAllChats is true (default)', () => {
    expect(buildAssignmentVisibilityFilter('staff', true, 'u1')).toBeNull()
  })

  it('restricts staff to assigned-to-self-or-unassigned when staffSeeAllChats is false', () => {
    expect(buildAssignmentVisibilityFilter('staff', false, 'u1')).toBe(
      'assigned_agent_id.is.null,assigned_agent_id.eq.u1',
    )
  })

  it('returns null when there is no userId yet, even for a restricted staff viewer', () => {
    expect(buildAssignmentVisibilityFilter('staff', false, null)).toBeNull()
    expect(buildAssignmentVisibilityFilter('staff', false, undefined)).toBeNull()
  })

  it('returns null for a null/undefined role', () => {
    expect(buildAssignmentVisibilityFilter(null, false, 'u1')).toBeNull()
    expect(buildAssignmentVisibilityFilter(undefined, false, 'u1')).toBeNull()
  })
})
