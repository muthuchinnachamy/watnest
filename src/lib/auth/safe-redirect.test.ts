import { describe, it, expect } from 'vitest'
import { safeNextPath } from './safe-redirect'

describe('safeNextPath', () => {
  it('falls back for null/undefined/empty', () => {
    expect(safeNextPath(null)).toBe('/dashboard')
    expect(safeNextPath(undefined)).toBe('/dashboard')
    expect(safeNextPath('')).toBe('/dashboard')
  })

  it('allows a plain root-relative path', () => {
    expect(safeNextPath('/reset-password')).toBe('/reset-password')
    expect(safeNextPath('/contacts?tab=all')).toBe('/contacts?tab=all')
  })

  it('blocks a protocol-relative URL ("//evil.com")', () => {
    expect(safeNextPath('//evil.com')).toBe('/dashboard')
  })

  it('blocks a backslash-prefixed path some browsers normalize to "//"', () => {
    expect(safeNextPath('/\\evil.com')).toBe('/dashboard')
  })

  it('blocks an absolute URL', () => {
    expect(safeNextPath('https://evil.com')).toBe('/dashboard')
    expect(safeNextPath('http://evil.com/reset-password')).toBe('/dashboard')
  })

  it('blocks a path with no leading slash', () => {
    expect(safeNextPath('reset-password')).toBe('/dashboard')
  })

  it('honors a custom fallback', () => {
    expect(safeNextPath(null, '/login')).toBe('/login')
    expect(safeNextPath('//evil.com', '/login')).toBe('/login')
  })
})
