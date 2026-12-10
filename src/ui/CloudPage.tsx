import { useEffect, useState } from 'react';
import { Badge } from './common';
import { Icon } from './icons';
import { cloud, parseConfig, CloudError } from '../core/supabase';
import { useCloud } from './cloudHook';
import { RemoteBankRepository, RemoteDriveRepository, BankSummary } from '../core/repos';
import { downloadBank, uploadBank } from '../core/cloudSync';
import { driveList, localPort } from '../core/db';
import type { BankMeta } from '../core/types';

type Check = { name: string; ok: boolean; detail: string };

export function CloudPage({ banks, toast, onGo, onChanged }: { banks: BankMeta[]; toast: (m: string) => void; onGo: (id: string) => void; onChanged: () => void }) {
  const cs = useCloud();
  const cfg = cloud.getConfig();
  const [url, setUrl] = useState(cfg?.url ?? '');
  const [key, setKey] = useState('');
  const [cfgErr, setCfgErr] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [authMsg, setAuthMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [backedUp, setBackedUp] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [remote, setRemote] = useState<BankSummary[] | null>(null);

  useEffect(() => {
    setChecks(null); // kết quả kiểm tra thuộc về tài khoản cũ
    setResult(null);
  }, [cs.userId]);
  const isAdmin = cs.signedIn && cs.role === 'admin';
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      setResult({ tone: 'bad', text: (e as Error).message || String(e) });
    } finally {
      setBusy('');
    }
  };

  const saveConfig = () => {
    const p = parseConfig(url, key);
    if (!p.ok) return setCfgErr(p.error);
    setCfgErr('');
    cloud.setConfig(p.config);
    setKey('');
    toast('Đã lưu cấu hình. Bây giờ hãy đăng nhập ở Bước 2.');
  };

  const auth = (mode: 'in' | 'up') =>
    run('auth', async () => {
      setAuthMsg(null);
      try {
        if (mode === 'in') {
          await cloud.signIn(email, pw);
          setPw('');
          setAuthMsg({ tone: 'good', text: 'Đăng nhập thành công.' });
        } else {
          const r = await cloud.signUp(email, pw);
          setPw('');
          setAuthMsg({ tone: 'good', text: r === 'confirm-email' ? 'Đã đăng ký. Hãy mở email, bấm liên kết xác nhận rồi quay lại đăng nhập.' : 'Đăng ký và đăng nhập thành công.' });
        }
      } catch (e) {
        setAuthMsg({ tone: 'bad', text: (e as Error).message });
      }
    });

  const diagnose = () =>
    run('diag', async () => {
      const out: Check[] = [];
      const step = async (name: string, fn: () => Promise<string>) => {
        try {
          out.push({ name, ok: true, detail: await fn() });
        } catch (e) {
          out.push({ name, ok: false, detail: (e as Error).message });
        }
      };
      await step('Kết nối được tới Supabase với khóa công khai', async () => {
        await cloud.rest('/question_banks?select=id&limit=1');
        return 'Máy chủ phản hồi.';
      });
      await step('Đã đăng nhập', async () => {
        if (!cs.signedIn) throw new CloudError('Chưa đăng nhập (Bước 2).');
        return cs.email;
      });
      await step('Đọc hồ sơ vai trò (bảng profiles)', async () => {
        const r = await cloud.rest<{ role: string }[]>(`/profiles?id=eq.${encodeURIComponent(cs.userId)}&select=role`);
        if (!r.length) throw new CloudError('Không có dòng hồ sơ cho tài khoản này.');
        return 'role = ' + r[0].role;
      });
      await step('Hàm is_admin() xác nhận quyền', async () => {
        const v = await cloud.rest<boolean>('/rpc/is_admin', { method: 'POST', body: '{}' });
        return v ? 'Đúng: bạn là Admin.' : 'Trả về false: bạn là người dùng thường.';
      });
      await step('Đọc bảng drive_resources', async () => `${await cloud.restCount('/drive_resources?select=id')} tài liệu hiển thị với bạn.`);
      await step('Đọc bảng question_banks', async () => `${await cloud.restCount('/question_banks?select=id')} ngân hàng.`);
      setChecks(out);
      await cloud.loadRole();
    });

  const pushBank = (b: BankMeta) =>
    run('push-' + b.id, async () => {
      setResult(null);
      const r = await uploadBank(b.id, localPort, new RemoteBankRepository(cloud), (d, t) => setProgress(`${b.name}: đã gửi ${d}/${t} câu…`));
      setProgress('');
      onChanged();
      setResult({
        tone: r.ok ? 'good' : 'bad',
        text: r.ok
          ? `Đã đẩy "${b.name}": gửi ${r.sent} câu mới, ${r.alreadyThere} câu đã có sẵn. Trên Supabase hiện có ${r.remoteCount} câu. Dữ liệu trong máy không bị thay đổi.`
          : `Chưa khớp: máy có ${r.total} câu nhưng Supabase có ${r.remoteCount}. Hãy bấm đẩy lại; nếu vẫn lệch, báo lỗi này.`,
      });
    });

  const pushDrive = () =>
    run('push-drive', async () => {
      const local = await driveList();
      if (!local.length) return setResult({ tone: 'good', text: 'Không có tài liệu Drive nào trong máy để đẩy.' });
      await new RemoteDriveRepository(cloud).insertMissing(local);
      setResult({ tone: 'good', text: `Đã gửi ${local.length} tài liệu Drive (tài liệu đã có trên Supabase được giữ nguyên, không bị ghi đè).` });
    });

  const loadRemote = () =>
    run('remote', async () => {
      setRemote(await new RemoteBankRepository(cloud).listBanks());
    });

  const pull = (r: BankSummary) =>
    run('pull-' + r.id, async () => {
      setResult(null);
      const d = await downloadBank(r.id, localPort, new RemoteBankRepository(cloud));
      onChanged();
      setResult({ tone: 'good', text: `Đã tải "${d.meta.name}" (${d.total} câu) về máy thành một ngân hàng mới. Ngân hàng khác trong máy không bị thay đổi.` });
    });

  const linked = (id: string) => banks.some((b) => b.remoteId === id);

  return (
    <div className="page" data-testid="cloud-page">
      <section className="hero">
        <div>
          <p className="eyebrow">Đám mây</p>
          <h1>KẾT NỐI SUPABASE</h1>
          <p className="muted lead">Làm lần lượt từng bước. Ứng dụng chỉ dùng khóa công khai; không bao giờ cần khóa bí mật (Service Role).</p>
        </div>
        <div className="hero-actions" data-testid="cloud-status">
          {!cs.configured ? <Badge tone="warn">Chưa kết nối</Badge> : !cs.signedIn ? <Badge tone="info">Đã kết nối, chưa đăng nhập</Badge> : <Badge tone={cs.role === 'admin' ? 'good' : 'accent'}>{cs.email} · {cs.role === 'admin' ? 'Admin' : 'Người dùng'}</Badge>}
        </div>
      </section>

      {cloud.usingBuiltIn() && (
        <p className="callout good small" data-testid="builtin-note"><Icon name="check" /> Website này đã được cấu hình sẵn với dự án Supabase của chủ website. Bạn chỉ cần đăng nhập ở Bước 2.</p>
      )}
      <section className="panel" hidden={cloud.usingBuiltIn()}>
        <h3>Bước 1. Dán Project URL và Publishable key</h3>
        <ol className="notes">
          <li>Mở <strong>supabase.com/dashboard</strong> và bấm vào dự án của bạn.</li>
          <li><strong>Project URL</strong>: bấm nút <strong>Connect</strong> ở thanh trên cùng (hoặc vào <strong>Project Settings → Data API</strong>) và bấm biểu tượng sao chép cạnh dòng <em>Project URL</em>. Dạng: <code>https://abcdxyz.supabase.co</code>.</li>
          <li><strong>Publishable key</strong>: vào <strong>Project Settings → API Keys</strong>, tìm dòng <em>Publishable key</em> (bắt đầu bằng <code>sb_publishable_</code>) và bấm sao chép. Dự án cũ: tab <em>Legacy API Keys</em>, khóa <em>anon public</em>.</li>
          <li>Dán vào hai ô dưới đây rồi bấm Lưu. <strong>Không</strong> dán khóa <em>secret</em> hay <em>service_role</em>; ứng dụng sẽ từ chối.</li>
        </ol>
        <p className="muted small">Giao diện Supabase đôi khi đổi vị trí nút; nếu không thấy, hãy tìm chữ "API Keys" hoặc "Project URL".</p>
        <div className="form-grid one">
          <label>Project URL<input id="cloud-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://abcdxyz.supabase.co" /></label>
          <label>Publishable key<input id="cloud-key" type="text" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={cfg ? '(đã lưu, dán lại nếu muốn đổi)' : 'sb_publishable_…'} /></label>
        </div>
        {cfgErr && <p className="callout bad small" data-testid="cfg-err">{cfgErr}</p>}
        <div className="row-end" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
          <button className="btn primary" onClick={saveConfig} data-testid="cloud-save">Lưu cấu hình</button>
          {cs.configured && !cloud.usingBuiltIn() && <button className="btn" onClick={() => { cloud.setConfig(null); setUrl(''); toast('Đã ngắt kết nối. Dữ liệu trong máy không bị ảnh hưởng.'); }} data-testid="cloud-disconnect">Ngắt kết nối</button>}
        </div>
      </section>

      {cs.configured && (
        <section className="panel">
          <h3>Bước 2. Đăng nhập</h3>
          {cs.signedIn ? (
            <>
              <p>Đang đăng nhập: <strong>{cs.email}</strong> · vai trò do máy chủ xác nhận: <strong data-testid="cloud-role">{cs.role === 'admin' ? 'Admin' : cs.role === 'user' ? 'Người dùng' : 'đang kiểm tra…'}</strong></p>
              {cs.roleError && <p className="callout warn small">{cs.roleError}</p>}
              <div className="row-end" style={{ justifyContent: 'flex-start' }}>
                <button className="btn small" onClick={() => cloud.loadRole()}>Kiểm tra lại vai trò</button>
                <button className="btn small" onClick={() => cloud.signOut()} data-testid="cloud-signout">Đăng xuất</button>
              </div>
            </>
          ) : (
            <>
              <div className="form-grid">
                <label>Email<input id="cloud-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
                <label>Mật khẩu<input id="cloud-pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
              </div>
              <div className="row-end" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
                <button className="btn primary" disabled={busy === 'auth' || !email || !pw} onClick={() => auth('in')} data-testid="cloud-login">Đăng nhập</button>
                <button className="btn" disabled={busy === 'auth' || !email || !pw} onClick={() => auth('up')} data-testid="cloud-signup">Đăng ký tài khoản mới</button>
                <button className="btn" disabled={busy === 'auth' || !email} data-testid="cloud-recover" onClick={() => run('auth', async () => {
                  try { await cloud.recover(email); setAuthMsg({ tone: 'good', text: 'Đã gửi email đặt lại mật khẩu (nếu địa chỉ này có tài khoản).' }); } catch (e) { setAuthMsg({ tone: 'bad', text: (e as Error).message }); }
                })}>Quên mật khẩu</button>
              </div>
              <p className="muted small">Không cần tài khoản? Bạn vẫn học bình thường với tư cách khách. Đăng nhập để lưu lịch sử thi, câu yêu thích và đồng bộ giữa các thiết bị.</p>
            </>
          )}
          {authMsg && <p className={`callout ${authMsg.tone} small`} data-testid="auth-msg">{authMsg.text}</p>}
          <p className="muted small">Tài khoản mới luôn là "Người dùng". Chỉ chủ dự án nâng lên Admin bằng SQL trên Supabase.</p>
        </section>
      )}

      {cs.configured && (
        <section className="panel">
          <h3>Bước 3. Kiểm tra kết nối và quyền</h3>
          <button className="btn" onClick={diagnose} disabled={busy === 'diag'} data-testid="cloud-diag">Chạy kiểm tra</button>
          {checks && (
            <ul className="issue-list" data-testid="diag-list">
              {checks.map((c) => (
                <li key={c.name}><Badge tone={c.ok ? 'good' : 'bad'}>{c.ok ? 'Đạt' : 'Lỗi'}</Badge><span style={{ flex: 1 }}>{c.name}<span className="muted small" style={{ display: 'block' }}>{c.detail}</span></span></li>
              ))}
            </ul>
          )}
        </section>
      )}

      {cs.signedIn && (
        <section className="panel">
          <h3>Bước 4. Sao lưu dữ liệu hiện tại (làm trước khi đẩy lên)</h3>
          <p className="muted small">Việc đẩy lên chỉ THÊM dữ liệu và không xóa gì trong máy, nhưng hãy giữ một bản sao lưu cho chắc.</p>
          <div className="row-end" style={{ justifyContent: 'flex-start' }}>
            <button className="btn" onClick={() => onGo('du-lieu')}>Mở trang Quản lý dữ liệu để tải sao lưu</button>
          </div>
          <label className="radio"><input type="checkbox" checked={backedUp} onChange={(e) => setBackedUp(e.target.checked)} data-testid="backed-up" /><span>Tôi đã tải và cất giữ file sao lưu</span></label>
        </section>
      )}

      {cs.signedIn && (
        <section className="panel" data-testid="push-panel">
          <h3>Bước 5. Đẩy ngân hàng câu hỏi và tài liệu Drive lên Supabase (Admin)</h3>
          {!isAdmin ? (
            <p className="callout warn small"><Icon name="lock" /> Chỉ Admin được đẩy dữ liệu lên. Tài khoản này là người dùng thường.</p>
          ) : (
            <>
              <p className="muted small">Chỉ thêm câu còn thiếu, không xóa, không ghi đè, không thay thế. Làm lại nhiều lần vẫn an toàn (câu đã có sẽ được bỏ qua).</p>
              {banks.length === 0 ? <p className="muted small">Chưa có ngân hàng nào trong máy. Hãy nhập file Excel ở trang "Ngân hàng câu hỏi" trước.</p> : (
                <ul className="issue-list">
                  {banks.map((b) => (
                    <li key={b.id}>
                      <span style={{ flex: 1 }}>{b.name}<span className="muted small" style={{ display: 'block' }}>{b.questionCount} câu · {b.remoteId ? 'đã liên kết với Supabase' : 'chưa đẩy lên'}</span></span>
                      <button className="btn small primary" disabled={!backedUp || !!busy} onClick={() => pushBank(b)} data-testid="push-bank">{b.remoteId ? 'Đẩy phần mới' : 'Đẩy lên Supabase'}</button>
                    </li>
                  ))}
                </ul>
              )}
              <button className="btn small" disabled={!backedUp || !!busy} onClick={pushDrive} data-testid="push-drive">Đẩy tài liệu Drive trong máy lên Supabase</button>
              {!backedUp && <p className="muted small">Hãy tick xác nhận đã sao lưu ở Bước 4 để mở khóa các nút này.</p>}
            </>
          )}
          {progress && <p className="small" data-testid="push-progress">{progress}</p>}
        </section>
      )}

      {cs.signedIn && (
        <section className="panel" data-testid="pull-panel">
          <h3>Bước 6. Tải ngân hàng từ Supabase về máy này (mọi tài khoản)</h3>
          <p className="muted small">Dùng để có cùng bộ câu hỏi trên thiết bị khác. Ngân hàng được tải thành bản MỚI trong máy, không ghi đè ngân hàng sẵn có.</p>
          <button className="btn" onClick={loadRemote} disabled={busy === 'remote'} data-testid="remote-list">Xem ngân hàng trên Supabase</button>
          {remote && (remote.length === 0 ? <p className="muted small">Trên Supabase chưa có ngân hàng nào.</p> : (
            <ul className="issue-list" data-testid="remote-banks">
              {remote.map((r) => (
                <li key={r.id}>
                  <span style={{ flex: 1 }}>{r.name}<span className="muted small" style={{ display: 'block' }}>{r.questionCount} câu · phiên bản {r.version}</span></span>
                  <Badge tone={r.published ? 'good' : 'warn'}>{r.published ? 'Công khai' : 'Đang ẩn'}</Badge>
                  {isAdmin && <button className="btn small" disabled={!!busy} data-testid="toggle-publish" onClick={() => run('pub-' + r.id, async () => { await new RemoteBankRepository(cloud).setPublished(r.id, !r.published); setRemote(await new RemoteBankRepository(cloud).listBanks()); toast(r.published ? 'Đã ẩn ngân hàng khỏi khách.' : 'Đã công khai: khách mở web là thấy.'); })}>{r.published ? 'Ẩn' : 'Công khai'}</button>}
                  {linked(r.id) ? <Badge tone="good">Đã có trong máy</Badge> : <button className="btn small primary" disabled={!!busy} onClick={() => pull(r)} data-testid="pull-bank">Tải về máy</button>}
                </li>
              ))}
            </ul>
          ))}
        </section>
      )}

      {result && <p className={`callout ${result.tone}`} data-testid="cloud-result">{result.text}</p>}
    </div>
  );
}
