import { createClient } from './lib/github.js';
import { createApi } from './lib/api.js';
import { getToken, setToken, clearToken } from './lib/token.js';
import { getSession, setSession, clearSession } from './lib/session.js';
import { config } from './config.js';
import { h } from './lib/dom.js';
import { beijingDate, beijingMinute, beijingDateTime } from './lib/time.js';
import { bestKeyScore, buildAliasIndex, normalize, AUTO_MATCH_THRESHOLD } from './lib/match.js';
import { createCombobox } from './lib/combo.js';
import { scanDraft, highlightRanges } from './lib/sensitive.js';
import { findSimilar } from './lib/similar.js';
import {
  parseSubmission,
  parseJson,
  newReviewId,
  today,
  buildReview,
  buildCompany,
  mergeCompany,
  validateDraft,
  validateCompany,
  autoSlug,
} from './lib/review.js';
import { publishReview, publishReviews, publishFileChanges } from './lib/publish.js';
import { loadChanges, discardChange, clearChanges, describeChange, STORAGE_KEY } from './lib/changes.js';

const STAGING_KEY = 'gdr.admin.staging';

// M4·FE-4：拒绝原因下拉（内部记录，不通知提交者）
const REJECT_REASONS = ['含个人信息', '疑似不实', '广告引流', '与公司无关', '重复提交', '涉及商业秘密', '其他'];
// M4·FE-1：发布前检查清单条数
const CHECKLIST_COUNT = 4;
// M4·FE-3：相似内容提示阈值
const SIMILAR_THRESHOLD = 0.75;

const $ = selector => document.querySelector(selector);
const bootView = $('#boot-view');
const bootStatus = $('#boot-status');
const bootActions = $('#boot-actions');
const bootRetry = $('#boot-retry');
const bootLogin = $('#boot-login');
const loginView = $('#login-view');
const loginForm = $('#login-form');
const tokenInput = $('#token');
const loginStatus = $('#login-status');
const appView = $('#app-view');
const logoutButton = $('#logout-button');
const userLabel = $('#user-label');
const filterInput = $('#filter');
const refreshButton = $('#refresh-button');
const deployButton = $('#deploy-button');
const localMode = ['127.0.0.1', 'localhost', '::1'].includes(location.hostname);
$('#artwork-link').hidden = !localMode;
const pendingList = $('#pending-list');
const loadMoreButton = $('#load-more');
const pendingCount = $('#pending-count');
const overviewPending = $('#overview-pending');
const overviewRevisions = $('#overview-revisions');
const overviewRequests = $('#overview-requests');
const overviewContacts = $('#overview-contacts');
const countPending = $('#count-pending');
const countRevisions = $('#count-revisions');
const countRequests = $('#count-requests');
const countContacts = $('#count-contacts');
const tabPending = $('#tab-pending');
const tabStaged = $('#tab-staged');
const tabChanges = $('#tab-changes');
const stagedBar = $('#staged-bar');
const stagedSummary = $('#staged-summary');
const publishBatchButton = $('#publish-batch-button');
const changeBar = $('#change-bar');
const changeSummary = $('#change-summary');
const submitChangesButton = $('#submit-changes-button');
const detailEmpty = $('#detail-empty');
const changeDetail = $('#change-detail');
const overviewChanges = $('#overview-changes');
const countChanges = $('#count-changes');
const reviewForm = $('#review-form');
const summaryEl = $('#submission-summary');
const companyCombo = createCombobox({
  input: $('#company-input'),
  list: $('#company-list'),
  onSelect: handleCompanySelect,
  onBlur: handleCompanyBlur,
});
const projectCombo = createCombobox({
  input: $('#project-input'),
  list: $('#project-list'),
  onSelect: handleProjectSelect,
  onBlur: handleProjectBlur,
});
const newCompanyBox = $('#new-company');
const newCompanyId = $('#new-company-id');
const newCompanySlug = $('#new-company-slug');
const newCompanyName = $('#new-company-name');
const newProjectBox = $('#new-project');
const newProjectId = $('#new-project-id');
const newProjectName = $('#new-project-name');
const newProjectStatus = $('#new-project-status');
const scoreSelect = $('#review-score');
const titleInput = $('#review-title');
const commentInput = $('#review-comment');
const commentPreview = $('#comment-preview');
const sensitiveStatus = $('#sensitive-status');
const similarBox = $('#similar-box');
const tagList = $('#tag-list');
const tenureSelect = $('#profile-tenure');
const checklist = $('#checklist');
const checkAllButton = $('#check-all-button');
const approveButton = $('#approve-button');
const stageButton = $('#stage-button');
const rejectButton = $('#reject-button');
const rejectPanel = $('#reject-panel');
const rejectReason = $('#reject-reason');
const rejectNoteRow = $('#reject-note-row');
const rejectNote = $('#reject-note');
const rejectConfirmButton = $('#reject-confirm');
const rejectCancelButton = $('#reject-cancel');
const detailStatus = $('#detail-status');
const globalStatus = $('#global-status');

const state = {
  client: null,
  api: null,
  taxonomy: null,
  companies: new Map(),
  library: { companies: [], projects: [] },
  aliasIndex: new Map(),
  pending: [],
  pendingTotal: 0,
  counts: { pending: 0, revisions: 0, requests: 0, contacts: 0, changes: 0 },
  staging: loadStaging(),
  changes: loadChanges(),
  selectedChangeId: null,
  tab: new URLSearchParams(location.search).get('tab') === 'changes' ? 'changes' : 'pending',
  selected: null,
  selectedId: null,
  reviewId: null,
  busy: false,
  sensitive: { hits: [], hasHard: false, hasSoft: false },
  checked: new Set(),
  reviewPaths: new Map(),
  publishedReviews: new Map(),
  similarToken: 0,
};

function setStatus(element, message, isError = false) {
  element.textContent = message || '';
  element.classList.toggle('error', Boolean(isError));
}

function showBoot(message, { error = false } = {}) {
  bootView.hidden = false;
  bootActions.hidden = !error;
  loginView.hidden = true;
  appView.hidden = true;
  logoutButton.hidden = true;
  setStatus(bootStatus, message || '正在验证登录状态…', error);
}

function showLogin(message = '') {
  bootView.hidden = true;
  loginView.hidden = false;
  appView.hidden = true;
  logoutButton.hidden = true;
  setStatus(loginStatus, message, Boolean(message));
}

function showApp() {
  bootView.hidden = true;
  loginView.hidden = true;
  appView.hidden = false;
  logoutButton.hidden = false;
}

function renderOverview() {
  state.counts.changes = state.changes.length;
  countPending.textContent = String(state.counts.pending);
  countRevisions.textContent = String(state.counts.revisions);
  countRequests.textContent = String(state.counts.requests);
  countContacts.textContent = String(state.counts.contacts);
  countChanges.textContent = String(state.changes.length);
  overviewPending.classList.toggle('has-items', state.counts.pending > 0);
  overviewRevisions.classList.toggle('has-items', state.counts.revisions > 0);
  overviewRequests.classList.toggle('has-items', state.counts.requests > 0);
  overviewContacts.classList.toggle('has-items', state.counts.contacts > 0);
  overviewChanges.classList.toggle('has-items', state.changes.length > 0);
}

