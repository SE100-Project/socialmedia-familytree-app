import { AlertTriangle, Calendar, Check, ChevronDown, Download } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { formatIsoDateVi, type CampaignView, type FundView } from '../../lib/funds-api';
import { useT } from '../../lib/i18n';
import { getReportPeriodRange, type ReportPeriodPreset } from '../../lib/reports-api';
import { Button, DropdownMenu, DropdownMenuItem, useDropdownMenu } from '../ui';
import './reports.css';

const PERIOD_PRESETS: Array<{ id: ReportPeriodPreset; labelKey: string }> = [
  { id: 'this_month', labelKey: 'Tháng này' },
  { id: 'this_quarter', labelKey: 'Quý này' },
  { id: 'this_year', labelKey: 'Năm nay' },
  { id: 'last_year', labelKey: 'Năm trước' },
];

function FilterMenuItem({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      trailing={selected ? <Check size={16} aria-hidden="true" /> : undefined}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export function detectPeriodPreset(from: string, to: string): ReportPeriodPreset | null {
  const f = from.trim();
  const t = to.trim();
  if (!f || !t) return null;
  for (const preset of PERIOD_PRESETS) {
    const range = getReportPeriodRange(preset.id);
    if (range.from === f && range.to === t) {
      return preset.id;
    }
  }
  return null;
}

export interface ReportFiltersProps {
  funds: FundView[];
  selectedFundId: string;
  onChangeFundId: (fundId: string) => void;
  showCampaignFilter?: boolean;
  campaigns?: CampaignView[];
  selectedCampaignId?: string;
  onChangeCampaignId?: (campaignId: string) => void;
  from: string;
  to: string;
  allowAllTime?: boolean;
  dateError: string | null;
  onApplyPreset: (preset: ReportPeriodPreset) => void;
  onClearPeriod?: () => void;
  onChangeFrom: (value: string) => void;
  onChangeTo: (value: string) => void;
  exporting: boolean;
  exportLabel?: string;
  onExport: () => void;
}

const REPORT_DATE_ERROR_ID = 'rpt-date-error';

export function ReportFilters({
  funds,
  selectedFundId,
  onChangeFundId,
  showCampaignFilter = false,
  campaigns = [],
  selectedCampaignId = '',
  onChangeCampaignId,
  from,
  to,
  allowAllTime = false,
  dateError,
  onApplyPreset,
  onClearPeriod,
  onChangeFrom,
  onChangeTo,
  exporting,
  exportLabel,
  onExport,
}: ReportFiltersProps) {
  const t = useT();
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodWrapRef = useRef<HTMLDivElement>(null);
  const periodTriggerRef = useRef<HTMLButtonElement>(null);
  const periodPanelRef = useRef<HTMLDivElement>(null);
  const periodPanelId = useId();
  const fromInputId = useId();
  const toInputId = useId();

  useEffect(() => {
    if (!periodOpen) return;
    let closed = false;

    const firstFocusable = periodPanelRef.current?.querySelector<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    firstFocusable?.focus();

    function closeAndRestore() {
      if (closed) return;
      closed = true;
      setPeriodOpen(false);
      periodTriggerRef.current?.focus();
    }

    function handleOutsidePointer(event: MouseEvent | PointerEvent) {
      if (periodWrapRef.current && !periodWrapRef.current.contains(event.target as Node)) {
        closeAndRestore();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAndRestore();
      } else if (event.key === 'Tab' && periodPanelRef.current) {
        const focusables = Array.from(
          periodPanelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('mousedown', handleOutsidePointer);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('mousedown', handleOutsidePointer);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [periodOpen]);

  const activePreset = detectPeriodPreset(from, to);
  const isAllTime = allowAllTime && !from.trim() && !to.trim();

  const selectedFund = funds.find((f) => f.id === selectedFundId) ?? null;
  const fundButtonLabel = selectedFund
    ? selectedFund.name
    : funds.length === 1
      ? funds[0].name
      : t('Tất cả quỹ');

  const selectedCampaign = campaigns.find((c) => c.id === selectedCampaignId) ?? null;
  const campaignButtonLabel = selectedCampaign ? selectedCampaign.name : t('Đợt vận động');

  const periodButtonLabel = (() => {
    if (isAllTime) return t('Tất cả thời gian');
    if (activePreset) {
      const found = PERIOD_PRESETS.find((p) => p.id === activePreset);
      if (found) return t(found.labelKey);
    }
    const f = from.trim();
    const toVal = to.trim();
    if (f && toVal) {
      return t('{from} đến {to}', {
        from: formatIsoDateVi(f),
        to: formatIsoDateVi(toVal),
      });
    }
    if (f) return t('Từ {date}', { date: formatIsoDateVi(f) });
    if (toVal) return t('Đến {date}', { date: formatIsoDateVi(toVal) });
    return t('Chọn kỳ');
  })();

  const resolvedExportLabel = exportLabel ?? t('Xuất tệp');

  return (
    <div className="rpt-controls">
      {funds.length <= 1 ? (
        <span className="rpt-filter-btn rpt-filter-btn--static">{fundButtonLabel}</span>
      ) : (
        <DropdownMenu
          align="end"
          label={t('Chọn quỹ')}
          panelClassName="rpt-menu-panel"
          trigger={(props) => (
            <button {...props} type="button" className="rpt-filter-btn">
              <span>{fundButtonLabel}</span>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          )}
        >
          <FilterMenuItem selected={!selectedFundId} onSelect={() => onChangeFundId('')}>
            {t('Tất cả quỹ')}
          </FilterMenuItem>
          {funds.map((fund) => (
            <FilterMenuItem
              key={fund.id}
              selected={selectedFundId === fund.id}
              onSelect={() => onChangeFundId(fund.id)}
            >
              {fund.name}
            </FilterMenuItem>
          ))}
        </DropdownMenu>
      )}

      {showCampaignFilter && onChangeCampaignId && (
        <DropdownMenu
          align="end"
          label={t('Đợt vận động')}
          panelClassName="rpt-menu-panel"
          trigger={(props) => (
            <button {...props} type="button" className="rpt-filter-btn">
              <span>{campaignButtonLabel}</span>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          )}
        >
          <FilterMenuItem
            selected={!selectedCampaignId}
            onSelect={() => onChangeCampaignId('')}
          >
            {t('Tất cả đợt')}
          </FilterMenuItem>
          {campaigns.map((campaign) => (
            <FilterMenuItem
              key={campaign.id}
              selected={selectedCampaignId === campaign.id}
              onSelect={() => onChangeCampaignId(campaign.id)}
            >
              {campaign.name}
            </FilterMenuItem>
          ))}
        </DropdownMenu>
      )}

      <div className="rpt-period-wrap" ref={periodWrapRef}>
        <button
          ref={periodTriggerRef}
          type="button"
          className="rpt-filter-btn"
          aria-expanded={periodOpen}
          aria-controls={periodOpen ? periodPanelId : undefined}
          aria-label={t('Chọn kỳ: {label}', { label: periodButtonLabel })}
          onClick={() => setPeriodOpen((prev) => !prev)}
        >
          <Calendar size={15} aria-hidden="true" />
          <span>{periodButtonLabel}</span>
        </button>

        {periodOpen && (
          <div
            ref={periodPanelRef}
            id={periodPanelId}
            className="rpt-period-panel"
            role="dialog"
            aria-label={t('Chọn kỳ')}
          >
            <div className="rpt-period-presets" role="group" aria-label={t('Kỳ nhanh')}>
              {PERIOD_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`rpt-period-chip${activePreset === preset.id ? ' is-active' : ''}`}
                  aria-pressed={activePreset === preset.id}
                  onClick={() => {
                    onApplyPreset(preset.id);
                    setPeriodOpen(false);
                    periodTriggerRef.current?.focus();
                  }}
                >
                  {t(preset.labelKey)}
                </button>
              ))}
              {allowAllTime && onClearPeriod && (
                <button
                  type="button"
                  className={`rpt-period-chip${isAllTime ? ' is-active' : ''}`}
                  aria-pressed={isAllTime}
                  onClick={() => {
                    onClearPeriod();
                    setPeriodOpen(false);
                    periodTriggerRef.current?.focus();
                  }}
                >
                  {t('Tất cả thời gian')}
                </button>
              )}
            </div>

            <div className="rpt-period-dates">
              <div className="rpt-period-field">
                <label htmlFor={fromInputId} className="rpt-period-label">
                  {t('Từ')}
                </label>
                <input
                  id={fromInputId}
                  type="date"
                  className={`ui-input${dateError ? ' has-error' : ''}`}
                  aria-invalid={Boolean(dateError)}
                  aria-describedby={dateError ? REPORT_DATE_ERROR_ID : undefined}
                  value={from}
                  onChange={(e) => onChangeFrom(e.target.value)}
                />
              </div>

              <div className="rpt-period-field">
                <label htmlFor={toInputId} className="rpt-period-label">
                  {t('Đến')}
                </label>
                <input
                  id={toInputId}
                  type="date"
                  className={`ui-input${dateError ? ' has-error' : ''}`}
                  aria-invalid={Boolean(dateError)}
                  aria-describedby={dateError ? REPORT_DATE_ERROR_ID : undefined}
                  value={to}
                  onChange={(e) => onChangeTo(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      <Button
        type="button"
        variant="primary"
        size="md"
        className="rpt-export-btn"
        disabled={Boolean(dateError) || exporting}
        isLoading={exporting}
        aria-label={resolvedExportLabel}
        onClick={onExport}
      >
        {!exporting && <Download size={16} aria-hidden="true" />}
        <span className="rpt-export-label">{resolvedExportLabel}</span>
      </Button>
    </div>
  );
}

export function ReportDateErrorBanner({
  error,
  id = REPORT_DATE_ERROR_ID,
}: {
  error: string | null;
  id?: string;
}) {
  const t = useT();
  if (!error) return null;
  return (
    <div id={id} className="rpt-date-alert" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <span>{t(error)}</span>
    </div>
  );
}
