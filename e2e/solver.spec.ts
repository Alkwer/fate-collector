import { openPanel, closePanels, expectEmptyMap, selectRewardGoal } from './ui'
import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { newCard, newOffer, newReward } from '../shared/offers'
import type { FateCard, Offer, Reward } from '../shared/schema'
import { newSolverSettings } from '../src/lib/solver-settings'

function reward(label: string, count: number, extra: Partial<Reward> = {}): Reward {
  return { ...newReward(), label, count, kind: 'regular', identified: true, ...extra }
}
function fate(name: string, rewards: Reward[], modifiers: string[] = []): FateCard { return { ...newCard(), name, tier: 2, rewards, modifiers } }
async function load(page: Page, cards: FateCard[], first = true, areaCategory?: Offer['areaCategory']) {
  await closePanels(page)
  await page.getByLabel('Import capture file').setInputFiles({ name: 'solver.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...newOffer(), cards, areaCategory })) })
  await closePanels(page)
  await page.getByRole('button', { name: first ? 'Start area with this offer' : 'Use this offer in current area', exact: true }).click()
}
async function priority(page: Page, key: string, weight?: number) {
  await openPanel(page, '.reward-settings')
  await page.getByRole('combobox', { name: 'Add reward', exact: true }).selectOption(key)
  await page.getByRole('button', { name: 'Add priority', exact: true }).click()
  if (weight !== undefined) {
    const [kind, label] = key.split(':')
    await page.getByLabel(new RegExp(`^${label} ${kind} weight$`, 'i')).fill(String(weight))
  }
}
function errorsOn(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()) })
  return errors
}

for (const mode of ['single', 'portfolio'] as const) {
  test(`excluded cards cannot be collected without an active goal in ${mode} mode`, async ({ page }) => {
    const settings = newSolverSettings()
    settings.mode = mode
    settings.singleGoal = null
    settings.profile.goals = []
    await page.addInitScript(value => localStorage.setItem('fate-collector.solver-profile.v1', JSON.stringify(value)), settings)
    await page.goto('/')
    await load(page, [fate('Alchemist', []), fate('Dryad', [])])
    const toggle = page.getByLabel('Exclude Alchemist from plans', { exact: true })
    const collect = page.getByRole('button', { name: 'Add Alchemist to collected' })
    await toggle.check()
    await expect(collect).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Add Dryad to collected' })).toBeEnabled()
    await toggle.uncheck()
    await expect(collect).toBeEnabled()
  })
}

test('manual planning area survives a conflicting bound offer and can return to automatic context', async ({ page }) => {
  await page.goto('/')
  await load(page, [fate('Alchemist', [reward('Gold', 1)])])
  await openPanel(page, '.collection-editor')
  await page.getByRole('combobox', { name: 'Planning area', exact: true }).selectOption('campaign')
  await load(page, [fate('Butcher', [reward('Gold', 1)])], false, 'map')
  await openPanel(page, '.collection-editor')
  const setting = page.getByRole('combobox', { name: 'Planning area', exact: true })
  await expect(setting).toHaveValue('campaign')
  await setting.selectOption('auto')
  await expect(setting).toHaveValue('auto')
})

