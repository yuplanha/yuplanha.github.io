import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import * as db from './core/db';

// Chỉ để kiểm thử tự động (e2e) gọi trực tiếp lớp lưu trữ, ví dụ thử hoàn tác giao dịch. Không có quyền nào ngoài những gì giao diện đã có.
(window as unknown as { __quizDb: typeof db }).__quizDb = db;

createRoot(document.getElementById('root')!).render(<App />);
