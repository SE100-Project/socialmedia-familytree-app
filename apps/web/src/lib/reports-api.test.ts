import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getToken, setToken } from './api';
import {
  buildContributionReportSearchParams,
  buildFinancialReportSearchParams,
  downloadReportCsv,
  getReportPeriodRange,
  validateReportDateRange,
} from './reports-api';

describe('reports-api helpers', () => {
  describe('getReportPeriodRange', () => {
    it('tính đúng tháng, quý, năm và năm trước theo giờ Việt Nam', () => {
      // 2026-04-30T18:30:00Z tương ứng 2026-05-01T01:30:00+07:00
      const vietnamMayDay = new Date('2026-04-30T18:30:00.000Z');
      expect(getReportPeriodRange('this_month', vietnamMayDay)).toEqual({
        from: '2026-05-01',
        to: '2026-05-31',
      });
      expect(getReportPeriodRange('this_quarter', vietnamMayDay)).toEqual({
        from: '2026-04-01',
        to: '2026-06-30',
      });
      expect(getReportPeriodRange('this_year', vietnamMayDay)).toEqual({
        from: '2026-01-01',
        to: '2026-12-31',
      });
      expect(getReportPeriodRange('last_year', vietnamMayDay)).toEqual({
        from: '2025-01-01',
        to: '2025-12-31',
      });
    });

    it('tính đúng ngày cuối tháng 2 năm nhuận', () => {
      expect(getReportPeriodRange('this_month', new Date('2024-02-10T05:00:00.000Z'))).toEqual({
        from: '2024-02-01',
        to: '2024-02-29',
      });
    });
  });

  describe('validateReportDateRange', () => {
    it('báo lỗi khi thiếu ngày ở chế độ bắt buộc', () => {
      expect(validateReportDateRange('', '2026-12-31', { required: true })).toContain('đầy đủ');
      expect(validateReportDateRange('', '', { required: false })).toBeNull();
    });

    it('báo lỗi định dạng sai hoặc ngày không tồn tại', () => {
      expect(validateReportDateRange('2026/01/01', '2026-12-31', { required: true })).toContain(
        'không hợp lệ',
      );
      expect(validateReportDateRange('2026-02-30', '2026-03-01', { required: true })).toContain(
        'không hợp lệ',
      );
    });

    it('báo lỗi khi ngày đầu kỳ lớn hơn ngày cuối kỳ', () => {
      expect(validateReportDateRange('2026-06-10', '2026-06-01', { required: true })).toContain(
        'không được lớn hơn',
      );
      expect(validateReportDateRange('2026-06-10', '2026-06-10', { required: true })).toBeNull();
    });
  });

  describe('query serializers', () => {
    it('chỉ đính kèm tham số có giá trị cho báo cáo tài chính', () => {
      const qs = buildFinancialReportSearchParams({
        from: '2026-01-01',
        to: '2026-03-31',
        fundId: 'fund-1',
      }).toString();
      expect(qs).toBe('from=2026-01-01&to=2026-03-31&fundId=fund-1');
    });

    it('đặt mặc định groupBy=person và truyền đủ bộ lọc cho báo cáo đóng góp', () => {
      const qs = buildContributionReportSearchParams({
        fundId: 'f1',
        campaignId: 'c1',
        contributorId: 'p1',
        from: '2026-01-01',
        to: '2026-12-31',
        cursor: 'cur-1',
        limit: 20,
      }).toString();
      expect(qs).toBe(
        'groupBy=person&fundId=f1&campaignId=c1&contributorId=p1&from=2026-01-01&to=2026-12-31&cursor=cur-1&limit=20',
      );
    });
  });

  describe('downloadReportCsv', () => {
    const originalFetch = globalThis.fetch;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;

    beforeEach(() => {
      vi.stubEnv('VITE_USE_MOCK', 'false');
      setToken('jwt-test-token');
      URL.createObjectURL = vi.fn(() => 'blob:mock-url');
      URL.revokeObjectURL = vi.fn();
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      setToken(null);
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    it('gửi header Authorization Bearer và lưu tệp theo Content-Disposition', async () => {
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {});
      const fetchMock = vi.fn(async () =>
        new Response('\uFEFFa,b\n1,2', {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="tai-chinh-2026.csv"',
          },
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const result = await downloadReportCsv(
        '/reports/financial/export?from=2026-01-01&to=2026-12-31&format=csv',
        'fallback.csv',
      );

      expect(result.fileName).toBe('tai-chinh-2026.csv');
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/reports/financial/export?from=2026-01-01&to=2026-12-31&format=csv',
        {
          method: 'GET',
          headers: { Authorization: 'Bearer jwt-test-token' },
          signal: expect.any(AbortSignal),
        },
      );
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
    });

    it('ném ApiError kèm message từ server khi trả 403', async () => {
      globalThis.fetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            message: 'Bạn không quản lý quỹ này (UC-34)',
            code: 'FUND_ACCESS_DENIED',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        ),
      ) as unknown as typeof fetch;

      await expect(
        downloadReportCsv('/reports/financial/export?from=2026-01-01&to=2026-12-31', 'fallback.csv'),
      ).rejects.toMatchObject({
        name: 'ApiError',
        status: 403,
        code: 'FUND_ACCESS_DENIED',
        message: 'Bạn không quản lý quỹ này',
      } satisfies Partial<ApiError>);
    });

    it('xóa token khi server trả 401 giống api() client', async () => {
      globalThis.fetch = vi.fn(async () =>
        new Response(
          JSON.stringify({ message: 'Phiên đăng nhập đã hết hạn.' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      ) as unknown as typeof fetch;

      await expect(
        downloadReportCsv('/reports/financial/export?from=2026-01-01&to=2026-12-31', 'fallback.csv'),
      ).rejects.toMatchObject({
        name: 'ApiError',
        status: 401,
      } satisfies Partial<ApiError>);
      expect(getToken()).toBeNull();
    });
  });
});