for (const width of [1440, 820, 390]) {
  test(`campaign invocation uses two slots and merges a Tier 1 pair at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    for (const [index, name] of ['Alchemist', 'Crowkeeper', 'Alchemist'].entries()) {
      const card = { ...fate(name, [reward('Rare Jewellery Items', index === 0 ? 2 : 1)]), tier: 1 }
      await load(page, [card], index === 0, index === 0 ? 'campaign' : undefined)
      await page.getByRole('button', { name: `Add ${name} to collected`, exact: true }).click()
    }
    await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
    const best = page.locator('.advisor-plans article[data-best]')
    await expect(best.locator('.sequence-heading')).toContainText('2 / 2 inputs')
    await expect(best.getByLabel('Alchemist: Tier 1 plus Tier 1 becomes Tier 2')).toBeVisible()
    await expect(best.locator('.plan-result')).toContainText('6')
    await best.scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath(`campaign-merge-${width}.png`) })
    await page.getByRole('button', { name: 'Record a different invocation' }).click()
    const record = page.locator('.record-invocation').getByRole('checkbox')
    await record.nth(0).check()
    await record.nth(1).check()
    await expect(record.nth(2)).toBeDisabled()
  })

  test(`last offer compares payable rewards at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const choices = [fate('Gravewalker', [reward('Gold', 1)]),
      fate('Bloodthirsty', [reward('Gold', 1), reward('Many Additional Stacked Decks', 1, { kind: 'combo', threshold: 2 })])]
    await load(page, choices)
    const last = page.getByRole('checkbox', { name: 'Last offer in this area' })
    await expect(page.locator('.advisor-outcome')).toContainText('Recommended: Bloodthirsty')
    await last.focus()
    await page.keyboard.press('Space')
    await expect(last).toBeChecked()
    await expect(page.locator('.advisor-outcome')).toContainText('Equal matches: Gravewalker / Bloodthirsty')
    await expect(page.locator('.combo-opportunity')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await last.scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath(`last-offer-${width}.png`) })
    await last.uncheck()
    await expect(page.locator('.advisor-outcome')).toContainText('Recommended: Bloodthirsty')
    await last.check()
    await load(page, choices, false)
    await expect(last).not.toBeChecked()
  })

  test(`partial combos, build dangers and Viscera remain usable at ${width}px`, async ({ page }) => {
    const errors = errorsOn(page)
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/')
    await load(page, [fate('Tempest', [reward('Exceptional Gem', 1, { kind: 'combo', threshold: 3 })])])
    await page.getByRole('button', { name: 'Add Tempest to collected', exact: true }).click()
    await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Combo incomplete — collect more Fates' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mark this invocation completed' })).toHaveCount(0)
    await expect(page.locator('.combo-progress')).toContainText('1/3')
    await selectRewardGoal(page, 'combo:exceptional gem')
    await closePanels(page)
    await expect(page.getByRole('heading', { name: 'Combo incomplete — collect more Fates' })).toBeVisible()
    const excludedCollected = page.getByRole('checkbox', { name: 'Exclude collected Tempest #1 from plans', exact: true })
    await excludedCollected.check()
    await expect(page.locator('.combo-progress')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Mark this invocation completed' })).toHaveCount(0)
    await excludedCollected.uncheck()
    await expect(page.locator('.combo-progress')).toContainText('1/3')
    await page.screenshot({ path: join(tmpdir(), `fate-partial-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: 'Record a different invocation', exact: true }).click()
    await page.getByRole('checkbox', { name: '1. Tempest · Tier 2', exact: true }).check()
    await page.getByRole('button', { name: 'Record used Fates', exact: true }).click()
    await expect(page.getByRole('complementary')).toContainText('0/12')
    await page.getByRole('button', { name: 'Undo collection change', exact: true }).click()
    await expect(page.getByRole('complementary')).toContainText('1/12')

    await load(page, [fate('Blood Moon', [reward('Currency', 4)], ['Inflicts Bleeding on Hit']), fate('Alchemist', [reward('Currency', 1)], ['More monster life'])], false)
    await page.getByRole('button', { name: 'Choose a Fate', exact: true }).click()
    await selectRewardGoal(page, 'regular:currency')
    await page.getByRole('combobox', { name: 'Bleeding action', exact: true }).selectOption('exclude')
    await page.getByRole('combobox', { name: 'Physical damage over time action', exact: true }).focus()
    await expect(page.getByRole('combobox', { name: 'Physical damage over time action', exact: true })).toBeFocused()
    await page.screenshot({ path: join(tmpdir(), `fate-dangers-${width}.png`), fullPage: true })
    await closePanels(page)
    await expect(page.getByRole('button', { name: 'Add Blood Moon to collected', exact: true })).toBeDisabled()
    await expect(page.getByRole('heading', { name: /Alchemist/ }).first()).toBeVisible()
    await page.getByRole('button', { name: 'Add Alchemist to collected', exact: true }).click()
    await openPanel(page, '.reward-settings')
    await page.getByRole('combobox', { name: 'Planning objective', exact: true }).selectOption('viscera')
    await closePanels(page)
    await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Viscera farming options', exact: true })).toBeVisible()
    await expect(page.locator('.advisor-plans')).toContainText('2 input Fates')
    await expect(page.getByRole('button', { name: 'Mark this invocation completed' }).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: join(tmpdir(), `fate-viscera-${width}.png`), fullPage: true })
    await page.reload()
    await page.getByRole('button', { name: 'Continue this area', exact: true }).click()
    await openPanel(page, '.reward-settings')
    await expect(page.getByRole('combobox', { name: 'Planning objective', exact: true })).toHaveValue('viscera')
    await expect(page.getByRole('combobox', { name: 'Bleeding action', exact: true })).toHaveValue('exclude')
    expect(errors).toEqual([])
  })
}

test('build dangers use the captured tier and recognize Rot without recorded modifiers', async ({ page }) => {
  await page.goto('/')
  await load(page, [
    { ...fate('Rot', [reward('Gold', 1)]), tier: 1 },
    fate('Tempest', [reward('Gold', 1)]),
    { ...fate('Torchbearer', [reward('Gold', 1)]), tier: 1 },
  ])
  await openPanel(page, '.reward-settings')
  await page.getByRole('combobox', { name: 'Curses action', exact: true }).selectOption('exclude')
  await page.getByRole('combobox', { name: 'Chaos damage and poison action', exact: true }).selectOption('exclude')
  await closePanels(page)
  await expect(page.getByRole('button', { name: 'Add Rot to collected', exact: true })).toBeDisabled()
  await expect(page.locator('.exclusion-reason')).toContainText([
    'Chaos damage and poison (Tier 1 screenshot tooltip reference)', 'Curses (Tier 2 screenshot tooltip reference)',
  ])
  await expect(page.getByRole('button', { name: 'Add Tempest to collected', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Add Torchbearer to collected', exact: true })).toBeEnabled()
})

test('Viscera distinguishes no better known factors from missing reward data', async ({ page }) => {
  await page.goto('/')
  for (const [index, name] of ['Tempest', 'Alchemist', 'Wildfire'].entries()) {
    await load(page, [fate(name, [reward('Currency', 1)])], index === 0)
    await page.getByRole('button', { name: `Add ${name} to collected`, exact: true }).click()
  }
  await load(page, [fate('Rot', [reward('Currency', 1)])], false)
  await openPanel(page, '.reward-settings')
  await page.getByRole('combobox', { name: 'Planning objective', exact: true }).selectOption('viscera')
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'No better known Viscera option.', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add Rot to collected', exact: true })).toBeEnabled()
})

test('trade weights rank the four tooltip-reviewed Malformation Fates with an empty collection', async ({ page }) => {
  await page.goto('/')
  await load(page, [
    fate('Rot', [reward('Gold', 1), reward('Rare Helmets with a Drop Modifier', 1)]),
    fate('Alchemist', [reward('Additional Gems with Quality', 1)]),
    fate('Bloodthirsty', [reward('Rare Bows with a Critical Modifier', 1),
      reward('Additional Valuable Currency Items', 1, { kind: 'combo', threshold: 3 }),
      reward('Many Additional Stacked Decks', 1, { kind: 'combo', threshold: 2 })]),
    fate('Gravewalker', [reward('Greatly Increased Item Rarity', 1), reward('Rare Body Armours with a Life Modifier', 1)]),
  ])
  await expect(page.getByRole('heading', { name: 'Recommended: Gravewalker', exact: true })).toBeVisible()
  const alternative = page.locator('.advisor-candidates').filter({ has: page.getByRole('button', { name: 'Add Bloodthirsty to collected' }) })
  await expect(alternative.locator('.candidate-gain')).toContainText('1Plan points now')
  await expect(alternative).toContainText('5 pts with 1 more Many Additional Stacked Decks icon on a new Fate')
  await expect(alternative).toContainText('7 pts with 2 more Additional Valuable Currency Items icons on separate new Fates')
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: 950 })
    await alternative.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: join(tmpdir(), `fate-conditional-offer-${width}.png`) })
  }
  await expect(page.getByRole('button', { name: /Unweighted rewards/ })).toHaveCount(0)
})

test('trade starter defaults are visible and the action updates only its priorities', async ({ page }) => {
  await page.goto('/')
  await openPanel(page, '.reward-settings')
  const compare = page.getByLabel('Compare multiple rewards', { exact: true })
  const gem = page.getByLabel('Exceptional Gem combo weight')
  const rarity = page.getByLabel('Item Rarity combo weight', { exact: true })
  const sacrament = page.getByLabel("Dreadmaidens' Sacrament combo weight")
  const currency = page.getByLabel('Additional Currency Items regular weight')
  await expect(compare).toBeChecked()
  await expect(gem).toHaveValue('10')
  await expect(rarity).toHaveValue('4')
  await expect(sacrament).toHaveValue('2')
  await expect(currency).toHaveValue('3')
  await expect(page.getByLabel('Additional Valuable Currency Items combo weight', { exact: true })).toHaveValue('6')
  await expect(page.getByLabel('Greatly Increased Item Rarity regular weight', { exact: true })).toHaveValue('3')

  await compare.uncheck()
  await gem.fill('25')
  await page.getByRole('button', { name: 'Remove priority Item Rarity combo', exact: true }).click()
  await page.getByRole('combobox', { name: 'Add reward', exact: true }).selectOption('custom')
  await page.getByLabel('Reward name', { exact: true }).fill('Armour')
  await page.getByRole('button', { name: 'Add priority', exact: true }).click()
  await page.getByLabel('Armour regular weight', { exact: true }).fill('8')
  await page.getByLabel('Avoid modifiers containing').fill('reflect')
  await page.getByRole('button', { name: 'Apply modifier filters', exact: true }).click()

  await page.reload()
  await openPanel(page, '.reward-settings')
  await expect(compare).not.toBeChecked()
  await expect(gem).toHaveValue('25')
  await expect(rarity).toHaveCount(0)
  await page.getByRole('button', { name: 'Use trade starter', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Trade starter applied.' })).toBeVisible()
  await expect(compare).toBeChecked()
  await expect(gem).toHaveValue('10')
  await expect(rarity).toHaveValue('4')
  await expect(sacrament).toHaveValue('2')
  await expect(currency).toHaveValue('3')
  await expect(page.getByLabel('Armour regular weight', { exact: true })).toHaveValue('8')
  await expect(page.getByLabel('Avoid modifiers containing')).toHaveValue('reflect')
})

test('weights, build exclusions, persistence, invocation and undo work together', async ({ page }) => {
  const errors = errorsOn(page)
  await page.goto('/')
  const cards = [fate('Currency specialist', [reward('Currency', 4)], ['Reflects damage']), fate('Balanced Fate', [reward('Currency', 1), reward('Armour', 2)], ['More monster life'])]
  await load(page, cards)
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Compare multiple rewards', { exact: true }).check()
  await priority(page, 'regular:currency')
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'Recommended: Currency specialist', exact: true })).toBeVisible()
  await priority(page, 'regular:armour', 3)
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'Recommended: Balanced Fate', exact: true })).toBeVisible()
  await page.reload()
  await closePanels(page)
  await page.getByRole('button', { name: 'Continue this area', exact: true }).click()
  // The current offer draft is not persisted; re-open the capture in this map.
  await load(page, cards, false)
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'Recommended: Balanced Fate', exact: true })).toBeVisible()
  await page.getByLabel('Exclude Balanced Fate from plans', { exact: true }).check()
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'Recommended: Currency specialist', exact: true })).toBeVisible()
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Avoid modifiers containing').fill('reflect')
  await page.getByRole('button', { name: 'Apply modifier filters', exact: true }).click()
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'No supported portfolio recommendation.', exact: true })).toBeVisible()
  await page.getByLabel('Exclude Balanced Fate from plans', { exact: true }).uncheck()
  await closePanels(page)
  await page.getByRole('button', { name: 'Add Balanced Fate to collected', exact: true }).click()
  await closePanels(page)
  await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
  const best = page.locator('.advisor-plans article[data-best]')
  await expect(best.locator('.plan-result')).toContainText('7priority points')
  await best.getByRole('button', { name: 'Reward breakdown', exact: true }).click()
  await expect(best.getByRole('definition')).toContainText(['1 icon units', '2 icon units'])
  await closePanels(page)
  await best.getByRole('button', { name: 'Mark this invocation completed' }).click()
  await expect(page.getByRole('complementary')).toContainText('0/12')
  await closePanels(page)
  await page.getByRole('button', { name: 'Undo collection change', exact: true }).click()
  await expect(page.getByRole('complementary')).toContainText('1/12')
  page.once('dialog', dialog => dialog.accept())
  await openPanel(page, '.more-actions')
  await page.getByRole('button', { name: 'New area', exact: true }).click()
  await expectEmptyMap(page)
  await expect(page.getByLabel('Compare multiple rewards', { exact: true })).toBeChecked()
  expect(errors).toEqual([])
})

test('Conjurer changes from a conditional choice to a completed Currency set', async ({ page }, testInfo) => {
  const label = 'Additional Valuable Currency Items'
  const icon = reward(label, 1, { kind: 'combo', threshold: 3 })
  await page.goto('/')
  await load(page, [
    fate('Conjurer', [icon, reward('Rare Belts with an Elemental Modifier', 1)]),
    fate('Rot', [reward('Additional Currency Items', 1)]),
  ])
  await expect(page.getByRole('heading', { name: 'Recommended: Rot', exact: true })).toBeVisible()
  await expect(page.getByText('9 pts with another T2 Conjurer', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add Conjurer to collected' }).click()
  await load(page, [fate('Conjurer', [reward('Gloves', 1)]), fate('Dryad', [icon])], false)
  await expect(page.getByRole('heading', { name: 'Recommended: Conjurer', exact: true })).toBeVisible()
  await selectRewardGoal(page, 'combo:additional valuable currency items')
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'Recommended: Conjurer', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add Conjurer to collected' }).click()
  await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
  const best = page.locator('.advisor-plans article[data-best]')
  await expect(best.locator('.plan-result')).toContainText('3/3')
  await expect(best).toContainText('3/3 segments in the invocation preview · 1 full set')

  await page.getByRole('button', { name: 'Choose a Fate', exact: true }).click()
  await load(page, [fate('Conjurer', [reward('Rare Wands with a Mana Modifier', 1), icon])], false)
  const extraSet = 'Third slot adds 1 full Valuable Currency set in the preview. Boss payout unverified.'
  await expect(page.getByRole('heading', { name: 'Recommended: Conjurer', exact: true })).toBeVisible()
  await expect(page.locator('.advisor-candidates').getByText(extraSet, { exact: true }).first()).toBeVisible()
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Compare multiple rewards', { exact: true }).check()
  await closePanels(page)
  await expect(page.locator('.offer-score').getByText(extraSet, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add Conjurer to collected' }).click()
  await closePanels(page)
  await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
  await expect(best).toContainText('6/3 segments in the invocation preview · 2 full sets')
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: 950 })
    await best.getByRole('button', { name: 'Reward breakdown', exact: true }).click()
    const breakdown = page.getByRole('dialog', { name: 'Reward breakdown' })
    await expect(breakdown).toContainText('6/3 icons · 2 preview sets scored')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await breakdown.screenshot({ path: testInfo.outputPath(`currency-duplicate-${width}.png`) })
    await closePanels(page)
  }
})

test('merge breakdown preserves unknown combo results and removes exactly the invoked inputs', async ({ page }) => {
  await page.goto('/')
  await load(page, [fate('Rot', [reward('Currency', 10), reward('Exceptional Gem', 2, { kind: 'combo', threshold: 3 })])])
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Compare multiple rewards', { exact: true }).check()
  await priority(page, 'regular:currency')
  await page.getByLabel('Exceptional Gem combo weight').fill('20')
  await closePanels(page)
  await page.getByRole('button', { name: 'Add Rot to collected', exact: true }).click()
  await load(page, [fate('Rot', [reward('Currency', 1), reward('Exceptional Gem', 3, { kind: 'combo', threshold: 3 })])], false)
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'Provisional preference: Rot', exact: true })).toBeVisible()
  await closePanels(page)
  await page.getByRole('button', { name: 'Add Rot to collected', exact: true }).click()
  await closePanels(page)
  await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
  const best = page.locator('.advisor-plans article[data-best]')
  await expect(best).toHaveAttribute('data-state', 'provisional')
  await expect(best.locator('.plan-result')).toContainText('30priority points')
  await expect(best.getByText('Unresolved reward outcomes · check breakdown', { exact: true })).toBeVisible()
  await best.getByRole('button', { name: 'Reward breakdown', exact: true }).click()
  await expect(best).toContainText('Unresolved outcome')
  await closePanels(page)
  await expect(best).toContainText('collected #2) is consumed')
  await expect(best.locator('.invocation-order li')).toHaveCount(2)
  await best.getByRole('button', { name: 'Mark this invocation completed' }).click()
  await expect(page.getByRole('complementary')).toContainText('0/12')
})

test('personal templates and profile import do not silently confirm visual observations', async ({ page, context }) => {
  await page.goto('/')
  await load(page, [fate('Custom', [reward('Personal combo', 2, { kind: 'combo', threshold: 2 })])])
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Compare multiple rewards', { exact: true }).check()
  await priority(page, 'combo:personal combo', 7)
  await closePanels(page)
  await page.getByRole('button', { name: 'Edit current offer', exact: true }).click()
  await page.getByRole('button', { name: 'Save personal template', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Personal template added' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to advice', exact: true }).click()
  await openPanel(page, '.reward-settings')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export profile', exact: true }).click()
  const download = await downloadPromise
  const profilePath = await download.path()
  expect(profilePath).toBeTruthy()
  const fresh = await context.newPage(); await fresh.goto('/')
  await expect(fresh.getByLabel('Compare multiple rewards', { exact: true })).toBeChecked()
  await fresh.close()
  const unknown = { ...fate('Unread', [reward('Unknown', 1, { identified: false, kind: 'unknown' })]), visualReview: { version: 'qa', tierReviewed: true, rewardsReviewed: false } }
  await load(page, [unknown], false)
  await closePanels(page)
  await page.getByRole('button', { name: 'Edit current offer', exact: true }).click()
  await page.getByLabel('Tooltip catalog').selectOption({ label: 'Personal combo · personal combo (2)' })
  await expect(page.getByLabel('Label', { exact: true })).toHaveValue('Personal combo')
  await expect(page.getByLabel('Count', { exact: true })).toHaveValue('1')
  await expect(page.getByLabel('I checked all reward icons, kinds, counts and thresholds')).not.toBeChecked()
  await page.getByRole('button', { name: 'Back to advice', exact: true }).click()
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Import solver profile').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{broken') })
  await expect(page.getByRole('alert').last()).toBeVisible()
  await page.getByLabel('Import solver profile').setInputFiles(profilePath!)
  await expect(page.getByRole('status').filter({ hasText: 'Profile imported' })).toBeVisible()
  await expect(page.getByLabel('Personal combo combo weight')).toHaveValue('7')
})

test('a stale tab cannot overwrite a newer durable profile', async ({ page, context }) => {
  await page.goto('/')
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Exceptional Gem combo weight').fill('8')
  const other = await context.newPage(); await other.goto('/')
  await openPanel(other, '.reward-settings')
  await expect(other.getByLabel('Exceptional Gem combo weight')).toHaveValue('8')
  await other.getByLabel('Exceptional Gem combo weight').fill('9')
  await page.getByLabel('Exceptional Gem combo weight').fill('2')
  await expect(page.getByRole('alert').filter({ hasText: 'another tab' })).toBeVisible()
  await page.getByRole('button', { name: 'Reload saved profile' }).click()
  await expect(page.getByLabel('Exceptional Gem combo weight')).toHaveValue('9')
  await other.close()
})

test('invocation abstains when collected Fates cannot advance any configured priority', async ({ page }) => {
  await page.goto('/')
  await load(page, [fate('Armour only', [reward('Armour', 2)])])
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Compare multiple rewards', { exact: true }).check()
  await page.getByRole('combobox', { name: 'Add reward', exact: true }).selectOption('custom')
  await page.getByLabel('Reward name', { exact: true }).fill('Currency')
  await page.getByRole('button', { name: 'Add priority', exact: true }).click()
  await closePanels(page)
  await page.getByRole('button', { name: 'Add Armour only to collected', exact: true }).click()
  await closePanels(page)
  await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
  await closePanels(page)
  await expect(page.getByRole('heading', { name: 'No supported portfolio recommendation.', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark this invocation completed' })).toHaveCount(0)
  await expect(page.getByRole('complementary')).toContainText('1/12')
  await priority(page, 'regular:armour')
  await expect(page.getByRole('heading', { name: 'Suggested portfolio plan', exact: true })).toBeVisible()
  await expect(page.locator('.advisor-plans article[data-best] .plan-result')).toContainText('2priority points')
})

for (const width of [1440, 820, 390]) {
  test(`weighted planner is usable at ${width}px`, async ({ page }) => {
    const errors = errorsOn(page)
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/')
    await load(page, [fate('Balanced Fate with a long readable name', [reward('Currency', 2), reward('Armour', 3)])])
    await openPanel(page, '.reward-settings')
    await page.getByLabel('Compare multiple rewards', { exact: true }).check()
    await priority(page, 'regular:currency')
    await priority(page, 'regular:armour', 2)
    await openPanel(page, '.reward-settings')
    await expect(page.locator('.advisor-outcome')).toHaveAttribute('data-state', 'ready')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: join(tmpdir(), `portfolio-${width}.png`), fullPage: true })
    await closePanels(page)
    await page.getByRole('button', { name: /Add Balanced Fate with a long readable name to collected/ }).click()
    await closePanels(page)
    await page.getByRole('button', { name: 'Plan invocation', exact: true }).click()
    await expect(page.locator('.advisor-plans article[data-best] .plan-result')).toContainText('8priority points')
    await page.screenshot({ path: join(tmpdir(), `portfolio-plan-${width}.png`), fullPage: true })
    expect(errors).toEqual([])
  })
}

test('denied profile storage keeps edits usable and exportable without claiming persistence', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) { if (key === 'fate-collector.solver-library.v1') throw new DOMException('Full', 'QuotaExceededError'); return original.call(this, key, value) }
  })
  await page.goto('/')
  await openPanel(page, '.reward-settings')
  await page.getByLabel('Exceptional Gem combo weight').fill('8')
  await expect(page.getByLabel('Exceptional Gem combo weight')).toHaveValue('8')
  await expect(page.getByRole('alert').filter({ hasText: 'could not be saved' })).toBeVisible()
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export profile', exact: true }).click()
  expect((await saved).suggestedFilename()).toBe('fate-solver-profile.json')
  await page.getByLabel('Import solver profile').setInputFiles({ name: 'bad-profile.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...newSolverSettings(), profile: { goals: [{ kind: 'combo', label: 'Invalid', weight: -1 }], avoidModifiers: [] } })) })
  await expect(page.getByRole('alert').filter({ hasText: 'Invalid profile' })).toBeVisible()
})
