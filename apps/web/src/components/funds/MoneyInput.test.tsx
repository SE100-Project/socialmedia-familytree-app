import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { MoneyInput } from './MoneyInput';

afterEach(() => {
  cleanup();
  setLanguage('vi');
});

function ControlledMoneyInput({ initial = '' }: { initial?: string }) {
  const [val, setVal] = useState(initial);
  return (
    <div>
      <MoneyInput id="money-test" aria-label="Số tiền" value={val} onChange={setVal} />
      <output data-testid="raw-digits">{val}</output>
    </div>
  );
}

describe('MoneyInput', () => {
  it('định dạng dấu chấm khi gõ, trả ra chuỗi số thuần và hiện số tiền bằng chữ tiếng Việt', () => {
    render(<ControlledMoneyInput />);
    const input = screen.getByLabelText('Số tiền') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '2000000' } });
    expect(input.value).toBe('2.000.000');
    expect(screen.getByTestId('raw-digits').textContent).toBe('2000000');
    expect(screen.getByText('Hai triệu đồng')).toBeTruthy();
  });

  it('nhận giá trị dán có dấu phân cách và đơn vị, giới hạn tối đa 12 chữ số', () => {
    render(<ControlledMoneyInput />);
    const input = screen.getByLabelText('Số tiền') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '2.000.000 đ' } });
    expect(input.value).toBe('2.000.000');
    expect(screen.getByTestId('raw-digits').textContent).toBe('2000000');

    fireEvent.change(input, { target: { value: '123456789012345' } });
    expect(screen.getByTestId('raw-digits').textContent).toBe('123456789012');
    expect(input.value).toBe('123.456.789.012');
  });

  it('giữ đúng vị trí con trỏ khi chèn số ở giữa', () => {
    render(<ControlledMoneyInput initial="2000000" />);
    const input = screen.getByLabelText('Số tiền') as HTMLInputElement;
    input.focus();

    // Giá trị đang hiện: "2.000.000" -> chèn chữ số 5 sau chữ số thứ 4 ("2.0005.000")
    fireEvent.change(input, {
      target: { value: '2.0005.000', selectionStart: 6 },
    });
    expect(input.value).toBe('20.005.000');
    expect(screen.getByTestId('raw-digits').textContent).toBe('20005000');
    expect(input.selectionStart).toBe(6);
  });

  it('bản tiếng Anh dùng dấu phẩy, đơn vị VND và không hiện chữ tiếng Việt', () => {
    setLanguage('en');
    render(<ControlledMoneyInput initial="1500000" />);
    const input = screen.getByLabelText('Số tiền') as HTMLInputElement;

    expect(input.value).toBe('1,500,000');
    expect(screen.getByText('VND')).toBeTruthy();
    expect(screen.queryByText(/đồng/)).toBeNull();
  });
});
