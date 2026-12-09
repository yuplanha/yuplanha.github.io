import { useSyncExternalStore } from 'react';
import { cloud, CloudState } from '../core/supabase';

export const useCloud = (): CloudState => useSyncExternalStore(cloud.subscribe, cloud.getState);

// Nếu trình duyệt còn phiên đăng nhập, xác nhận lại vai trò với máy chủ ngay khi mở trang.
if (cloud.getState().signedIn) cloud.loadRole().catch(() => {});
