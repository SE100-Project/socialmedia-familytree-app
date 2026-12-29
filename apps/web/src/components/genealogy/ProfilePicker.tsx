import { useCallback, useMemo } from 'react';
import type { MemberProfile } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { Combobox, FormField } from '../ui';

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
  placeholder,
  error,
  hint,
  excludeId,
}: ProfilePickerProps) {
  const t = useT();
  const items = useMemo(
    () => profiles.filter((p) => !(excludeId && p.id === excludeId && p.id !== value)),
    [profiles, excludeId, value],
  );

  const describe = useCallback(
    (p: MemberProfile) => {
      const branch = p.branchId ? (branchNameById.get(p.branchId) ?? t('Chi khác')) : t('Toàn họ');
      const gen =
        p.generation != null
          ? t('Đời {generation}', { generation: p.generation })
          : t('Chưa rõ đời');
      return `${gen}, ${branch}`;
    },
    [branchNameById, t],
  );

  const errorId = `${id}-error`;
  const resolvedPlaceholder = placeholder ?? t('Gõ tên, đời hoặc chi để tìm...');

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
        getLabel={(p) => (p.status === 'REMOVED' ? t('Khuyết danh') : p.fullName)}
        getDescription={describe}
        getSearchText={(p) => `${describe(p)} doi ${p.generation ?? ''}`}
        placeholder={items.length === 0 ? t('Chưa có hồ sơ phù hợp') : resolvedPlaceholder}
        emptyText={t('Không có hồ sơ khớp từ khóa')}
        hasError={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
      />
    </FormField>
  );
}
