import {
  Baby,
  EyeOff,
  Flower2,
  Heart,
  HeartCrack,
  Pencil,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useT } from '../../../lib/i18n';
import { Button, Dialog } from '../../ui';
import type { RequestFormType } from './request-model';
import './requests.css';

interface RequestTypeOption {
  type: RequestFormType;
  icon: LucideIcon;
  titleKey: string;
  descKey: string;
}

const REQUEST_TYPE_OPTIONS: readonly RequestTypeOption[] = [
  {
    type: 'child',
    icon: Baby,
    titleKey: 'Thêm con',
    descKey: 'Bé mới sinh hoặc con chưa có trên cây',
  },
  {
    type: 'spouse',
    icon: Heart,
    titleKey: 'Thêm vợ hoặc chồng',
    descKey: 'Sau khi kết hôn',
  },
  {
    type: 'marriage',
    icon: HeartCrack,
    titleKey: 'Cập nhật hôn nhân',
    descKey: 'Ghi nhận ly hôn hoặc sửa lại',
  },
  {
    type: 'relative',
    icon: UserPlus,
    titleKey: 'Bổ sung người thân',
    descKey: 'Người trong họ còn thiếu',
  },
  {
    type: 'edit',
    icon: Pencil,
    titleKey: 'Sửa hồ sơ',
    descKey: 'Tên, ngày sinh, tiểu sử, ảnh',
  },
  {
    type: 'death',
    icon: Flower2,
    titleKey: 'Ghi nhận người đã mất',
    descKey: 'Để họ nhớ ngày giỗ',
  },
  {
    type: 'hide',
    icon: EyeOff,
    titleKey: 'Ẩn hồ sơ',
    descKey: 'Hồ sơ trùng hoặc nhầm',
  },
];

export interface RequestTypeDialogProps {
  isOpen: boolean;
  onClose: () => void;
  subjectId?: string | null;
}

export function RequestTypeDialog({ isOpen, onClose, subjectId }: RequestTypeDialogProps) {
  const t = useT();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<RequestFormType | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (isOpen) {
      setSelected(null);
    }
  }, [isOpen]);

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const total = REQUEST_TYPE_OPTIONS.length;
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      next = (index + 1) % total;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      next = (index - 1 + total) % total;
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = total - 1;
    }
    if (next < 0) return;
    e.preventDefault();
    const opt = REQUEST_TYPE_OPTIONS[next];
    setSelected(opt.type);
    optionRefs.current[next]?.focus();
  }

  function handleContinue() {
    if (!selected) return;
    const params = new URLSearchParams();
    params.set('type', selected);
    if (subjectId) params.set('subject', subjectId);
    onClose();
    navigate(`/update-requests/new?${params.toString()}`);
  }

  const activeIndex = selected
    ? REQUEST_TYPE_OPTIONS.findIndex((o) => o.type === selected)
    : 0;

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('Bạn muốn cập nhật điều gì?')}
      size="lg"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!selected}
            onClick={handleContinue}
          >
            {t('Tiếp tục')}
          </Button>
        </>
      }
    >
      <div
        role="radiogroup"
        aria-label={t('Chọn loại đề nghị')}
        className="rq-type-grid"
      >
        {REQUEST_TYPE_OPTIONS.map((opt, index) => {
          const Icon = opt.icon;
          const isChecked = selected === opt.type;
          const isFocusable = index === (activeIndex >= 0 ? activeIndex : 0);

          return (
            <button
              key={opt.type}
              ref={(el) => {
                optionRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={isChecked}
              tabIndex={isFocusable ? 0 : -1}
              className="rq-type-option"
              onClick={() => setSelected(opt.type)}
              onKeyDown={(e) => handleKeyDown(e, index)}
            >
              <Icon size={24} aria-hidden="true" className="rq-type-option-icon" />
              <span className="rq-type-option-text">
                <span className="rq-type-option-title">{t(opt.titleKey)}</span>
                <span className="rq-type-option-desc">{t(opt.descKey)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
