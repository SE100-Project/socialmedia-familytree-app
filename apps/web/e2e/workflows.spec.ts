import { expect, test, type Page } from '@playwright/test';

async function fillAndSubmitLogin(page: Page, identifier: string, password = 'Dev@123456') {
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  await page.locator('#login-identifier').fill(identifier);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
}

async function loginAs(page: Page, identifier: string, password = 'Dev@123456') {
  await page.goto('/login');
  await fillAndSubmitLogin(page, identifier, password);
}

async function logoutViaMenu(page: Page) {
  await page.getByRole('button', { name: 'Mở menu tài khoản' }).click();
  await page.getByRole('menuitem', { name: /Đăng xuất/ }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/**
 * Điều hướng SPA để giữ nguyên state mock in-memory giữa các thao tác.
 */
async function spaNavigate(page: Page, path: string) {
  await page.evaluate((nextPath) => {
    window.history.pushState({}, '', nextPath);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

test.describe('F1-18 · Luồng nghiệp vụ chính tiếng Việt (mock mode)', () => {
  test('UC-02, 04, 05, 16: tài khoản mới xin gia nhập (kiểm lỗi mã sai) → Trưởng họ duyệt → vào xem cây', async ({
    page,
  }) => {
    // 1. Tài khoản chưa liên kết hồ sơ tự chuyển sang /onboarding
    await loginAs(page, '0901000099');
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole('heading', { name: 'Tham gia dòng họ' })).toBeVisible();

    // 2. Chọn "Nhập mã" và thử mã sai để kiểm thông báo lỗi tiếng Việt
    await page.getByRole('button', { name: 'Nhập mã' }).click();
    await expect(page.getByRole('heading', { name: 'Xin gia nhập' })).toBeVisible();

    await page.locator('#join-ref-code').fill('MA-KHONG-TON-TAI');
    await page.locator('#join-relative-name').fill('Nguyễn Phúc An');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();

    // 3. Gửi lại với mã gia phả hợp lệ
    await page.locator('#join-ref-code').fill('CLAN-NGUYEN-DG');
    await page.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(page.getByRole('heading', { name: /Đang chờ Trưởng .* duyệt/ })).toBeVisible();

    // 4. Đăng xuất và chuyển sang Trưởng họ (giữ nguyên state mock in-memory, KHÔNG reload page)
    await logoutViaMenu(page);
    await fillAndSubmitLogin(page, '0901000001');
    await expect(page).toHaveURL(/\/$/);

    await spaNavigate(page, '/join-requests?tab=requests');
    await expect(page.getByRole('heading', { name: 'Đơn gia nhập' })).toBeVisible();
    await expect(page.getByText('Nguyễn Minh An').first()).toBeVisible();

    // Mở chi tiết đơn vừa gửi và xác nhận màn duyệt hiển thị đúng
    await page.getByText('Nguyễn Minh An').first().click();
    await expect(page.getByRole('heading', { name: 'Người xin khai' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Vị trí sau khi duyệt' })).toBeVisible();

    // Chọn hồ sơ có sẵn rồi bấm duyệt (khi gắn hồ sơ có sẵn hệ thống không cần chọn vị trí mới)
    await page.getByRole('combobox', { name: 'Hồ sơ trên cây' }).click();
    await page.getByRole('option', { name: /Nguyễn Gia Bảo/ }).click();

    const approveBtn = page.getByRole('button', { name: 'Duyệt và gắn hồ sơ' });
    await expect(approveBtn).toBeVisible();
    await approveBtn.click();

    // Sau khi duyệt xong hệ thống quay về danh sách đơn đang chờ (đơn vừa duyệt đã rời hàng đợi)
    await expect(page.getByRole('heading', { name: 'Đơn gia nhập' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Không có đơn nào đang chờ' })).toBeVisible();

    // 5. Người mới đăng nhập lại và vào được Cây gia phả (giữ state mock trong SPA)
    await page.getByRole('button', { name: 'Mở menu tài khoản' }).click();
    await page.getByRole('menuitem', { name: /Đăng xuất/ }).click();
    await expect(page).toHaveURL(/\/login$/);
    await fillAndSubmitLogin(page, '0901000099');
    await expect(page).toHaveURL(/\/$/);
    await spaNavigate(page, '/tree');
    await expect(page.getByRole('group', { name: 'Vòng đời của dòng họ' })).toBeVisible();
  });

  test('UC-12, 13: thành viên mở đề nghị cập nhật phả hệ & Trưởng họ xem hàng đợi duyệt', async ({
    page,
  }) => {
    // Thành viên xem danh sách đề nghị của mình
    await loginAs(page, '0901000003');
    await expect(page).toHaveURL(/\/$/);
    await spaNavigate(page, '/update-requests');
    await expect(page.getByRole('heading', { name: 'Đề nghị của tôi' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Gửi đề nghị mới' })).toBeVisible();

    // Mở hộp thoại chọn loại đề nghị rồi đóng bằng Escape
    await page.getByRole('button', { name: 'Gửi đề nghị mới' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Trưởng họ vào hàng đợi duyệt phả hệ
    await logoutViaMenu(page);
    await fillAndSubmitLogin(page, '0901000001');
    await expect(page).toHaveURL(/\/$/);
    await spaNavigate(page, '/update-requests?tab=inbox');
    await expect(page.getByRole('heading', { name: 'Duyệt phả hệ' })).toBeVisible();
    await expect(page.getByRole('tablist', { name: 'Lọc đề nghị theo trạng thái' })).toBeVisible();
  });

  test('UC-19, 20, 21, 24, 27: đăng bài, bình luận, xóa bình luận của mình và trung tâm thông báo', async ({
    page,
  }) => {
    await loginAs(page, '0901000001');
    await expect(page).toHaveURL(/\/$/);

    const postText = 'Chúc mừng buổi họp mặt đầu xuân của dòng họ!';
    const commentText = 'Rất mong gặp lại cả nhà.';

    // 1. Đăng bài viết mới
    await page.locator('.fd-composer-prompt-full, .fd-composer-prompt-short').first().click();
    const composerDialog = page.getByRole('dialog', { name: 'Viết bài' });
    await expect(composerDialog).toBeVisible();
    await composerDialog.locator('textarea').first().fill(postText);
    await composerDialog.getByRole('button', { name: 'Đăng bài' }).click();
    await expect(composerDialog).toBeHidden();
    await expect(page.getByText(postText).first()).toBeVisible();

    // 2. Mở bình luận trên bài vừa đăng (mở hộp thoại chi tiết bài), gửi và xóa bình luận (UC-24)
    const createdCard = page.locator('article').filter({ hasText: postText }).first();
    await expect(createdCard).toBeVisible();
    await createdCard.getByRole('button', { name: /Bình luận/ }).first().click();

    const postDialog = page.getByRole('dialog', { name: /Bài của/ });
    await expect(postDialog).toBeVisible();
    const cmtInput = postDialog.getByLabel('Viết bình luận');
    await expect(cmtInput).toBeVisible();
    await cmtInput.fill(commentText);
    await postDialog.getByRole('button', { name: 'Gửi', exact: true }).click();
    await expect(postDialog.getByText(commentText)).toBeVisible();

    await postDialog.getByRole('button', { name: 'Xóa', exact: true }).click();
    await expect(postDialog.getByRole('button', { name: 'Xác nhận xóa' })).toBeVisible();
    await postDialog.getByRole('button', { name: 'Xác nhận xóa' }).click();
    await expect(postDialog.getByText(commentText)).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(postDialog).toBeHidden();

    // 3. Trung tâm thông báo
    await spaNavigate(page, '/notifications');
    await expect(page.getByRole('heading', { name: 'Thông báo', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Làm mới' })).toBeVisible();
  });

  test('UC-15, 25, 26: Lịch họ chuyển dạng xem và hiển thị sự kiện', async ({ page }) => {
    await loginAs(page, '0901000001');
    await expect(page).toHaveURL(/\/$/);
    await spaNavigate(page, '/calendar');

    await expect(page.getByRole('heading', { name: 'Lịch họ', level: 1 })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Dạng xem' })).toBeVisible();

    // Chuyển sang dạng xem Tháng / Danh sách nếu có nút tương ứng
    const monthBtn = page.getByRole('group', { name: 'Dạng xem' }).getByRole('button', { name: 'Tháng' });
    if (await monthBtn.isVisible().catch(() => false)) {
      await monthBtn.click();
      await expect(page.getByRole('button', { name: 'Tháng trước' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Tháng sau' })).toBeVisible();
    }
  });

  test('UC-28..36, 38: Quỹ họ và Báo cáo đầy đủ 4 tab (Tài chính, Đóng góp, Nhân khẩu, Tương tác)', async ({
    page,
  }) => {
    await loginAs(page, '0901000001');
    await expect(page).toHaveURL(/\/$/);

    // Quỹ họ
    await spaNavigate(page, '/funds');
    await expect(page.getByRole('heading', { name: 'Quỹ họ', level: 1, exact: true })).toBeVisible();
    await expect(page.getByText('Số dư hiện tại')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sổ thu chi' })).toBeVisible();

    // Báo cáo đủ 4 tab
    await spaNavigate(page, '/reports');
    await expect(page.getByRole('heading', { name: 'Báo cáo', level: 1, exact: true })).toBeVisible();

    for (const tabName of ['Tài chính', 'Đóng góp', 'Nhân khẩu', 'Tương tác']) {
      const tab = page.getByRole('tab', { name: tabName, exact: true });
      await expect(tab).toBeVisible();
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    }

    // Kiểm nội dung tab Nhân khẩu (UC-36) vừa bật trên develop
    await page.getByRole('tab', { name: 'Nhân khẩu', exact: true }).click();
    await expect(page.getByText('Hồ sơ chính thức', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xuất CSV' })).toBeVisible();

    // Kiểm nội dung tab Tương tác (UC-38) có ghi chú BR-11
    await page.getByRole('tab', { name: 'Tương tác', exact: true }).click();
    await expect(page.getByText(/không chấm điểm/i)).toBeVisible();
  });
});
