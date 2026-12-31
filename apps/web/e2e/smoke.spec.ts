import { expect, test, type Page } from '@playwright/test';

async function loginAsClanHead(page: Page) {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  await page.locator('#login-identifier').fill('0901000001');
  await page.locator('#login-password').fill('Dev@123456');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('Smoke E2E (mock mode)', () => {
  test('đăng nhập, vào Bảng tin, Cây gia phả, Quỹ dòng họ, trang 404 và đăng xuất', async ({
    page,
  }) => {
    // 1. Auth & Bảng tin
    await loginAsClanHead(page);
    await expect(page.locator('header')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Điều hướng chính' })).toBeVisible();

    // 2. Cây gia phả
    await page.goto('/tree');
    await expect(page.getByRole('group', { name: 'Vòng đời của dòng họ' })).toBeVisible();
    await page.goto('/tree?view=chart');
    await expect(page.locator('.react-flow')).toBeVisible();
    await expect(page.getByText('Đã xảy ra sự cố')).toHaveCount(0);

    // 3. Quỹ dòng họ & chuyển tab
    await page.goto('/funds');
    await expect(
      page.getByRole('heading', { name: 'Quỹ họ', level: 1, exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Số dư hiện tại')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sổ thu chi' })).toBeVisible();

    await page.goto('/funds?tab=contributions&scope=managed');
    await expect(
      page.getByRole('heading', { name: 'Quỹ và đợt góp', level: 1, exact: true }),
    ).toBeVisible();
    for (const tabName of [/^Chờ đối chiếu/, /^Sổ thu chi/, /^Đợt vận động/]) {
      const tab = page.getByRole('tab', { name: tabName });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    }

    await page.goto('/reports');
    await expect(
      page.getByRole('heading', { name: 'Báo cáo', level: 1, exact: true }),
    ).toBeVisible();
    const reportContributionsTab = page.getByRole('tab', { name: 'Đóng góp', exact: true });
    await reportContributionsTab.click();
    await expect(reportContributionsTab).toHaveAttribute('aria-selected', 'true');

    // 4. NotFoundPage & Đăng xuất
    await page.goto('/duong-dan-khong-ton-tai');
    await expect(page.getByRole('heading', { name: 'Không tìm thấy trang này' })).toBeVisible();
    await page.getByRole('button', { name: 'Về trang chính' }).click();
    await expect(page).toHaveURL(/\/$/);

    // Mở menu tài khoản rồi bấm Đăng xuất
    await page.getByRole('button', { name: 'Mở menu tài khoản' }).click();
    await page.getByRole('menuitem', { name: /Đăng xuất/ }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});
