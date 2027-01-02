import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, identifier: string, password = 'Dev@123456') {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  await page.locator('#login-identifier').fill(identifier);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

async function expectNoHorizontalOverflow(page: Page, route: string) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    result.scrollWidth,
    `Tràn ngang trên route ${route}: scrollWidth=${result.scrollWidth} > innerWidth=${result.innerWidth}`,
  ).toBeLessThanOrEqual(result.innerWidth + 2);
}

const VIEWPORTS = [
  { name: '360px (mobile)', width: 360, height: 800 },
  { name: '768px (tablet)', width: 768, height: 1024 },
  { name: '1366px (desktop)', width: 1366, height: 768 },
];

test.describe('F1-18 · Responsive (360/768/1366 px), A11y bàn phím & phân quyền', () => {
  for (const vp of VIEWPORTS) {
    test(`không tràn ngang ở ${vp.name} trên các màn hình chính`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `/login @ ${vp.name}`);

      await loginAs(page, '0901000001');
      await expect(page).toHaveURL(/\/$/);

      for (const route of ['/', '/tree', '/funds', '/reports', '/calendar', '/notifications']) {
        await page.goto(route);
        await expect(page.locator('main, header').first()).toBeVisible();
        await page.waitForTimeout(200);
        await expectNoHorizontalOverflow(page, `${route} @ ${vp.name}`);
      }
    });
  }

  test('thông báo lỗi tiếng Việt trên /login và điều hướng bàn phím cơ bản', async ({ page }) => {
    await page.goto('/login');

    // Gửi rỗng → báo lỗi tiếng Việt thân thiện
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();

    // Sai mật khẩu → báo lỗi tiếng Việt
    await page.locator('#login-identifier').fill('0901000001');
    await page.locator('#login-password').fill('SaiMatKhau@999');
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Sai|không đúng/i }).first()).toBeVisible();

    // Tab di chuyển focus được
    await page.locator('#login-identifier').focus();
    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
    expect(['INPUT', 'BUTTON', 'A']).toContain(focusedTag);

    // Đăng nhập đúng rồi mở menu tài khoản và đóng bằng Escape
    await page.locator('#login-password').fill('Dev@123456');
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.getByRole('button', { name: 'Mở menu tài khoản' }).click();
    await expect(page.getByRole('menuitem', { name: /Đăng xuất/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem', { name: /Đăng xuất/ })).toBeHidden();
  });

  test('phân quyền route: Kỹ thuật viên vào được /tech, /support, /audit-logs; Thành viên bị chặn ở /reports', async ({
    page,
  }) => {
    // Kỹ thuật viên không bị MemberGuard chặn
    await loginAs(page, '0901000004');
    await page.goto('/tech');
    await expect(page).toHaveURL(/\/tech$/);
    await expect(page.locator('main, header').first()).toBeVisible();

    await page.goto('/support');
    await expect(page).toHaveURL(/\/support$/);
    await expect(page.locator('main, header').first()).toBeVisible();

    await page.goto('/audit-logs');
    await expect(page).toHaveURL(/\/audit-logs$/);
    await expect(page.locator('main, header').first()).toBeVisible();

    // Đăng xuất và kiểm tra Thành viên thường
    await page.getByRole('button', { name: 'Mở menu tài khoản' }).click();
    await page.getByRole('menuitem', { name: /Đăng xuất/ }).click();
    await expect(page).toHaveURL(/\/login$/);

    await loginAs(page, '0901000003');
    await expect(page).toHaveURL(/\/$/);
    await page.goto('/reports');
    await expect(page.getByText('Phần này dành cho Trưởng họ và Trưởng chi')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Xem Quỹ họ' })).toHaveAttribute('href', '/funds');
  });
});
