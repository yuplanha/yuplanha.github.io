import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnswerInput } from './AnswerInput';
import { Badge, ConfirmDialog } from './common';
import { Explain } from './Explain';
import { Icon } from './icons';
import { getProgressMap, putProgress, saveAttempt } from '../core/db';
import { Attempt, fmtDuration, progressAfterSubmit, summarize, verdictOf } from '../core/exam';
import { AnswerValue, isBlank } from '../core/grade';
import { Question, TYPE_LABELS } from '../core/types';

export function Runner({
  attempt,
  questions,
  reveal,
  favorites,
  onFavorite,
  onExit,
  onSubmitted,
}: {
  attempt: Attempt;
  questions: Question[];
  /** lấy đáp án từ máy chủ cho các câu công khai (chỉ khi chấm bài); trả về các câu đã có đáp án */
  reveal?: (ids: string[]) => Promise<Map<string, Question>>;
  favorites: Set<string>;
  onFavorite: (q: Question) => void;
  onExit: () => void;
  onSubmitted: (a: Attempt) => void;
}) {
  const [a, setA] = useState<Attempt>(attempt);
  const [idx, setIdx] = useState(() => Math.max(0, attempt.answers.findIndex((x) => x === null)));
  const [now, setNow] = useState(Date.now());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revealErr, setRevealErr] = useState('');
  const latest = useRef(a);
  const submitting = useRef(false);
  latest.current = a;

  const qmap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const practiceFeedback = a.mode === 'practice' && a.config.instantFeedback;

  // lưu tự động (chịu được tải lại trang)
  useEffect(() => {
    const t = setTimeout(() => void saveAttempt(a), 350);
    return () => clearTimeout(t);
  }, [a]);
  useEffect(
    () => () => {
      if (!submitting.current) void saveAttempt(latest.current);
    },
    [],
  );

  useEffect(() => {
    if (a.timeLimitSec === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [a.timeLimitSec]);

  const remaining = a.timeLimitSec === null ? null : Math.max(0, Math.ceil(a.timeLimitSec - (now - a.startedAt) / 1000));

  const finish = useCallback(
    async (auto: boolean) => {
      if (submitting.current) return;
      submitting.current = true;
      setBusy(true);
      let map = qmap;
      if (reveal) {
        try {
          const got = await reveal(latest.current.slots.map((x) => x.qid));
          map = new Map([...qmap, ...got]);
        } catch (e) {
          submitting.current = false;
          setBusy(false);
          setRevealErr('Không lấy được đáp án để chấm bài (kiểm tra kết nối mạng): ' + String((e as Error)?.message ?? e));
          return;
        }
      }
      const cur = latest.current;
      const done: Attempt = { ...cur, status: 'submitted', finishedAt: Date.now(), autoSubmitted: auto };
      done.summary = summarize(done, map);
      await saveAttempt(done);
      const prog = await getProgressMap(done.bankId);
      await putProgress(progressAfterSubmit(done, map, prog));
      onSubmitted(done);
    },
    [qmap, onSubmitted, reveal],
  );

  useEffect(() => {
    if (remaining === 0) void finish(true);
  }, [remaining, finish]);

  const total = a.slots.length;
  const answeredIdx = a.slots.map((s, i) => {
    const q = qmap.get(s.qid);
    return q ? !isBlank(q, a.answers[i]) : false;
  });
  const answered = answeredIdx.filter(Boolean).length;
  const slot = a.slots[idx];
  const q = slot ? qmap.get(slot.qid) : undefined;
  const checked = a.checked.includes(idx);
  const flagged = a.flags.includes(idx);

  const setAnswer = (v: AnswerValue) => setA((p) => ({ ...p, answers: p.answers.map((x, i) => (i === idx ? v : x)) }));
  const toggleFlag = () => setA((p) => ({ ...p, flags: p.flags.includes(idx) ? p.flags.filter((x) => x !== idx) : [...p.flags, idx] }));
  const check = async () => {
    if (reveal && q) {
      try {
        await reveal([q.id]);
        setRevealErr('');
      } catch (e) {
        return setRevealErr('Không lấy được đáp án (kiểm tra kết nối mạng): ' + String((e as Error)?.message ?? e));
      }
    }
    setA((p) => (p.checked.includes(idx) ? p : { ...p, checked: [...p.checked, idx] }));
  };
  const go = (i: number) => setIdx(Math.max(0, Math.min(total - 1, i)));

  if (!q) {
    return (
      <div className="page">
        <div className="callout bad">
          <Icon name="alert" />
          <div>
            <p>
              <strong>Không tìm thấy câu hỏi của bài làm này.</strong> Ngân hàng câu hỏi có thể đã được thay thế.
            </p>
            <button className="btn" onClick={onExit}>
              Quay lại
            </button>
          </div>
        </div>
      </div>
    );
  }

  const verdict = verdictOf(q, a, idx);
  const low = remaining !== null && remaining <= 60;
  const warn = remaining !== null && remaining <= 300;
  const navClass = (i: number) => {
    const s = a.slots[i];
    const qq = qmap.get(s.qid);
    let c = 'nav-num';
    if (i === idx) c += ' cur';
    if (answeredIdx[i]) c += ' done';
    if (practiceFeedback && qq && a.checked.includes(i)) c += verdictOf(qq, a, i) === 'correct' ? ' ok' : verdictOf(qq, a, i) === 'wrong' ? ' bad' : '';
    if (a.flags.includes(i)) c += ' flag';
    return c;
  };

  return (
    <div className="runner" data-testid="runner" data-mode={a.mode}>
      <header className="statusbar">
        <div className="status-left">
          <button
            className="btn small"
            onClick={async () => {
              await saveAttempt(latest.current);
              onExit();
            }}
            data-testid="runner-exit" title="Thoát tạm thời, bài làm được lưu để tiếp tục sau">
            <Icon name="home" size={15} /> Tạm thoát
          </button>
          <Badge tone="accent">{a.mode === 'exam' ? 'Thi thử' : 'Luyện tập'}</Badge>
        </div>
        <div className="status-mid" aria-live="polite">
          <span data-testid="count-done">
            Đã làm <strong>{answered}</strong>
          </span>
          <span data-testid="count-todo">
            Chưa làm <strong>{total - answered}</strong>
          </span>
          <div className="progress" role="progressbar" aria-valuenow={answered} aria-valuemin={0} aria-valuemax={total} aria-label="Tiến độ hoàn thành">
            <span style={{ width: `${(answered / total) * 100}%` }} />
          </div>
        </div>
        <div className="status-right">
          {remaining !== null && (
            <span className={`timer ${low ? 'low' : warn ? 'warn' : ''}`} data-testid="timer" role="timer" aria-label="Thời gian còn lại">
              <Icon name="clock" size={16} /> {fmtDuration(remaining)}
            </span>
          )}
          <button className="btn primary small" onClick={() => setConfirm(true)} data-testid="submit-open">
            {a.mode === 'exam' ? 'Nộp bài' : 'Kết thúc'}
          </button>
        </div>
      </header>

      <div className="runner-grid">
        <section className="qcard" aria-live="polite">
          <div className="qcard-head">
            <span className="qcard-num">
              Câu {idx + 1}
              <span className="muted"> / {total}</span>
            </span>
            <span className="qcard-badges">
              <Badge>{TYPE_LABELS[q.type]}</Badge>
              {!q.gradable && <Badge tone="warn">Tự đối chiếu</Badge>}
            </span>
            <span className="qcard-tools">
              <button className={`btn small ${flagged ? 'on-flag' : ''}`} onClick={toggleFlag} aria-pressed={flagged} data-testid="flag">
                <span aria-hidden="true">⚑</span> {flagged ? 'Bỏ đánh dấu' : 'Đánh dấu xem lại'}
              </button>
              {a.mode === 'practice' && (
                <button className={`icon-btn ${favorites.has(q.id) ? 'fav' : ''}`} onClick={() => onFavorite(q)} aria-pressed={favorites.has(q.id)} aria-label="Yêu thích" data-testid="fav">
                  <Icon name="heart" size={17} />
                </button>
              )}
            </span>
          </div>

          <p className="qtext pre" data-testid="qtext">
            {q.text}
          </p>
          {revealErr && <div className="callout bad" role="alert">{revealErr}</div>}
          <AnswerInput key={a.id + ':' + idx} q={q} slot={slot} value={a.answers[idx]} onChange={setAnswer} state={practiceFeedback && checked ? 'review' : 'edit'} />

          {practiceFeedback && !checked && (
            <div className="check-row">
              <button className="btn primary" onClick={check} disabled={!answeredIdx[idx]} data-testid="check-answer">
                Kiểm tra đáp án
              </button>
              {!answeredIdx[idx] && <span className="muted small">Hãy trả lời trước khi kiểm tra.</span>}
            </div>
          )}
          {practiceFeedback && checked && <Explain q={q} verdict={verdict} />}

          <div className="qnav">
            <button className="btn" onClick={() => go(idx - 1)} disabled={idx === 0} data-testid="prev">
              ← Câu trước
            </button>
            <button className="btn" onClick={() => go(idx + 1)} disabled={idx === total - 1} data-testid="next">
              Câu tiếp theo →
            </button>
          </div>
        </section>

        <aside className="rnav panel">
          <h3>Danh sách câu</h3>
          <div className="nav-grid" data-testid="nav-grid">
            {a.slots.map((_, i) => (
              <button key={i} className={navClass(i)} onClick={() => go(i)} aria-label={`Câu ${i + 1}${answeredIdx[i] ? ', đã làm' : ', chưa làm'}${a.flags.includes(i) ? ', đánh dấu xem lại' : ''}`} aria-current={i === idx ? 'step' : undefined} data-i={i}>
                {i + 1}
              </button>
            ))}
          </div>
          <ul className="legend">
            <li>
              <i className="nav-num" /> Chưa làm
            </li>
            <li>
              <i className="nav-num done" /> Đã làm
            </li>
            <li>
              <i className="nav-num cur" /> Đang xem
            </li>
            <li>
              <i className="nav-num flag" /> Xem lại
            </li>
          </ul>
        </aside>
      </div>

      {confirm && (
        <ConfirmDialog
          title={a.mode === 'exam' ? 'Nộp bài?' : 'Kết thúc bài luyện tập?'}
          confirmLabel={a.mode === 'exam' ? 'Nộp bài' : 'Kết thúc và xem kết quả'}
          busy={busy}
          onClose={() => setConfirm(false)}
          onConfirm={() => void finish(false)}
        >
          <p data-testid="confirm-text">
            Bạn đã làm <strong>{answered}</strong>/{total} câu.
            {total - answered > 0 ? (
              <>
                {' '}
                Còn <strong>{total - answered}</strong> câu chưa làm, các câu này sẽ được tính là bỏ trống.
              </>
            ) : (
              ' Bạn đã trả lời tất cả các câu.'
            )}
          </p>
          {a.flags.length > 0 && (
            <p>
              Có <strong>{a.flags.length}</strong> câu bạn đã đánh dấu xem lại.
            </p>
          )}
          <p className="muted small">Sau khi nộp sẽ không thể sửa đáp án.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
