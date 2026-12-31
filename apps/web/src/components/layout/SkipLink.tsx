import { useT } from '../../lib/i18n';

export const MAIN_CONTENT_ID = 'noi-dung-chinh';

/** Liên kết đầu trang cho người dùng bàn phím, chỉ hiện khi nhận tiêu điểm. */
export function SkipLink() {
  const t = useT();
  return (
    <a
      className="skip-link"
      href={`#${MAIN_CONTENT_ID}`}
      onClick={(event) => {
        event.preventDefault();
        const main = document.getElementById(MAIN_CONTENT_ID);
        main?.focus({ preventScroll: true });
        main?.scrollIntoView({ block: 'start' });
      }}
    >
      {t('Tới nội dung chính')}
    </a>
  );
}