async function refreshOverview() {
  if (!state.api || state.busy) return;
  try {
    const summary = await state.api.summary();
    state.counts = {
      ...state.counts,
      pending: summary.pending || 0,
      revisions: summary.revisions || 0,
      requests: summary.requests || 0,
      contacts: summary.contacts || 0,
    };
    renderOverview();
  } catch {
    // 总览轮询失败不打断审核流程，下一次刷新或操作会再试
  }
}

const OVERVIEW_POLL_MS = 30000;
let overviewTimer = null;

function startOverviewPolling() {
  stopOverviewPolling();
  overviewTimer = setInterval(() => {
    if (document.visibilityState === 'visible') refreshOverview();
  }, OVERVIEW_POLL_MS);
}

function stopOverviewPolling() {
  if (overviewTimer) clearInterval(overviewTimer);
  overviewTimer = null;
}

function describeError(error) {
  if (error instanceof TypeError) return '无法连接审核 API，请确认本地控制台窗口仍在运行，或网络能访问 admin.goodcorp.games（必要时开启代理后刷新）。';
  if (error.status === 401) return error.body?.message || 'token 已失效或权限不足，请重新登录。';
  if (error.status === 403) return error.body?.message || '没有仓库写权限，请检查 token 权限。';
  if (error.status === 404) return error.body?.message || '仓库或文件不存在，请检查配置与权限。';
  if (error.status === 409) return '并发冲突，请刷新后重试。';
  return error.message || '操作失败';
}

function findCompany(name) {
  const target = String(name || '').trim().toLowerCase();
  return [...state.companies.values()].find(company =>
    company.name.toLowerCase() === target ||
    company.slug === target ||
    (company.aliases || []).some(alias => alias.toLowerCase() === target));
}

function fillSelect(select, entries, emptyLabel = '不填') {
  select.replaceChildren(
    h('option', { value: '' }, emptyLabel),
    ...(entries || []).map(entry => h('option', { value: entry.key }, entry.label)),
  );
}

function renderTaxonomyOptions() {
  const taxonomy = state.taxonomy;
  fillSelect(tenureSelect, taxonomy.tenures);
  tagList.replaceChildren(...taxonomy.tags.map(tag =>
    h('label', {}, h('input', { type: 'checkbox', value: tag.key }), tag.label)));
  rejectReason.replaceChildren(
    h('option', { value: '' }, '选择原因…'),
    ...REJECT_REASONS.map(reason => h('option', { value: reason }, reason)),
  );
}

function loadStaging() {
  try {
    const data = JSON.parse(localStorage.getItem(STAGING_KEY) || '[]');
    return Array.isArray(data)
      ? data.filter(entry => entry?.submissionId && entry.review?.id && entry.company?.id)
      : [];
  } catch {
    return [];
  }
}

function saveStaging() {
  localStorage.setItem(STAGING_KEY, JSON.stringify(state.staging));
}

function projectName(review, company) {
  return (company.projects || []).find(project => project.id === review.projectId)?.name || '';
}

function waitedDays(value) {
  const time = Date.parse(value || '');
  if (!Number.isFinite(time)) return -1;
  return Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
}

function renderList() {
  const query = filterInput.value.trim().toLowerCase();
  const staged = state.tab === 'staged';
  const changesTab = state.tab === 'changes';
  const stagedIds = new Set(state.staging.map(entry => entry.submissionId));
  const visiblePending = state.pending.filter(item => !stagedIds.has(item.id));
  const totalPending = Math.max(0, state.pendingTotal - (state.pending.length - visiblePending.length));

  tabPending.classList.toggle('active', state.tab === 'pending');
  tabStaged.classList.toggle('active', staged);
  tabChanges.classList.toggle('active', changesTab);
  tabPending.textContent = `待审 ${totalPending}`;
  tabStaged.textContent = `暂存 ${state.staging.length}`;
  tabChanges.textContent = `数据改动 ${state.changes.length}`;
  stagedBar.hidden = !staged || !state.staging.length;
  stagedSummary.textContent = `共 ${state.staging.length} 条，合并为一次提交`;
  changeBar.hidden = !changesTab || !state.changes.length;
  changeSummary.textContent = `共 ${state.changes.length} 个文件，合并为一次提交`;

  pendingList.replaceChildren();

  if (changesTab) {
    const items = state.changes.filter(change => !query
      || `${change.title} ${change.path}`.toLowerCase().includes(query));
    if (!items.length) {
      pendingList.append(h('p', { class: 'empty' }, query ? '没有匹配项' : '暂无待提交的数据改动'));
    }
    items.forEach(change => {
      const info = describeChange(change);
      pendingList.append(h('button', {
        type: 'button',
        class: 'item' + (change.id === state.selectedChangeId ? ' active' : ''),
        onClick: () => selectChange(change),
      },
        h('div', { class: 'item-head' },
          h('strong', {}, change.title),
          h('span', { class: 'change-action' }, info.action)),
        h('div', { class: 'item-meta' },
          [change.kind === 'review' ? '评价' : '公司', beijingMinute(change.stagedAt)].join(' · ')),
      ));
    });
    pendingCount.textContent = `共 ${state.changes.length} 项待提交改动`;
    submitChangesButton.disabled = state.busy || !state.changes.length;
    loadMoreButton.hidden = true;
    return;
  }

  const matches = (company, project) => !query || `${company} ${project}`.toLowerCase().includes(query);
  const items = staged
    ? state.staging.filter(entry => matches(entry.company.name || '', projectName(entry.review, entry.company)))
    : visiblePending.filter(item => matches(item.view.company || '', item.view.project || ''));

  if (!items.length) {
    pendingList.append(h('p', { class: 'empty' }, query ? '没有匹配项' : staged ? '暂存区为空' : '暂无待审提交'));
  }

  if (staged) {
    items.forEach(entry => {
      pendingList.append(h('div', { class: 'item' },
        h('div', { class: 'item-head' },
          h('strong', {}, entry.company.name || '（未填公司）'),
          h('span', {}, `${entry.review.score} 分`)),
        h('div', { class: 'item-meta' },
          [projectName(entry.review, entry.company), beijingDate(entry.stagedAt)].filter(Boolean).join(' · ')),
        h('button', {
          type: 'button',
          class: 'ghost small',
          onClick: () => unstageItem(entry.submissionId),
        }, '移出暂存'),
      ));
    });
  } else {
    items.forEach(item => {
      const waited = waitedDays(item.raw?.submittedAt || item.view?.submittedAt);
      pendingList.append(h('button', {
        type: 'button',
        class: 'item' + (item.id === state.selectedId ? ' active' : ''),
        onClick: () => selectItem(item),
      },
        h('div', { class: 'item-head' },
          h('strong', {}, item.view.company || '（未填公司）'),
          h('span', {}, `${item.view.score} 分`)),
        h('div', { class: `item-meta${waited >= 7 ? ' warn' : ''}` },
          [item.view.project, beijingDate(item.raw.submittedAt), waited >= 0 ? `已等待 ${waited} 天` : ''].filter(Boolean).join(' · ')),
        item.view.flags.length ? h('div', { class: 'flags' }, item.view.flags.join(' · ')) : null,
      ));
    });
  }

  pendingCount.textContent = staged
    ? `暂存 ${state.staging.length} 条`
    : (totalPending > visiblePending.length ? `显示 ${visiblePending.length} / 共 ${totalPending} 条` : `共 ${visiblePending.length} 条`);
  publishBatchButton.disabled = state.busy || !state.staging.length;
  loadMoreButton.hidden = staged || state.pending.length >= state.pendingTotal;
  loadMoreButton.disabled = state.busy;
}

