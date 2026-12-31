import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Heart } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getTodayVietnamDateKey } from '../../../../lib/date';
import { genealogyApi, type MemberProfile } from '../../../../lib/genealogy-api';
import { useT } from '../../../../lib/i18n';
import { useMe } from '../../../../lib/me';
import { updateRequestsApi } from '../../../../lib/update-requests-api';
import { TREE_SYMBOL_LABELS, TreeSymbol, type MaritalSymbolKind } from '../../../tree/TreeSymbols';
import { Avatar, Button, FormField, Input } from '../../../ui';
import { ProfilePicker } from '../../ProfilePicker';
import type { MiniTreeNode } from '../MiniTree';
import {
  extractRequestError,
  formatNodeSubtitle,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from '../request-model';
import { invalidateRequestQueries } from '../use-request-lookups';
import type { RequestFormProps } from './PersonFields';
import '../requests.css';

interface MarriageOption {
  relationshipId: string;
  spouse: MemberProfile;
  startDate: string | null;
  isDivorced: boolean;
}

export function MarriageStatusForm({
  allProfiles,
  profileById,
  branchNameById,
  initialSubjectId,
  onPreviewChange,
  onCancel,
  onSubmitted,
}: RequestFormProps) {
  const t = useT();
  const { user } = useMe();
  const queryClient = useQueryClient();
  const todayVn = getTodayVietnamDateKey();

  const [subjectId, setSubjectId] = useState(initialSubjectId ?? '');
  const [searchParams] = useSearchParams();
  const [pickedId, setPickedId] = useState(searchParams.get('relationship') ?? '');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');

  const [subjectError, setSubjectError] = useState<string | undefined>();
  const [marriageError, setMarriageError] = useState<string | undefined>();
  const [dateError, setDateError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);

  const marriagesRef = useRef<HTMLFieldSetElement>(null);
  const endDateRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const selectable = useMemo(
    () => allProfiles.filter((p) => p.status !== 'REMOVED'),
    [allProfiles],
  );
  const picked = subjectId ? profileById.get(subjectId) : undefined;
  const subject = picked && picked.status !== 'REMOVED' ? picked : undefined;

  const relationshipsQuery = useQuery({
    queryKey: ['relationships'],
    queryFn: () => genealogyApi.listRelationships(),
  });

  const marriages = useMemo<MarriageOption[]>(() => {
    if (!subject) return [];
    return (relationshipsQuery.data ?? [])
      .filter(
        (r) =>
          r.type === 'SPOUSE' &&
          r.active !== false &&
          (r.fromId === subject.id || r.toId === subject.id),
      )
      .flatMap((r) => {
        const spouse = profileById.get(r.fromId === subject.id ? r.toId : r.fromId);
        return spouse
          ? [
              {
                relationshipId: r.id,
                spouse,
                startDate: r.startDate,
                isDivorced: r.endReason === 'DIVORCED',
              },
            ]
          : [];
      })
      .sort((a, b) => Number(a.isDivorced) - Number(b.isDivorced));
  }, [subject, relationshipsQuery.data, profileById]);

  const available = marriages.filter((m) => m.spouse.status !== 'REMOVED');
  const selected =
    available.find((m) => m.relationshipId === pickedId) ??
    (available.length === 1 ? available[0] : undefined);

  useEffect(() => {
    if (!subject) {
      onPreviewChange(null);
      return;
    }
    if (!selected) {
      onPreviewChange({ kind: 'profile', profile: subject });
      return;
    }
    const toNode = (profile: MemberProfile): MiniTreeNode => ({
      name: profile.fullName,
      subtitle: formatNodeSubtitle(profile.birthDate, profile.generation, t),
      isSelf: Boolean(user?.profileId && profile.id === user.profileId),
      isDeceased: profile.status === 'DECEASED',
    });
    onPreviewChange({
      kind: 'minitree',
      relation: 'SPOUSE',
      first: toNode(subject),
      second: toNode(selected.spouse),
      marital: selected.isDivorced ? 'married' : 'divorced',
    });
  }, [subject, selected, user?.profileId, onPreviewChange, t]);

  const submitMutation = useMutation({
    mutationFn: (marriage: MarriageOption) =>
      updateRequestsApi.createRequest({
        type: 'ADD_RELATIVE',
        subjectId,
        proposed: marriage.isDivorced
          ? { operation: 'RESTORE_MARRIAGE', relationshipId: marriage.relationshipId }
          : {
              operation: 'RECORD_DIVORCE',
              relationshipId: marriage.relationshipId,
              ...(endDate ? { endDate } : {}),
            },
        reason: reason.trim(),
      }),
    onSuccess: (res) => {
      invalidateRequestQueries(queryClient, res.data?.id);
      onSubmitted(res.data?.id);
    },
    onError: (err) => setServerError(extractRequestError(err)),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    let nextSubjectError: string | undefined;
    let nextMarriageError: string | undefined;
    let nextDateError: string | undefined;
    let nextReasonError: string | undefined;
    let focusTarget: (() => void) | null = null;

    if (!subject) {
      nextSubjectError = 'Vui lòng chọn thành viên.';
      focusTarget ??= () => document.getElementById('marriage-subject')?.focus();
    } else if (!selected) {
      nextMarriageError = 'Vui lòng chọn vợ hoặc chồng.';
      focusTarget ??= () => marriagesRef.current?.querySelector('input')?.focus();
    }

    if (selected && !selected.isDivorced && endDate) {
      if (endDate > todayVn) {
        nextDateError = 'Ngày ly hôn không được ở tương lai.';
      } else if (selected.startDate && endDate < selected.startDate.slice(0, 10)) {
        nextDateError = 'Ngày ly hôn không được trước ngày cưới.';
      }
      if (nextDateError) focusTarget ??= () => endDateRef.current?.focus();
    }

    if (!reason.trim()) {
      nextReasonError = 'Vui lòng nhập lời nhắn cho người duyệt.';
      focusTarget ??= () => reasonRef.current?.focus();
    }

    setSubjectError(nextSubjectError);
    setMarriageError(nextMarriageError);
    setDateError(nextDateError);
    setReasonError(nextReasonError);

    if (focusTarget || !selected) {
      focusTarget?.();
      return;
    }
    submitMutation.mutate(selected);
  }

  function statusKind(marriage: MarriageOption): MaritalSymbolKind {
    if (marriage.isDivorced) return 'divorced';
    const isWidowed = marriage.spouse.status === 'DECEASED' || subject?.status === 'DECEASED';
    return isWidowed ? 'widowed' : 'married';
  }

  return (
    <form className="rq-form" onSubmit={handleSubmit} noValidate>
      <ProfilePicker
        id="marriage-subject"
        label={t('Người trong họ')}
        required
        profiles={selectable}
        branchNameById={branchNameById}
        value={subject ? subjectId : ''}
        error={subjectError ? t(subjectError) : undefined}
        onChange={(val) => {
          setSubjectId(val);
          setPickedId('');
          setEndDate('');
          setSubjectError(undefined);
          setMarriageError(undefined);
          setDateError(undefined);
          setServerError(null);
        }}
      />

      {subject && relationshipsQuery.isError && (
        <div role="alert" className="alert alert-error rq-marriage-empty">
          <span>{formatRequestErrorDisplay(extractRequestError(relationshipsQuery.error), t)}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void relationshipsQuery.refetch()}
          >
            {t('Thử lại')}
          </Button>
        </div>
      )}

      {subject && relationshipsQuery.isLoading && (
        <p role="status" className="rq-marriage-status">
          {t('Đang tải danh sách quan hệ')}
        </p>
      )}

      {subject && relationshipsQuery.isSuccess && marriages.length === 0 && (
        <div className="rq-marriage-empty">
          <span>{t('Chưa có vợ hoặc chồng trên cây')}</span>
          <Link
            to={`/update-requests/new?type=spouse&subject=${encodeURIComponent(subject.id)}`}
            replace
            className="ui-btn ui-btn--secondary ui-btn--sm"
          >
            <Heart size={16} aria-hidden="true" />
            <span>{t('Thêm vợ hoặc chồng')}</span>
          </Link>
        </div>
      )}

      {marriages.length > 0 && (
        <fieldset
          ref={marriagesRef}
          className="rq-marriage-set"
          aria-describedby={marriageError ? 'marriage-spouse-error' : undefined}
        >
          <legend className="rq-marriage-legend">{t('Vợ hoặc chồng')}</legend>
          {marriages.map((marriage) => {
            const isHidden = marriage.spouse.status === 'REMOVED';
            const kind = statusKind(marriage);
            const name = isHidden ? t('Khuyết danh') : marriage.spouse.fullName;
            return (
              <label
                key={marriage.relationshipId}
                className={`rq-marriage-option${isHidden ? ' is-disabled' : ''}`}
              >
                <input
                  type="radio"
                  name="marriage-spouse"
                  value={marriage.relationshipId}
                  disabled={isHidden}
                  checked={selected?.relationshipId === marriage.relationshipId}
                  onChange={() => {
                    setPickedId(marriage.relationshipId);
                    setEndDate('');
                    setMarriageError(undefined);
                    setDateError(undefined);
                    setServerError(null);
                  }}
                />
                <Avatar name={name} size={36} tone="lam" decorative />
                <span className="rq-marriage-copy">
                  <span className="rq-marriage-name">{name}</span>
                  <span className="rq-marriage-status">
                    {isHidden ? (
                      t('Hồ sơ đã ẩn, không cập nhật được')
                    ) : (
                      <>
                        <TreeSymbol kind={kind} size={20} />
                        {t(TREE_SYMBOL_LABELS[kind])}
                      </>
                    )}
                  </span>
                </span>
              </label>
            );
          })}
          {marriageError && (
            <small id="marriage-spouse-error" role="alert" className="ui-field-error">
              <AlertCircle size={14} aria-hidden="true" className="ui-field-error-icon" />
              {t(marriageError)}
            </small>
          )}
        </fieldset>
      )}

      {selected && !selected.isDivorced && (
        <FormField
          label={t('Ngày ly hôn')}
          htmlFor="marriage-end-date"
          errorId="marriage-end-date-error"
          error={dateError ? t(dateError) : undefined}
        >
          <Input
            ref={endDateRef}
            id="marriage-end-date"
            type="date"
            min={selected.startDate?.slice(0, 10)}
            max={todayVn}
            value={endDate}
            hasError={Boolean(dateError)}
            aria-invalid={Boolean(dateError)}
            aria-describedby={dateError ? 'marriage-end-date-error' : undefined}
            onChange={(e) => {
              setEndDate(e.target.value);
              if (dateError) setDateError(undefined);
            }}
          />
        </FormField>
      )}

      {selected?.isDivorced && (
        <p className="rq-marriage-restore">
          <TreeSymbol kind="married" size={24} />
          {t('Đưa lại thành đang kết hôn')}
        </p>
      )}

      <FormField
        label={t('Lời nhắn cho người duyệt')}
        htmlFor="marriage-reason"
        errorId="marriage-reason-error"
        required
        error={reasonError ? t(reasonError) : undefined}
      >
        <textarea
          ref={reasonRef}
          id="marriage-reason"
          className={`textarea-input${reasonError ? ' has-error' : ''}`}
          maxLength={1000}
          value={reason}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={reasonError ? 'marriage-reason-error' : undefined}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError(undefined);
          }}
        />
      </FormField>

      {serverError && (
        <div role="alert" className="alert alert-error">
          {formatRequestErrorDisplay(serverError, t)}
        </div>
      )}

      <div className="rq-form-footer">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('Hủy')}
        </Button>
        <Button
          type="submit"
          variant="primary"
          isLoading={submitMutation.isPending}
          disabled={
            Boolean(subject) &&
            (relationshipsQuery.isLoading || relationshipsQuery.isError || available.length === 0)
          }
        >
          {t('Gửi đề nghị')}
        </Button>
      </div>
    </form>
  );
}
