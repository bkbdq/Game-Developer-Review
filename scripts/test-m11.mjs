import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { onRequestGet, onRequestPost } from '../site/functions/api/likes.js';

class TestDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(readFileSync(new URL('../survey/migrations/0004_likes.sql', import.meta.url), 'utf8'));
  }
  prepare(sql) {
    const statement = this.db.prepare(sql);
    return {
      params: [],
      bind(...params) { this.params = params; return this; },
      async all() { return { results: statement.all(...this.params) }; },
      async first() { return statement.get(...this.params) ?? null; },
      async run() { return { meta: { changes: Number(statement.run(...this.params).changes) } }; },
    };
  }
}

const like = (env, reviewId, ip = '1.2.3.4') => onRequestPost({
  request: new Request('https://goodcorp.games/api/likes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://goodcorp.games', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ reviewId }),
  }),
  env,
});

const counts = async (env, ids) => {
  const response = await onRequestGet({
    request: new Request(`https://goodcorp.games/api/likes?ids=${encodeURIComponent(ids.join(','))}`, {
      headers: { Origin: 'https://goodcorp.games' },
    }),
    env,
  });
  return { status: response.status, body: await response.json() };
};

test('点赞写入、同网络 30 天去重、不同网络累计', async () => {
  const env = { DB: new TestDb(), IP_SALT: 'ip-salt' };
  assert.deepEqual((await counts(env, ['rv_TEST01', 'rv_TEST02'])).body.counts, { rv_TEST01: 0, rv_TEST02: 0 });

  assert.equal((await like(env, 'rv_TEST01')).status, 202);
  assert.equal((await like(env, 'rv_TEST01')).status, 202);
  assert.deepEqual((await counts(env, ['rv_TEST01'])).body.counts, { rv_TEST01: 1 });

  await like(env, 'rv_TEST01', '5.6.7.8');
  assert.deepEqual((await counts(env, ['rv_TEST01'])).body.counts, { rv_TEST01: 2 });
});

test('频率限制：同一网络第 21 次点赞被静默丢弃', async () => {
  const env = { DB: new TestDb(), IP_SALT: 'ip-salt' };
  for (let index = 0; index < 20; index += 1) {
    const response = await like(env, `rv_TEST${String(index).padStart(2, '0')}`);
    assert.equal(response.status, 202);
  }
  const before = env.DB.db.prepare('SELECT COUNT(*) AS count FROM likes').get().count;
  const blocked = await like(env, 'rv_TESTXEXTRA');
  assert.equal(blocked.status, 202);
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) AS count FROM likes').get().count, before);
});

test('非法评价编号被拒绝', async () => {
  const env = { DB: new TestDb(), IP_SALT: 'ip-salt' };
  assert.equal((await like(env, 'not-a-review')).status, 400);
  assert.equal((await counts(env, ['bad'])).status, 400);
});
