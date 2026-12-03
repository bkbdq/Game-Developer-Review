import assert from 'node:assert/strict';
import test from 'node:test';
import { projectStats, compareProjects, isRecentPick, studioBannerCovers } from '../src/lib/project-stats.ts';

const asOf = '2026-11-20';
const review = (score, publishedAt=asOf) => ({score,publishedAt});
const rating = scores => projectStats(scores.map(s => review(s)), asOf);

test('公司横幅按有图项目的实际均分选图，多项严格超过四分时进入随机候选', () => {
  const project = (name, scores, hasArtwork = true) => ({
    name, cover: name, cardArt: name + '-card', hasArtwork, rawMean: rating(scores).rawMean,
  });
  const low = project('低分', [2, 1]);
  const four = project('四分', [5, 3]);
  const five = project('五分', [5]);
  const justAboveFour = project('略高于四分', [...Array(20).fill(4), 5]);
  const missing = project('缺图', [5], false);
  const unrated = project('暂无评价', []);
  assert.deepEqual(studioBannerCovers([missing, unrated]), []);
  assert.deepEqual(studioBannerCovers([missing, low, four]), [four.cover]);
  assert.deepEqual(studioBannerCovers([four, five]), [five.cover]);
  assert.deepEqual(studioBannerCovers([four, justAboveFour, five]), [five.cover, justAboveFour.cover]);
  assert.deepEqual(studioBannerCovers([missing, low, four], 'cardArt'), [four.cardArt]);
  assert.deepEqual(studioBannerCovers([four, justAboveFour, five], 'cardArt'), [five.cardArt, justAboveFour.cardArt]);
  const tied = [project('B', [4]), project('A', [4])];
  assert.deepEqual(studioBannerCovers(tied), ['A']);
});

test('全部评分等权，先保留一位小数，分档线归较高等级', () => {
  for (const [scores, grade] of [
    [[], '暂无评价'], [[5,5,5,5], '评分过少'], [[1,2,2,2,2], '特别差评'],
    [[2,2,2,2,2], '差评'], [[2,3,2,3,2,3], '多半差评'], [[3,3,3,3,3], '褒贬不一'],
    [[3,4,3,4,3,4], '多半好评'], [[4,4,4,4,4], '好评'], [[4,5,4,5,4,5], '特别好评'],
    [[...Array(11).fill(4), ...Array(9).fill(5)], '特别好评']
  ]) assert.equal(rating(scores).grade, grade);
  assert.equal(rating([5,5,5,5]).meanScore, null);
  assert.equal(rating([...Array(11).fill(4), ...Array(9).fill(5)]).meanScore,4.5);
  assert.deepEqual(rating([1,2,2,3,5]).distribution,[1,2,1,0,1]);
});
test('满 50 篇仅升级最高和最低档', () => {
  for (const [n,s,grade] of [[49,5,'特别好评'],[50,5,'好评如潮'],[49,1,'特别差评'],[50,1,'差评如潮'],[50,4,'好评'],[50,2,'差评']])
    assert.equal(rating(Array(n).fill(s)).grade, grade);
});
test('近期榜只使用含今天的 30 天内所有评分，严格高于 3.5', () => {
  const stats = projectStats([review(1,'2026-10-21'),review(4,'2026-10-22'),review(3),review(5,'2026-11-21')],asOf);
  assert.equal(stats.recentPositive,1);
  assert.equal(stats.recentMean,3.5);
  assert.equal(isRecentPick(stats),false);
  assert.equal(isRecentPick(rating([4,4,3])),true);
  assert.equal(isRecentPick(rating([])),false);
});
test('近期好评数优先，历史好评仅用于同数项目的排序',()=>{
  const old=review(5,'2026-10-01');
  const item=(name,reviews)=>({name,path:name,...projectStats(reviews,asOf)});
  const list=[item('历史多',[old,old,old]),item('近期一',[review(4)]),item('近期一且历史多',[review(4),old]),item('近期二',[review(4),review(5)])];
  assert.deepEqual(list.sort(compareProjects).map(p=>p.name),['近期二','近期一且历史多','近期一','历史多']);
});
