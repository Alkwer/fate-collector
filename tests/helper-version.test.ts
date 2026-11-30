import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { hasNewerHelper, HELPER_RELEASE, HELPER_VERSION } from '../src/lib/helper-version'

test('the helper release highlights match the current version in the changelog', () => {
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
  const latest = changelog.split(/^## /m)[1]
  expect(latest).toMatch(new RegExp(`^${HELPER_VERSION.replaceAll('.', '\\.')} — `))
  expect(HELPER_RELEASE.highlights.length).toBeGreaterThan(0)
  expect(HELPER_RELEASE.highlights).toEqual(Array.from(latest.matchAll(/^- (.+)$/gm), match => match[1]))
})

test('update hint compares numeric versions without guessing for unknown or future helpers', () => {
  expect(hasNewerHelper('0.2.0')).toBe(true)
  expect(hasNewerHelper(HELPER_VERSION)).toBe(false)
  expect(hasNewerHelper('0.10.0')).toBe(true)
  expect(hasNewerHelper('1.0.0')).toBe(false)
  for (const version of [null, undefined, '', 'old', '0.3.0-preview', '9007199254740992.0.0']) expect(hasNewerHelper(version)).toBe(false)
})
