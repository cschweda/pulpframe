import { expect } from '@playwright/test'
import { clearApp, gotoApp, test } from './app-helpers'

/** Phase 3 step 5: help in the app, reached from the same place on every page (WCAG 3.2.6). */
test('help is linked from every page and lists the shortcuts', async ({ page }) => {
  await page.goto('/spike')
  await clearApp(page)
  for (const url of ['/', '/all', '/settings']) {
    await gotoApp(page, url)
    await expect(page.getByRole('link', { name: 'Help' })).toBeVisible()
    // The status bar: the version, the changelog and the code, on every page.
    const bar = page.getByTestId('status-bar')
    await expect(bar.getByTestId('app-version')).toHaveText(/PulpFrame \d+\.\d+\.\d+/)
    await expect(bar.getByRole('link', { name: 'Changelog' })).toHaveAttribute('href', 'https://github.com/cschweda/pulpframe/blob/main/CHANGELOG.md')
    await expect(bar.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute('href', 'https://github.com/cschweda/pulpframe')
  }
  await page.getByRole('link', { name: 'Help' }).click()
  await expect(page).toHaveURL(/\/help$/)
  await expect(page.getByRole('heading', { name: 'Help', level: 1 })).toHaveCount(1)
  await page.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name: 'Keyboard shortcuts' }).click()
  await expect(page).toHaveURL(/#keys$/)
  await expect(page.getByRole('table', { name: 'In the reader' })).toContainText('Zoom in, zoom out')
})
