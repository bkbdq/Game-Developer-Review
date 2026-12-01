import { companyAliases, detail, href, index } from './data';
import { catalogArtwork, defaultArtwork } from './artwork';
import { compareProjects, isRecentPick, projectStats, recentCutoff } from './project-stats';

export const asOf = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date(index.generatedAt));
const cutoff = recentCutoff(asOf);
const studios = index.companies.map(company => {
  const data = detail(company.id);
  return {company, data, rating: projectStats(data.reviews, asOf)};
});
export const companyRatings = new Map(studios.map(studio => [studio.company.id, studio.rating]));
export const projects = studios.flatMap(({company:c, data, rating}) => {
  const aliases = companyAliases(c.id);
  return data.projects.map(project => {
    const reviews = data.reviews.filter(r=>r.projectId===project.id).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
    const positives = reviews.filter(r => r.score >= 4 && r.publishedAt.slice(0,10) >= cutoff && r.publishedAt.slice(0,10) <= asOf);
    const featuredReview = positives.find(r => r.id === project.featuredReviewId) ?? positives[0];
    const configured = catalogArtwork(c.id, project.id);
    const thumb = configured?.card ?? defaultArtwork;
    const cover = configured?.cover ?? defaultArtwork;
    const scene = thumb;
    const nameSearch = [project.name, ...(project.aliases ?? [])].join(' ').normalize('NFKC').toLocaleLowerCase();
    return {
      id: project.id, name: project.name,
      company: c.name, companyRating:rating, slug:c.slug, aliases, reviews, featuredReview, cover, thumb, scene,
      hasArtwork: Boolean(configured), frames: configured?.frames ?? { cover, detail: cover }, cardArt: thumb,
      artPosition: configured?.position,
      path:href(`project/${encodeURIComponent(c.slug)}/${encodeURIComponent(project.id)}/`),
      nameSearch, search:[c.name,c.slug,...aliases,nameSearch].join(' ').normalize('NFKC').toLocaleLowerCase(),
      ...projectStats(reviews,asOf)
    };
  });
}).sort(compareProjects);
export type Project = (typeof projects)[number];
export const recentPicks = projects.filter(isRecentPick);
export const projectsByStudio = Map.groupBy(projects, project => project.slug);
