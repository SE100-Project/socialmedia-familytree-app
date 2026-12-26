import { History, Info, Plus, Search } from 'lucide-react';
import { FormEvent, useState } from 'react';
import {
  formatIsoDateVi,
  formatVnd,
  TRANSACTION_TYPE_LABELS,
  type FundTransactionView,
  type FundView,
} from '../../lib/funds-api';
import { Button, Input } from '../ui';

export interface RecentTransactionItem {
  id: string;
  fundName: string;
  type: FundTransactionView['type'];
  amount: number;
  occurredDate: string;
  description: string;
  isReversed: boolean;
  isReversal: boolean;
}

interface ExpensesSectionProps {
  manageableFunds: FundView[];
  recentTransactions: RecentTransactionItem[];
  onOpenCreateExpense: (fundId?: string) => void;
  onOpenTransaction: (transactionId: string) => void;
}

export function ExpensesSection({
  manageableFunds,
  recentTransactions,
  onOpenCreateExpense,
  onOpenTransaction,
}: ExpensesSectionProps) {
  const [lookupId, setLookupId] = useState('');
  const [lookupError, setLookupError] = useState('');

  function handleLookupSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = lookupId.trim();
    if (!trimmed) {
      setLookupError('Vui lòng nhập mã giao dịch để tra cứu.');
      return;
    }
    setLookupError('');
    onOpenTransaction(trimmed);
  }

  return (
    <div className="stack-md">
      <div className="contrib-toolbar">
        <div>
          <h2 className="funds-subsection-title">Khoản chi &amp; Điều chỉnh giao dịch</h2>
          <p className="muted-text">
            Mọi khoản chi bắt buộc đính kèm chứng từ; sai sót được xử lý bằng bút toán đảo hoặc
            điều chỉnh thay thế để bảo toàn lịch sử sổ quỹ.
          </p>
        </div>

        {manageableFunds.length > 0 && (
          <Button variant="primary" size="sm" onClick={() => onOpenCreateExpense()}>
            <Plus size={15} aria-hidden="true" />
            <span>Ghi nhận khoản chi</span>
          </Button>
        )}
      </div>

      <form onSubmit={handleLookupSubmit} className="card funds-lookup-card" noValidate>
        <label htmlFor="tx-lookup-input" className="ui-field-label">
          Tra cứu giao dịch theo mã
        </label>
        <div className="funds-lookup-row">
          <Input
            id="tx-lookup-input"
            value={lookupId}
            hasError={Boolean(lookupError)}
            placeholder="Nhập mã giao dịch quỹ (VD: 550e8400-e29b-...)"
            onChange={(e) => {
              setLookupId(e.target.value);
              if (lookupError) setLookupError('');
            }}
          />
          <Button type="submit" variant="secondary" size="sm">
            <Search size={14} aria-hidden="true" />
            <span>Tra cứu</span>
          </Button>
        </div>
        {lookupError && (
          <p className="ui-field-error" role="alert">
            {lookupError}
          </p>
        )}
      </form>

      <div className="funds-notice-banner" role="note">
        <Info size={16} aria-hidden="true" className="funds-notice-icon" />
        <span>
          Danh sách sổ thu chi tổng hợp theo kỳ sẽ được tích hợp thêm tại đây ở giai đoạn hoàn
          thiện báo cáo sổ quỹ. Hiện bạn có thể tra cứu trực tiếp theo mã giao dịch hoặc mở nhanh
          từ các khoản đóng góp đã xác nhận và giao dịch gần đây bên dưới.
        </span>
      </div>

      <section className="stack-sm">
        <h3 className="funds-subsection-title">
          <History size={16} aria-hidden="true" />
          <span>Giao dịch gần đây trong phiên làm việc</span>
        </h3>

        {recentTransactions.length === 0 ? (
          <div className="card funds-state-box">
            <History size={24} aria-hidden="true" className="muted-text" />
            <p className="funds-state-title">Chưa có giao dịch nào được mở hoặc ghi nhận</p>
            <p className="muted-text">
              {manageableFunds.length > 0
                ? 'Ghi nhận khoản chi mới hoặc tra cứu mã giao dịch để xem chi tiết và lịch sử điều chỉnh.'
                : 'Tra cứu mã giao dịch hoặc bấm "Xem giao dịch thu" từ mục đóng góp của bạn.'}
            </p>
          </div>
        ) : (
          <div className="contrib-list">
            {recentTransactions.map((tx) => (
              <article key={tx.id} className="card contrib-card">
                <div className="contrib-card-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="fund-card-badges">
                      <span
                        className={`badge ${tx.type === 'INCOME' ? 'badge-success' : 'badge-accent'}`}
                      >
                        {TRANSACTION_TYPE_LABELS[tx.type]}
                      </span>
                      <span className="badge badge-muted">{tx.fundName}</span>
                      {tx.isReversal && <span className="badge badge-accent">Bút toán đảo</span>}
                      {tx.isReversed && <span className="badge badge-muted">Đã bị đảo</span>}
                    </div>
                    <h3 className="contrib-card-title">{tx.description}</h3>
                    <p className="contrib-card-meta">
                      Ngày: {formatIsoDateVi(tx.occurredDate)} · Mã:{' '}
                      <span className="tx-code">{tx.id.slice(0, 12)}…</span>
                    </p>
                  </div>
                  <div className="contrib-card-amount">{formatVnd(tx.amount)}</div>
                </div>
                <div className="fund-card-actions">
                  <Button variant="secondary" size="sm" onClick={() => onOpenTransaction(tx.id)}>
                    <History size={14} aria-hidden="true" />
                    <span>Xem chi tiết &amp; lịch sử</span>
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