function setTab(tab) {
  if (state.tab === tab) return;
  state.tab = tab;
  state.selectedChangeId = null;
  if (tab === 'changes') {
    state.selected = null;
    state.selectedId = null;
    state.reviewId = null;
    reviewForm.hidden = true;
    detailEmpty.hidden = true;
    changeDetail.hidden = false;
    renderChangeDetail();
    renderList();
  } else {
    changeDetail.hidden = true;
    showEmptyDetail();
  }
  try {
    const url = new URL(location.href);
    if (tab === 'changes') url.searchParams.set('tab', 'changes');
    else url.searchParams.delete('tab');
    history.replaceState(null, '', url);
  } catch {
    // 忽略不支持修改 URL 的环境
  }
}

function diffTable(rows) {
  return h('table', { class: 'diff-table' },
    h('thead', {}, h('tr', {}, h('th', {}, '字段'), h('th', {}, '原值'), h('th', {}, '新值'))),
    h('tbody', {}, ...rows.map(row => h('tr', {},
      h('td', { class: 'diff-label' }, row.label),
      h('td', { class: 'diff-from' }, row.from),
      h('td', { class: 'diff-to' }, row.to)))));
}

function renderChangeDetail() {
  if (state.tab !== 'changes') return;
  changeDetail.replaceChildren();
  const change = state.changes.find(item => item.id === state.selectedChangeId);
  if (!change) {
    changeDetail.append(h('div', { class: 'empty' }, '选择左侧一项数据改动查看差异'));
    return;
  }
  const info = describeChange(change);
  changeDetail.append(h('div', { class: 'change-head' },
    h('h2', {}, `${info.action} · ${change.title}`),
    h('p', { class: 'count' }, `${change.kind === 'review' ? '评价文件' : '公司文件'} · ${change.path}`)));
  if (info.rows.length) changeDetail.append(diffTable(info.rows));
  if (info.projects.length) {
    changeDetail.append(h('h3', {}, '项目改动'));
    info.projects.forEach(project => {
      changeDetail.append(h('div', { class: 'change-project' },
        h('div', { class: 'change-project-head' },
          h('strong', {}, project.name),
          h('span', { class: 'change-action' },
            project.kind === 'added' ? '新增' : project.kind === 'removed' ? '删除' : '修改')),
        diffTable(project.rows)));
    });
  }
  changeDetail.append(h('div', { class: 'actions' },
    h('button', { type: 'button', class: 'ghost small', onClick: discardSelectedChange }, '撤销此改动')));
}

function selectChange(change) {
  state.selectedChangeId = change.id;
  state.selected = null;
  state.selectedId = null;
  state.reviewId = null;
  reviewForm.hidden = true;
  detailEmpty.hidden = true;
  changeDetail.hidden = false;
  renderChangeDetail();
  renderList();
}

function discardSelectedChange() {
  const change = state.changes.find(item => item.id === state.selectedChangeId);
  if (!change) return;
  if (!window.confirm(`撤销「${change.title}」的待审改动？`)) return;
  state.changes = discardChange(change.id);
  state.selectedChangeId = null;
  renderOverview();
  renderChangeDetail();
  renderList();
  setStatus(globalStatus, '已撤销该条待审改动');
}

async function submitDataChanges() {
  if (state.busy || !state.changes.length) return;
  if (!window.confirm(`确认批量提交 ${state.changes.length} 个文件的改动？将合并为一次 GitHub 提交。`)) return;
  const changes = [...state.changes];
  setBusy(true);
  setStatus(globalStatus, '正在批量提交数据改动…');
  try {
    const result = await publishFileChanges({ client: state.client, config, changes });
    clearChanges();
    state.changes = [];
    state.selectedChangeId = null;
    for (const change of changes) {
      try {
        await state.api.logEvent({
          action: 'published_edit',
          targetType: change.kind === 'review' ? 'review' : 'company',
          targetId: change.kind === 'review' ? change.reviewId : change.companyId,
          reviewId: change.kind === 'review' ? change.reviewId : null,
          companyId: change.companyId || null,
          note: '批量提交数据改动',
          commitSha: result.commitSha || '',
        });
      } catch {
        // 审计写入失败不阻塞批量提交
      }
    }
    await loadData();
    renderOverview();
    renderList();
    setStatus(globalStatus, `已批量提交 ${result.files} 个文件，展示站会自动重建（约 1–2 分钟）`);
  } catch (error) {
    if (error.status === 401) {
      signOut('登录已失效，请重新登录。');
      return;
    }
    setStatus(globalStatus, describeError(error), true);
  } finally {
    setBusy(false);
    renderList();
  }
}

function unstageItem(submissionId) {
  state.staging = state.staging.filter(entry => entry.submissionId !== submissionId);
  saveStaging();
  renderList();
}

function toggleNewCompany() {
  newCompanyBox.hidden = companyCombo.value !== '__new';
}

function toggleNewProject() {
  newProjectBox.hidden = projectCombo.value !== '__new';
}

function syncCompanyFields() {
  const name = newCompanyName.value.trim();
  if (newCompanySlug.dataset.touched !== '1') {
    newCompanySlug.value = autoSlug(name);
  }
  if (newCompanyId.dataset.touched !== '1') {
    newCompanyId.value = newCompanySlug.value ? `c_${newCompanySlug.value}` : 'c_';
  }
}

function matchCompanyByName() {
  const name = newCompanyName.value.trim();
  const matched = name ? findCompany(name) : null;
  if (!matched) return false;
  const pendingProject = newProjectName.value.trim();
  companyCombo.setValue(matched.id);
  toggleNewCompany();
  renderProjectOptions(matched, pendingProject);
  setStatus(detailStatus, `已匹配现有公司「${matched.name}」，无需新建`);
  return true;
}

function syncProjectId() {
  if (newProjectId.dataset.touched === '1') return;
  const name = newProjectName.value.trim();
  newProjectId.value = name ? `p_${autoSlug(name)}` : '';
}

