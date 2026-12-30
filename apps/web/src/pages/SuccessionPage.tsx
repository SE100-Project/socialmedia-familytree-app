import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import { useQueries } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import '../components/genealogy/requests/requests.css';
import { AgreementStep } from '../components/succession/AgreementStep';
import { DEATH_FIELD_IDS, DeathStep } from '../components/succession/DeathStep';
import { ConditionsCard, SituationCard } from '../components/succession/SuccessionAside';
import '../components/succession/succession.css';
import { SUCCESSOR_FIELD_ID, SuccessorStep } from '../components/succession/SuccessorStep';
import { TransferConfirmDialog } from '../components/succession/TransferConfirmDialog';
import { useSuccession, type Succession } from '../components/succession/use-succession';
import { Button, FormField, HelpTip, Spinner, Stepper } from '../components/ui';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { useMe } from '../lib/me';
import {
  SUCCESSION_QUERY_KEYS,
  successionApi,
  type TransferClanHeadFormErrors,
  type TransferClanHeadResult,
} from '../lib/succession-api';

const EVIDENCE_FIELD_ID = 'succ-evidence';
const FOCUS_IDS: Partial<Record<keyof TransferClanHeadFormErrors, string>> = {
  successorProfileId: SUCCESSOR_FIELD_ID,
  ...DEATH_FIELD_IDS,
  evidenceNote: EVIDENCE_FIELD_ID,
};

