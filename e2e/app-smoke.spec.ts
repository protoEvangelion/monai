import { expect, test } from '@playwright/test'
import { fillNameFilter, selectCategoryFilter, waitForReviewTable } from './helpers/review-table'
import { openSidebarIfHidden, sidebarNav } from './helpers/sidebar'

test.describe('app shell smoke', () => {
  test('navigates every sidebar route', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Transactions to review' })).toBeVisible()

    const routes = [
      { name: 'Transactions', path: '/transactions', heading: 'Transactions' },
      { name: 'Accounts', path: '/accounts', heading: 'Accounts' },
      { name: 'Investments', path: '/investments', heading: 'Investments' },
      { name: 'Categories', path: '/categories', heading: 'Categories' },
      { name: 'Recurrings', path: '/recurrings', heading: 'Recurrings', exact: true },
      { name: 'Dashboard', path: '/', heading: 'Transactions to review' },
    ]

    for (const route of routes) {
      // The drawer closes after each navigation, so reopen it every lap.
      await sidebarNav(page)
      await page.getByRole('navigation').getByRole('link', { name: route.name }).click()
      // Each route compiles on demand in dev, so a cold one can take a while.
      await page.waitForURL((url) => url.pathname === route.path, { timeout: 30_000 })
      await expect(
        page.getByRole('heading', { name: route.heading, exact: route.exact }),
      ).toBeVisible({ timeout: 30_000 })
    }
  })

  test('theme follows the system and the header toggle overrides it', async ({ page }) => {
    // Default preference is "system", so pin the OS scheme for a stable start.
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.getByRole('button', { name: 'Toggle theme' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.getByRole('button', { name: 'Toggle theme' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })

  test('auto theme follows an OS appearance change live', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })

  test('settings modal opens, switches tabs, and closes', async ({ page }) => {
    await page.goto('/')

    // Settings lives in the sidebar footer, which is behind the drawer on narrow screens.
    await openSidebarIfHidden(page)
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()

    await page.getByRole('button', { name: 'Connections' }).click()
    await expect(page.getByText('Linked institutions')).toBeVisible()

    await page.getByRole('button', { name: 'About' }).click()
    await expect(page.getByText('Monai', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Close settings' }).last().click()
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeHidden()
  })

  test('transactions controls search, filter, and open the category picker', async ({ page }) => {
    await page.goto('/transactions')
    await waitForReviewTable(page)

    await fillNameFilter(page, 'Whole')
    await expect(page.getByRole('checkbox', { name: 'Select transaction Whole Foods' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'Select transaction Uber Eats' })).toBeHidden()

    await fillNameFilter(page, '')
    await selectCategoryFilter(page, 'Income')
    await expect(page.getByTestId('transaction-row-5')).toBeVisible()
    await expect(page.getByTestId('transaction-row-1')).toBeHidden()

    await selectCategoryFilter(page, /Groceries/)
    await expect(page.getByTestId('transaction-row-1')).toBeVisible()

    await page
      .locator('[data-testid="transaction-row-1"]')
      .getByRole('button', { name: /Groceries/ })
      .click()
    await expect(page.getByPlaceholder('Search category')).toBeVisible()
  })

  test('categories create menu opens modal', async ({ page }) => {
    await page.goto('/categories')

    await page.getByRole('button', { name: 'New' }).click()
    await page.getByRole('menuitem', { name: 'New Group' }).click()
    const modal = page.locator('[data-slot="modal-dialog"]').filter({ hasText: 'New Group' })
    await expect(modal).toBeVisible()
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await expect(modal).toBeHidden()
  })

  test('recurrings add modal opens, filters, and closes', async ({ page }) => {
    await page.goto('/recurrings')

    await page.getByRole('button', { name: 'Add a recurring' }).click()
    await expect(page.getByRole('heading', { name: 'New recurring' })).toBeVisible()
    await page.getByPlaceholder('Search').fill('Uber')
    await expect(page.getByText('Uber Eats')).toBeVisible()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'New recurring' })).toBeHidden()
  })

  test('mobile sidebar opens, navigates, and closes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')

    await page.getByRole('button', { name: 'Open sidebar' }).click()
    const mobileSidebar = page.locator('aside').filter({ has: page.getByRole('button', { name: 'Close sidebar' }) })
    await expect(mobileSidebar.getByRole('button', { name: 'Close sidebar' })).toBeVisible()
    await mobileSidebar.getByRole('link', { name: 'Accounts' }).click()
    await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible()
    await expect(mobileSidebar.getByRole('button', { name: 'Close sidebar' })).toBeHidden()
  })
})
