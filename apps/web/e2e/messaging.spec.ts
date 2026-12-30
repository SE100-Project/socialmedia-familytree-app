import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

const LIVE_URL = process.env.E2E_LIVE_URL?.trim() || '';
const USER_A_ID = process.env.E2E_USER_A_ID || '0901000001';
const USER_B_ID = process.env.E2E_USER_B_ID || '0901000002';
const USER_C_ID = process.env.E2E_USER_C_ID || '0901000003';
const PASSWORD = process.env.E2E_PASSWORD || 'Dev@123456';

interface LoggedInSession {
  context: BrowserContext;
  page: Page;
  displayName: string;
}

async function openUserSession(
  browser: Browser,
  identifier: string,
  password: string,
): Promise<LoggedInSession> {
  const context = await browser.newContext({
    permissions: ['microphone', 'camera'],
  });
  const page = await context.newPage();

  const meResponsePromise = page.waitForResponse(
    (res) => res.url().includes('/auth/me') && res.request().method() === 'GET' && res.ok(),
  );

  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  await page.locator('#login-identifier').fill(identifier);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/$/);

  const meRes = await meResponsePromise;
  const meJson = (await meRes.json()) as { displayName?: string | null };
  const displayName = meJson.displayName?.trim() || '';

  await page.goto('/messages');
  await expect(page.getByRole('heading', { name: 'Tin nhắn' })).toBeVisible();

  return { context, page, displayName };
}

async function openDirectChatWith(page: Page, targetName: string): Promise<string> {
  await page.getByRole('button', { name: 'Tin nhắn mới' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tin nhắn mới' });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Nhắn 1–1' }).click();
  if (targetName) {
    await dialog.getByRole('searchbox', { name: 'Tìm thành viên' }).fill(targetName);
  }
  const pickItem = dialog.locator('.msg-pick-item').filter({ hasText: targetName }).first();
  await expect(pickItem).toBeVisible();
  await pickItem.click();

  await dialog.getByRole('button', { name: 'Mở trò chuyện' }).click();
  await expect(page).toHaveURL(/\/messages\/[^/]+$/);
  await expect(dialog).toBeHidden();
  return page.url();
}

async function sendTextMessage(page: Page, text: string) {
  const input = page.getByRole('textbox', { name: 'Nội dung tin nhắn' });
  await expect(input).toBeVisible();
  await input.fill(text);
  await page.getByRole('button', { name: 'Gửi tin nhắn' }).click();
  await expect(page.locator('.msg-bubble').filter({ hasText: text }).first()).toBeVisible();
}

async function openConversationFromList(page: Page, title: string) {
  const item = page.locator('.msg-conv-item').filter({ hasText: title }).first();
  if (!(await item.isVisible().catch(() => false))) {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Tin nhắn' })).toBeVisible();
  }
  await expect(item).toBeVisible();
  await item.click();
  await expect(page).toHaveURL(/\/messages\/[^/]+$/);
}

