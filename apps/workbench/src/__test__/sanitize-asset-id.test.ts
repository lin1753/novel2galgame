import { describe, expect, it } from 'vitest'
import { sanitizeAssetId } from '@novel2gal/core'

describe('sanitizeAssetId (@novel2gal/core SSOT)', () => {
  it('lowercases ASCII and normalizes spaces/punctuation into underscores', () => {
    expect(sanitizeAssetId('School Hallway (Sunset)!')).toBe('school_hallway_sunset')
    expect(sanitizeAssetId('__Char--Hero_01__')).toBe('char_hero_01')
  })

  it('preserves CJK characters cleanly', () => {
    expect(sanitizeAssetId('教学楼・天台')).toBe('教学楼_天台')
    expect(sanitizeAssetId('林晓_Smiling')).toBe('林晓_smiling')
  })
})
