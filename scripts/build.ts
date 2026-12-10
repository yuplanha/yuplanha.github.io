// Đóng gói thành MỘT file HTML duy nhất (dist/index.html) có thể mở bằng cách bấm đúp, không cần máy chủ.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

import { parseConfig } from '../src/core/supabase';

// Chặn từ gốc việc đưa khóa bí mật vào bản dựng: nếu có cấu hình Supabase thì phải là URL dự án + khóa CÔNG KHAI hợp lệ.
if (process.env.SUPABASE_URL || process.env.SUPABASE_PUBLISHABLE_KEY) {
  const chk = parseConfig(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_PUBLISHABLE_KEY ?? '');
  if (!chk.ok) {
    console.error('Dừng dựng trang: cấu hình Supabase không hợp lệ. ' + chk.error);
    process.exit(1);
  }
}

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });

const js = await build({
  entryPoints: [path.join(root, 'src/main.tsx')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: ['es2020'],
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"production"',
    // Chỉ khóa CÔNG KHAI. Không bao giờ đưa khóa bí mật (service_role / sb_secret_) vào đây: parseConfig sẽ từ chối.
    __SUPABASE_URL__: JSON.stringify(process.env.SUPABASE_URL ?? ''),
    __SUPABASE_KEY__: JSON.stringify(process.env.SUPABASE_PUBLISHABLE_KEY ?? ''),
  },
  legalComments: 'none',
  charset: 'utf8',
  logLevel: 'warning',
});
const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
const script = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const fontLink =
  '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap">';
const title = 'yuplanha – Ôn thi trắc nghiệm';
const favicon = '<link rel="icon" href="data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#FF7D29"/><text x="32" y="46" font-size="40" font-family="Arial" font-weight="700" text-anchor="middle" fill="#352719">y</text></svg>') + '">';

const standalone = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
${favicon}
${fontLink}
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<noscript>Trang này cần bật JavaScript để hoạt động.</noscript>
<script>${script}</script>
</body>
</html>
`;
fs.writeFileSync(path.join(out, 'index.html'), standalone);

// Bản rút gọn dùng cho việc xuất bản dạng Artifact (khung html/head/body do nền tảng thêm vào)
const fragment = `<title>${title}</title>
<meta name="claude:viewport-fit-sides" content="cover">
${fontLink}
<style>${css}</style>
<div id="root"></div>
<script>${script}</script>
`;
fs.writeFileSync(path.join(out, 'artifact.html'), fragment);
console.log('Đã tạo dist/index.html', (standalone.length / 1024).toFixed(0) + ' KB');
