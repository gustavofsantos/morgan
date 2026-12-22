import { expect, test } from '@playwright/test'

test('home screen loads without page errors', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto('/')

  await expect(page.getByText('Morgan', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New board', exact: true }).first()).toBeVisible()
  expect(errors).toEqual([])
})
