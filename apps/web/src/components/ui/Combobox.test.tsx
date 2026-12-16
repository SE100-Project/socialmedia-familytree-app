// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Combobox } from './Combobox';

type Item = { id: string; name: string };
const ITEMS: Item[] = [
  { id: 'a', name: 'Nguyễn Văn An' },
  { id: 'b', name: 'Trần Thị Bình' },
  { id: 'c', name: 'Lê Đức Cường' },
];

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <Combobox
        id="cb"
        items={ITEMS}
        value={value}
        onChange={setValue}
        getKey={(i) => i.id}
        getLabel={(i) => i.name}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

afterEach(cleanup);

describe('Combobox', () => {
  it('lọc không dấu: "duc" khớp "Lê Đức Cường"', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'duc' } });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain('Lê Đức Cường');
  });

  it('↓ + Enter chọn mục, nút X bỏ chọn', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByTestId('value').textContent).toBe('b');
    expect((input as HTMLInputElement).value).toBe('Trần Thị Bình');

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }));
    expect(screen.getByTestId('value').textContent).toBe('');
  });

  it('báo rỗng khi không khớp', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Không có kết quả phù hợp')).toBeTruthy();
  });
});