export function SuccessionPage() {
  const t = useT();
  const { user } = useMe();
  const [chosenClanId, setChosenClanId] = useState('');
  const clanIds = [
    ...new Set(
      (user?.roles ?? [])
        .filter((role) => role.type === 'TECH_SUPPORT' && role.clanId)
        .map((role) => role.clanId),
    ),
  ];
  const clanId = clanIds.includes(chosenClanId) ? chosenClanId : clanIds[0];
  // Tên dòng họ chỉ có trong thông tin kế nhiệm của từng dòng họ.
  const contexts = useQueries({
    queries: clanIds.map((id) => ({
      queryKey: SUCCESSION_QUERY_KEYS.context(id),
      queryFn: () => successionApi.getContext(id),
      enabled: clanIds.length > 1,
    })),
  });

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <div className="sc-title">
          <h1 className="rq-title">{t('Chuyển vai trò Trưởng họ')}</h1>
          <HelpTip label={t('Việc này đổi những gì')}>
            {t('Chỉ đổi vai trò. Quan hệ và đời trên cây gia phả giữ nguyên.')}
          </HelpTip>
        </div>
      </header>
      {!clanId ? (
        <p role="alert" className="alert alert-error">
          {t('Chỉ Kỹ thuật viên phụ trách dòng họ mới mở được trang này.')}
        </p>
      ) : (
        <>
          {clanIds.length > 1 && (
            <div className="sc-clan">
              <FormField label={t('Dòng họ')} htmlFor="succ-clan">
                <select
                  id="succ-clan"
                  className="select-input"
                  value={clanId}
                  onChange={(event) => setChosenClanId(event.target.value)}
                >
                  {clanIds.map((id, index) => (
                    <option key={id} value={id}>
                      {contexts[index].data?.clanName ??
                        t('Dòng họ {number}', { number: index + 1 })}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
          )}
          <SuccessionForm key={clanId} clanId={clanId} />
        </>
      )}
    </div>
  );
}

function SuccessionForm({ clanId }: { clanId: string }) {
  const t = useT();
  const succession = useSuccession(clanId);
  const { contextQuery, context, blocker, isFallback, live, failure } = succession;

  if (!context) {
    if (contextQuery.isLoading) return <Spinner />;
    return (
      <div role="alert" className="rq-error-card">
        <span className="rq-error-icon" aria-hidden="true">
          <CircleAlert size={36} />
        </span>
        <h2 className="rq-error-title">{t('Chưa tải được thông tin dòng họ')}</h2>
        {contextQuery.error && (
          <p className="rq-error-desc">{translateServerMessage(t, contextQuery.error.message)}</p>
        )}
        <Button type="button" onClick={() => void contextQuery.refetch()}>
          {t('Thử lại')}
        </Button>
      </div>
    );
  }

  // Chuyển xong thì dòng họ đã có Trưởng họ mới, không còn gì để làm ở trang này.
  if (succession.result) {
    const { transfer, newHeadName } = succession.result;
    const head = context.previousClanHead;
    return (
      <ResultBanner
        result={transfer}
        newHeadName={
          newHeadName ?? (head?.profileId === transfer.newClanHeadProfileId ? head.fullName : null)
        }
      />
    );
  }

  const secondDone = isFallback
    ? !live.evidenceNote && !live.deathDate && !live.deathCalendar && !live.burialPlace
    : succession.agreed;
  const step = live.successorProfileId ? 0 : secondDone ? 2 : 1;

  function submit(event: FormEvent) {
    event.preventDefault();
    const [first] = succession.requestConfirm();
    const id = first && FOCUS_IDS[first];
    if (id) document.getElementById(id)?.focus();
  }

  return (
    <>
      {!blocker && (
        <Stepper
          className="sc-steps"
          ariaLabel={t('Các bước chuyển vai trò')}
          steps={[t('Người kế nhiệm'), t('Ý kiến các chi'), t('Xác nhận')]}
          current={step}
        />
      )}
      <div className="rq-two-col">
        <form className="rq-col-main" noValidate onSubmit={submit}>
          {contextQuery.isError && (
            <div role="status" className="rq-banner rq-banner--warning sc-banner-row">
              <span>{t('Chưa làm mới được thông tin. Bạn đang xem bản đã tải trước đó.')}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={contextQuery.isFetching}
                onClick={() => void contextQuery.refetch()}
              >
                {t('Thử lại')}
              </Button>
            </div>
          )}
          {blocker ? (
            <div role="alert" className="rq-banner rq-banner--warning sc-banner-row">
              <span>{t(blocker)}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={contextQuery.isFetching}
                onClick={succession.reload}
              >
                {t('Kiểm tra lại')}
              </Button>
            </div>
          ) : (
            <>
              {succession.previousHead?.status === 'REMOVED' && (
                <div role="note" className="rq-banner rq-banner--warning">
                  <TriangleAlert size={20} aria-hidden="true" className="rq-banner-icon" />
                  <span className="rq-banner-body">
                    {t(
                      'Hồ sơ Trưởng họ cũ đang khuyết danh. Máy chủ sẽ kiểm tra ngày mất khi bạn chuyển.',
                    )}
                  </span>
                </div>
              )}
              <SuccessorStep succession={succession} />
              {isFallback ? (
                <DeathStep succession={succession} />
              ) : (
                <AgreementStep succession={succession} />
              )}

              <div className="rq-card sc-stack">
                <EvidenceField succession={succession} />
                {failure && (
                  <div role="alert" className="alert alert-error sc-error">
                    <span>{failure.message}</span>
                    {failure.stale && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={succession.reload}
                      >
                        {t('Tải lại thông tin')}
                      </Button>
                    )}
                  </div>
                )}
                <div className="sc-end">
                  <Button type="submit" disabled={!succession.canContinue}>
                    {t('Tiếp tục')}
                  </Button>
                </div>
              </div>
            </>
          )}
        </form>
        <div className="rq-col-aside">
          <SituationCard succession={succession} />
          <ConditionsCard succession={succession} />
        </div>
      </div>
      <TransferConfirmDialog succession={succession} />
    </>
  );
}

function EvidenceField({ succession }: { succession: Succession }) {
  const t = useT();
  const { values, errors, isFallback, update, checkField } = succession;
  const error = errors.evidenceNote ? t(errors.evidenceNote) : undefined;
  return (
    <FormField
      label={isFallback ? t('Biên bản họp họ') : t('Biên bản họp họ (không bắt buộc)')}
      htmlFor={EVIDENCE_FIELD_ID}
      errorId={`${EVIDENCE_FIELD_ID}-error`}
      required={isFallback}
      error={error}
    >
      <textarea
        id={EVIDENCE_FIELD_ID}
        className={`textarea-input${error ? ' has-error' : ''}`}
        rows={3}
        maxLength={1000}
        placeholder={t('Ngày họp, số biên bản, kết luận')}
        value={values.evidenceNote}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${EVIDENCE_FIELD_ID}-error` : undefined}
        onChange={(event) => update({ evidenceNote: event.target.value })}
        onBlur={() => checkField('evidenceNote')}
      />
    </FormField>
  );
}

function ResultBanner({
  result,
  newHeadName,
}: {
  result: TransferClanHeadResult;
  newHeadName: string | null;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  // Nút vừa bấm đã biến mất cùng biểu mẫu nên đưa con trỏ tới kết quả.
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} role="status" tabIndex={-1} className="rq-banner rq-banner--success sc-result">
      <CircleCheck size={20} aria-hidden="true" className="rq-banner-icon" />
      <div className="rq-banner-body">
        <span className="rq-banner-title">{t('Đã chuyển vai trò Trưởng họ')}</span>
        {newHeadName && <span>{t('Trưởng họ mới: {name}', { name: newHeadName })}</span>}
        <span>{t('Đã báo cho {count} người liên quan.', { count: result.notifiedCount })}</span>
        {result.oldClanHeadMarkedDeceased && <span>{t('Đã ghi nhận Trưởng họ cũ qua đời.')}</span>}
        {result.closedSuccessorBranchHeadRoleIds.length > 0 && (
          <span>{t('Người kế nhiệm đã thôi làm Trưởng chi.')}</span>
        )}
      </div>
    </div>
  );
}
