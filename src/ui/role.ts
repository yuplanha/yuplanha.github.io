// Vai trò Admin / Người dùng.
// Khi đã kết nối Supabase, vai trò do máy chủ quyết định (xem useRole bên dưới) và quyền ghi được RLS ép ở cơ sở dữ liệu.
// LƯU Ý BẢO MẬT: ở chế độ chạy cục bộ (chưa kết nối), vai trò chỉ là công tắc tiện lợi lưu trong trình duyệt (localStorage), KHÔNG phải bảo mật:
// bất kỳ ai dùng máy này đều tự đổi được. Khi nối Supabase, vai trò phải lấy từ bảng `profiles` (cột role) do máy chủ kiểm soát,
// và quyền ghi dữ liệu được ép bằng RLS ở phía cơ sở dữ liệu (xem supabase/README.md). Frontend không chứa tài khoản Admin cố định nào.

import { useSyncExternalStore } from 'react';
import { useCloud } from './cloudHook';

export type Role = 'admin' | 'user';
const KEY = 'role';
const listeners = new Set<() => void>();

function read(): Role {
  try {
    return localStorage.getItem(KEY) === 'user' ? 'user' : 'admin';
  } catch {
    return 'admin';
  }
}
let current: Role = read();

export function setRole(r: Role) {
  current = r;
  try {
    localStorage.setItem(KEY, r);
  } catch {
    /* bỏ qua */
  }
  listeners.forEach((l) => l());
}

export function useRole(): { role: Role; isAdmin: boolean; setRole: (r: Role) => void; serverRole: boolean } {
  const local = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  const cs = useCloud();
  // Khi đã kết nối Supabase: vai trò CHỈ lấy từ máy chủ (profiles + is_admin). Chưa đăng nhập hoặc không đọc được => người dùng thường.
  if (cs.configured) {
    const role: Role = cs.signedIn && cs.role === 'admin' ? 'admin' : 'user';
    return { role, isAdmin: role === 'admin', setRole: () => {}, serverRole: true };
  }
  return { role: local, isAdmin: local === 'admin', setRole, serverRole: false };
}

export const ADMIN_ONLY_MSG = 'Chỉ Admin mới được thực hiện thao tác này. Hãy chuyển sang vai trò Admin ở góc trên.';

export const SIGNIN_MSG = 'Hãy đăng nhập để tạo và quản lý ngân hàng câu hỏi cá nhân của bạn.';

/** Quyền theo từng ngân hàng (giao diện). Quyền thật do Supabase (RLS) ép ở máy chủ. */
export function usePerms() {
  const { isAdmin } = useRole();
  const cs = useCloud();
  const canCreate = cs.configured ? cs.signedIn : isAdmin;
  const canEdit = (b?: { ownerId?: string; sharedToken?: string }): boolean => {
    if (!b || b.sharedToken) return false;
    if (!cs.configured) return isAdmin;
    if (b.ownerId) return cs.signedIn && b.ownerId === cs.userId;
    return isAdmin;
  };
  const canDelete = (b?: { ownerId?: string; sharedToken?: string }): boolean => !!b && (!!b.sharedToken || canEdit(b));
  return { isAdmin, canCreate, canEdit, canDelete, userId: cs.userId, signedIn: cs.signedIn };
}
