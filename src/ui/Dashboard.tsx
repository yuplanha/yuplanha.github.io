import { Bars, Badge, Empty, TypeBars } from './common';
import { Icon } from './icons';
import { useCloud, useSyncState } from './cloudHook';
import { useState } from 'react';
import { UploadZone } from './UploadZone';
import { QuickGuide } from './Tutorial';
import { BankMeta } from '../core/types';
import { Attempt, fmtDuration, isUnseen, isWrong, ProgressMap } from '../core/exam';

export function Dashboard({
  banks,
  active,
  progress,
  attempts,
  onFile,
  onOpenBank,
  onSelect,
  ready,
  onQuick,
  onNewExam,
  onGo,
  onPracticeUnseen,
  onOpenAttempt,
  onDiscard,
}: {
  banks: BankMeta[];
  active?: BankMeta;
  progress: ProgressMap;
  attempts: Attempt[];
  onFile: (f: File) => void;
  onOpenBank: () => void;
  onSelect: (id: string) => void;
  ready: boolean;
  onQuick: () => void;
  onNewExam: () => void;
  onGo: (page: string) => void;
  onPracticeUnseen: () => void;
  onOpenAttempt: (a: Attempt) => void;
  onDiscard: (a: Attempt) => void;
}) {
  const cs = useCloud();
  const sync = useSyncState();
  const [guestOk, setGuestOk] = useState(false);
  const topicCount = new Set(banks.flatMap((b) => b.topics.map((t) => t.name))).size;
  const total = banks.reduce((a, b) => a + b.questionCount, 0);
  const plist = Object.values(progress);
  const done = plist.filter((p) => !isUnseen(p)).length;
  const sumC = plist.reduce((a, p) => a + p.correct, 0);
  const sumW = plist.reduce((a, p) => a + p.wrong, 0);
  const acc = sumC + sumW ? Math.round((sumC / (sumC + sumW)) * 100) : null;
  const toReview = plist.filter((p) => isWrong(p)).length;
  const favCount = plist.filter((p) => p.favorite).length;
  const unseenCount = Math.max(0, (active?.questionCount ?? 0) - done);
  const inProgress = attempts.find((a) => a.status === 'in-progress');
  const recent = attempts.filter((a) => a.status === 'submitted').slice(0, 5);
  return (
    <div className="page">
      {cs.configured && (
        <section className="panel welcome" data-testid="welcome">
          <p className="brand-eyebrow">yuplanha · Learn Together. Grow Together.</p>
          <h1>Chào mừng đến với yuplanha!</h1>
          <p className="muted lead">Không gian ôn tập và chia sẻ tri thức dành cho cộng đồng.</p>
          <p data-testid="welcome-stats"><strong>{total}</strong> câu hỏi công khai · <strong>{topicCount}</strong> chủ đề</p>
          <div className="row-end" style={{ justifyContent: 'flex-start', gap: 8 }}>
            <button className="btn primary" onClick={onQuick} disabled={!ready} data-testid="welcome-practice">Bắt đầu ôn tập</button>
            <button className="btn" onClick={onNewExam} disabled={!ready} data-testid="welcome-exam">Tạo đề thi</button>
          </div>
          <p className="small" data-testid="welcome-status">
            {sync.status === 'ok' ? 'Đã kết nối Supabase – Dữ liệu đồng bộ trên cloud' : sync.status === 'checking' ? 'Đang kiểm tra kết nối…' : sync.status === 'error' ? 'Không thể đồng bộ dữ liệu: ' + sync.message : 'Đang sử dụng dữ liệu cục bộ'}
          </p>
          {!cs.signedIn && !guestOk && (
            <div className="callout" data-testid="login-nudge">
              <div>
                <strong>Bạn muốn lưu tiến độ học tập và đồng bộ giữa các thiết bị?</strong>
                <div className="row-end" style={{ justifyContent: 'flex-start', gap: 8, marginTop: 6 }}>
                  <button className="btn small primary" onClick={() => onGo('dang-nhap')}>Đăng nhập</button>
                  <button className="btn small" onClick={() => onGo('dang-nhap')}>Đăng ký</button>
                  <button className="btn small" onClick={() => setGuestOk(true)}>Không cần tài khoản? Tiếp tục với tư cách khách.</button>
                </div>
                <p className="muted small">Tiến độ của khách chỉ lưu tạm trên thiết bị này, chưa đồng bộ giữa các thiết bị.</p>
              </div>
            </div>
          )}
        </section>
      )}
      <section className="hero">
        <div>
          <p className="eyebrow">Tổng quan</p>
          <h1>{active ? 'Chào bạn, sẵn sàng ôn tập chưa?' : 'Bắt đầu với ngân hàng câu hỏi của bạn'}</h1>
          <p className="muted lead">
            {active
              ? `Ngân hàng đang dùng: ${active.name}, ${active.questionCount} câu hỏi thuộc ${active.topics.length} nhóm nội dung.`
              : 'Tải lên file Excel chứa câu hỏi, đáp án, giải thích và trích dẫn. Hệ thống sẽ tự nhận diện cột, dạng câu hỏi và nhóm nội dung, rồi cho bạn xem trước khi nhập.'}
          </p>
        </div>
        <div className="hero-actions">
          <button className="btn primary" disabled={!active || !ready} onClick={onQuick} data-testid="quick-practice">
            <Icon name="play" size={16} /> Luyện tập nhanh
          </button>
          <button className="btn" disabled={!active} onClick={onNewExam} data-testid="new-exam">
            <Icon name="filePlus" size={16} /> Tạo đề thi mới
          </button>
        </div>
      </section>
      <QuickGuide onMore={() => onGo('huong-dan')} />

      {inProgress && (
        <div className="callout info" data-testid="resume-banner">
          <Icon name="clock" />
          <div className="grow">
            <strong>Bạn đang làm dở một bài {inProgress.mode === 'exam' ? 'thi thử' : 'luyện tập'}</strong> ({inProgress.slots.length} câu, bắt đầu lúc {new Date(inProgress.startedAt).toLocaleTimeString('vi-VN')}).
          </div>
          <div className="row-end">
            <button className="btn small primary" onClick={() => onOpenAttempt(inProgress)} data-testid="resume">
              Tiếp tục làm bài
            </button>
            <button className="btn small" onClick={() => onDiscard(inProgress)}>
              Bỏ bài này
            </button>
          </div>
        </div>
      )}

      {(!cs.configured || (cs.signedIn && cs.role === 'admin')) && <UploadZone onFile={onFile} compact={banks.length > 0} label={banks.length ? 'Thêm ngân hàng mới từ file Excel' : undefined} />}

      {banks.length === 0 ? (
        <Empty title="Chưa có ngân hàng câu hỏi nào" icon="database">
          Sau khi nhập, câu hỏi được lưu ngay trong trình duyệt này nên tải lại trang vẫn còn nguyên.
        </Empty>
      ) : (
        <>
          <div className="stat-grid" data-testid="dash-stats">
            <div className="stat">
              <span className="stat-num" data-testid="dash-total">{active?.questionCount ?? 0}</span>
              <span className="stat-label">câu hỏi trong ngân hàng đang dùng</span>
            </div>
            <div className="stat">
              <span className="stat-num">{banks.length}</span>
              <span className="stat-label">ngân hàng đã lưu ({total} câu)</span>
            </div>
            <div className="stat">
              <span className="stat-num" data-testid="dash-done">{done}<small> / {active?.questionCount ?? 0}</small></span>
              <span className="stat-label">câu đã làm</span>
              <div className="progress" aria-hidden="true"><span style={{ width: `${active?.questionCount ? (done / active.questionCount) * 100 : 0}%` }} /></div>
            </div>
            <div className="stat">
              <span className="stat-num" data-testid="dash-acc">{acc === null ? '—' : `${acc}%`}</span>
              <span className="stat-label">tỷ lệ trả lời đúng</span>
            </div>
            <div className={`stat ${toReview ? 'warn' : ''}`}>
              <span className="stat-num" data-testid="dash-review">{toReview}</span>
              <span className="stat-label">câu đang cần ôn tập</span>
            </div>
            <div className={`stat ${active?.needsReview ? 'warn' : ''}`}>
              <span className="stat-num">{active?.needsReview ?? 0}</span>
              <span className="stat-label">câu cần kiểm tra dữ liệu</span>
            </div>
          </div>

          {active && (
            <section className="panel" data-testid="personal-links">
              <h3>Ôn tập cá nhân</h3>
              <div className="quick-grid">
                <button className="quick" onClick={() => onGo('yeu-thich')} data-testid="ql-fav">
                  <Icon name="heart" size={18} />
                  <strong>{favCount}</strong>
                  <span>câu yêu thích</span>
                </button>
                <button className="quick" onClick={() => onGo('da-sai')} data-testid="ql-wrong">
                  <Icon name="xCircle" size={18} />
                  <strong>{toReview}</strong>
                  <span>câu đã làm sai / cần ôn</span>
                </button>
                <button className="quick" onClick={onPracticeUnseen} disabled={unseenCount === 0} data-testid="ql-unseen">
                  <Icon name="play" size={18} />
                  <strong>{unseenCount}</strong>
                  <span>câu chưa từng làm</span>
                </button>
                <button className="quick" onClick={() => onGo('thong-ke')}>
                  <Icon name="bars" size={18} />
                  <strong>{recent.length ? `${recent.length}+` : 0}</strong>
                  <span>bài đã thi · xem thống kê</span>
                </button>
              </div>
            </section>
          )}

          {active && (
            <div className="two-col">
              <section className="panel">
                <h3>Dạng câu hỏi</h3>
                <TypeBars byType={active.byType} total={active.questionCount} />
              </section>
              <section className="panel">
                <h3>Nhóm nội dung</h3>
                <Bars total={active.questionCount} items={active.topics.map((t) => ({ label: t.name, value: t.count }))} />
              </section>
            </div>
          )}

          <section className="panel">
            <h3>Bài thi gần đây</h3>
            {recent.length === 0 ? (
              <p className="muted small">Chưa có bài nào. Hãy bấm "Luyện tập nhanh" hoặc "Tạo đề thi mới".</p>
            ) : (
              <ul className="bank-list" data-testid="recent-list">
                {recent.map((a) => (
                  <li key={a.id}>
                    <div>
                      <strong>
                        {a.mode === 'exam' ? 'Thi thử' : 'Luyện tập'} · {a.slots.length} câu
                      </strong>
                      <span className="muted small">
                        {new Date(a.startedAt).toLocaleString('vi-VN')}
                        {a.summary && ` · ${a.summary.correct}/${a.summary.graded} đúng · ${a.summary.score10.toFixed(1)}/10 · ${fmtDuration(a.summary.durationSec)}`}
                      </span>
                    </div>
                    <button className="btn small" onClick={() => onOpenAttempt(a)}>
                      Xem kết quả
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>Các ngân hàng đã lưu</h3>
              <button className="btn small" onClick={onOpenBank}>
                Mở trang Ngân hàng
              </button>
            </div>
            <ul className="bank-list" data-testid="bank-list">
              {banks.map((b) => (
                <li key={b.id} className={b.id === active?.id ? 'current' : ''}>
                  <div>
                    <strong>{b.name}</strong>
                    <span className="muted small">
                      {b.questionCount} câu · {b.topics.length} nhóm · {b.fileName} · {new Date(b.updatedAt).toLocaleDateString('vi-VN')}
                    </span>
                  </div>
                  {b.id === active?.id ? (
                    <Badge tone="accent" icon="check">Đang dùng</Badge>
                  ) : (
                    <button className="btn small" onClick={() => onSelect(b.id)}>
                      Dùng ngân hàng này
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
