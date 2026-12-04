import {
  json,
  fail,
  corsHeaders,
  originAllowed,
  hashIp,
  rateLimited,
  readJson,
} from '../_lib/public.js';

const REVIEW_ID = /^rv_[0-9A-Za-z]{6,64}$/;
const MAX_IDS = 60;

export async function onRequestGet({ request, env }) {
  if (request.headers.get('Origin') && !originAllowed(request, env)) {
    return fail(403, 'FORBIDDEN', '来源不被允许', request);
  }
  if (!env.DB) return fail(503, 'UPSTREAM', '服务暂时不可用', request);

  const raw = new URL(request.url).searchParams.get('ids') || '';
  const ids = [...new Set(raw.split(',').map(item => item.trim()).filter(Boolean))];
  if (!ids.length || ids.some(id => !REVIEW_ID.test(id))) {
    return fail(400, 'INVALID_INPUT', '评价编号格式不正确', request);
  }

  const selected = ids.slice(0, MAX_IDS);
  const placeholders = selected.map(() => '?').join(',');
  const { results = [] } = await env.DB
    .prepare(`SELECT review_id, COUNT(*) AS count FROM likes WHERE review_id IN (${placeholders}) GROUP BY review_id`)
    .bind(...selected)
    .all();

  const counts = Object.fromEntries(selected.map(id => [id, 0]));
  for (const row of results) counts[row.review_id] = Number(row.count) || 0;

  return json({ ok: true, counts }, 200, request);
}

export async function onRequestPost({ request, env }) {
  if (!originAllowed(request, env)) return fail(403, 'FORBIDDEN', '来源不被允许', request);
  if (!env.DB) return fail(503, 'UPSTREAM', '服务暂时不可用', request);

  const body = await readJson(request);
  const reviewId = String(body?.reviewId || '');
  if (!body || !REVIEW_ID.test(reviewId)) return fail(400, 'INVALID_INPUT', '评价编号格式不正确', request);

  const ipHash = await hashIp(request.headers.get('CF-Connecting-IP') || '', env.IP_SALT);
  if (ipHash && await rateLimited(env.DB, 'like_guards', ipHash, { minute: 5, day: 20 })) {
    // 超限静默丢弃：页面已本地 +1，下次加载以服务器数据为准
    return json({ ok: true }, 202, request);
  }

  const now = new Date().toISOString();
  if (ipHash) {
    const guard = await env.DB.prepare(
      'INSERT OR IGNORE INTO like_guards (review_id, ip_hash, created_at) VALUES (?, ?, ?)',
    ).bind(reviewId, ipHash, now).run();
    if ((guard.meta?.changes || 0) === 0) return json({ ok: true }, 202, request);
  }

  await env.DB.prepare(
    'INSERT INTO likes (id, review_id, created_at) VALUES (?, ?, ?)',
  ).bind(crypto.randomUUID(), reviewId, now).run();

  return json({ ok: true }, 202, request);
}

export function onRequestOptions({ request, env }) {
  if (!originAllowed(request, env)) return fail(403, 'FORBIDDEN', '来源不被允许', request);
  return new Response(null, {
    status: 204,
    headers: { Allow: 'GET, POST, OPTIONS', ...corsHeaders(request) },
  });
}