test.describe('Messaging & Calling E2E (live stack)', () => {
  test.skip(
    !LIVE_URL,
    'Cần chạy cùng backend API + Socket.IO thật qua biến E2E_LIVE_URL',
  );
  test.describe.configure({ mode: 'serial' });

  let sessionA: LoggedInSession | null = null;
  let sessionB: LoggedInSession | null = null;
  let sessionC: LoggedInSession | null = null;
  let directUrlAB = '';

  const runId = Date.now();

  test.beforeAll(async ({ browser }) => {
    sessionA = await openUserSession(browser, USER_A_ID, PASSWORD);
    sessionB = await openUserSession(browser, USER_B_ID, PASSWORD);
  });

  test.afterAll(async () => {
    await sessionC?.context.close().catch(() => {});
    await sessionB?.context.close().catch(() => {});
    await sessionA?.context.close().catch(() => {});
  });

  test('chat 1–1 realtime và thu hồi tin nhắn', async () => {
    const pageA = sessionA!.page;
    const pageB = sessionB!.page;
    const msgFromA = `E2E-DM-A-${runId}`;
    const msgFromB = `E2E-DM-B-${runId}`;

    directUrlAB = await openDirectChatWith(pageA, sessionB!.displayName);
    await sendTextMessage(pageA, msgFromA);

    await openConversationFromList(pageB, sessionA!.displayName);
    await expect(pageB.locator('.msg-bubble').filter({ hasText: msgFromA }).first()).toBeVisible();

    await sendTextMessage(pageB, msgFromB);
    await expect(pageA.locator('.msg-bubble').filter({ hasText: msgFromB }).first()).toBeVisible();

    // A thu hồi tin vừa gửi → cả hai phía thấy trạng thái đã thu hồi
    const rowA = pageA.locator('.msg-row').filter({ hasText: msgFromA }).first();
    await rowA.hover();
    await rowA.getByRole('button', { name: 'Thu hồi tin nhắn' }).click();

    await expect(pageA.locator('.msg-bubble').filter({ hasText: msgFromA })).toHaveCount(0);
    await expect(pageB.locator('.msg-bubble').filter({ hasText: msgFromA })).toHaveCount(0);
    await expect(pageA.locator('.msg-bubble.is-recalled').first()).toBeVisible();
    await expect(pageB.locator('.msg-bubble.is-recalled').first()).toBeVisible();
  });

  test('tạo nhóm và chat nhóm realtime', async () => {
    const pageA = sessionA!.page;
    const pageB = sessionB!.page;
    const groupName = `Nhóm E2E ${runId}`;
    const groupMsgA = `E2E-GRP-A-${runId}`;
    const groupMsgB = `E2E-GRP-B-${runId}`;

    await pageA.getByRole('button', { name: 'Tin nhắn mới' }).click();
    const dialog = pageA.getByRole('dialog', { name: 'Tin nhắn mới' });
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: 'Tạo nhóm' }).first().click();
    await dialog.getByRole('textbox', { name: 'Tên nhóm' }).fill(groupName);
    if (sessionB!.displayName) {
      await dialog.getByRole('searchbox', { name: 'Tìm thành viên' }).fill(sessionB!.displayName);
    }
    const pickB = dialog.locator('.msg-pick-item').filter({ hasText: sessionB!.displayName }).first();
    await expect(pickB).toBeVisible();
    await pickB.click();

    await dialog.locator('.msg-modal-foot').getByRole('button', { name: 'Tạo nhóm' }).click();
    await expect(dialog).toBeHidden();
    await expect(pageA.getByRole('heading', { name: groupName })).toBeVisible();

    await sendTextMessage(pageA, groupMsgA);

    await openConversationFromList(pageB, groupName);
    await expect(pageB.locator('.msg-bubble').filter({ hasText: groupMsgA }).first()).toBeVisible();

    await sendTextMessage(pageB, groupMsgB);
    await expect(pageA.locator('.msg-bubble').filter({ hasText: groupMsgB }).first()).toBeVisible();
  });

  test('chặn và bỏ chặn 1–1 khóa nút gọi và khung nhập tin', async () => {
    const pageA = sessionA!.page;
    await pageA.goto(directUrlAB);
    await expect(pageA.getByRole('button', { name: 'Gọi thoại' })).toBeEnabled();

    await pageA.getByRole('button', { name: 'Thông tin hội thoại' }).click();
    const drawer = pageA.locator('aside.msg-drawer');
    await expect(drawer).toBeVisible();

    await drawer.getByRole('button', { name: 'Chặn người dùng' }).click();
    await expect(
      pageA.getByText('Không thể gửi tin nhắn hoặc gọi cho người dùng này'),
    ).toBeVisible();
    await expect(pageA.getByRole('button', { name: 'Gọi thoại' })).toBeDisabled();

    // Khôi phục trạng thái bỏ chặn để phục vụ kiểm thử cuộc gọi
    await drawer.getByRole('button', { name: 'Bỏ chặn' }).click();
    await expect(pageA.getByRole('button', { name: 'Gọi thoại' })).toBeEnabled();
    await drawer.getByRole('button', { name: 'Đóng' }).click();
  });

  test('signaling gọi thoại: từ chối và ghi CALL_LOG', async () => {
    const pageA = sessionA!.page;
    const pageB = sessionB!.page;

    await pageA.goto(directUrlAB);
    await openConversationFromList(pageB, sessionA!.displayName);

    const rejectedCountBefore = await pageA
      .locator('.msg-call-log')
      .filter({ hasText: 'Cuộc gọi bị từ chối' })
      .count();

    await pageA.getByRole('button', { name: 'Gọi thoại' }).click();

    const overlayA = pageA.locator('.call-backdrop');
    const overlayB = pageB.locator('.call-backdrop');
    await expect(overlayA).toBeVisible();
    await expect(overlayA.getByText('Đang gọi...')).toBeVisible();
    await expect(overlayB).toBeVisible();
    await expect(overlayB.getByText('Cuộc gọi thoại đến')).toBeVisible();

    await overlayB.getByRole('button', { name: 'Từ chối cuộc gọi' }).click();

    await expect(overlayA).toBeHidden();
    await expect(overlayB).toBeHidden();
    await expect(
      pageA.locator('.msg-call-log').filter({ hasText: 'Cuộc gọi bị từ chối' }),
    ).toHaveCount(rejectedCountBefore + 1);
  });

  test('signaling gọi thoại: báo máy bận (BUSY) và ghi CALL_LOG', async ({ browser }) => {
    const pageA = sessionA!.page;
    const pageB = sessionB!.page;
    sessionC = await openUserSession(browser, USER_C_ID, PASSWORD);
    const pageC = sessionC.page;

    await openDirectChatWith(pageC, sessionB!.displayName);
    const busyCountBefore = await pageC.locator('.msg-call-log').filter({ hasText: 'Máy bận' }).count();

    await pageA.goto(directUrlAB);
    await pageA.getByRole('button', { name: 'Gọi thoại' }).click();

    const overlayA = pageA.locator('.call-backdrop');
    const overlayB = pageB.locator('.call-backdrop');
    await expect(overlayA).toBeVisible();
    await expect(overlayB.getByText('Cuộc gọi thoại đến')).toBeVisible();

    // C gọi tới B trong lúc B đang đổ chuông với A → BUSY
    await pageC.getByRole('button', { name: 'Gọi thoại' }).click();
    await expect(pageC.locator('.call-backdrop')).toBeHidden();
    await expect(pageC.locator('.msg-call-log').filter({ hasText: 'Máy bận' })).toHaveCount(
      busyCountBefore + 1,
    );

    // A hủy cuộc gọi để dọn sạch trạng thái registry
    await overlayA.getByRole('button', { name: 'Kết thúc cuộc gọi' }).click();
    await expect(overlayA).toBeHidden();
    await expect(overlayB).toBeHidden();
  });
});
