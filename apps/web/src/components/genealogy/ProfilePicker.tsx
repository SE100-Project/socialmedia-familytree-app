import { useCallback, useMemo } from 'react';
import { Combobox, FormField } from '../ui';
import type { MemberProfile } from '../../lib/genealogy-api';

export type ProfilePickerProps = {
  id: string;
  label: string;
  required?: boolean;
  profiles: MemberProfile[];
  branchNameById: Map<string, string>;
  value: string;
  onChange: (profileId: string) => void;
  placeholder?: string;
  error?: string;
  hint?: string;
  excludeId?: string;
};

/** Ô chọn hồ sơ có tìm kiếm (theo tên, đời, chi) trong một control duy nhất. */
export function ProfilePicker({
  id,
  label,
  required,
  profiles,
  branchNameById,
  value,
  onChange,
  placeholder = 'Gõ tên, đời hoặc chi để tìm...',
  error,
  hint,
  excludeId,
}: ProfilePickerProps) {
  const items = useMemo(
    () => profiles.filter((p) => !(excludeId && p.id === excludeId && p.id !== value)),
    [profiles, excludeId, value],
  );

  const describe = useCallback(
    (p: MemberProfile) => {
      const branch = p.branchId ? (branchNameById.get(p.branchId) ?? 'Chi') : 'Toàn họ';
      return `Đời ${p.generation ?? '?'} · ${branch}`;
    },
    [branchNameById],
  );

  const errorId = `${id}-error`;

  return (
    <FormField
      label={label}
      htmlFor={id}
      errorId={errorId}
      required={required}
      error={error}
      hint={hint}
    >
      <Combobox
        id={id}
        items={items}
        value={value}
        onChange={onChange}
        getKey={(p) => p.id}
        getLabel={(p) => p.fullName}
        getDescription={describe}
        getSearchText={(p) => `${describe(p)} doi ${p.generation ?? ''}`}
        placeholder={items.length === 0 ? 'Chưa có hồ sơ phù hợp' : placeholder}
        emptyText="Không có hồ sơ khớp từ khóa"
        hasError={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
      />
    </FormField>
  );
}
