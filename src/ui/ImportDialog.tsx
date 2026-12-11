import { useEffect, useMemo, useState } from 'react';
import { ConfirmDialog, Dialog, TypeBars, Badge } from './common';
import { Icon } from './icons';
import { analyzeWorkbook, detectLayout, manualLayout, mapHeaders, parseSheet } from '../core/importer';
import { ImportError, readXlsx } from '../core/xlsx';
import { appendQuestions, createBank, getProgressMap, getQuestions, listAttempts, replaceBank } from '../core/db';
import { classifyIncoming } from '../core/dedupe';
import { appendSummary, planAppend, planReplace, ReplacePlan, TopicChoice, topicFromFileName } from '../core/bankops';
import { uuid } from '../core/uuid';
import { AppendPanel } from './AppendPanel';
import { usePerms, SIGNIN_MSG } from './role';
import {
  BankMeta,
  ColumnMap,
  ColumnRole,
  ImportResult,
  Question,
  dispNo,
  QuestionType,
  ROLE_LABELS,
  TYPE_LABELS,
  TYPE_ORDER,
  WorkbookData,
} from '../core/types';

const colLetter = (i: number) => {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

const ROLES: ColumnRole[] = ['stt', 'question', 'options', 'answer', 'explanation', 'citation', 'topic'];
const REQUIRED: ColumnRole[] = ['question', 'answer'];

interface Props {
  file: File;
  banks: BankMeta[];
  /** mở sẵn ở chế độ bổ sung/thay thế cho một ngân hàng */
  initial?: { mode: 'append' | 'replace'; bankId: string };
  onClose: () => void;
  onDone: (meta: BankMeta, mode: 'created' | 'replaced' | 'appended', info: { total: number; added: number; message: string }) => void;
}

type Stage =
  | { kind: 'reading' }
  | { kind: 'error'; message: string; hint: string }
  | { kind: 'ready' };

export function ImportDialog({ file, banks, initial, onClose, onDone }: Props) {
  const { canCreate: isAdmin } = usePerms();
  const [stage, setStage] = useState<Stage>({ kind: 'reading' });
  const [wb, setWb] = useState<WorkbookData | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState(1);
  const [cols, setCols] = useState<Partial<ColumnMap>>({});
  const [showMap, setShowMap] = useState(false);
  const [mapError, setMapError] = useState('');
  const [mode, setMode] = useState<'new' | 'append' | 'replace'>(initial?.mode ?? 'new');
  const [targetId, setTargetId] = useState(initial?.bankId ?? banks[0]?.id ?? '');
  const [existing, setExisting] = useState<Question[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [topic, setTopic] = useState<TopicChoice>({ mode: 'auto', value: '' });
  const [replacePlan, setReplacePlan] = useState<ReplacePlan | null>(null);
  const [name, setName] = useState(file.name.replace(/\.[^.]+$/, ''));
  const [sevFilter, setSevFilter] = useState<'problems' | 'all'>('problems');
  const [issueLimit, setIssueLimit] = useState(30);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (/\.csv$/i.test(file.name)) {
          throw new ImportError('csv', 'File .csv chưa được hỗ trợ (dễ làm mất ký tự tiếng Việt và xuống dòng).', 'Mở file bằng Excel và lưu lại thành .xlsx.');
        }
        const buf = await file.arrayBuffer();
        const book = await readXlsx(buf);
        if (cancelled) return;
        setWb(book);
        const { result: r, detection } = analyzeWorkbook(book);
        setSheetName(detection.fallbackSheet);
        const sheet = book.sheets.find((s) => s.name === detection.fallbackSheet)!;
        if (r) {
          setResult(r);
          setHeaderRow(r.layout.headerRow);
          setCols(r.layout.columns);
          setSheetName(r.layout.sheetName);
        } else {
          setHeaderRow(1);
          setCols(mapHeaders(sheet.rows[0] ?? []));
          setShowMap(true);
        }
        setStage({ kind: 'ready' });
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ImportError) setStage({ kind: 'error', message: e.message, hint: e.hint });
        else setStage({ kind: 'error', message: 'Đã xảy ra lỗi không mong muốn khi đọc file.', hint: String((e as Error)?.message ?? e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file]);

  const sheet = useMemo(() => wb?.sheets.find((s) => s.name === sheetName), [wb, sheetName]);

  // chế độ bổ sung: nạp câu hỏi hiện có của ngân hàng đích để so khớp trùng
  useEffect(() => {
    if (mode !== 'append' || !targetId) return;
    let off = false;
    setExisting(null);
    getQuestions(targetId).then((q) => !off && setExisting(q));
    return () => {
      off = true;
    };
  }, [mode, targetId]);

  const candidates = useMemo(
    () => (mode === 'append' && existing && result ? classifyIncoming(existing.map((q) => ({ id: q.id, label: `câu ${dispNo(q)}`, q })), result.questions) : []),
    [mode, existing, result],
  );
  useEffect(() => {
    setSelected(new Set(candidates.filter((c) => c.include).map((c) => c.index)));
  }, [candidates]);

  const targetBank = banks.find((b) => b.id === targetId);
  const importId = useMemo(() => uuid(), []);
  const appendOpts = { fileName: file.name, importId, topic };
  const summary = useMemo(
    () => (targetBank && existing && candidates.length ? appendSummary(targetBank, existing, candidates, selected, appendOpts) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [targetBank, existing, candidates, selected, topic],
  );

  const onSheetChange = (n: string) => {
    setSheetName(n);
    const s = wb!.sheets.find((x) => x.name === n)!;
    const det = detectLayout({ sheets: [s] });
    setHeaderRow(det.layout?.headerRow ?? 1);
    setCols(det.layout ? det.layout.columns : mapHeaders(s.rows[0] ?? []));
    setMapError('');
  };

  const onHeaderRowChange = (n: number) => {
    setHeaderRow(n);
    if (sheet) setCols(mapHeaders(sheet.rows[n - 1] ?? []));
  };

  const applyMapping = () => {
    setMapError('');
    if (!sheet) return;
    if (cols.question === undefined || cols.answer === undefined) {
      setMapError('Cần chọn tối thiểu cột "Câu hỏi" và cột "Đáp án đúng".');
      return;
    }
    try {
      const layout = manualLayout(sheet, headerRow, cols as ColumnMap);
      setResult(parseSheet(sheet, layout));
      setShowMap(false);
    } catch (e) {
      setMapError(e instanceof ImportError ? `${e.message} ${e.hint}` : String((e as Error).message));
    }
  };

  const headers = sheet?.rows[headerRow - 1] ?? [];

  const doSave = async () => {
    if (!result) return;
    if (!isAdmin) {
      setSaveError(SIGNIN_MSG);
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      if (mode === 'replace') {
        const { meta, report } = await replaceBank(targetId, file.name, result);
        onDone(meta, 'replaced', {
          total: result.stats.total,
          added: result.stats.total,
          message: `Đã thay thế "${meta.name}" bằng ${result.stats.total} câu. Giữ tiến độ của ${report.progressKept} câu; bản cũ lưu ở mục Lịch sử nhập và phiên bản.`,
        });
      } else if (mode === 'append') {
        if (!targetBank || !existing) throw new Error('Chưa nạp xong ngân hàng đích.');
        const plan = planAppend(targetBank, existing, candidates, selected, appendOpts);
        const meta = await appendQuestions(plan);
        onDone(meta, 'appended', {
          total: result.stats.total,
          added: plan.questions.length,
          message: `Đã thêm ${plan.questions.length} câu mới vào "${meta.name}" (nay có ${meta.questionCount} câu). Bỏ qua ${plan.record.exact} câu trùng hoàn toàn.`,
        });
      } else {
        const meta = await createBank(name.trim() || file.name, file.name, result);
        onDone(meta, 'created', { total: result.stats.total, added: result.stats.total, message: `Đã nhập ${result.stats.total} câu hỏi vào ngân hàng "${meta.name}".` });
      }
    } catch (e) {
      setSaveError('Không lưu được. Dữ liệu cũ vẫn nguyên vẹn (đã hoàn tác). Chi tiết: ' + String((e as Error)?.message ?? e));
      setSaving(false);
      setConfirmReplace(false);
    }
  };

  const onSubmit = async () => {
    if (mode === 'replace' && result) {
      const [oq, op, oa] = await Promise.all([getQuestions(targetId), getProgressMap(targetId), listAttempts(targetId)]);
      setReplacePlan(planReplace(targetBank!, oq, Object.values(op), oa, result, { fileName: file.name, importId }));
      setConfirmReplace(true);
    } else {
      doSave();
    }
  };

  if (stage.kind === 'reading') {
    return (
      <Dialog title="Đang đọc file…" onClose={onClose}>
        <p className="muted">Đang đọc "{file.name}". File được đọc ngay trên trình duyệt; sau khi xác nhận, Admin đang đăng nhập sẽ được lưu lên Supabase (dùng chung cho mọi thiết bị).</p>
        <div className="spinner" role="progressbar" aria-label="Đang đọc file" />
      </Dialog>
    );
  }
  if (stage.kind === 'error') {
    return (
      <Dialog title="Không đọc được file" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Đã hiểu</button>}>
        <div className="callout bad" data-testid="import-error">
          <Icon name="alert" />
          <div>
            <p>
              <strong>{stage.message}</strong>
            </p>
            {stage.hint && <p>{stage.hint}</p>}
          </div>
        </div>
        <p className="muted small">Tên file: {file.name}</p>
      </Dialog>
    );
  }

  const issuesShown =
    result?.issues.filter((i) => (sevFilter === 'all' ? true : i.severity !== 'info')) ?? [];
  const typesPresent = result ? TYPE_ORDER.filter((t) => result.stats.byType[t] > 0) : [];
  const mainTopics = result?.stats.topics.filter((t) => t.count >= 5) ?? [];
  const smallTopics = result?.stats.topics.filter((t) => t.count < 5) ?? [];

  return (
    <>
      <Dialog
        title="Xem trước dữ liệu trước khi nhập"
        wide
        onClose={onClose}
        footer={
          <>
            <button className="btn" onClick={onClose}>
              Hủy
            </button>
            <button
              className="btn primary"
              onClick={onSubmit}
              disabled={!result || saving || showMap || (mode !== 'new' && !targetId) || (mode === 'append' && (!summary || summary.willAdd === 0))}
              data-testid="import-confirm"
            >
              {mode === 'replace' ? 'Thay thế ngân hàng' : mode === 'append' ? `Bổ sung ${summary?.willAdd ?? 0} câu vào ngân hàng` : 'Nhập vào ngân hàng mới'}
            </button>
          </>
        }
      >
        <p className="muted small">
          File: <strong>{file.name}</strong>
          {sheet && (
            <>
              {' '}
              · Sheet: <strong>{sheet.name}</strong>
              {result && (
                <>
                  {' '}
                  · {result.layout.method === 'sheet-name' ? 'tự nhận diện theo tên sheet' : result.layout.method === 'header-scan' ? 'tự nhận diện theo tiêu đề cột' : 'ánh xạ thủ công'}
                </>
              )}
            </>
          )}
        </p>

        {(showMap || !result) && wb && (
          <section className="panel" data-testid="mapping-editor">
            <h3>{result ? 'Chỉnh cách đọc cột' : 'Chưa nhận diện được cấu trúc file'}</h3>
            {!result && (
              <p className="muted small">
                Không tìm thấy dòng tiêu đề có cả "Câu hỏi" và "Đáp án đúng". Hãy chọn sheet, dòng tiêu đề và cột tương ứng bên dưới. Dữ liệu của bạn chưa bị thay đổi.
              </p>
            )}
            <div className="form-grid">
              <label>
                Sheet
                <select id="map-sheet" value={sheetName} onChange={(e) => onSheetChange(e.target.value)}>
                  {wb.sheets.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Dòng tiêu đề
                <input id="map-header-row" type="number" min={1} max={50} value={headerRow} onChange={(e) => onHeaderRowChange(Math.max(1, Number(e.target.value) || 1))} />
              </label>
              {ROLES.map((r) => (
                <label key={r}>
                  {ROLE_LABELS[r]}
                  {REQUIRED.includes(r) ? ' *' : ''}
                  <select
                    id={`map-${r}`}
                    value={cols[r] ?? ''}
                    onChange={(e) => setCols({ ...cols, [r]: e.target.value === '' ? undefined : Number(e.target.value) })}
                  >
                    <option value="">(không có)</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {colLetter(i)} – {h || '(trống)'}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {mapError && <p className="callout bad small">{mapError}</p>}
            <div className="row-end">
              {result && (
                <button className="btn" onClick={() => setShowMap(false)}>
                  Đóng
                </button>
              )}
              <button className="btn primary" onClick={applyMapping} data-testid="apply-mapping">
                Áp dụng và phân tích lại
              </button>
            </div>
          </section>
        )}

        {result && (
          <>
            <div className="stat-grid" data-testid="preview-stats">
              <div className="stat">
                <span className="stat-num" data-testid="stat-total">{result.stats.total}</span>
                <span className="stat-label">câu hỏi nhận diện được</span>
              </div>
              <div className="stat">
                <span className="stat-num">{result.stats.gradable}</span>
                <span className="stat-label">chấm điểm tự động được</span>
              </div>
              <div className={`stat ${result.stats.needsReview ? 'warn' : ''}`}>
                <span className="stat-num" data-testid="stat-review">{result.stats.needsReview}</span>
                <span className="stat-label">câu cần kiểm tra</span>
              </div>
              <div className="stat">
                <span className="stat-num">{result.stats.errors}<small> / {result.stats.warnings}</small></span>
                <span className="stat-label">lỗi / cảnh báo</span>
              </div>
            </div>
            {result.emptyRowsSkipped > 0 && (
              <p className="muted small">Có {result.emptyRowsSkipped} dòng hoàn toàn trống, không tính là câu hỏi.</p>
            )}

            <div className="two-col">
              <section className="panel">
                <h3>Dạng câu hỏi phát hiện</h3>
                <TypeBars byType={result.stats.byType} total={result.stats.total} />
              </section>
              <section className="panel">
                <h3>Cột đã đọc</h3>
                <table className="mini">
                  <tbody>
                    {ROLES.filter((r) => result.layout.columns[r] !== undefined).map((r) => (
                      <tr key={r}>
                        <th>{ROLE_LABELS[r]}</th>
                        <td>
                          Cột {colLetter(result.layout.columns[r]!)} – {result.layout.headers[result.layout.columns[r]!]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button className="btn small" onClick={() => setShowMap(true)}>
                  Chỉnh cách đọc cột
                </button>
              </section>
            </div>

            <section className="panel">
              <h3>
                Nhóm nội dung ({mainTopics.length} nhóm chính{smallTopics.length ? `, ${smallTopics.length} nhóm nhỏ` : ''})
              </h3>
              <div className="chips" data-testid="preview-topics">
                {result.stats.topics.map((t) => (
                  <Badge key={t.name} tone={t.count >= 5 ? 'accent' : 'neutral'}>
                    {t.name} · {t.count}
                  </Badge>
                ))}
              </div>
              <p className="muted small">Nhóm được suy ra từ tên tài liệu ở cột trích dẫn. Bạn có thể đổi tên hoặc gộp nhóm sau trong trang Ngân hàng câu hỏi.</p>
            </section>

            {result.fileIssues.length > 0 && (
              <ul className="notes">
                {result.fileIssues.map((i, k) => (
                  <li key={k}>
                    <Badge tone={i.severity === 'warning' ? 'warn' : 'info'}>{i.severity === 'warning' ? 'Cảnh báo' : 'Ghi chú'}</Badge> {i.message}
                  </li>
                ))}
              </ul>
            )}

            <section className="panel">
              <div className="panel-head">
                <h3>Dữ liệu bất thường ({result.stats.errors + result.stats.warnings} cần chú ý, {result.stats.infos} ghi chú)</h3>
                <div className="seg" role="group" aria-label="Lọc mức độ">
                  <button className={sevFilter === 'problems' ? 'on' : ''} onClick={() => setSevFilter('problems')}>
                    Lỗi và cảnh báo
                  </button>
                  <button className={sevFilter === 'all' ? 'on' : ''} onClick={() => setSevFilter('all')}>
                    Tất cả
                  </button>
                </div>
              </div>
              {issuesShown.length === 0 ? (
                <p className="callout good small">
                  <Icon name="check" /> Không phát hiện lỗi hay cảnh báo nào.
                </p>
              ) : (
                <>
                  <ul className="issue-list" data-testid="issue-list">
                    {issuesShown.slice(0, issueLimit).map((i, k) => (
                      <li key={k}>
                        <Badge tone={i.severity === 'error' ? 'bad' : i.severity === 'warning' ? 'warn' : 'info'}>
                          {i.severity === 'error' ? 'Lỗi' : i.severity === 'warning' ? 'Cảnh báo' : 'Ghi chú'}
                        </Badge>
                        <span className="issue-where">
                          Câu {i.stt ?? '?'} · dòng {i.row}
                        </span>
                        <span>{i.message}</span>
                      </li>
                    ))}
                  </ul>
                  {issuesShown.length > issueLimit && (
                    <button className="btn small" onClick={() => setIssueLimit(issueLimit + 50)}>
                      Hiện thêm ({issuesShown.length - issueLimit} mục)
                    </button>
                  )}
                </>
              )}
              {result.stats.needsReview > 0 && (
                <p className="muted small">Các câu cần kiểm tra vẫn được nhập và được đánh dấu; hệ thống không tự chấm những câu này.</p>
              )}
            </section>

            <section className="panel">
              <h3>Ví dụ mỗi dạng (câu đầu tiên của dạng đó)</h3>
              <ul className="samples">
                {typesPresent.map((t: QuestionType) => {
                  const q = result.questions.find((x) => x.type === t)!;
                  return (
                    <li key={t}>
                      <span className="sample-type">{TYPE_LABELS[t]}</span>
                      <span className="sample-stt">Câu {q.stt}</span>
                      <span className="sample-text">{q.text.replace(/\s+/g, ' ').slice(0, 140)}{q.text.length > 140 ? '…' : ''}</span>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="panel">
              <h3>Nhập vào đâu?</h3>
              {!isAdmin && <p className="callout warn small"><Icon name="lock" /> {SIGNIN_MSG}</p>}
              <div className="radio-group">
                <label className="radio">
                  <input type="radio" name="mode" checked={mode === 'new'} onChange={() => setMode('new')} />
                  <span>Tạo ngân hàng câu hỏi mới</span>
                </label>
                {mode === 'new' && (
                  <label className="indent">
                    Tên ngân hàng
                    <input id="bank-name" type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
                  </label>
                )}
                {banks.length > 0 && (
                  <>
                    <label className="radio">
                      <input type="radio" name="mode" checked={mode === 'append'} onChange={() => setMode('append')} data-testid="mode-append" />
                      <span>Bổ sung vào một ngân hàng đã có (giữ nguyên câu cũ, bỏ qua câu trùng)</span>
                    </label>
                    <label className="radio">
                      <input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} data-testid="mode-replace" />
                      <span>Thay thế một ngân hàng đã có bằng file này (bản cũ được lưu để khôi phục)</span>
                    </label>
                    {mode !== 'new' && (
                      <label className="indent">
                        {mode === 'append' ? 'Ngân hàng được bổ sung' : 'Ngân hàng bị thay thế'}
                        <select id="replace-target" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                          {banks.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name} ({b.questionCount} câu)
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                )}
              </div>
              {saveError && <p className="callout bad small" data-testid="save-error">{saveError}</p>}
            </section>

            {mode === 'append' && targetBank && (
              existing === null ? (
                <div className="spinner" role="progressbar" aria-label="Đang so khớp câu trùng" />
              ) : summary ? (
                <AppendPanel
                  bankName={targetBank.name}
                  candidates={candidates}
                  selected={selected}
                  setSelected={setSelected}
                  summary={summary}
                  topic={topic}
                  setTopic={setTopic}
                  existingTopics={targetBank.topics.map((t) => t.name)}
                  fileTopic={topicFromFileName(file.name)}
                />
              ) : null
            )}
          </>
        )}
      </Dialog>

      {confirmReplace && targetBank && replacePlan && (
        <ConfirmDialog
          title="Thay thế ngân hàng câu hỏi?"
          confirmLabel="Thay thế (có thể khôi phục)"
          danger
          busy={saving}
          onConfirm={doSave}
          onClose={() => setConfirmReplace(false)}
        >
          <p>
            Ngân hàng <strong>{targetBank.name}</strong> ({targetBank.questionCount} câu) sẽ được thay bằng {result?.stats.total} câu từ file mới.
          </p>
          <ul className="notes">
            <li>{replacePlan.report.matched} câu cũ có mặt trong file mới: giữ nguyên tiến độ đúng/sai/yêu thích.</li>
            <li>{replacePlan.report.removed} câu cũ không còn trong file mới; {replacePlan.report.added} câu hoàn toàn mới.</li>
            <li>Bài làm đã nộp được giữ lại ({replacePlan.report.attemptsKept}); {replacePlan.report.attemptsDropped} bài đang làm dở có câu bị loại sẽ bị bỏ.</li>
          </ul>
          <p>
            <strong>Bản hiện tại được lưu thành một phiên bản</strong>, bạn có thể khôi phục lại trong "Lịch sử nhập và phiên bản" (giữ tối đa 5 phiên bản gần nhất).
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
