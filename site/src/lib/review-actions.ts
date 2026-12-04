import { compareReviewEntries, type ReviewSortMode } from './review-sort';

const LIKE_ENDPOINT = import.meta.env.PUBLIC_LIKES_ENDPOINT || '/api/likes';
const LIKED_KEY = 'gdr.likes.v1';
const CHUNK = 60;

type LikedMap = Record<string, 1>;

function readLiked(): LikedMap {
  try {
    const value = JSON.parse(localStorage.getItem(LIKED_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function saveLiked(value: LikedMap) {
  try {
    localStorage.setItem(LIKED_KEY, JSON.stringify(value));
  } catch {
    // 本地存储不可用时只影响刷新后的按钮状态
  }
}

function markLiked(button: HTMLButtonElement) {
  button.classList.add('is-liked');
  button.setAttribute('aria-pressed', 'true');
  button.disabled = true;
  const label = button.querySelector<HTMLElement>('[data-like-label]');
  if (label) label.textContent = '已觉得有帮助';
}

export function setupReviewActions(root: ParentNode = document) {
  const container = root.querySelector<HTMLElement>('[data-reviews]');
  if (!container) return;
  const articles = Array.from(container.querySelectorAll<HTMLElement>('[data-review-id]'));
  if (!articles.length) return;

  const liked = readLiked();
  const counts = new Map<string, number>();
  const buttons = new Map<string, HTMLButtonElement>();
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-review-sort]'));
  let mode: ReviewSortMode = 'helpful';
  let loaded = false;

  function renderCount(id: string, count: number) {
    const button = buttons.get(id);
    const output = button?.querySelector<HTMLElement>('[data-like-count]');
    if (!output) return;
    output.textContent = String(count);
    output.hidden = false;
  }

  function sortArticles() {
    const ordered = [...articles].sort((a, b) => compareReviewEntries({
      id: a.dataset.reviewId || '',
      publishedAt: a.dataset.publishedAt || '',
      likes: counts.get(a.dataset.reviewId || '') || 0,
    }, {
      id: b.dataset.reviewId || '',
      publishedAt: b.dataset.publishedAt || '',
      likes: counts.get(b.dataset.reviewId || '') || 0,
    }, mode));
    container.replaceChildren(...ordered);
  }

  function selectMode(next: ReviewSortMode) {
    mode = next;
    tabs.forEach(tab => {
      tab.setAttribute('aria-selected', String((tab.dataset.reviewSort || 'helpful') === mode));
    });
    sortArticles();
  }

  async function like(id: string) {
    if (liked[id]) return;
    liked[id] = 1;
    saveLiked(liked);
    const button = buttons.get(id);
    if (button) markLiked(button);
    const count = (counts.get(id) || 0) + 1;
    counts.set(id, count);
    renderCount(id, count);
    if (loaded) sortArticles();
    try {
      await fetch(LIKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ reviewId: id }),
      });
    } catch {
      // 服务端未记上时，下次加载以服务器数字为准；页面不回滚、不提示
    }
  }

  for (const article of articles) {
    const id = article.dataset.reviewId || '';
    const button = article.querySelector<HTMLButtonElement>('[data-like-review]');
    if (!id || !button) continue;
    buttons.set(id, button);
    if (liked[id]) markLiked(button);
    button.addEventListener('click', () => { like(id); });
  }

  async function loadCounts() {
    const ids = articles.map(article => article.dataset.reviewId || '').filter(Boolean);
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += CHUNK) chunks.push(ids.slice(index, index + CHUNK));
    const results = await Promise.allSettled(chunks.map(async chunk => {
      const response = await fetch(`${LIKE_ENDPOINT}?ids=${encodeURIComponent(chunk.join(','))}`, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    }));
    let successful = false;
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      const data = result.value;
      if (!data?.counts) continue;
      successful = true;
      for (const [id, count] of Object.entries(data.counts)) {
        counts.set(id, Number(count) || 0);
        renderCount(id, Number(count) || 0);
      }
    }
    if (!successful) return;
    loaded = true;
    sortArticles();
  }

  tabs.forEach(tab => tab.addEventListener('click', () => {
    selectMode(tab.dataset.reviewSort === 'latest' ? 'latest' : 'helpful');
  }));

  selectMode('helpful');
  loadCounts();
}
