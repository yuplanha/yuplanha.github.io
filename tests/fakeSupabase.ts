// Supabase giả để kiểm thử (KHÔNG phải máy chủ thật): mô phỏng GoTrue + PostgREST ở mức đủ dùng và các quy tắc RLS của migration.
// Dùng cho test đơn vị (truyền hàm fetch) và e2e (Playwright route). Dữ liệu nằm trong bộ nhớ.

export interface FakeUser {
  id: string;
  email: string;
  password: string;
  role: 'admin' | 'user';
  confirmed: boolean;
}

type Row = Record<string, any>;
const UUID = () => crypto.randomUUID();
const DRIVE_RE = /^https:\/\/(drive|docs)\.google\.com\/[^\s]+$/;

export function createFakeSupabase(opts: { expiresIn?: number } = {}) {
  const users: FakeUser[] = [];
  let revealN = 0;
  const tokens = new Map<string, string>(); // access -> userId
  const refresh = new Map<string, string>(); // refresh -> userId
  const tables: Record<string, Row[]> = { question_banks: [], questions: [], bank_submissions: [], submitted_questions: [], drive_resources: [], import_history: [], bank_versions: [], drive_submissions: [] };
  const log: { method: string; path: string; status: number }[] = [];
  let n = 0;

  const addUser = (email: string, password: string, role: 'admin' | 'user' = 'user', confirmed = true) => {
    const u = { id: UUID(), email, password, role, confirmed };
    users.push(u);
    return u;
  };

  const session = (u: FakeUser) => {
    const access = `at-${u.id}-${++n}`;
    const rt = `rt-${u.id}-${n}`;
    tokens.set(access, u.id);
    refresh.set(rt, u.id);
    const exp = opts.expiresIn ?? 3600;
    return { access_token: access, refresh_token: rt, expires_in: exp, expires_at: Math.floor(Date.now() / 1000) + exp, token_type: 'bearer', user: { id: u.id, email: u.email } };
  };

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const err = (status: number, code: string, message: string) => json(status, { code, message });

  function filterRows(rows: Row[], q: URLSearchParams): Row[] {
    let out = rows;
    for (const [k, v] of q.entries()) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
      const m = /^eq\.(.*)$/.exec(v);
      if (m) out = out.filter((r) => String(r[k]) === m[1]);
    }
    const order = q.get('order');
    if (order) {
      const keys = order.split(',').map((s) => s.split('.'));
      out = [...out].sort((a, b) => {
        for (const [col, dir] of keys) {
          if (a[col] === b[col]) continue;
          const c = a[col] < b[col] ? -1 : 1;
          return dir === 'desc' ? -c : c;
        }
        return 0;
      });
    }
    return out;
  }

  async function handle(urlStr: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(urlStr);
    const method = (init.method ?? 'GET').toUpperCase();
    const h = new Headers(init.headers as Record<string, string>);
    const apikey = h.get('apikey') ?? '';
    const bearer = (h.get('authorization') ?? '').replace(/^Bearer /i, '');
    const uid = tokens.get(bearer);
    const user = users.find((u) => u.id === uid);
    const finish = (r: Response) => {
      log.push({ method, path: url.pathname + url.search, status: r.status });
      return r;
    };
    if (!apikey) return finish(err(401, 'PGRST301', 'No API key'));
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const p = url.pathname;

    // ---------------- GoTrue
    if (p === '/auth/v1/token') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const u = users.find((x) => x.email === body.email && x.password === body.password);
        if (!u) return finish(json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' }));
        if (!u.confirmed) return finish(json(400, { error: 'invalid_grant', error_description: 'Email not confirmed' }));
        return finish(json(200, session(u)));
      }
      if (grant === 'refresh_token') {
        const id = refresh.get(body.refresh_token);
        const u = users.find((x) => x.id === id);
        if (!u) return finish(json(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' }));
        refresh.delete(body.refresh_token);
        return finish(json(200, session(u)));
      }
    }
    if (p === '/auth/v1/signup') {
      if (users.some((u) => u.email === body.email)) return finish(json(422, { msg: 'User already registered' }));
      if (String(body.password).length < 6) return finish(json(422, { msg: 'Password should be at least 6 characters' }));
      const u = addUser(body.email, body.password, 'user', false);
      return finish(json(200, { id: u.id, email: u.email }));
    }
    if (p === '/auth/v1/logout') {
      tokens.delete(bearer);
      return finish(json(204, undefined));
    }

    // ---------------- PostgREST
    if (!p.startsWith('/rest/v1/')) return finish(err(404, '404', 'not found'));
    const isAdmin = user?.role === 'admin';
    const target = p.slice('/rest/v1/'.length);
    if (!user) {
      // khách (anon): chỉ đọc ngân hàng/tài liệu công khai, view không đáp án, và hàm lấy đáp án
      const okGuest = ['question_banks', 'public_questions', 'drive_resources', 'rpc/reveal_answers', 'rpc/submit_drive_resource', 'rpc/shared_bank_info', 'rpc/shared_questions', 'rpc/reveal_shared_answers'];
      if (!okGuest.includes(target) || (method !== 'GET' && !target.startsWith('rpc/'))) return finish(err(401, '42501', 'permission denied for table ' + target));
    }
    const prefer = h.get('prefer') ?? '';

    if (target === 'rpc/is_admin') return finish(json(200, isAdmin));
    const pubIds = () => new Set(tables.question_banks.filter((b) => b.is_published).map((b) => b.id));
    const strip = (r: Row): Row => {
      const body = JSON.parse(JSON.stringify(r.body));
      delete body.answerRaw; delete body.explanation; delete body.citation; delete body.parsed?.correct; body.issues = [];
      return { ...r, body };
    };
    if (target === 'rpc/submit_drive_resource') {
      const subs = (tables.drive_submissions ??= []);
      if (body.p_hp) return finish(json(200, '00000000-0000-0000-0000-000000000000'));
      if (!/^https:\/\/(drive|docs)\.google\.com\//.test(String(body.p_url))) return finish(err(400, 'P0001', 'Link phải là https://drive.google.com hoặc https://docs.google.com.'));
      if (!String(body.p_title ?? '').trim()) return finish(err(400, 'P0001', 'Tên tài liệu phải từ 1 đến 200 ký tự.'));
      if (subs.filter((r) => Date.now() - Date.parse(r.created_at) < 3600e3).length >= 30) return finish(err(400, 'P0001', 'Hệ thống đang nhận quá nhiều tài liệu'));
      if (subs.some((r) => r.drive_url === body.p_url)) return finish(err(400, 'P0001', 'Link này đã được gửi hoặc đã có trong thư viện.'));
      const id = 'sub-' + (subs.length + 1);
      subs.push({ id, title: body.p_title, description: body.p_description, topic: body.p_topic, resource_type: body.p_type, drive_url: body.p_url, submitter_name: body.p_name, submitter_email: body.p_email, status: 'pending', created_at: new Date().toISOString(), reviewed_at: null, rejection_reason: null });
      return finish(json(200, id));
    }
    if (target === 'rpc/review_drive_submission') {
      if (!isAdmin) return finish(err(403, 'P0001', 'Chỉ Admin được duyệt tài liệu.'));
      const r = (tables.drive_submissions ?? []).find((x) => x.id === body.p_id);
      if (!r) return finish(err(400, 'P0001', 'Không tìm thấy tài liệu.'));
      r.status = body.p_approve ? 'approved' : 'rejected';
      r.rejection_reason = body.p_reason;
      if (body.p_approve) tables.drive_resources.push({ id: 'dr-' + r.id, title: r.title, description: r.description, topic: r.topic, resource_type: 'file', drive_url: r.drive_url, is_published: true, display_order: 0, created_at: r.created_at, updated_at: r.created_at });
      return finish(json(200, null));
    }
    if (target === 'rpc/reveal_answers') {
      revealN++;
      const ids = new Set<string>((body?.ids ?? []).slice(0, 300));
      const ok = pubIds();
      return finish(json(200, tables.questions.filter((q) => ids.has(q.id) && ok.has(q.bank_id)).map((q) => ({ id: q.id, answer: { correct: q.body.parsed?.correct ?? null, answerRaw: q.body.answerRaw, explanation: q.body.explanation, citation: q.body.citation } }))));
    }

    // ---- ngân hàng cá nhân: chia sẻ bằng liên kết
    const shareBank = (tok: unknown) => (typeof tok === 'string' && tok.length >= 32 ? tables.question_banks.find((b) => b.share_token === tok) : undefined);
    if (target === 'rpc/shared_bank_info') {
      const b = shareBank(body.p_token);
      return finish(json(200, b ? [{ id: b.id, name: b.name, description: b.description ?? null, question_count: tables.questions.filter((q) => q.bank_id === b.id).length }] : []));
    }
    if (target === 'rpc/shared_questions') {
      const b = shareBank(body.p_token);
      const rows = b ? tables.questions.filter((q) => q.bank_id === b.id).sort((x, y) => x.sort_order - y.sort_order).map(strip) : [];
      const off = Math.max(0, body.p_offset ?? 0);
      return finish(json(200, rows.slice(off, off + Math.min(Math.max(body.p_limit ?? 500, 1), 1000))));
    }
    if (target === 'rpc/reveal_shared_answers') {
      revealN++;
      const b = shareBank(body.p_token);
      const ids = new Set<string>((body.ids ?? []).slice(0, 300));
      return finish(json(200, b ? tables.questions.filter((q) => ids.has(q.id) && q.bank_id === b.id).map((q) => ({ id: q.id, answer: { correct: q.body.parsed?.correct ?? null, answerRaw: q.body.answerRaw, explanation: q.body.explanation, citation: q.body.citation } })) : []));
    }
    if (target === 'rpc/set_bank_sharing') {
      const b = tables.question_banks.find((x) => x.id === body.p_bank);
      if (!b || b.owner_id !== user!.id) return finish(err(400, 'P0001', 'Bạn không phải chủ sở hữu ngân hàng này.'));
      if (!['private', 'public_submission', 'link'].includes(body.p_mode)) return finish(err(400, 'P0001', 'Chế độ chia sẻ không hợp lệ.'));
      b.share_token = body.p_mode === 'link' ? (b.share_token && !body.p_regenerate ? b.share_token : (UUID() + UUID()).replace(/-/g, '')) : null;
      b.sharing_mode = body.p_mode;
      return finish(json(200, b.share_token));
    }
    if (target === 'rpc/contribution_duplicates') {
      const official = new Set(tables.question_banks.filter((b) => !b.owner_id).map((b) => b.id));
      const hs = new Set<string>((body.p_hashes ?? []).slice(0, 500));
      const found = new Set(tables.questions.filter((q) => official.has(q.bank_id) && hs.has(q.content_hash)).map((q) => q.content_hash));
      return finish(json(200, [...found].map((h) => ({ content_hash: h }))));
    }
    if (target === 'rpc/submit_bank_contribution') {
      const qs: Row[] = body.p_questions;
      if (!Array.isArray(qs) || qs.length < 1 || qs.length > 500) return finish(err(400, 'P0001', 'Mỗi lần gửi từ 1 đến 500 câu.'));
      const mine = tables.bank_submissions.filter((x) => x.owner_id === user!.id);
      if (mine.filter((x) => Date.now() - Date.parse(x.created_at) < 3600e3).length >= 5) return finish(err(400, 'P0001', 'Bạn gửi quá nhiều trong một giờ, vui lòng thử lại sau.'));
      const id = UUID();
      tables.bank_submissions.push({ id, owner_id: user!.id, contributor_email: user!.email, bank_name: body.p_bank_name, note: body.p_note || null, status: 'pending', target_bank_id: null, rejection_reason: null, created_at: new Date().toISOString(), reviewed_at: null });
      const official = new Set(tables.question_banks.filter((b) => !b.owner_id).map((b) => b.id));
      let dup = 0;
      qs.forEach((e, i) => {
        const d = tables.questions.find((q) => official.has(q.bank_id) && q.content_hash && q.content_hash === e.content_hash);
        if (d) dup++;
        tables.submitted_questions.push({ id: UUID(), submission_id: id, position: i, topic: e.topic ?? null, question_type: e.question_type, body: e.body, content_hash: e.content_hash ?? null, duplicate_of: d?.id ?? null, status: 'pending', rejection_reason: null, published_question_id: null });
      });
      return finish(json(200, [{ submission_id: id, total: qs.length, duplicates: dup }]));
    }
    if (target === 'rpc/review_contribution') {
      if (!isAdmin) return finish(err(400, 'P0001', 'Chỉ Admin được duyệt đóng góp.'));
      const s = tables.bank_submissions.find((x) => x.id === body.p_submission);
      if (!s) return finish(err(400, 'P0001', 'Không tìm thấy yêu cầu đóng góp.'));
      const sqs = tables.submitted_questions.filter((x) => x.submission_id === s.id);
      let ok = 0, skipped = 0;
      const approve: string[] = body.p_approve ?? [];
      if (approve.length) {
        const tgt = tables.question_banks.find((b) => b.id === body.p_target && !b.owner_id);
        if (!tgt) return finish(err(400, 'P0001', 'Hãy chọn ngân hàng chung đích hợp lệ.'));
        let sort = Math.max(-1, ...tables.questions.filter((q) => q.bank_id === tgt.id).map((q) => q.sort_order));
        let disp = Math.max(0, ...tables.questions.filter((q) => q.bank_id === tgt.id).map((q) => q.display_no));
        for (const r of sqs.filter((x) => x.status === 'pending' && approve.includes(x.id)).sort((a, b) => a.position - b.position)) {
          if (!body.p_allow_duplicates && r.content_hash && tables.questions.some((q) => q.bank_id === tgt.id && q.content_hash === r.content_hash)) { r.status = 'rejected'; r.rejection_reason = 'Trùng với câu đã có trong ngân hàng chung.'; skipped++; continue; }
          const nid = UUID();
          tables.questions.push({ id: nid, bank_id: tgt.id, sort_order: ++sort, display_no: ++disp, source_stt: null, source_file: 'Đóng góp cộng đồng', import_id: null, topic: r.topic, question_type: r.question_type, body: JSON.parse(JSON.stringify(r.body)), content_hash: r.content_hash });
          r.status = 'approved'; r.published_question_id = nid; ok++;
        }
        if (ok) { tgt.version += 1; tgt.updated_at = new Date().toISOString(); }
      }
      for (const r of sqs.filter((x) => x.status === 'pending' && (body.p_reject ?? []).includes(x.id))) { r.status = 'rejected'; r.rejection_reason = body.p_reason || null; }
      const a = sqs.filter((x) => x.status === 'approved').length, rj = sqs.filter((x) => x.status === 'rejected').length;
      s.status = a === sqs.length ? 'approved' : a > 0 ? 'partially_approved' : rj === sqs.length ? 'rejected' : 'pending';
      s.reviewed_at = new Date().toISOString(); s.target_bank_id = body.p_target ?? s.target_bank_id;
      return finish(json(200, { approved: ok, duplicates_skipped: skipped, status: s.status }));
    }
    if (target === 'public_questions') {
      const ok = pubIds();
      const rows = filterRows(tables.questions.filter((q) => ok.has(q.bank_id)).map(strip), url.searchParams);
      const hdr: Record<string, string> = prefer.includes('count=exact') ? { 'content-range': `0-0/${rows.length}` } : {};
      const off = Number(url.searchParams.get('offset') ?? 0); const lim = url.searchParams.get('limit');
      return finish(json(200, rows.slice(off, lim ? off + Number(lim) : undefined).slice(0, 1000), hdr));
    }

    if (target === 'profiles') {
      if (method !== 'GET') return finish(err(403, '42501', 'new row violates row-level security policy for table "profiles"'));
      const rows = users.filter((u) => isAdmin || u.id === user.id).map((u) => ({ id: u.id, role: u.role }));
      return finish(json(200, filterRows(rows, url.searchParams)));
    }

    const tbl = tables[target];
    if (!tbl) return finish(err(404, '42P01', 'relation "public.' + target + '" does not exist'));
    const bankOf = (id: string) => tables.question_banks.find((b) => b.id === id);
    const ownsOrAdminOfficial = (b?: Row) => !!b && (b.owner_id ? b.owner_id === user?.id : isAdmin);
    const denied = () => finish(err(403, '42501', `new row violates row-level security policy for table "${target}"`));
    // ---- ghi: mô phỏng chính sách RLS của migration (Admin = ngân hàng chung; chủ sở hữu = ngân hàng của mình)
    if (method !== 'GET') {
      if (target === 'question_banks') {
        if (method === 'POST') {
          for (const it of Array.isArray(body) ? body : [body]) {
            if (it.owner_id ? it.owner_id !== user!.id || it.is_published : !isAdmin) return denied();
            if (it.owner_id) it.sharing_mode = 'private';
          }
        } else {
          for (const r of filterRows(tbl, url.searchParams)) {
            if (!ownsOrAdminOfficial(r)) { /* RLS: dòng không thấy được thì không bị tác động */ }
          }
        }
      } else if (target === 'questions') {
        if (method === 'POST') { for (const it of Array.isArray(body) ? body : [body]) if (!ownsOrAdminOfficial(bankOf(it.bank_id))) return denied(); }
      } else if (!isAdmin) return denied();
    }
    if (target === 'import_history' && !isAdmin) return finish(err(403, '42501', 'rls'));
    if (target === 'question_banks' && (method === 'PATCH' || method === 'DELETE')) {
      const mineRows = filterRows(tbl, url.searchParams).filter((r) => ownsOrAdminOfficial(r));
      if (method === 'PATCH') {
        const b = { ...body };
        delete b.owner_id; delete b.share_token; delete b.sharing_mode; // trigger bảo vệ
        if (!isAdmin) delete b.is_published;
        for (const r of mineRows) Object.assign(r, b);
      } else for (const r of mineRows) { tbl.splice(tbl.indexOf(r), 1); tables.questions = tables.questions.filter((q) => q.bank_id !== r.id); }
      return finish(prefer.includes('return=representation') ? json(200, mineRows) : json(204, undefined));
    }
    if (target === 'questions' && (method === 'PATCH' || method === 'DELETE')) {
      const rows = filterRows(tbl, url.searchParams).filter((r) => ownsOrAdminOfficial(bankOf(r.bank_id)));
      if (method === 'PATCH') rows.forEach((r) => Object.assign(r, body)); else rows.forEach((r) => tbl.splice(tbl.indexOf(r), 1));
      return finish(prefer.includes('return=representation') ? json(200, rows) : json(204, undefined));
    }

    const visible = (): Row[] => {
      if (target === 'drive_submissions') return isAdmin ? tbl : [];
      if (target === 'drive_resources') return tbl.filter((r) => r.is_published || isAdmin);
      if (target === 'import_history' || target === 'bank_versions') return isAdmin ? tbl : [];
      if (target === 'question_banks') return tbl.filter((r) => (r.owner_id ? r.owner_id === user?.id : r.is_published || isAdmin));
      if (target === 'questions') return tbl.filter((r) => ownsOrAdminOfficial(bankOf(r.bank_id)));
      if (target === 'bank_submissions') return tbl.filter((r) => isAdmin || r.owner_id === user!.id);
      if (target === 'submitted_questions') return tbl.filter((r) => isAdmin || tables.bank_submissions.some((s) => s.id === r.submission_id && s.owner_id === user!.id));
      return tbl;
    };

    if (method === 'GET') {
      const rows = filterRows(visible(), url.searchParams);
      const total = rows.length;
      const limit = url.searchParams.get('limit');
      const off = Number(url.searchParams.get('offset') ?? 0);
      let page = rows.slice(off, limit ? off + Number(limit) : undefined);
      const range = h.get('range');
      const hdr: Record<string, string> = {};
      if (prefer.includes('count=exact')) {
        const rm = range ? /^(\d+)-(\d+)$/.exec(range) : null;
        if (rm) page = rows.slice(Number(rm[1]), Number(rm[2]) + 1);
        hdr['content-range'] = `${total ? 0 : '*'}-${Math.max(0, page.length - 1)}/${total}`;
      }
      // PostgREST mặc định tối đa 1000 dòng mỗi lần
      page = page.slice(0, 1000);
      return finish(json(200, page, hdr));
    }

    if (method === 'POST') {
      const items: Row[] = Array.isArray(body) ? body : [body];
      const conflict = url.searchParams.get('on_conflict') ?? 'id';
      const ignore = prefer.includes('ignore-duplicates');
      const merge = prefer.includes('merge-duplicates');
      const staged: Row[] = [];
      for (const it of items) {
        if (target === 'drive_resources' && !DRIVE_RE.test(String(it.drive_url))) return finish(err(400, '23514', 'new row violates check constraint "drive_resources_drive_url_check"'));
        const dup = tbl.find((r) => r[conflict] === it[conflict]);
        if (dup) {
          if (ignore) continue;
          if (merge) {
            Object.assign(dup, it, { updated_at: new Date().toISOString() });
            continue;
          }
          return finish(err(409, '23505', 'duplicate key value violates unique constraint'));
        }
        if (target === 'questions') {
          if (tbl.concat(staged).some((r) => r.bank_id === it.bank_id && (r.sort_order === it.sort_order || r.display_no === it.display_no))) return finish(err(409, '23505', 'duplicate key value violates unique constraint "questions_bank_id_sort_order_key"'));
          if (!tables.question_banks.some((b) => b.id === it.bank_id)) return finish(err(409, '23503', 'foreign key violation'));
        }
        const now = new Date().toISOString();
        staged.push({ created_at: now, updated_at: now, ...(target === 'question_banks' ? { version: 1, is_published: false } : {}), ...(target === 'drive_resources' ? { is_published: true, display_order: 0 } : {}), ...it });
      }
      tbl.push(...staged);
      return finish(prefer.includes('return=representation') ? json(201, staged) : json(201, undefined));
    }

    if (method === 'PATCH' || method === 'DELETE') {
      const rows = filterRows(tbl, url.searchParams);
      if (method === 'PATCH') for (const r of rows) Object.assign(r, body);
      else for (const r of rows) {
        tbl.splice(tbl.indexOf(r), 1);
        if (target === 'question_banks') tables.questions = tables.questions.filter((q) => q.bank_id !== r.id);
      }
      return finish(prefer.includes('return=representation') ? json(200, rows) : json(204, undefined));
    }
    return finish(err(405, '405', 'method'));
  }

  return { revealCalls: () => revealN, handle, users, tables, addUser, log, tokens, refresh };
}
