import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useOptionalToast } from '../components/ui/Toast';
import {
  ApiError,
  api,
  broadcastLogout,
  getToken,
  isMockMode,
  onAuthChange,
  onCrossTabLogout,
  setToken,
} from './api';

/** Tải lười để không kéo `tree-api` + `genealogy-api` vào chunk khởi động gốc. */
function clearTreeCacheAsync(): void {
  void import('./tree-api')
    .then((m) => m.clearTreeFallbackCache())
    .catch(() => undefined);
}

export type RoleType = 'CLAN_HEAD' | 'BRANCH_HEAD' | 'TECH_SUPPORT';

export interface UserRole {
  type: RoleType;
  clanId: string;
  branchId: string | null;
}

export interface Me {
  id: string;
  accountCode?: string;
  displayName?: string | null;
  phone?: string | null;
  email?: string | null;
  status?: string;
  /** Ảnh đại diện tài khoản (dùng trên bảng tin, bình luận, header — độc lập với ảnh chân dung). */
  avatarUrl?: string | null;
  /** Ảnh chân dung hồ sơ phả hệ liên kết (fallback khi chưa đặt avatar tài khoản). */
  portraitUrl?: string | null;
  profileId: string | null;
  clanId: string | null;
  profileLinks?: Array<{ clanId: string; profileId: string }>;
  roles: UserRole[];
  /**
   * Thông tin cá nhân tài khoản tự khai khi đăng ký (độc lập với hồ sơ phả hệ).
   * `displayName` ở trên ưu tiên tên hồ sơ đã liên kết; `personalInfo.displayName` là tên tự khai.
   */
  personalInfo?: {
    displayName: string | null;
    gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
    birthDate: string | null;
  } | null;
}

export function isClanHead(user: Me | null): boolean {
  if (!user) return false;
  return user.roles.some((r) => r.type === 'CLAN_HEAD');
}

export function isTechSupport(user: Me | null): boolean {
  if (!user) return false;
  return user.roles.some((r) => r.type === 'TECH_SUPPORT');
}

export function isPureTechSupport(user: Me | null): boolean {
  if (!user) return false;
  return isTechSupport(user) && !user.profileId;
}

export function getManagedBranchIds(user: Me | null): string[] {
  if (!user) return [];
  return user.roles
    .filter((r) => r.type === 'BRANCH_HEAD' && Boolean(r.branchId))
    .map((r) => r.branchId as string);
}

export function canViewAuditLogs(user: Me | null): boolean {
  if (!user) return false;
  return isClanHead(user) || getManagedBranchIds(user).length > 0 || isTechSupport(user);
}

export function canManageBranch(user: Me | null, branchId: string | null): boolean {
  if (!user) return false;
  if (isClanHead(user)) return true;
  if (!branchId) return false;
  return user.roles.some((r) => r.type === 'BRANCH_HEAD' && r.branchId === branchId);
}

export function formatRoleLabel(user: Me | null): string {
  if (!user) return 'Khách';
  if (user.roles.some((r) => r.type === 'CLAN_HEAD')) return 'Trưởng họ';
  if (user.roles.some((r) => r.type === 'BRANCH_HEAD')) return 'Trưởng chi';
  if (user.roles.some((r) => r.type === 'TECH_SUPPORT')) return 'Kỹ thuật viên';
  return user.profileId ? 'Thành viên' : 'Tài khoản mới';
}

export function getDefaultRouteForUser(user: Me): string {
  if (user.profileId) return '/';
  if (isTechSupport(user)) return '/tech';
  return '/onboarding';
}

type MeContextValue = {
  user: Me | null;
  loading: boolean;
  loggingOut: boolean;
  refreshMe: () => Promise<void>;
  logout: () => Promise<void>;
};

const MeContext = createContext<MeContextValue>({
  user: null,
  loading: true,
  loggingOut: false,
  refreshMe: async () => {},
  logout: async () => {},
});

export function MeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const toast = useOptionalToast();
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const loggingOutRef = useRef(false);
  const userRef = useRef<Me | null>(null);
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const fetchMe = useCallback(async () => {
    if (!isMockMode() && !getToken()) {
      userRef.current = null;
      setUser(null);
      setLoading(false);
      return;
    }
    // Chỉ bật loading toàn trang khi chưa có phiên người dùng (tải lần đầu hoặc sau đổi tài khoản).
    // Làm mới nền (refreshMe) không unmount trang hiện tại để giữ trạng thái kết quả vừa thao tác.
    if (!userRef.current) {
      setLoading(true);
    }
    try {
      const me = await api<Me>('/auth/me');
      userRef.current = me;
      setUser(me);
    } catch (err) {
      const isAuthFailure = err instanceof ApiError && (err.status === 401 || err.status === 403);
      if (isAuthFailure || !userRef.current) {
        userRef.current = null;
        setUser(null);
      } else {
        // Lỗi mạng/5xx/timeout tạm thời trong lúc làm mới nền: giữ phiên hiện tại thay vì đá ra /login
        toastRef.current?.show(
          'warning',
          'Kết nối máy chủ tạm gián đoạn, đang giữ phiên hiện tại.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribeAuth = onAuthChange(({ sameAccount }) => {
      if (sameAccount) return;
      userRef.current = null;
      queryClient.clear();
      clearTreeCacheAsync();
      void fetchMe();
    });
    const unsubscribeCrossTab = onCrossTabLogout((targetAccountId) => {
      if (!getToken()) return;
      const currentAccountId = userRef.current?.id ?? null;
      if (targetAccountId && currentAccountId && targetAccountId !== currentAccountId) {
        return;
      }
      setToken(null);
    });
    void fetchMe();
    return () => {
      unsubscribeAuth();
      unsubscribeCrossTab();
    };
  }, [fetchMe, queryClient]);

  const logout = useCallback(async () => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    setLoggingOut(true);

    const currentToken = getToken();
    const currentAccountId = userRef.current?.id ?? null;
    let serverRevokeFailed = false;

    try {
      if (currentToken) {
        try {
          await api<{ success?: boolean; message?: string }>('/auth/logout', {
            method: 'POST',
            headers: { Authorization: `Bearer ${currentToken}` },
          });
        } catch (err) {
          // HTTP 401 nghĩa là phiên trên máy chủ đã hết hạn hoặc đã được thu hồi trước đó.
          if (!(err instanceof ApiError && err.status === 401)) {
            serverRevokeFailed = true;
          }
        }
      }
    } finally {
      // Luôn xóa token trước rồi mới dọn cache/trạng thái local để tránh refetch lại bằng token cũ.
      setToken(null);
      broadcastLogout(currentAccountId);
      queryClient.clear();
      clearTreeCacheAsync();
      userRef.current = null;
      setUser(null);
      loggingOutRef.current = false;
      setLoggingOut(false);
    }

    if (serverRevokeFailed) {
      toast?.show(
        'warning',
        'Đã đăng xuất trên thiết bị này, nhưng chưa thể thu hồi phiên trên máy chủ.',
      );
    }
  }, [queryClient, toast]);

  const value = useMemo(
    () => ({ user, loading, loggingOut, refreshMe: fetchMe, logout }),
    [user, loading, loggingOut, fetchMe, logout],
  );

  return <MeContext.Provider value={value}>{children}</MeContext.Provider>;
}

export function useMe() {
  return useContext(MeContext);
}
