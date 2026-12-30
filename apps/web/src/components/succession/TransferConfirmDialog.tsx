import { formatIsoDateVi } from '../../lib/funds-api';
import { useT } from '../../lib/i18n';
import { Button, Dialog } from '../ui';
import type { Succession } from './use-succession';

export function TransferConfirmDialog({ succession }: { succession: Succession }) {
  const t = useT();
  const { transfer, closeConfirm, successor, previousHead, values, needsDeathRecord } = succession;
  const name = successor?.fullName;
  const oldName = previousHead?.fullName ?? t('Trưởng họ cũ');

  return (
    <Dialog
      isOpen={succession.confirmOpen}
      onClose={() => !transfer.isPending && closeConfirm()}
      title={name ? t('Chuyển vai trò cho {name}?', { name }) : t('Chuyển vai trò Trưởng họ?')}
      mobile="card"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={transfer.isPending}
            onClick={closeConfirm}
          >
            {t('Quay lại')}
          </Button>
          <Button type="button" isLoading={transfer.isPending} onClick={() => transfer.mutate()}>
            {t('Chuyển vai trò')}
          </Button>
        </>
      }
    >
      <div className="sc-stack">
        {!name && (
          <p className="sc-text">
            {t('Mã hồ sơ người kế nhiệm')}: <strong>{values.successorProfileId.trim()}</strong>
          </p>
        )}
        <p className="sc-text sc-text--strong">{t('Có hiệu lực ngay và không hoàn tác được.')}</p>
        <ul className="sc-effects">
          <li>{t('{name} nhận quyền Trưởng họ', { name: name ?? t('Người kế nhiệm') })}</li>
          <li>{t('Nếu đang là Trưởng chi, người này thôi làm Trưởng chi')}</li>
          {needsDeathRecord && (
            <li>
              {t('{name} được ghi nhận qua đời ngày {date}, {calendar}, và bị khóa tài khoản', {
                name: oldName,
                date: formatIsoDateVi(values.deathDate),
                calendar: t(
                  values.deathCalendar === 'LUNAR' ? 'Âm lịch' : 'Dương lịch',
                ).toLowerCase(),
              })}
            </li>
          )}
          <li>{t('Quyền Trưởng họ của {name} được thu hồi', { name: oldName })}</li>
          <li>{t('Việc này được ghi vào nhật ký và báo cho người liên quan')}</li>
        </ul>
      </div>
    </Dialog>
  );
}
