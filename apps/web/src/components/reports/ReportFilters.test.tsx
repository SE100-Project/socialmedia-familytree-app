import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { getReportPeriodRange } from '../../lib/reports-api';
import {
  REPORT_DATE_ERROR_ID,
  ReportDateErrorBanner,
  ReportFilters,
  type ReportFiltersProps,
} from './ReportFilters';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('vi');
});

function makeProps(overrides: Partial<ReportFiltersProps> = {}): ReportFiltersProps {
  const thisYear = getReportPeriodRange('this_year');
  return {
    funds: [],
    selectedFundId: '',
    onChangeFundId: vi.fn(),
    from: thisYear.from,
    to: thisYear.to,
    allowAllTime: false,
    dateError: null,
    onApplyPreset: vi.fn(),
    onClearPeriod: vi.fn(),
    onChangeFrom: vi.fn(),
    onChangeTo: vi.fn(),
    exporting: false,
    onExport: vi.fn(),
    ...overrides,
  };
}

function renderFilters(overrides: Partial<ReportFiltersProps> = {}) {
  const props = makeProps(overrides);
  const result = render(
    <MemoryRouter>
      <ReportFilters {...props} />
      <ReportDateErrorBanner error={props.dateError} />
      <button type="button">Ngoài bảng</button>
    </MemoryRouter>,
  );
  return { ...result, props };
}

describe('ReportFilters (bảng Chọn kỳ)', () => {
  it('mở bảng đưa tiêu điểm vào nút kỳ đang chọn', () => {
    renderFilters();

    fireEvent.click(screen.getByRole('button', { name: /Chọn kỳ:/ }));
    const dialog = screen.getByRole('dialog', { name: 'Chọn kỳ' });
    const activeChip = within(dialog).getByRole('button', { name: 'Năm nay' });

    expect(activeChip.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(activeChip);
  });

  it('mở bảng khi không có kỳ nào đang chọn thì đưa tiêu điểm vào nút đầu tiên', () => {
    renderFilters({ from: '2024-03-05', to: '2024-09-20' });

    fireEvent.click(screen.getByRole('button', { name: /Chọn kỳ:/ }));
    const dialog = screen.getByRole('dialog', { name: 'Chọn kỳ' });
    const firstChip = within(dialog).getByRole('button', { name: 'Tháng này' });

    expect(document.activeElement).toBe(firstChip);
  });

  it('đóng bảng khi tiêu điểm sang phần tử ngoài periodWrapRef và giữ mở khi ở trong bảng', () => {
    renderFilters();

    fireEvent.click(screen.getByRole('button', { name: /Chọn kỳ:/ }));
    const dialog = screen.getByRole('dialog', { name: 'Chọn kỳ' });
    const fromInput = within(dialog).getByLabelText('Từ');
    const toInput = within(dialog).getByLabelText('Đến');

    act(() => {
      toInput.focus();
      fromInput.focus();
    });
    expect(screen.getByRole('dialog', { name: 'Chọn kỳ' })).toBeTruthy();
    expect(document.activeElement).toBe(fromInput);

    const outsideBtn = screen.getByRole('button', { name: 'Ngoài bảng' });
    act(() => {
      outsideBtn.focus();
    });
    expect(screen.queryByRole('dialog', { name: 'Chọn kỳ' })).toBeNull();
    expect(document.activeElement).toBe(outsideBtn);
  });

  it('giữ bảng mở khi tiêu điểm về body rồi đóng khi focus vào nút ngoài', () => {
    renderFilters();

    fireEvent.click(screen.getByRole('button', { name: /Chọn kỳ:/ }));
    const dialog = screen.getByRole('dialog', { name: 'Chọn kỳ' });
    const toInput = within(dialog).getByLabelText('Đến');
    const outsideBtn = screen.getByRole('button', { name: 'Ngoài bảng' });

    act(() => {
      toInput.focus();
      toInput.blur();
    });
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByRole('dialog', { name: 'Chọn kỳ' })).toBeTruthy();

    act(() => {
      outsideBtn.focus();
    });
    expect(screen.queryByRole('dialog', { name: 'Chọn kỳ' })).toBeNull();
    expect(document.activeElement).toBe(outsideBtn);
  });

  it('gắn aria-invalid và aria-describedby trỏ tới ReportDateErrorBanner trên hai ô ngày khi có lỗi', () => {
    const { rerender, props } = renderFilters({ dateError: null });

    fireEvent.click(screen.getByRole('button', { name: /Chọn kỳ:/ }));
    const dialog = screen.getByRole('dialog', { name: 'Chọn kỳ' });
    const fromInput = within(dialog).getByLabelText('Từ');
    const toInput = within(dialog).getByLabelText('Đến');

    expect(fromInput.getAttribute('aria-invalid')).toBe('false');
    expect(fromInput.getAttribute('aria-describedby')).toBeNull();
    expect(toInput.getAttribute('aria-invalid')).toBe('false');
    expect(toInput.getAttribute('aria-describedby')).toBeNull();
    expect(document.getElementById(REPORT_DATE_ERROR_ID)).toBeNull();

    const errorMsg = 'Ngày bắt đầu không được lớn hơn ngày kết thúc.';
    rerender(
      <MemoryRouter>
        <ReportFilters {...props} dateError={errorMsg} />
        <ReportDateErrorBanner error={errorMsg} />
        <button type="button">Ngoài bảng</button>
      </MemoryRouter>,
    );

    const alert = screen.getByRole('alert');
    expect(alert.id).toBe(REPORT_DATE_ERROR_ID);
    expect(fromInput.getAttribute('aria-invalid')).toBe('true');
    expect(fromInput.getAttribute('aria-describedby')).toBe(REPORT_DATE_ERROR_ID);
    expect(toInput.getAttribute('aria-invalid')).toBe('true');
    expect(toInput.getAttribute('aria-describedby')).toBe(REPORT_DATE_ERROR_ID);
  });
});
