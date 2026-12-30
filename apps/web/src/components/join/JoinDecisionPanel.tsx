import { ArrowUpRight, Check, Info } from 'lucide-react';
import { useRef, type FormEvent, type ReactNode } from 'react';
import { getTodayVietnamDateKey } from '../../lib/date';
import {
  PLACEMENT_RELATION_LABELS,
  type Gender,
  type JoinRequestInboxItem,
  type PlacementRelation,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { ProfilePicker } from '../genealogy/ProfilePicker';
import { Button, FormField, Input } from '../ui';
import {
  branchLabel,
  GENDER_LABELS,
  PLACEMENT_RELATIONS,
  REASON_MAX,
  type JoinField,
} from './join-model';
import type { JoinDecision } from './use-join-decision';

const FIELD_IDS: Record<JoinField, string> = {
  profile: 'join-request-profile',
  name: 'join-new-profile-name',
  generation: 'join-new-profile-generation',
  relative: 'join-placement-relative',
  placement: 'join-placement-connect',
};

function Option({
  id,
  name,
  checked,
  disabled,
  label,
  note,
  onSelect,
}: {
  id: string;
  name: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  note?: string;
  onSelect: () => void;
}) {
  return (
    <label className={`jr-option${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`}>
      <input
        id={id}
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        aria-describedby={note ? `${id}-note` : undefined}
        onChange={onSelect}
      />
      <span className="jr-option-copy">
        <span className="jr-option-label">{label}</span>
        {note && (
          <span id={`${id}-note`} className="jr-option-note">
            {note}
          </span>
        )}
      </span>
    </label>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="jr-notice">
      <Info size={18} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export function JoinDecisionPanel({
  request,
  decision,
  onReject,
  onEscalate,
}: {
  request: JoinRequestInboxItem;
  decision: JoinDecision;
  onReject: () => void;
  onEscalate: () => void;
}) {
  const t = useT();
  const formRef = useRef<HTMLFormElement | null>(null);
  const { draft, update, error, mode, branchesQuery, profilesQuery, relativesQuery } = decision;
  const connects = !decision.alreadyPlaced && draft.placementMode === 'CONNECT';
  const fieldError = (field: JoinField) => (error?.field === field ? error.message : undefined);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const field = decision.submit();
    if (field) formRef.current?.querySelector<HTMLElement>(`#${FIELD_IDS[field]}`)?.focus();
  }

  return (
    <form
      ref={formRef}
      id="join-request-decision-form"
      className="rq-card rq-card--aside jr-decision"
      noValidate
      onSubmit={onSubmit}
    >
      <h2 className="rq-card-title rq-card-title--aside">{t('Bạn quyết định')}</h2>

      <fieldset className="jr-options">
        <legend className="visually-hidden">{t('Khi duyệt')}</legend>
        <Option
          id="join-mode-existing"
          name="join-mode"
          label={t('Gắn vào hồ sơ có sẵn')}
          note={decision.noEligible ? t('Chưa có hồ sơ trống trong phạm vi này') : undefined}
          checked={mode === 'existing'}
          disabled={decision.noEligible}
          onSelect={() => update({ mode: 'existing' })}
        />
        <Option
          id="join-mode-new"
          name="join-mode"
          label={t('Tạo hồ sơ mới')}
          checked={mode === 'new'}
          onSelect={() => update({ mode: 'new' })}
        />
      </fieldset>

      {mode === 'existing' ? (
        <div className="jr-fields">
          {decision.suggestions.length > 0 && (
            <div className="jr-suggest" role="group" aria-label={t('Hồ sơ trùng khớp')}>
              {decision.suggestions.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  className="jr-chip"
                  aria-pressed={decision.profileId === profile.id}
                  onClick={() => update({ profileId: profile.id })}
                >
                  {profile.generation != null
                    ? `${profile.fullName}, ${t('đời {generation}', { generation: profile.generation })}`
                    : profile.fullName}
                </button>
              ))}
            </div>
          )}
          <ProfilePicker
            id={FIELD_IDS.profile}
            label={t('Hồ sơ trên cây')}
            required
            profiles={decision.eligible}
            branchNameById={decision.branchNameById}
            value={decision.profileId}
            error={
              fieldError('profile') ??
              (profilesQuery.isError
                ? translateServerMessage(t, profilesQuery.error.message)
                : undefined)
            }
            onChange={(profileId) => update({ profileId })}
          />
        </div>
      ) : (
        <div className="jr-fields">
          <FormField
            label={t('Họ và tên')}
            htmlFor={FIELD_IDS.name}
            errorId={`${FIELD_IDS.name}-error`}
            required
            error={fieldError('name')}
          >
            <Input
              id={FIELD_IDS.name}
              maxLength={120}
              value={draft.fullName}
              hasError={Boolean(fieldError('name'))}
              aria-describedby={fieldError('name') ? `${FIELD_IDS.name}-error` : undefined}
              onChange={(event) => update({ fullName: event.target.value })}
            />
          </FormField>
          <div className="jr-grid-2">
            <FormField label={t('Giới tính')} htmlFor="join-new-profile-gender">
              <select
                id="join-new-profile-gender"
                className="select-input"
                value={draft.gender}
                onChange={(event) => update({ gender: event.target.value as Gender })}
              >
                {(Object.keys(GENDER_LABELS) as Gender[]).map((gender) => (
                  <option key={gender} value={gender}>
                    {t(GENDER_LABELS[gender])}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t('Ngày sinh')} htmlFor="join-new-profile-birthdate">
              <Input
                id="join-new-profile-birthdate"
                type="date"
                value={draft.birthDate}
                max={getTodayVietnamDateKey()}
                onChange={(event) => update({ birthDate: event.target.value })}
              />
            </FormField>
          </div>
          {!connects && (
            <FormField
              label={t('Đời')}
              htmlFor={FIELD_IDS.generation}
              errorId={`${FIELD_IDS.generation}-error`}
              error={fieldError('generation')}
            >
              <Input
                id={FIELD_IDS.generation}
                type="number"
                min={1}
                max={50}
                value={draft.generation}
                hasError={Boolean(fieldError('generation'))}
                onChange={(event) => update({ generation: event.target.value })}
              />
            </FormField>
          )}
          {decision.clanHead ? (
            <>
              <FormField
                label={t('Chi của hồ sơ mới')}
                htmlFor="join-new-profile-branch"
                errorId="join-new-profile-branch-error"
                error={
                  branchesQuery.isError
                    ? t('Không tải được danh sách chi: {message}', {
                        message: translateServerMessage(t, branchesQuery.error.message),
                      })
                    : undefined
                }
                hint={
                  decision.branchFromRelative
                    ? t('Điền theo chi của người thân, bạn có thể đổi.')
                    : undefined
                }
              >
                <select
                  id="join-new-profile-branch"
                  className="select-input"
                  value={decision.newBranchId}
                  disabled={!branchesQuery.isSuccess}
                  aria-invalid={branchesQuery.isError || undefined}
                  aria-describedby={
                    branchesQuery.isError ? 'join-new-profile-branch-error' : undefined
                  }
                  onChange={(event) => update({ branchId: event.target.value })}
                >
                  {!request.targetScope.branchId && (
                    <option value="">{t('Không thuộc chi nào (toàn họ)')}</option>
                  )}
                  {decision.branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </FormField>
              {branchesQuery.isError && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="jr-retry"
                  isLoading={branchesQuery.isFetching}
                  onClick={() => void branchesQuery.refetch()}
                >
                  {t('Thử tải lại chi')}
                </Button>
              )}
            </>
          ) : (
            <p className="jr-text">
              {t('Hồ sơ mới sẽ thuộc {branch}.', {
                branch: branchLabel(t, decision.branchNameById, request.targetScope.branchId),
              })}
            </p>
          )}
        </div>
      )}

      {decision.alreadyPlaced ? (
        <Notice>{t('Hồ sơ này đã có vị trí trên cây.')}</Notice>
      ) : (
        <div className="jr-fields">
          <fieldset
            className="jr-options"
            aria-describedby={fieldError('placement') ? 'join-placement-error' : undefined}
          >
            <legend className="ui-field-label">
              {t('Vị trí trên cây')}
              <span aria-hidden="true" className="ui-field-required">
                {' '}
                *
              </span>
            </legend>
            <Option
              id={FIELD_IDS.placement}
              name="join-placement"
              label={t('Nối vào cây')}
              checked={draft.placementMode === 'CONNECT'}
              onSelect={() => update({ placementMode: 'CONNECT' })}
            />
            <Option
              id="join-placement-undetermined"
              name="join-placement"
              label={t('Chưa xác định vị trí')}
              checked={draft.placementMode === 'UNDETERMINED'}
              onSelect={() => update({ placementMode: 'UNDETERMINED' })}
            />
          </fieldset>
          {fieldError('placement') && (
            <p id="join-placement-error" role="alert" className="jr-error">
              {fieldError('placement')}
            </p>
          )}

          {connects && (
            <>
              {decision.declaredRelativeOutOfScope && (
                <Notice>
                  {t(
                    'Người thân đã khai thuộc chi khác hoặc chưa thuộc chi. Hãy chuyển yêu cầu lên Trưởng họ.',
                  )}
                </Notice>
              )}
              <FormField
                label={t('Quan hệ với người thân')}
                htmlFor="join-placement-relation"
                required
              >
                <select
                  id="join-placement-relation"
                  className="select-input"
                  value={draft.relation}
                  onChange={(event) =>
                    update({ relation: event.target.value as PlacementRelation })
                  }
                >
                  {PLACEMENT_RELATIONS.map((relation) => (
                    <option key={relation} value={relation}>
                      {t(PLACEMENT_RELATION_LABELS[relation])}
                    </option>
                  ))}
                </select>
              </FormField>
              <ProfilePicker
                id={FIELD_IDS.relative}
                label={t('Người thân trên cây')}
                required
                profiles={decision.relatives}
                branchNameById={decision.branchNameById}
                value={draft.relativeId}
                excludeId={mode === 'existing' ? decision.profileId : undefined}
                error={
                  fieldError('relative') ??
                  (relativesQuery.isError
                    ? translateServerMessage(t, relativesQuery.error.message)
                    : undefined)
                }
                hint={
                  decision.clanHead
                    ? undefined
                    : t('Người thân ở chi khác thì chuyển yêu cầu lên Trưởng họ.')
                }
                onChange={(relativeId) => update({ relativeId })}
              />
              {decision.relativeUnplaced && (
                <Notice>
                  {t('Người thân này chưa có vị trí trên cây nên hồ sơ vẫn phải chờ xếp vị trí.')}
                </Notice>
              )}
              {decision.relative && (
                <p className="jr-text" role="status">
                  {t('Đời dự kiến')}:{' '}
                  <strong>
                    {decision.expectedGeneration !== null
                      ? t('Đời {generation}', { generation: decision.expectedGeneration })
                      : t('chưa xác định')}
                  </strong>
                </p>
              )}
            </>
          )}
        </div>
      )}

      <FormField label={t('Ghi chú (không bắt buộc)')} htmlFor="join-approval-reason">
        <textarea
          id="join-approval-reason"
          className="textarea-input"
          rows={2}
          maxLength={REASON_MAX}
          value={draft.note}
          onChange={(event) => update({ note: event.target.value })}
        />
      </FormField>

      {error && !error.field && (
        <p role="alert" className="alert alert-error">
          {error.message}
        </p>
      )}

      <div className="jr-actions">
        <Button
          type="submit"
          size="lg"
          disabled={decision.blockedByBranches}
          isLoading={decision.approve.isPending}
        >
          <Check size={18} aria-hidden="true" />
          {mode === 'existing' ? t('Duyệt và gắn hồ sơ') : t('Duyệt và tạo hồ sơ')}
        </Button>
        <Button
          type="button"
          size="lg"
          variant="secondary"
          className="jr-reject-btn"
          disabled={decision.approve.isPending}
          onClick={onReject}
        >
          {t('Từ chối đơn')}
        </Button>
      </div>
      {decision.canEscalate && (
        <Button
          type="button"
          size="lg"
          variant="ghost"
          disabled={decision.approve.isPending}
          onClick={onEscalate}
        >
          <ArrowUpRight size={18} aria-hidden="true" />
          {t('Chuyển lên Trưởng họ')}
        </Button>
      )}
    </form>
  );
}
