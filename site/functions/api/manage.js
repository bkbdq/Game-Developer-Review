import {
  json,
  fail,
  cleaned,
  corsHeaders,
  originAllowed,
  hashIp,
  readJson,
} from '../_lib/public.js';
import { isPassphrase, hashPassphrase } from '../_lib/passphrase.js';

const TENURES = new Set(['lt1y', '1-3y', '3-5y', 'gt5y']);
const COOLDOWN = 24 * 60 * 60 * 1000;
const ATTEMPT_WINDOW = 60 * 60 * 1000;
const ATTEMPT_LIMIT = 10;
const COMMENT_LIMIT = 2000;

async function allowAttempt(db, ipHash) {
  if (!ipHash) return true;
  const since = new Date(Date.now() - ATTEMPT_WINDOW).toISOString();
  const row = await db.prepare(
    'SELECT COUNT(*) AS count FROM manage_attempts WHERE ip_hash = ? AND created_at >= ?',
  ).bind(ipHash, since).first();
  const tooMany = (row?.count || 0) >= ATTEMPT_LIMIT;
  await db.prepare(
    'INSERT INTO manage_attempts (ip_hash, created_at) VALUES (?, ?)',
  ).bind(ipHash, new Date().toISOString()).run();
  return !tooMany;
}

function parsePayload(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function fetchCompanyDetail(request, env, companyId) {
  if (!/^c_[a-z0-9_-]+$/.test(companyId || '')) return null;
  const url = new URL(`/data/v1/companies/${encodeURIComponent(companyId)}.json`, request.url);
  try {
    const response = env.ASSETS?.fetch
      ? await env.ASSETS.fetch(new Request(url.toString()))
      : await fetch(url.toString());
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function publicContent(detail, reviewId) {
  const review = Array.isArray(detail?.reviews) ? detail.reviews.find(item => item.id === reviewId) : null;
  if (!review) return null;
  const project = review.projectId
    ? (detail.projects || []).find(item => item.id === review.projectId)
    : null;
  return {
    review,
    companyName: detail.company?.name || '',
    projectName: review.projectId ? (project?.name || '') : '匿名项目',
  };
}

function payloadContent(payload) {
  const data = payload?.payload || {};
  return {
    companyName: String(data.company || ''),
    projectName: data.projectHidden ? '匿名项目' : String(data.project || ''),
    score: Number(data.score) || 0,
    comment: String(data.comment || ''),
    tenure: String(data.profile?.tenure || ''),
  };
}

async function latestRevision(db, submissionId) {
  return db.prepare(
    `SELECT id, status, new_score, new_comment, new_tenure, created_at, reviewed_at
     FROM revisions WHERE submission_id = ? ORDER BY created_at DESC LIMIT 1`,
  ).bind(submissionId).first();
}

async function describe(row, request, env) {
  const payload = parsePayload(row.payload);
  const revision = await latestRevision(env.DB, row.id);
  const updatedAt = row.updated_at || row.created_at;
  const updatedTime = Date.parse(updatedAt);
  const cooled = !Number.isFinite(updatedTime) || Date.now() - updatedTime >= COOLDOWN;
  const nextAllowedAt = new Date((Number.isFinite(updatedTime) ? updatedTime : Date.now()) + COOLDOWN).toISOString();
  const base = {
    receipt: row.id,
    reviewId: row.review_id || '',
    status: row.status,
    updatedAt,
    nextAllowedAt,
    canEdit: false,
  };

  if (row.status === 'pending' || row.status === 'rejected') {
    return {
      ...base,
      state: row.status,
      canEdit: cooled,
      ...payloadContent(payload),
      revision: null,
    };
  }

  if (row.status !== 'approved') {
    return { ...base, state: 'unavailable', message: '当前状态不可查看' };
  }

  const companyId = row.company_id || payload?.payload?.companyId || '';
  const detail = await fetchCompanyDetail(request, env, companyId);
  const live = detail && row.review_id ? publicContent(detail, row.review_id) : null;
  if (!live) {
    return { ...base, state: 'unavailable', message: '这条评价已删除或暂不可用' };
  }

  const revisionState = revision?.status === 'pending'
    ? 'revision_pending'
    : revision?.status === 'rejected'
      ? 'revision_rejected'
      : 'published';

  return {
    ...base,
    state: revisionState,
    canEdit: revisionState !== 'revision_pending' && cooled,
    companyName: live.companyName,
    projectName: live.projectName,
    score: Number(live.review.score) || 0,
    comment: String(live.review.comment || ''),
    tenure: String(live.review.profile?.tenure || ''),
    publishedAt: live.review.publishedAt || '',
    revision: revision && revision.status !== 'approved'
      ? {
        score: Number(revision.new_score) || 0,
        comment: String(revision.new_comment || ''),
        tenure: String(revision.new_tenure || ''),
        status: revision.status,
        createdAt: revision.created_at,
      }
      : null,
  };
}

async function findByPassphrase(db, passphrase) {
  const hash = await hashPassphrase(passphrase);
  return db.prepare(
    `SELECT id, payload, status, review_id, company_id, created_at, updated_at
     FROM submissions WHERE passphrase_hash = ? LIMIT 1`,
  ).bind(hash).first();
}

function cooldownActive(row) {
  const updated = Date.parse(row.updated_at || row.created_at);
  return Number.isFinite(updated) && Date.now() - updated < COOLDOWN;
}

function updatedPayload(payload, { score, comment, tenure }) {
  const next = payload && typeof payload === 'object' ? payload : { schemaVersion: 1, payload: {} };
  next.payload = next.payload && typeof next.payload === 'object' ? next.payload : {};
  next.payload.score = score;
  next.payload.comment = comment;
  if (tenure) {
    next.payload.profile = { ...(next.payload.profile || {}), tenure };
  } else if (next.payload.profile) {
    delete next.payload.profile.tenure;
    if (!Object.keys(next.payload.profile).length) delete next.payload.profile;
  }
  return next;
}

export async function onRequestPost({ request, env }) {
  if (!originAllowed(request, env)) return fail(403, 'FORBIDDEN', '来源不被允许', request);
  if (!env.DB) return fail(503, 'UPSTREAM', '服务暂时不可用', request);

  const body = await readJson(request);
  if (!body) return fail(400, 'INVALID_INPUT', '请求格式不正确', request);

  const ipHash = await hashIp(request.headers.get('CF-Connecting-IP') || '', env.IP_SALT);
  if (!(await allowAttempt(env.DB, ipHash))) {
    return fail(429, 'RATE_LIMITED', '尝试过于频繁，请稍后再试', request);
  }

  const action = String(body.action || 'view');
  if (!['view', 'update'].includes(action)) return fail(400, 'INVALID_INPUT', '未知操作', request);

  const passphrase = String(body.passphrase || '').trim();
  if (!isPassphrase(passphrase)) return fail(401, 'INVALID_PASSPHRASE', '口令不正确', request);

  const row = await findByPassphrase(env.DB, passphrase);
  if (!row) return fail(401, 'INVALID_PASSPHRASE', '口令不正确', request);

  if (action === 'view') {
    return json({ ok: true, ...(await describe(row, request, env)) }, 200, request);
  }

  const score = Number(body.score);
  const comment = cleaned(body.comment, COMMENT_LIMIT);
  const tenure = String(body.tenure || '');
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    return fail(400, 'INVALID_INPUT', '评分必须是 1–5 星', request);
  }
  if (!comment) return fail(400, 'INVALID_INPUT', '评价正文不能为空', request);
  if (tenure && !TENURES.has(tenure)) return fail(400, 'INVALID_INPUT', '在职时长不合法', request);

  if (cooldownActive(row)) {
    const nextAllowedAt = new Date(Date.parse(row.updated_at || row.created_at) + COOLDOWN).toISOString();
    return json({ ok: false, code: 'COOLDOWN', message: '距上次提交或修改不足 24 小时', nextAllowedAt }, 429, request);
  }

  const current = await describe(row, request, env);
  if (current.state === 'revision_pending') {
    return fail(409, 'REVISION_PENDING', '修改正在审核中，暂不能再改', request);
  }
  if (current.state === 'unavailable') {
    return fail(409, 'UNAVAILABLE', current.message || '这条评价暂不可修改', request);
  }

  const now = new Date().toISOString();
  if (row.status === 'approved') {
    const companyId = row.company_id || parsePayload(row.payload)?.payload?.companyId || '';
    const detail = await fetchCompanyDetail(request, env, companyId);
    const live = detail && row.review_id ? publicContent(detail, row.review_id) : null;
    if (!live) return fail(409, 'UNAVAILABLE', '这条评价已删除或暂不可用', request);

    await env.DB.prepare(
      `INSERT INTO revisions
         (id, submission_id, review_id, company_id, company_name, project_name,
          old_score, new_score, old_comment, new_comment, old_tenure, new_tenure, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(
      crypto.randomUUID(),
      row.id,
      row.review_id,
      companyId || null,
      live.companyName || null,
      live.projectName || null,
      Number(live.review.score) || 0,
      score,
      String(live.review.comment || ''),
      comment,
      String(live.review.profile?.tenure || ''),
      tenure || null,
      now,
    ).run();

    await env.DB.prepare('UPDATE submissions SET updated_at = ? WHERE id = ?').bind(now, row.id).run();
    return json({ ok: true, state: 'revision_pending', nextAllowedAt: new Date(Date.now() + COOLDOWN).toISOString() }, 200, request);
  }

  const nextPayload = updatedPayload(parsePayload(row.payload), { score, comment, tenure });
  if (row.status === 'rejected') {
    await env.DB.prepare(
      "UPDATE submissions SET payload = ?, status = 'pending', reject_reason = NULL, reviewer = NULL, reviewed_at = NULL, updated_at = ? WHERE id = ?",
    ).bind(JSON.stringify(nextPayload), now, row.id).run();
    return json({ ok: true, state: 'pending', nextAllowedAt: new Date(Date.now() + COOLDOWN).toISOString() }, 200, request);
  }

  await env.DB.prepare('UPDATE submissions SET payload = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(nextPayload), now, row.id).run();
  return json({ ok: true, state: 'pending', nextAllowedAt: new Date(Date.now() + COOLDOWN).toISOString() }, 200, request);
}

export function onRequestOptions({ request, env }) {
  if (!originAllowed(request, env)) return fail(403, 'FORBIDDEN', '来源不被允许', request);
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, OPTIONS', ...corsHeaders(request) },
  });
}
