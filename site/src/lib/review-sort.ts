export type ReviewSortMode = 'helpful' | 'latest';

export interface ReviewSortEntry {
  id: string;
  publishedAt: string;
  likes: number;
}

/** 点赞区间段：0 / 1–9 / 10–19 / 20–49 / 50–99 / 100–199 / 200–499 / 500+ */
export function likeTier(count: number) {
  const value = Number(count) || 0;
  if (value >= 500) return 7;
  if (value >= 200) return 6;
  if (value >= 100) return 5;
  if (value >= 50) return 4;
  if (value >= 20) return 3;
  if (value >= 10) return 2;
  if (value >= 1) return 1;
  return 0;
}

export function compareReviewEntries(a: ReviewSortEntry, b: ReviewSortEntry, mode: ReviewSortMode) {
  if (mode === 'helpful') {
    const tier = likeTier(b.likes) - likeTier(a.likes);
    if (tier) return tier;
  }
  return b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id);
}