function matchProjectByName() {
  const name = newProjectName.value.trim();
  const company = companyCombo.value === '__new' ? null : state.companies.get(companyCombo.value);
  if (!name || !company) return false;
  const target = name.toLowerCase();
  const matched = company.projects.find(project => project.name.toLowerCase() === target);
  if (!matched) return false;
  projectCombo.setValue(matched.id);
  toggleNewProject();
  setStatus(detailStatus, `已匹配现有项目「${matched.name}」，无需新建`);
  return true;
}

/**
 * 一个公司的全部检索键：名称 / ID / slug / 自带别名 / 别名库补充别名，
 * 以及项目名与项目别名（命中项目时顺带把公司带出来）。
 */
function companyKeys(company) {
  const idx = state.aliasIndex.get(company.id);
  const keys = [
    { k: company.name },
    { k: company.id },
    ...(company.slug ? [{ k: company.slug }] : []),
    ...(company.aliases || []).map(k => ({ k })),
    ...(idx?.aliases || []).map(k => ({ k })),
  ];
  for (const project of company.projects || []) {
    keys.push({ k: project.name, project: project.id, pn: project.name });
    for (const alias of idx?.projects.get(project.id) || []) {
      keys.push({ k: alias, project: project.id, pn: project.name });
    }
  }
  for (const extra of idx?.extra || []) {
    keys.push({ k: extra.name, project: null, pn: extra.name });
    for (const alias of extra.aliases) keys.push({ k: alias, project: null, pn: extra.name });
  }
  return keys;
}

/** 在全部公司里模糊查找，threshold 提高可只接受精确 / 前缀命中。 */
function matchCompany(text, threshold = AUTO_MATCH_THRESHOLD) {
  if (!text) return null;
  let best = null;
  for (const company of state.companies.values()) {
    const { score, key } = bestKeyScore(text, companyKeys(company));
    if (score >= threshold && (!best || score > best.score)) best = { company, score, key };
  }
  return best;
}

/**
 * 在指定公司下模糊匹配项目，返回 { project, hint }。
 * hint 用于别名命中与「公司下还没建这个项目」的提示。
 */
function matchProject(company, text, threshold = AUTO_MATCH_THRESHOLD) {
  if (!company || !text) return { project: null, hint: '' };
  const idx = state.aliasIndex.get(company.id);
  let best = null;
  for (const project of company.projects || []) {
    const keys = [
      { k: project.name },
      { k: project.id },
      ...(idx?.projects.get(project.id) || []).map(k => ({ k })),
    ];
    const { score, key } = bestKeyScore(text, keys);
    if (score >= threshold && (!best || score > best.score)) best = { project, key };
  }
  if (best) {
    const keyText = best.key?.k ? normalize(best.key.k) : '';
    const viaAlias = keyText && keyText !== normalize(best.project.name) && keyText !== normalize(best.project.id);
    return {
      project: best.project,
      hint: viaAlias ? `已按别名「${best.key.k}」匹配项目「${best.project.name}」` : '',
    };
  }
  for (const extra of idx?.extra || []) {
    const { score, key } = bestKeyScore(text, [{ k: extra.name }, ...extra.aliases.map(k => ({ k }))]);
    if (score >= threshold) {
      return {
        project: null,
        hint: `「${text}」接近已知项目「${extra.name}」（命中「${key?.k}」），当前公司还没有该项目`,
      };
    }
  }
  return { project: null, hint: '' };
}

function renderProjectOptions(company, projectText, { anon = false } = {}) {
  const idx = state.aliasIndex.get(company?.id);
  projectCombo.setOptions([
    { value: '__none', label: '不关联项目' },
    ...(company?.projects || []).map(project => ({
      value: project.id,
      label: project.name,
      sub: project.id,
      keys: [
        { k: project.name },
        { k: project.id },
        ...(idx?.projects.get(project.id) || []).map(k => ({ k })),
      ],
    })),
    { value: '__anon', label: '匿名项目', sub: '不公开项目名，公司页归入匿名项目' },
    { value: '__new', label: '＋ 新建项目' },
  ]);

  // M4·FE-5：用户勾了「不公开项目名」或审核员判断不宜公开 → 归入匿名项目
  if (anon) {
    projectCombo.setValue('__anon');
    newProjectName.value = '';
    newProjectId.dataset.touched = '';
    newProjectId.value = '';
    newProjectStatus.value = 'unknown';
    toggleNewProject();
    return '';
  }

  const { project: matched, hint } = matchProject(company, projectText);
  const value = matched ? matched.id : (projectText ? '__new' : '__none');
  projectCombo.setValue(value, matched ? matched.name : projectText);
  newProjectName.value = value === '__new' ? projectText : '';
  newProjectId.dataset.touched = '';
  newProjectId.value = newProjectName.value.trim() ? `p_${autoSlug(newProjectName.value)}` : '';
  newProjectStatus.value = 'unknown';
  toggleNewProject();
  return hint;
}

function handleCompanySelect(value, { query = '', projectName = '' } = {}) {
  if (value === '__new') {
    const text = query.trim();
    if (text) newCompanyName.value = text;
    newCompanySlug.dataset.touched = '';
    newCompanyId.dataset.touched = '';
    syncCompanyFields();
    toggleNewCompany();
    if (matchCompanyByName()) return;
    renderProjectOptions(null, '');
    return;
  }
  toggleNewCompany();
  renderProjectOptions(state.companies.get(value) || null, projectName);
}

function handleCompanyBlur(text) {
  const value = companyCombo.value;
  const query = text.trim();
  if (value !== '__new' && query === companyCombo.labelOf(value)) return;
  if (!query) {
    companyCombo.setValue(value);
    return;
  }
  if (value === '__new' && query === newCompanyName.value.trim()) return;

  // 搜了但没点：命中足够可信就自动选中，否则按新建公司处理
  const matched = matchCompany(query, 90);
  if (matched) {
    companyCombo.setValue(matched.company.id);
    toggleNewCompany();
    renderProjectOptions(matched.company, '');
    setStatus(detailStatus, `已选择公司「${matched.company.name}」`);
    return;
  }
  companyCombo.setValue('__new', query);
  newCompanyName.value = query;
  newCompanySlug.dataset.touched = '';
  newCompanyId.dataset.touched = '';
  syncCompanyFields();
  toggleNewCompany();
  if (!matchCompanyByName()) renderProjectOptions(null, '');
}

function handleProjectSelect(value, { query = '' } = {}) {
  if (value === '__new') {
    const text = query.trim();
    if (text) newProjectName.value = text;
    newProjectId.dataset.touched = '';
    syncProjectId();
    toggleNewProject();
    matchProjectByName();
    return;
  }
  toggleNewProject();
}

function handleProjectBlur(text) {
  const value = projectCombo.value;
  const query = text.trim();
  if (value !== '__new' && query === projectCombo.labelOf(value)) return;
  if (!query) {
    projectCombo.setValue(value);
    return;
  }
  if (value === '__new' && query === newProjectName.value.trim()) return;

  const company = state.companies.get(companyCombo.value);
  const { project: matched } = matchProject(company, query, 90);
  if (matched) {
    projectCombo.setValue(matched.id);
    toggleNewProject();
    setStatus(detailStatus, `已选择项目「${matched.name}」`);
    return;
  }
  projectCombo.setValue('__new', query);
  newProjectName.value = query;
  newProjectId.dataset.touched = '';
  syncProjectId();
  toggleNewProject();
  matchProjectByName();
}

