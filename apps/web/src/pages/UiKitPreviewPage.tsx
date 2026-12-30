import { FileText, Home, Monitor, Moon, Sun, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Avatar,
  Button,
  Combobox,
  Dialog,
  FormField,
  Input,
  Spinner,
  StatusBadge,
  Table,
  Tabs,
  tabPanelProps,
  useToast,
} from '../components/ui';
import {
  getThemePreference,
  resolveTheme,
  setThemePreference,
  subscribeThemeChange,
  type ResolvedTheme,
  type ThemePreference,
} from '../lib/theme';
import { mockRows } from '../mocks/data';

type PreviewTabId = 'tong-quan' | 'thanh-vien' | 'ghi-chep';

const SAMPLE_MEMBERS = [
  { id: 'm1', name: 'Nguyễn Phúc Thịnh', desc: 'Chi Trưởng · Đời 4' },
  { id: 'm2', name: 'Nguyễn Thị Mai Hương', desc: 'Chi Hai · Đời 4' },
  { id: 'm3', name: 'Nguyễn Quang Dũng', desc: 'Chi Ba · Đời 5' },
];

const PREVIEW_TABS: Array<{
  id: PreviewTabId;
  label: string;
  icon: typeof Home;
  badge?: number;
}> = [
  { id: 'tong-quan', label: 'Tổng quan', icon: Home },
  { id: 'thanh-vien', label: 'Thành viên', icon: Users, badge: 12 },
  { id: 'ghi-chep', label: 'Ghi chép', icon: FileText },
];

