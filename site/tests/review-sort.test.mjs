import assert from 'node:assert/strict';
import test from 'node:test';
import { likeTier, compareReviewEntries } from '../src/lib/review-sort.ts';

const entry = (id, publishedAt, likes) => ({ id, publishedAt, likes });

test('点赞区间段按 10 / 20 / 50 / 100 / 200 / 500 分档', () => {
  const cases = [[0, 0], [1, 1], [9, 1], [10, 2], [19, 2], [20, 3], [49, 3], [50, 4], [99, 4], [100, 5], [199, 5], [200, 6], [499, 6], [500, 7], [999, 7]];
  for (const [count, tier] of cases) assert.equal(likeTier(count), tier);
});

test('最有帮助先按区间段，再按时间从新到旧', () => {
  const list = [
    entry('a', '2026-11-01', 0),
    entry('b', '2026-11-02', 1),
    entry('c', '2026-11-03', 9),
    entry('d', '2026-11-04', 10),
  ];
  assert.deepEqual(list.sort((a, b) => compareReviewEntries(a, b, 'helpful')).map(item => item.id), ['d', 'c', 'b', 'a']);
});

test('同一区间段内按时间倒序，同时间按编号稳定排序', () => {
  const list = [
    entry('b', '2026-11-01', 5),
    entry('a', '2026-11-01', 5),
    entry('c', '2026-11-02', 5),
  ];
  assert.deepEqual(list.sort((a, b) => compareReviewEntries(a, b, 'helpful')).map(item => item.id), ['c', 'a', 'b']);
});

test('最新模式忽略点赞数', () => {
  const list = [
    entry('a', '2026-11-01', 500),
    entry('b', '2026-11-03', 0),
    entry('c', '2026-11-02', 20),
  ];
  assert.deepEqual(list.sort((a, b) => compareReviewEntries(a, b, 'latest')).map(item => item.id), ['b', 'c', 'a']);
});