function renderDetail(item) {
  const view = item.view;
  changeDetail.hidden = true;
  detailEmpty.hidden = true;
  reviewForm.hidden = false;
  setStatus(detailStatus, '');

  summaryEl.textContent = [
    `提交编号：${view.submissionId}`,
    `公司原文：${view.company || '—'}`,
    `项目原文：${view.project || '—'}`,
    `评分：${view.score}`,
    `提交时间：${beijingDateTime(view.submittedAt)}`,
    view.wish ? `希望被吐槽：${view.wish}` : '',
    view.flags.length ? `风控标记：${view.flags.join(', ')}` : '',
    `正文：${view.comment}`,
  ].filter(Boolean).join('\n');

  companyCombo.setOptions([...state.companies.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    .map(company => ({ value: company.id, label: company.name, sub: company.id, keys: companyKeys(company) })));

  const notes = [];
  let matched = view.companyId ? state.companies.get(view.companyId) : null;
  if (matched) {
    notes.push(`已按提交的公司 ID 匹配「${matched.name}」`);
  } else {
    const found = matchCompany(view.company);
    if (found) {
      matched = found.company;
      const via = found.key?.k && normalize(found.key.k) !== normalize(found.company.name)
        ? `（命中「${found.key.k}」）`
        : '';
      notes.push(`已匹配现有公司「${found.company.name}」${via}`);
    }
  }
  companyCombo.setValue(matched ? matched.id : '__new', matched ? matched.name : view.company);
  toggleNewCompany();

  newCompanyName.value = view.company || '';
  newCompanySlug.dataset.touched = '';
  newCompanySlug.value = autoSlug(newCompanyName.value);
  newCompanyId.dataset.touched = '';
  newCompanyId.value = newCompanySlug.value ? `c_${newCompanySlug.value}` : 'c_';

  const projectHint = renderProjectOptions(matched, view.project, { anon: view.projectHidden });
  if (projectHint) notes.push(projectHint);
  setStatus(detailStatus, notes.join('；'));
  scoreSelect.value = String(view.score || 3);
  titleInput.value = '';
  commentInput.value = view.comment || '';

  tenureSelect.value = view.profile?.tenure || '';
  tagList.querySelectorAll('input').forEach(input => { input.checked = false; });

  resetChecklist();
  clearReviewArtifacts();
  refreshSensitive();
  refreshGate();
  loadPublishedReviews(matched ? matched.id : null);
}

function showEmptyDetail() {
  const changesTab = state.tab === 'changes';
  reviewForm.hidden = true;
  detailEmpty.hidden = changesTab;
  changeDetail.hidden = !changesTab;
  state.selected = null;
  state.selectedId = null;
  state.reviewId = null;
  if (changesTab) {
    state.selectedChangeId = null;
    renderChangeDetail();
  }
  clearReviewArtifacts();
  renderList();
  refreshGate();
}

function selectItem(item) {
  state.selected = item;
  state.selectedId = item.id;
  state.reviewId = newReviewId();
  renderList();
  renderDetail(item);
}

function collectProfile() {
  // M4·FE-6 / 需求决策 4、5：画像只保留在职时长四区间
  const profile = {};
  if (tenureSelect.value) profile.tenure = tenureSelect.value;
  return profile;
}

function collectTags() {
  return [...tagList.querySelectorAll('input:checked')].map(input => input.value);
}

// ── 发布前门禁（M4·FE-1 检查清单 + FE-2 敏感信息） ──────────────────────
function gateBlocked() {
  return state.checked.size < CHECKLIST_COUNT || state.sensitive.hasHard;
}

function refreshGate() {
  const blocked = state.busy || !state.selected || gateBlocked();
  approveButton.disabled = blocked;
  stageButton.disabled = blocked;
  approveButton.textContent = state.busy ? '处理中…' : '通过并发布';
}

function setBusy(busy) {
  state.busy = busy;
  rejectButton.disabled = busy;
  publishBatchButton.disabled = busy || !state.staging.length;
  submitChangesButton.disabled = busy || !state.changes.length;
  loadMoreButton.disabled = busy;
  refreshGate();
}

function clip(text, max = 24) {
  const source = String(text || '').replace(/\s+/g, ' ').trim();
  return source.length > max ? `${source.slice(0, max)}…` : source;
}

function resetChecklist() {
  checklist.querySelectorAll('input.check-item').forEach(input => { input.checked = false; });
  state.checked = new Set();
}

/** 正文预览：命中敏感片段标红（硬）/标黄（软），M4·FE-2 */
function renderCommentPreview() {
  const text = commentInput.value;
  commentPreview.hidden = !text;
  if (!text) {
    commentPreview.replaceChildren();
    return;
  }
  commentPreview.replaceChildren();
  let cursor = 0;
  for (const range of highlightRanges(state.sensitive.hits, text.length)) {
    if (range.start > cursor) commentPreview.append(text.slice(cursor, range.start));
    commentPreview.append(h('mark',
      { class: range.level === 'hard' ? 'hit-hard' : 'hit-soft' },
      text.slice(range.start, range.end)));
    cursor = range.end;
  }
  if (cursor < text.length) commentPreview.append(text.slice(cursor));
}

function refreshSensitive() {
  state.sensitive = scanDraft({ comment: commentInput.value, title: titleInput.value });
  renderCommentPreview();
  const hard = state.sensitive.hits.filter(hit => hit.level === 'hard');
  const soft = state.sensitive.hits.filter(hit => hit.level === 'soft');
  const parts = [];
  if (hard.length) parts.push(`禁止发布：${hard.map(hit => `${hit.field}有${hit.type}「${clip(hit.fragment)}」`).join('、')}`);
  if (soft.length) parts.push(`提醒：${soft.map(hit => `${hit.field}疑似${hit.type}「${clip(hit.fragment)}」`)}`);
  setStatus(sensitiveStatus, parts.join('；') || '');
  sensitiveStatus.classList.toggle('blocked', Boolean(hard.length));
  sensitiveStatus.classList.toggle('warn', !hard.length && Boolean(soft.length));
  refreshGate();
}

/** 当前公司的相似度候选：已发布评价（GitHub 加载）+ 本地暂存中同公司的条目 */
function similarCandidates(companyId) {
  const published = (state.publishedReviews.get(companyId) || [])
    .map(review => ({ id: review.id, text: review.comment, tag: '已发布' }));
  const staged = state.staging
    .filter(entry => entry.company.id === companyId)
    .map(entry => ({ id: entry.review.id, text: entry.review.comment, tag: '暂存' }));
  return [...published, ...staged];
}

function renderSimilarNow() {
  const companyId = state.companies.has(companyCombo.value) ? companyCombo.value : null;
  const known = companyId && (state.publishedReviews.has(companyId) || !state.reviewPaths.get(companyId)?.length);
  if (!companyId || !known || !state.reviewPaths.get(companyId)?.length) {
    similarBox.hidden = true;
    similarBox.replaceChildren();
    return;
  }
  const hits = findSimilar(commentInput.value, similarCandidates(companyId), { threshold: SIMILAR_THRESHOLD });
  if (!hits.length) {
    similarBox.hidden = true;
    similarBox.replaceChildren();
    return;
  }
  similarBox.hidden = false;
  similarBox.replaceChildren(
    h('div', { class: 'similar-title' }, '⚠ 可能与已有评价重复（可继续发布，请人工确认）'),
    h('ul', {}, ...hits.map(({ item, score }) => h('li', {},
      `${item.tag} ${item.id} · 相似度 ${Math.round(score * 100)}% · 「${clip(item.text, 40)}」`))),
  );
}

/** 拉取同公司已发布评价正文用于相似度对比，结果按公司缓存 */
async function loadPublishedReviews(companyId) {
  const token = ++state.similarToken;
  if (!companyId || !state.reviewPaths.get(companyId)?.length) {
    renderSimilarNow();
    return;
  }
  try {
    if (!state.publishedReviews.has(companyId)) {
      const files = await Promise.all(state.reviewPaths.get(companyId).map(async path => {
        const file = await state.client.getFile(config.owner, config.publicRepo, path, config.publicBranch);
        return file ? parseJson(file.content, path) : null;
      }));
      state.publishedReviews.set(companyId, files.filter(Boolean)
        .map(review => ({ id: review.id, comment: review.comment || '', title: review.title || '' })));
    }
  } catch {
    // 相似度对比失败不阻塞审核
  }
  if (token === state.similarToken) renderSimilarNow();
}

function resetRejectPanel() {
  rejectPanel.hidden = true;
  rejectReason.value = '';
  rejectNote.value = '';
  rejectNoteRow.hidden = true;
}

function clearReviewArtifacts() {
  state.checked = new Set();
  state.sensitive = { hits: [], hasHard: false, hasSoft: false };
  state.similarToken += 1;
  commentPreview.hidden = true;
  commentPreview.replaceChildren();
  setStatus(sensitiveStatus, '');
  sensitiveStatus.classList.remove('blocked', 'warn');
  similarBox.hidden = true;
  similarBox.replaceChildren();
  resetRejectPanel();
}

async function loadAliases() {
  try {
    const response = await fetch('/lib/aliases.json');
    if (!response.ok) return;
    const data = await response.json();
    if (Array.isArray(data?.companies)) state.library.companies = data.companies;
    if (Array.isArray(data?.projects)) state.library.projects = data.projects;
  } catch {
    // 别名库缺失或损坏时退回纯名称匹配，不阻塞审核
  }
}

async function loadData() {
  const { client, api } = state;
  setStatus(globalStatus, '正在加载数据…');

  const [taxonomyFile, companyTree, pendingResult, , summary] = await Promise.all([
    client.getFile(config.owner, config.publicRepo, config.taxonomyPath, config.publicBranch),
    client.getTree(config.owner, config.publicRepo, config.publicBranch),
    api.listPending(config.maxPending, 0),
    loadAliases(),
    api.summary(),
  ]);
  if (!taxonomyFile) throw new Error('公开仓缺少 taxonomy.json');

  state.taxonomy = parseJson(taxonomyFile.content, config.taxonomyPath);
  renderTaxonomyOptions();

  const companyPaths = (companyTree.tree || [])
    .filter(item => item.type === 'blob' && item.path.startsWith(`${config.companiesDir}/`) && item.path.endsWith('.json'))
    .map(item => item.path);
  const companyFiles = await Promise.all(companyPaths.map(async path => {
    const file = await client.getFile(config.owner, config.publicRepo, path, config.publicBranch);
    return file ? parseJson(file.content, path) : null;
  }));
  state.companies = new Map(companyFiles.filter(Boolean).map(company => [company.id, company]));
  state.aliasIndex = buildAliasIndex(state.companies, state.library);

  // 记录每家公司已发布评价的文件路径，供相似度对比（M4·FE-3）按需拉取
  const reviewPaths = new Map();
  (companyTree.tree || []).forEach(item => {
    if (item.type !== 'blob' || !item.path.startsWith(`${config.reviewsDir}/`) || !item.path.endsWith('.json')) return;
    const companyId = item.path.split('/')[2];
    if (!companyId) return;
    if (!reviewPaths.has(companyId)) reviewPaths.set(companyId, []);
    reviewPaths.get(companyId).push(item.path);
  });
  state.reviewPaths = reviewPaths;
  state.publishedReviews = new Map();

  state.pending = (pendingResult.items || [])
    .map(item => {
      const view = parseSubmission(item.submission);
      return view ? { id: item.id, raw: item.submission, view } : null;
    })
    .filter(Boolean)
    .sort((a, b) => (b.raw.submittedAt || '').localeCompare(a.raw.submittedAt || ''));
  state.pendingTotal = pendingResult.total || 0;
  state.changes = loadChanges();
  state.selectedChangeId = null;
  state.counts = {
    pending: state.pendingTotal,
    revisions: summary.revisions || 0,
    requests: summary.requests || 0,
    contacts: summary.contacts || 0,
    changes: state.changes.length,
  };
  renderOverview();
  state.selected = null;
  state.selectedId = null;
  state.reviewId = null;
  showEmptyDetail();
  renderList();
}

async function loadMore() {
  if (state.busy || state.pending.length >= state.pendingTotal) return;
  setBusy(true);
  setStatus(globalStatus, '正在加载更多…');
  try {
    const result = await state.api.listPending(config.maxPending, state.pending.length);
    const existing = new Set(state.pending.map(item => item.id));
    const extra = (result.items || [])
      .map(item => {
        const view = parseSubmission(item.submission);
        return view ? { id: item.id, raw: item.submission, view } : null;
      })
      .filter(item => item && !existing.has(item.id));
    state.pending = [...state.pending, ...extra]
      .sort((a, b) => (b.raw.submittedAt || '').localeCompare(a.raw.submittedAt || ''));
    state.pendingTotal = result.total || state.pendingTotal;
    renderList();
    setStatus(globalStatus, '');
  } catch (error) {
    setStatus(globalStatus, describeError(error), true);
  } finally {
    setBusy(false);
  }
}

async function signIn(token, { silent = false } = {}) {
  if (!token) {
    clearSession();
    showLogin();
    return;
  }
  const cached = silent ? getSession() : null;
  let authenticated = Boolean(cached);
  showBoot(cached
    ? '正在加载审核数据…'
    : (silent ? '正在验证登录状态，无需重新输入 token…' : '正在登录…'));
  try {
    const client = createClient(token);
    const api = createApi(token);
    let login = cached?.login || '';
    if (!cached) {
      const me = await api.me();
      login = me.login;
      authenticated = true;
      setSession(login);
    }

    setToken(token);
    state.client = client;
    state.api = api;
    userLabel.textContent = login ? `@${login}` : '';
    showBoot('登录有效，正在加载审核数据…');
    await loadData();
    startOverviewPolling();

    showApp();
    setStatus(loginStatus, '');
    setStatus(globalStatus, `已加载 ${state.pending.length} 条待审提交`);
  } catch (error) {
    state.client = null;
    state.api = null;
    if (error.status === 401) {
      clearToken();
      clearSession();
      showLogin(describeError(error));
      return;
    }
    if (!silent && !authenticated) {
      showLogin(describeError(error));
      return;
    }
    showBoot(describeError(error), { error: true });
  }
}

function signOut(message = '') {
  stopOverviewPolling();
  clearToken();
  clearSession();
  state.client = null;
  state.api = null;
  state.pending = [];
  state.pendingTotal = 0;
  state.counts = { pending: 0, revisions: 0, requests: 0, contacts: 0, changes: 0 };
  renderOverview();
  state.companies = new Map();
  state.aliasIndex = new Map();
  state.selected = null;
  state.selectedId = null;
  state.reviewId = null;
  userLabel.textContent = '';
  pendingList.replaceChildren();
  pendingCount.textContent = '';
  reviewForm.hidden = true;
  detailEmpty.hidden = false;
  showLogin(message);
  setStatus(globalStatus, '');
}

function collectDraft() {
  const projectChoice = projectCombo.value;
  let newProject = null;
  let projectId = '';
  let projectAnonymous = false;
  if (projectChoice === '__new') {
    newProject = {
      id: newProjectId.value.trim(),
      name: newProjectName.value.trim(),
      status: newProjectStatus.value,
    };
    projectId = newProject.id;
  } else if (projectChoice === '__anon') {
    // M4·FE-5：匿名项目，不关联具体项目
    projectAnonymous = true;
  } else if (projectChoice !== '__none') {
    projectId = projectChoice;
  }

  let company;
  if (companyCombo.value === '__new') {
    const companyId = newCompanyId.value.trim();
    if (state.companies.has(companyId)) throw new Error('公司 ID 已存在，请直接选择现有公司');
    company = buildCompany({
      id: companyId,
      slug: newCompanySlug.value.trim(),
      name: newCompanyName.value.trim(),
      project: newProject,
      date: today(),
    });
  } else {
    const base = state.companies.get(companyCombo.value);
    if (!base) throw new Error('未找到公司');
    if (newProject && base.projects.some(project => project.id === newProject.id)) {
      throw new Error('项目 ID 已存在，请直接选择现有项目');
    }
    company = mergeCompany(base, { project: newProject, date: today() });
  }

  const draft = {
    id: state.reviewId,
    companyId: company.id,
    projectId,
    projectAnonymous,
    score: Number(scoreSelect.value),
    title: titleInput.value.trim(),
    comment: commentInput.value.trim(),
    profile: collectProfile(),
    tags: collectTags(),
    publishedAt: today(),
  };

  const errors = [
    ...validateCompany(company),
    ...validateDraft(draft, { taxonomy: state.taxonomy, company }),
  ];
  if (errors.length) throw new Error(errors.join('；'));

  return { review: buildReview(draft), company };
}

function handleStage() {
  if (state.busy || !state.selected) return;
  if (gateBlocked()) {
    setStatus(detailStatus, '请先完成发布前检查清单；正文含敏感信息时需脱敏后再暂存', true);
    return;
  }
  const item = state.selected;
  try {
    const { review, company } = collectDraft();
    state.staging = state.staging.filter(entry => entry.submissionId !== item.id);
    state.staging.push({ submissionId: item.id, review, company, stagedAt: new Date().toISOString() });
    saveStaging();
    showEmptyDetail();
    setStatus(globalStatus, `已暂存 ${review.id}；到「暂存」标签可一次全部发布`);
  } catch (error) {
    setStatus(detailStatus, error.message, true);
  }
}

async function logDeployEvent(result, note) {
  try {
    await state.api.logEvent({ action: 'deploy_showcase', result, note });
  } catch {
    // 部署日志失败不影响主流程
  }
}

async function updateShowcase() {
  if (!localMode) return '';
  try {
    const response = await fetch('/api/local/deploy', { method: 'POST' });
    const data = await response.json().catch(() => ({}));
    const note = data.ok ? '展示站已更新' : (data.message || `HTTP ${response.status}`);
    await logDeployEvent(data.ok ? 'success' : 'failed', note);
    return data.ok ? '；展示站已更新' : `；展示站未更新：${note}`;
  } catch (error) {
    await logDeployEvent('failed', error.message);
    return `；展示站未更新：${error.message}`;
  }
}

async function publishStaged() {
  if (state.busy || !state.staging.length) return;
  setBusy(true);
  setStatus(globalStatus, `正在发布 ${state.staging.length} 条暂存…`);

  try {
    const published = await publishReviews({
      client: state.client,
      config,
      items: state.staging.map(({ review, company }) => ({ review, company })),
    });

    const failures = [];
    const approved = new Set();
    for (const entry of state.staging) {
      try {
        await state.api.approve(entry.submissionId, {
          reviewId: entry.review.id,
          companyId: entry.company.id,
          commitSha: published.commitSha || '',
        });
        approved.add(entry.submissionId);
      } catch (error) {
        failures.push(`${entry.review.id}：${describeError(error)}`);
      }
    }

    state.staging = state.staging.filter(entry => !approved.has(entry.submissionId));
    saveStaging();
    const removed = state.pending.filter(item => approved.has(item.id)).length;
    state.pending = state.pending.filter(item => !approved.has(item.id));
    state.pendingTotal = Math.max(0, state.pendingTotal - removed);
    state.counts.pending = state.pendingTotal;
    renderOverview();
    if (!state.staging.length) state.tab = 'pending';

    let deployNote = '';
    if (approved.size) {
      setStatus(globalStatus, '已写入公开仓，正在更新展示站…');
      deployNote = await updateShowcase();
    }

    showEmptyDetail();
    if (failures.length) {
      setStatus(globalStatus, `已发布 ${approved.size} 条，${failures.length} 条状态记录失败（仍保留在暂存）：${failures.join('；')}`, true);
    } else {
      setStatus(globalStatus, `已发布 ${approved.size} 条${deployNote}`);
    }
  } catch (error) {
    if (error.status === 401) {
      signOut('登录已失效，请重新登录。');
      return;
    }
    setStatus(globalStatus, describeError(error), true);
  } finally {
    setBusy(false);
    renderList();
  }
}

async function handleApprove(event) {
  event.preventDefault();
  if (state.busy || !state.selected) return;
  if (gateBlocked()) {
    setStatus(detailStatus, '请先完成发布前检查清单；正文含敏感信息时需脱敏后再发布', true);
    return;
  }

  const item = state.selected;
  setBusy(true);
  setStatus(detailStatus, '正在发布…');

  try {
    const { review, company } = collectDraft();
    const published = await publishReview({ client: state.client, config, review, company });
    try {
      await state.api.approve(item.id, {
        reviewId: review.id,
        companyId: company.id,
        commitSha: published.commitSha || '',
      });
    } catch (error) {
      throw new Error(`已写入公开仓 ${review.id}，但审核状态记录失败，请重试「通过并发布」。${error.message}`);
    }

    let deployNote = '';
    if (localMode) {
      setStatus(detailStatus, '已通过，正在更新展示站…');
      deployNote = await updateShowcase();
    }

    state.pending = state.pending.filter(entry => entry.id !== item.id);
    state.pendingTotal = Math.max(0, state.pendingTotal - 1);
    state.counts.pending = state.pendingTotal;
    renderOverview();
    showEmptyDetail();
    setStatus(globalStatus, `已发布 ${review.id} → ${review.companyId}${deployNote}`);
  } catch (error) {
    if (error.status === 401) {
      signOut('登录已失效，请重新登录。');
      return;
    }
    setStatus(detailStatus, describeError(error), true);
  } finally {
    setBusy(false);
  }
}

function handleReject() {
  if (state.busy || !state.selected) return;
  rejectPanel.hidden = !rejectPanel.hidden;
  if (!rejectPanel.hidden) rejectReason.focus();
}

async function handleRejectConfirm() {
  if (state.busy || !state.selected) return;
  const item = state.selected;
  const reason = rejectReason.value;
  if (!reason) {
    setStatus(detailStatus, '请选择拒绝原因', true);
    return;
  }
  const note = rejectNote.value.trim();
  if (reason === '其他' && !note) {
    setStatus(detailStatus, '选「其他」时必须填写补充说明', true);
    return;
  }
  const finalReason = reason === '其他' ? `其他：${note}` : reason;

  setBusy(true);
  setStatus(detailStatus, '正在拒绝…');
  try {
    await state.api.reject(item.id, { reason: finalReason });
    state.pending = state.pending.filter(entry => entry.id !== item.id);
    state.pendingTotal = Math.max(0, state.pendingTotal - 1);
    state.counts.pending = state.pendingTotal;
    renderOverview();
    resetRejectPanel();
    showEmptyDetail();
    setStatus(globalStatus, `已拒绝 ${item.raw.submissionId}`);
  } catch (error) {
    if (error.status === 401) {
      signOut('登录已失效，请重新登录。');
      return;
    }
    setStatus(detailStatus, describeError(error), true);
  } finally {
    setBusy(false);
  }
}

loginForm.addEventListener('submit', event => {
  event.preventDefault();
  signIn(tokenInput.value.trim());
});
bootRetry.addEventListener('click', () => {
  const token = getToken();
  if (token) signIn(token, { silent: true });
  else showLogin();
});
bootLogin.addEventListener('click', () => {
  clearToken();
  clearSession();
  showLogin();
  tokenInput.focus();
});

async function triggerRemoteDeploy() {
  try {
    await state.client.dispatchEvent(config.owner, config.publicRepo, 'deploy-site');
    await logDeployEvent('success', '已触发 GitHub Actions 部署');
    setStatus(globalStatus, '已触发 GitHub Actions 部署，通常 1–2 分钟生效；可在 Actions 页面查看进度');
  } catch (error) {
    await logDeployEvent('failed', error.message);
    setStatus(globalStatus, `更新展示站失败：${error.message}`, true);
  }
}

async function deploySite() {
  if (state.busy) return;
  deployButton.disabled = true;
  if (localMode) {
    setStatus(globalStatus, '正在更新展示站…');
    try {
      const response = await fetch('/api/local/deploy', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.message || `HTTP ${response.status}`);
      await logDeployEvent('success', '本地部署成功');
      setStatus(globalStatus, '展示站已更新');
      deployButton.disabled = false;
      return;
    } catch (error) {
      setStatus(globalStatus, `本地部署失败：${error.message}，正在改用 GitHub Actions…`, true);
    }
  }
  await triggerRemoteDeploy();
  deployButton.disabled = false;
}

deployButton.addEventListener('click', deploySite);

logoutButton.addEventListener('click', () => signOut());
refreshButton.addEventListener('click', async () => {
  if (!state.client || state.busy) return;
  refreshButton.disabled = true;
  try {
    await loadData();
    setStatus(globalStatus, `已刷新，共 ${state.pendingTotal} 条待审提交`);
  } catch (error) {
    setStatus(globalStatus, describeError(error), true);
  } finally {
    refreshButton.disabled = false;
  }
});
loadMoreButton.addEventListener('click', loadMore);

overviewPending.addEventListener('click', () => {
  setTab('pending');
  pendingList.scrollIntoView({ block: 'nearest' });
  filterInput.focus();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshOverview();
});
window.addEventListener('focus', () => refreshOverview());
window.addEventListener('pageshow', event => {
  if (event.persisted) refreshOverview();
});

filterInput.addEventListener('input', renderList);
tabPending.addEventListener('click', () => setTab('pending'));
tabStaged.addEventListener('click', () => setTab('staged'));
tabChanges.addEventListener('click', () => setTab('changes'));
stageButton.addEventListener('click', handleStage);
publishBatchButton.addEventListener('click', publishStaged);
submitChangesButton.addEventListener('click', submitDataChanges);
overviewChanges.addEventListener('click', () => setTab('changes'));

window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY) return;
  state.changes = loadChanges();
  renderOverview();
  renderList();
  if (state.tab === 'changes') renderChangeDetail();
});
reviewForm.addEventListener('submit', handleApprove);
rejectButton.addEventListener('click', handleReject);
rejectConfirmButton.addEventListener('click', handleRejectConfirm);
rejectCancelButton.addEventListener('click', resetRejectPanel);
rejectReason.addEventListener('change', () => { rejectNoteRow.hidden = rejectReason.value !== '其他'; });

