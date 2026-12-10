import { useSyncExternalStore } from 'react';
import { cloud, CloudState } from '../core/supabase';

export const useCloud = (): CloudState => useSyncExternalStore(cloud.subscribe, cloud.getState);

// Nếu trình duyệt còn phiên đăng nhập, xác nhận lại vai trò với máy chủ ngay khi mở trang.
if (cloud.getState().signedIn) cloud.loadRole().catch(() => {});

// ---- Trạng thái đồng bộ THẬT: chỉ 'ok' khi đã truy vấn database thành công.
export type SyncStatus = 'local' | 'checking' | 'ok' | 'error';
export interface SyncState { status: SyncStatus; message: string; at: number }
let syncState: SyncState = { status: 'local', message: '', at: 0 };
const syncSubs = new Set<() => void>();
export const setSyncState = (st: Partial<SyncState> & { status: SyncStatus }) => {
  syncState = { message: '', at: Date.now(), ...st };
  syncSubs.forEach((f) => f());
};
export const useSyncState = (): SyncState => useSyncExternalStore((f) => (syncSubs.add(f), () => syncSubs.delete(f)), () => syncState);