function PreviewContent() {
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getThemePreference()),
  );
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PreviewTabId>('tong-quan');
  const [selectedMember, setSelectedMember] = useState('m1');
  const [branchValue, setBranchValue] = useState('chi-truong');
  const toast = useToast();

  useEffect(() => {
    return subscribeThemeChange((pref, resolved) => {
      setThemePref(pref);
      setResolvedTheme(resolved);
    });
  }, []);

  function handleThemeChange(next: ThemePreference) {
    const resolved = setThemePreference(next);
    setThemePref(next);
    setResolvedTheme(resolved);
  }

  return (
    <main className="stack-lg" style={{ maxWidth: 960, padding: '24px 16px 48px', margin: '0 auto' }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Bộ thành phần giao diện Men lam</h1>
          <p className="page-subtitle">
            Chế độ đang hiển thị: {resolvedTheme === 'dark' ? 'Tối' : 'Sáng'}
          </p>
        </div>
        <div
          className="c09-pref-track"
          style={{ marginLeft: 0 }}
          role="radiogroup"
          aria-label="Chế độ giao diện"
        >
          <button
            type="button"
            role="radio"
            aria-checked={themePref === 'light'}
            className={`c09-seg-opt${themePref === 'light' ? ' is-active' : ''}`}
            onClick={() => handleThemeChange('light')}
          >
            <Sun size={14} aria-hidden="true" />
            <span>Sáng</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themePref === 'dark'}
            className={`c09-seg-opt${themePref === 'dark' ? ' is-active' : ''}`}
            onClick={() => handleThemeChange('dark')}
          >
            <Moon size={14} aria-hidden="true" />
            <span>Tối</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={themePref === 'system'}
            className={`c09-seg-opt${themePref === 'system' ? ' is-active' : ''}`}
            onClick={() => handleThemeChange('system')}
          >
            <Monitor size={14} aria-hidden="true" />
            <span>Theo máy</span>
          </button>
        </div>
      </header>

      <section className="card stack-md">
        <h2>Kiểu chữ và dấu tiếng Việt</h2>
        <div className="stack-sm">
          <h1>Tiêu đề trang — Trưởng họ, giỗ cụ, Nguyễn Phúc Thịnh, ẫ ữ ợ ặ</h1>
          <h2>Tiêu đề mục — Trưởng họ, giỗ cụ, Nguyễn Phúc Thịnh, ẫ ữ ợ ặ</h2>
          <h3>Tiêu đề nhỏ — Trưởng họ, giỗ cụ, Nguyễn Phúc Thịnh, ẫ ữ ợ ặ</h3>
          <p>Nội dung chính — Trưởng họ, giỗ cụ, Nguyễn Phúc Thịnh, ẫ ữ ợ ặ</p>
          <small style={{ color: 'var(--text-muted)', fontSize: '0.8125rem', lineHeight: '1.25rem' }}>
            Chữ nhỏ — Trưởng họ, giỗ cụ, Nguyễn Phúc Thịnh, ẫ ữ ợ ặ
          </small>
        </div>
        <div className="grid-stats">
          <div className="stat-card" style={{ background: 'var(--bg-subtle)' }}>
            <span className="stat-label">Thành viên dòng họ</span>
            <span className="stat-value">148</span>
            <span className="stat-hint">5 đời · 3 chi phái</span>
          </div>
          <div className="stat-card" style={{ background: 'var(--bg-subtle)' }}>
            <span className="stat-label">Quỹ khuyến học</span>
            <span className="stat-value">42.500.000 đ</span>
            <span className="stat-hint">Cập nhật hôm nay</span>
          </div>
        </div>
      </section>

      <section className="card stack-md">
        <h2>Nút bấm</h2>
        <div className="stack-sm">
          <h3>Biến thể</h3>
          <div className="row-wrap">
            <Button variant="primary">Nút chính</Button>
            <Button variant="secondary">Nút phụ</Button>
            <Button variant="ghost">Nút chữ</Button>
            <Button variant="danger">Nút nguy hiểm</Button>
          </div>
        </div>
        <div className="stack-sm">
          <h3>Kích thước</h3>
          <div className="row-wrap">
            <Button size="lg">Cỡ lớn (48)</Button>
            <Button size="md">Cỡ vừa (44)</Button>
            <Button size="sm">Cỡ nhỏ (36)</Button>
          </div>
        </div>
        <div className="stack-sm">
          <h3>Trạng thái bị khóa</h3>
          <div className="row-wrap">
            <Button variant="primary" disabled>
              Chính bị khóa
            </Button>
            <Button variant="secondary" disabled>
              Phụ bị khóa
            </Button>
            <Button variant="ghost" disabled>
              Chữ bị khóa
            </Button>
            <Button variant="danger" disabled>
              Nguy hiểm bị khóa
            </Button>
          </div>
        </div>
        <div className="stack-sm">
          <h3>Trạng thái đang xử lý</h3>
          <div className="row-wrap">
            <Button variant="primary" isLoading>
              <Home size={16} aria-hidden="true" />
              Đang lưu
            </Button>
            <Button variant="secondary" isLoading>
              <FileText size={16} aria-hidden="true" />
              Đang tải
            </Button>
            <Button variant="ghost" isLoading>
              <Users size={16} aria-hidden="true" />
              Đang mở
            </Button>
            <Button variant="danger" isLoading>
              Đang xóa
            </Button>
          </div>
        </div>
      </section>

      <section className="card stack-md">
        <h2>Ô nhập và ô chọn</h2>
        <div className="grid-2">
          <FormField
            label="Họ và tên"
            htmlFor="uikit-name"
            required
            hint="Ghi đầy đủ họ tên theo gia phả"
          >
            <Input id="uikit-name" placeholder="Ví dụ: Nguyễn Phúc Thịnh" />
          </FormField>

          <FormField
            label="Số điện thoại"
            htmlFor="uikit-phone-err"
            errorId="uikit-phone-err-msg"
            required
            error="Số điện thoại không đúng định dạng Việt Nam"
          >
            <Input
              id="uikit-phone-err"
              defaultValue="09012"
              hasError
              aria-invalid
              aria-describedby="uikit-phone-err-msg"
            />
          </FormField>

          <FormField label="Mã tài khoản" htmlFor="uikit-disabled" hint="Không thể chỉnh sửa">
            <Input id="uikit-disabled" defaultValue="ACC00001" disabled />
          </FormField>

          <FormField label="Chi phái" htmlFor="uikit-select">
            <select
              id="uikit-select"
              className="select-input"
              value={branchValue}
              onChange={(e) => setBranchValue(e.target.value)}
            >
              <option value="chi-truong">Chi Trưởng</option>
              <option value="chi-hai">Chi Hai</option>
              <option value="chi-ba">Chi Ba</option>
            </select>
          </FormField>

          <FormField label="Ô chọn báo lỗi" htmlFor="uikit-select-err" error="Vui lòng chọn chi phái">
            <select id="uikit-select-err" className="select-input ui-input--error" defaultValue="">
              <option value="">Chọn chi phái</option>
              <option value="chi-truong">Chi Trưởng</option>
            </select>
          </FormField>

          <FormField label="Tìm thành viên" htmlFor="uikit-combobox">
            <Combobox
              id="uikit-combobox"
              items={SAMPLE_MEMBERS}
              value={selectedMember}
              onChange={setSelectedMember}
              getKey={(item) => item.id}
              getLabel={(item) => item.name}
              getDescription={(item) => item.desc}
              placeholder="Gõ tên thành viên..."
            />
          </FormField>
        </div>
        <FormField label="Ghi chú tiểu sử" htmlFor="uikit-bio" hint="Tối đa 500 ký tự">
          <textarea
            id="uikit-bio"
            className="textarea-input"
            placeholder="Nhập thông tin tóm tắt..."
          />
        </FormField>
      </section>

      <section className="card stack-md">
        <h2>Nhãn trạng thái</h2>
        <div className="row-wrap">
          <StatusBadge status="PENDING" />
          <StatusBadge status="APPROVED" />
          <StatusBadge status="REJECTED" />
          <StatusBadge status="CANCELLED" />
          <StatusBadge status="EXPIRED" />
          <StatusBadge status="ACCEPTED" />
          <StatusBadge status="DECLINED" />
          <StatusBadge status="BRAND" label="Dòng họ" tone="brand" />
          <StatusBadge status="INFO" label="Thông tin" tone="info" />
          <StatusBadge status="OFFICIAL" label="Chính thức" tone="official" />
        </div>
      </section>

      <section className="card stack-md">
        <h2>Thẻ chuyển mục</h2>
        <Tabs
          idPrefix="uikit-tabs"
          label="Thẻ chuyển mục mẫu"
          value={activeTab}
          onChange={setActiveTab}
          tabs={PREVIEW_TABS.map((t) => {
            const Icon = t.icon;
            return {
              id: t.id,
              label: t.label,
              icon: <Icon size={16} aria-hidden="true" />,
              badge: t.badge,
            };
          })}
        />
        <div {...tabPanelProps('uikit-tabs', activeTab)}>
          <p style={{ color: 'var(--text-secondary)' }}>
            Đang chọn mục: <strong>{PREVIEW_TABS.find((t) => t.id === activeTab)?.label}</strong>
          </p>
        </div>
      </section>

      <section className="card stack-md">
        <h2>Vòng tiêu điểm trên nền chàm</h2>
        <div
          data-surface="chrome"
          style={{
            background: 'var(--bg-chrome)',
            color: 'var(--text-on-fill)',
            borderRadius: 'var(--radius-md)',
            padding: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <h3 style={{ color: 'var(--text-on-fill)' }}>Thanh nền chàm</h3>
            <p style={{ color: 'var(--text-on-chrome)', marginTop: 4 }}>
              Nhấn phím Tab để kiểm tra vòng tiêu điểm khi điều hướng bàn phím.
            </p>
          </div>
          <div className="row-wrap">
            <Button variant="primary">Thao tác chính</Button>
            <Button variant="secondary">Thao tác phụ</Button>
          </div>
        </div>
      </section>

      <section className="card stack-md">
        <h2>Hộp thoại và thông báo nổi</h2>
        <div className="row-wrap">
          <Button onClick={() => setOpen(true)}>Mở hộp thoại</Button>
          <Button
            variant="secondary"
            onClick={() => toast.show('success', 'Đã lưu thay đổi hồ sơ thành công')}
          >
            Thông báo thành công
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.show('error', 'Không thể kết nối đến máy chủ')}
          >
            Thông báo lỗi
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.show('info', 'Đã cập nhật tùy chọn giao diện')}
          >
            Thông báo thông tin
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.show('warning', 'Hồ sơ có thay đổi chưa lưu')}
          >
            Thông báo cảnh báo
          </Button>
        </div>
        <Dialog
          isOpen={open}
          onClose={() => setOpen(false)}
          title="Xác nhận cập nhật"
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Hủy
              </Button>
              <Button onClick={() => setOpen(false)}>Xác nhận</Button>
            </>
          }
        >
          <p>Bạn có chắc chắn muốn lưu các thay đổi cho hồ sơ thành viên này không?</p>
        </Dialog>
      </section>

      <section className="card stack-md">
        <h2>Bảng dữ liệu</h2>
        <Table
          data={mockRows}
          rowKey={(row) => row.id}
          columns={[
            { key: 'name', header: 'Tên', render: (row) => row.name },
            {
              key: 'status',
              header: 'Trạng thái',
              render: (row) => <StatusBadge status={row.status} />,
            },
          ]}
        />
      </section>

      <section className="card stack-md">
        <h2>Ảnh đại diện và vòng tải</h2>
        <div className="row-wrap">
          <Avatar name="Nguyễn Phúc Thịnh" size="xs" />
          <Avatar name="Nguyễn Phúc Thịnh" size="sm" />
          <Avatar name="Nguyễn Phúc Thịnh" size="md" />
          <Avatar name="Nguyễn Phúc Thịnh" size="lg" />
          <Avatar name="Nguyễn Phúc Thịnh" size="xl" />
          <Spinner size="sm" />
          <Spinner size="md" />
          <Spinner size="lg" />
        </div>
      </section>
    </main>
  );
}

export function UiKitPreviewPage() {
  return <PreviewContent />;
}
