import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {
  passphraseFor,
  derivePassphrase,
  hashPassphrase,
  isPassphrase,
} from '../functions/_lib/passphrase.js';
import { hashPassphrase as hashSitePassphrase } from '../site/functions/_lib/passphrase.js';
import { listRevisions, processRevision } from '../admin/functions/_lib/store.js';
import { onRequestPost as managePost } from '../site/functions/api/manage.js';

const submissionId = '7d7f5f60-8f4b-4d4a-9f4e-9b0f3f4d5c6e';

class TestDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(readFileSync(new URL('../survey/migrations/0001_submissions.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../survey/migrations/0003_audit_log_enhance.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../survey/migrations/0005_revisions.sql', import.meta.url), 'utf8'));
  }
  prepare(sql) {
    const statement = this.db.prepare(sql);
    return {
      params: [],
      bind(...params) { this.params = params; return this; },
      all() { return { results: statement.all(...this.params) }; },
      first() { return statement.get(...this.params) ?? null; },
      run() { return { meta: { changes: Number(statement.run(...this.params).changes) } }; },
    };
  }
}

test('口令格式与长度固定，且可以校验', async () => {
  const passphrase = await derivePassphrase(submissionId, 'test-secret');
  assert.equal(passphrase.length, 67);
  assert.equal(isPassphrase(passphrase), true);
  assert.equal(isPassphrase('gc_short'), false);
  assert.equal(isPassphrase(''), false);
});

test('同一提交编号与密钥生成同一口令，重试不会丢口令', async () => {
  const first = await passphraseFor(submissionId, { PASS_SECRET: 'test-secret' });
  const second = await passphraseFor(submissionId, { PASS_SECRET: 'test-secret' });
  assert.equal(first, second);
  const other = await passphraseFor(submissionId, { PASS_SECRET: 'other-secret' });
  assert.notEqual(first, other);
  const otherId = await passphraseFor('11111111-1111-4111-8111-111111111111', { PASS_SECRET: 'test-secret' });
  assert.notEqual(first, otherId);
});

test('服务端与展示端使用同一套口令哈希', async () => {
  const passphrase = await passphraseFor(submissionId, { POW_SECRET: 'fallback-secret' });
  const surveyHash = await hashPassphrase(passphrase);
  const siteHash = await hashSitePassphrase(passphrase);
  assert.equal(surveyHash, siteHash);
  assert.match(surveyHash, /^[0-9a-f]{64}$/);
  assert.notEqual(surveyHash, passphrase);
});

test('审核台修订队列：列出待审、通过、拒绝与幂等', async () => {
  const db = new TestDb();
  db.prepare(
    `INSERT INTO revisions
       (id, submission_id, review_id, company_id, company_name, project_name,
        old_score, new_score, old_comment, new_comment, old_tenure, new_tenure, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  ).bind('rev-1', submissionId, 'rv_TEST1', 'c_test', '测试公司', '测试项目', 4, 2, '旧正文', '新正文', '1-3y', 'gt5y', '2026-12-04T00:00:00.000Z').run();

  const listed = await listRevisions(db, { status: 'pending' });
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].companyName, '测试公司');
  assert.equal(listed.items[0].newScore, 2);

  const approved = await processRevision(db, { id: 'rev-1', action: 'approve', reviewer: 'devA', commitSha: 'abcdef1' });
  assert.equal(approved.ok, true);
  assert.equal((await listRevisions(db, { status: 'pending' })).total, 0);
  assert.equal((await listRevisions(db, { status: 'approved' })).total, 1);
  assert.equal(db.prepare("SELECT action FROM audit_log WHERE target_id = 'rev-1'").first().action, 'revision_approve');

  const replay = await processRevision(db, { id: 'rev-1', action: 'approve', reviewer: 'devA' });
  assert.equal(replay.ok, true);

  const second = db.prepare(
    `INSERT INTO revisions
       (id, submission_id, review_id, company_id, old_score, new_score, old_comment, new_comment, status, created_at)
     VALUES ('rev-2', ?, 'rv_TEST2', 'c_test', 5, 5, '旧', '新', 'pending', '2026-12-04T01:00:00.000Z')`,
  ).bind(submissionId).run();
  assert.equal(second.meta.changes, 1);
  const rejected = await processRevision(db, { id: 'rev-2', action: 'reject', note: '与公司无关', reviewer: 'devA' });
  assert.equal(rejected.status, 'rejected');
});

test('管理页 API：打开已发布评价、提交修订、冷却与错误口令', async () => {
  const db = new TestDb();
  const passphrase = await passphraseFor(submissionId, { PASS_SECRET: 'manage-secret' });
  const hash = await hashPassphrase(passphrase);
  const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO submissions (id, payload, status, flags, ip_hash, dedupe_hash, created_at, updated_at, company_id, review_id, passphrase_hash)
     VALUES (?, ?, 'approved', '', NULL, 'dedupe', ?, ?, 'c_test', 'rv_TEST1', ?)`,
  ).bind(submissionId, JSON.stringify({ schemaVersion: 1, payload: { company: '测试公司' } }), oldTime, oldTime, hash).run();

  const detail = {
    company: { id: 'c_test', name: '测试公司' },
    projects: [{ id: 'p_test', name: '测试项目' }],
    reviews: [{ id: 'rv_TEST1', projectId: 'p_test', score: 4, comment: '旧正文', publishedAt: '2026-12-01', revision: 1, profile: { tenure: '1-3y' } }],
  };
  const env = {
    DB: db,
    IP_SALT: 'ip-salt',
    ASSETS: { fetch: async () => new Response(JSON.stringify(detail), { status: 200, headers: { 'Content-Type': 'application/json' } }) },
  };
  const call = (body, ip = '1.2.3.4') => managePost({
    request: new Request('https://goodcorp.games/api/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://goodcorp.games', 'CF-Connecting-IP': ip },
      body: JSON.stringify(body),
    }),
    env,
  });

  const view = await call({ action: 'view', passphrase });
  assert.equal(view.status, 200);
  const viewBody = await view.json();
  assert.equal(viewBody.state, 'published');
  assert.equal(viewBody.companyName, '测试公司');
  assert.equal(viewBody.comment, '旧正文');
  assert.equal(viewBody.canEdit, true);

  const updated = await call({ action: 'update', passphrase, score: 2, comment: '新正文', tenure: 'gt5y' });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).state, 'revision_pending');
  const revision = db.prepare('SELECT * FROM revisions WHERE submission_id = ?').bind(submissionId).first();
  assert.equal(revision.old_score, 4);
  assert.equal(revision.new_score, 2);
  assert.equal(revision.old_comment, '旧正文');
  assert.equal(revision.new_comment, '新正文');
  assert.equal(revision.company_name, '测试公司');
  assert.equal(revision.project_name, '测试项目');

  const pending = await call({ action: 'view', passphrase });
  const pendingBody = await pending.json();
  assert.equal(pendingBody.state, 'revision_pending');
  assert.equal(pendingBody.canEdit, false);

  const cooldown = await call({ action: 'update', passphrase, score: 1, comment: '再改', tenure: '' });
  assert.equal(cooldown.status, 429);
  assert.equal((await cooldown.json()).code, 'COOLDOWN');

  const wrong = await call({ action: 'view', passphrase: 'gc_' + '0'.repeat(64) });
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json()).code, 'INVALID_PASSPHRASE');
});
