export interface RatedEntry { score: number; publishedAt: string }
export const minimumRatingCount = 5;
export const gradeScale = ['差评如潮','特别差评','差评','多半差评','褒贬不一','多半好评','好评','特别好评','好评如潮'] as const;

export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'}).format(new Date());
export function recentCutoff(asOf: string) {
  return new Date(Date.parse(asOf + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0,10);
}

export function recentScores(reviews: RatedEntry[], asOf: string) {
  const start = recentCutoff(asOf);
  let sum = 0, count = 0, recentPositive = 0;
  for (const r of reviews) {
    const date = r.publishedAt.slice(0,10);
    if (date < start || date > asOf) continue;
    sum += r.score;
    count++;
    if (r.score >= 4) recentPositive++;
  }
  return { recentPositive, recentMean: count ? sum / count : 0 };
}

export function isRecentPick(project: { recentMean: number }) {
  return project.recentMean > 3.5;
}

export function projectStats(reviews: RatedEntry[], asOf: string) {
  const count = reviews.length;
  const distribution = [0,0,0,0,0];
  let sum = 0, latest = '';
  for (const r of reviews) {
    distribution[r.score - 1]++;
    sum += r.score;
    if (r.publishedAt > latest) latest = r.publishedAt;
  }
  const rated = count >= minimumRatingCount;
  const meanScore = rated ? Math.round(10 * sum / count) / 10 : null;
  let gradeRank = -1;
  if (meanScore !== null) {
    gradeRank = 1 + [2,2.5,3,3.5,4,4.5].filter(bound => meanScore >= bound).length;
    if (count >= 50 && gradeRank === 1) gradeRank = 0;
    if (count >= 50 && gradeRank === 7) gradeRank = 8;
  }
  const grade = rated ? gradeScale[gradeRank] : count ? '评分过少' : '暂无评价';
  const tone = !rated ? 'insufficient' : gradeRank < 4 ? 'negative' : gradeRank === 4 ? 'neutral' : 'positive';
  return { count, distribution, meanScore, rawMean: count ? sum / count : null, rated, gradeRank, grade, tone, latest,
    positive: distribution[3] + distribution[4], ...recentScores(reviews, asOf) };
}
export type Rating = ReturnType<typeof projectStats>;

type BannerProject = { name: string; cover: string; cardArt?: string; hasArtwork: boolean; rawMean: number | null };

export function studioBannerCovers(projects: BannerProject[], variant: 'cover' | 'cardArt' = 'cover'): string[] {
  const ranked = projects
    .filter((p): p is BannerProject & { rawMean: number } => p.hasArtwork && p.rawMean !== null)
    .sort((a, b) => b.rawMean - a.rawMean || a.name.localeCompare(b.name, 'zh-CN'));
  const aboveFour = ranked.filter(p => p.rawMean > 4);
  const candidates = aboveFour.length ? aboveFour : ranked.slice(0, 1);
  return [...new Set(candidates.map(p => p[variant] ?? p.cover))];
}

type Ranked = ReturnType<typeof projectStats> & { name: string; path: string };
export function compareProjects(a: Ranked, b: Ranked) {
  return b.recentPositive-a.recentPositive || b.positive-a.positive || b.count-a.count ||
    b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name,'zh-CN') || a.path.localeCompare(b.path);
}
