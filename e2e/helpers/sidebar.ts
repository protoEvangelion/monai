import { expect, type Page } from '@playwright/test'

/**
 * The sidebar is permanent only from `2xl` (1536px) up; iPads (<= 1366) and
 * Playwright's 1280px default viewport get the drawer instead. Tests that walk
 * the nav or open Settings therefore have to open the drawer first.
 */
export async function openSidebarIfHidden(page: Page) {
  // The shell mounts after hydration, so wait for the header before deciding:
  // checking too early reports "not visible" for everything.
  await page.locator('header').first().waitFor({ state: 'visible', timeout: 20_000 })

  const trigger = page.getByRole('button', { name: 'Open sidebar' })
  if (await trigger.isVisible()) {
    await trigger.click()
    await expect(page.getByRole('navigation')).toBeVisible()
  }
}

/** The nav is inside the drawer at narrow widths, so it closes after a click. */
export async function sidebarNav(page: Page) {
  await openSidebarIfHidden(page)
  return page.getByRole('navigation')
}