checklist.addEventListener('change', () => {
  state.checked = new Set([...checklist.querySelectorAll('input.check-item:checked')].map(input => input.value));
  refreshGate();
});
checkAllButton.addEventListener('click', () => {
  checklist.querySelectorAll('input.check-item').forEach(input => { input.checked = true; });
  checklist.dispatchEvent(new Event('change'));
});
commentInput.addEventListener('input', () => {
  refreshSensitive();
  renderSimilarNow();
});
titleInput.addEventListener('input', refreshSensitive);

newCompanyName.addEventListener('input', () => {
  if (matchCompanyByName()) return;
  syncCompanyFields();
});
newCompanySlug.addEventListener('input', () => {
  newCompanySlug.dataset.touched = '1';
  if (newCompanyId.dataset.touched === '1') return;
  newCompanyId.value = newCompanySlug.value ? `c_${newCompanySlug.value}` : 'c_';
});
newCompanyId.addEventListener('input', () => { newCompanyId.dataset.touched = '1'; });
newProjectName.addEventListener('input', () => {
  if (matchProjectByName()) return;
  syncProjectId();
});
newProjectId.addEventListener('input', () => { newProjectId.dataset.touched = '1'; });

const savedToken = getToken();
if (savedToken) signIn(savedToken, { silent: true });
else {
  clearSession();
  showLogin();
}
