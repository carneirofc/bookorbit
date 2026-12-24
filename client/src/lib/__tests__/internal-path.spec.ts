import { describe, expect, it } from 'vitest'

import { internalPath } from '../internal-path'

describe('internalPath', () => {
  it.each(['/', '/book/12/files', '/library/3?sort=title&dir=asc#top'])('keeps %s', (path) => {
    expect(internalPath(path)).toBe(path)
  })

  it.each([
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
    'https://evil.example/',
    'javascript:alert(1)',
    'book/12',
    '',
    undefined,
    null,
    ['/a', '/b'],
  ])('falls back to the start page for %j', (value) => {
    expect(internalPath(value)).toBe('/')
  })
})
