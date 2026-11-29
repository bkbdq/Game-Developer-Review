import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DomUtils, parseDocument } from 'htmlparser2';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const data = process.env.REVIEW_DATA_DIR || path.join(dist, 'data/v1');
const readJson = async file => JSON.parse(await readFile(path.join(data, file), 'utf8'));

test('每家公司的开发者评价均标注公开项目名或匿名项目，筛选栏仍需满五篇', async () => {
  const { companies } = await readJson('index.json');
  const { tenures } = await readJson('taxonomy.json');
  const tenureLabels = new Map(tenures.map(t => [t.key, t.label]));
  for (const company of companies) {
    const { projects, reviews } = await readJson(`companies/${company.id}.json`);
    const html = await readFile(path.join(dist, 'company', company.slug, 'index.html'), 'utf8');
    const section = DomUtils.getElementById('reviews', parseDocument(html).children);
    const select = DomUtils.getElementById('project', section.children);
    assert.equal(Boolean(select), reviews.length >= 5, company.name);
    const cards = DomUtils.findAll(el => el.name === 'article', section.children);
    assert.equal(cards.length, reviews.length, company.name);
    if (!reviews.length) continue;

    const names = new Map(projects.map(p => [p.id, p.name]));
    const ordered = [...reviews].sort((a,b) => b.publishedAt.localeCompare(a.publishedAt));
    for (const [i, card] of cards.entries()) {
      const review = ordered[i];
      const id = review.projectId;
      if (select) assert.equal(card.attribs['data-project'], names.has(id) ? id : 'anonymous', company.name);
      const meta = DomUtils.findOne(el => el.attribs.class === 'review-meta', card.children);
      assert.ok(meta, company.name);
      const project = names.get(id) ?? '匿名项目';
      const tenure = reviews.length >= 5 && review.profile?.tenure;
      const expected = tenure ? project + ' · ' + (tenureLabels.get(tenure) ?? tenure) : project;
      assert.equal(DomUtils.textContent(meta).trim(), expected, company.name);
    }
  }
});
