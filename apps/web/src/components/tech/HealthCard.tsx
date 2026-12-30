import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useLanguage, useT, type Language } from '../../lib/i18n';
import { Button } from '../ui';
import './tech.css';

interface HealthSample {
  id: string;
  checkedAt: number;
  ok: boolean;
  latencyMs: number;
}

const HISTORY_LIMIT = 5;

function formatCheckedAt(checkedAt: number, language: Language): string {
  return new Date(checkedAt).toLocaleTimeString(language === 'en' ? 'en-GB' : 'vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

async function measureHealth(): Promise<Omit<HealthSample, 'id'>> {
  const start = performance.now();
  const response = await api<{ status: string }>('/health');
  return {
    ok: response.status === 'ok',
    latencyMs: Math.max(1, Math.round(performance.now() - start)),
    checkedAt: Date.now(),
  };
}

export function HealthCard() {
  const t = useT();
  const language = useLanguage();
  const [history, setHistory] = useState<HealthSample[]>([]);
  // Khóa riêng: ['health'] ở trang khác lưu dữ liệu dạng khác.
  const { data, dataUpdatedAt, isError, isFetching, refetch } = useQuery({
    queryKey: ['health', 'tech'],
    queryFn: measureHealth,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!data || dataUpdatedAt === 0) return;
    const id = String(dataUpdatedAt);
    setHistory((previous) =>
      [{ id, ...data }, ...previous.filter((sample) => sample.id !== id)].slice(0, HISTORY_LIMIT),
    );
  }, [data, dataUpdatedAt]);

  const down = isError || data?.ok === false;
  const label = down ? t('Không phản hồi') : data ? t('Bình thường') : t('Đang kiểm tra');
  const tone = down ? ' is-down' : data ? '' : ' is-waiting';

  return (
    <section className="rq-card rq-card--aside tc-health" aria-labelledby="tech-health-title">
      <h2 id="tech-health-title" className="rq-card-title rq-card-title--aside">
        {t('Máy chủ và cơ sở dữ liệu')}
      </h2>
      <p role="status" className={`tc-health-state${tone}`}>
        <span className="tc-dot" aria-hidden="true" />
        {label}
      </p>
      {data && !isError && (
        <>
          {data.ok && (
            <p className="tc-health-ms">{t('Phản hồi {ms} ms', { ms: data.latencyMs })}</p>
          )}
          <p className="tc-health-time">
            {t('Kiểm tra lúc {time}', { time: formatCheckedAt(data.checkedAt, language) })}
          </p>
        </>
      )}
      <Button
        type="button"
        variant="secondary"
        fullWidth
        className="tc-health-check"
        isLoading={isFetching}
        onClick={() => void refetch()}
      >
        <RefreshCw size={18} aria-hidden="true" />
        {t('Kiểm tra lại')}
      </Button>
      {history.length > 1 && (
        <ul className="tc-history" aria-label={t('Các lần kiểm tra gần đây')}>
          {history.map((sample) => (
            <li key={sample.id}>
              <span>{formatCheckedAt(sample.checkedAt, language)}</span>
              <strong>{sample.ok ? `${sample.latencyMs} ms` : t('Không phản hồi')}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
