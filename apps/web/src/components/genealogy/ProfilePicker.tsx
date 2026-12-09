import { useMemo, useState } from 'react';
import { FormField, Input } from '../ui';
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
  excludeId?: string;
};

export function ProfilePicker({
  id,
  label,
  required,
  profiles,
  branchNameById,
  value,
  onChange,
  placeholder = 'Tìm theo tên, đời hoặc chi...',
  error,
  excludeId,
}: ProfilePickerProps) {
  const [keyword, setKeyword] = useState('');

  const filteredProfiles = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return profiles.filter((p) => {
      if (p.id === value) return true;
      if (excludeId && p.id === excludeId) return false;
      if (!q) return true;
      const branchName = p.branchId ? (branchNameById.get(p.branchId) ?? '') : '';
      const genText = p.generation ? `đời ${p.generation}` : '';
      return (
        p.fullName.toLowerCase().includes(q) ||
        branchName.toLowerCase().includes(q) ||
        genText.includes(q)
      );
    });
  }, [profiles, branchNameById, keyword, excludeId, value]);

  const errorId = `${id}-error`;

  return (
    <FormField
      label={label}
      htmlFor={id}
      errorId={errorId}
      required={required}
      error={error}
    >
      <div className="stack-sm">
        <Input
          type="search"
          aria-label={`Tìm ${label.toLowerCase()}`}
          placeholder={placeholder}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <select
          id={id}
          className="select-input"
          value={value}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">
            {filteredProfiles.length === 0
              ? '— Không có hồ sơ khớp từ khóa —'
              : `— Chọn hồ sơ (${filteredProfiles.length}) —`}
          </option>
          {filteredProfiles.map((p) => {
            const branchLabel = p.branchId ? (branchNameById.get(p.branchId) ?? '') : '';
            return (
              <option key={p.id} value={p.id}>
                {p.fullName} (Đời {p.generation ?? '?'}
                {branchLabel ? ` · ${branchLabel}` : ''})
              </option>
            );
          })}
        </select>
      </div>
    </FormField>
  );
}
