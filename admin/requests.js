import { createApi, ApiError } from './lib/api.js';
import { getToken, setToken, clearToken } from './lib/token.js';
import { getSession, setSession, clearSession } from './lib/session.js';
import { createClient } from './lib/github.js';
import { config } from './config.js';
import { h } from './lib/dom.js';
import { beijingDate, beijingDateTime } from './lib/time.js';

const TYPE_LABEL = { deletion: '删除', correction: '更正' };
const STATUS_LABEL = { received: '已收到', processed: '已处理', rejected: '已驳回', handled: '已处理', pending: '待审核', approved: '已通过' };
const TENURE_LABEL = { lt1y: '1 年以内', '1-3y': '1–3 年', '3-5y': '3–5 年', gt5y: '5 年以上' };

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
const tabRevisions = $('#tab-revisions');
const tabRequests = $('#tab-requests');
const tabContacts = $('#tab-contacts');
const refreshButton = $('#refresh-button');
const queueCount = $('#queue-count');
const queueList = $('#queue-list');
const queueDetail = $('#queue-detail');
const globalStatus = $('#global-status');

const state = {
  api: null,
  client: null,
  login: '',
  tab: 'requests',
  items: [],
  selected: null,
  busy: false,
};

const initialTab = new URLSearchParams(location.search).get('tab');
state.tab = initialTab === 'contacts' ? 'contacts' : initialTab === 'requests' ? 'requests' : 'revisions';
tabRevisions.classList.toggle('active', state.tab === 'revisions');
tabRequests.classList.toggle('active', state.tab === 'requests');
tabContacts.classList.toggle('active', state.tab === 'contacts');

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

function describeError(error) {
  if (error instanceof TypeError) return '无法连接审核 API，请确认网络或本地控制台仍在运行。';
  if (error instanceof ApiError || error.status) {
    if (error.status === 401) return 'token 已失效，请重新登录。';
    if (error.status === 403) return error.message || '没有仓库写权限。';
    return error.message || `HTTP ${error.status}`;
  }
  return error.message || '操作失败';
}

function setBusy(busy) {
  state.busy = busy;
  refreshButton.disabled = busy;
}

function setTab(tab) {
  if (state.tab === tab) return;
  state.tab = tab;
  state.selected = null;
  state.items = [];
  tabRevisions.classList.toggle('active', tab === 'revisions');
  tabRequests.classList.toggle('active', tab === 'requests');
  tabContacts.classList.toggle('active', tab === 'contacts');
  queueDetail.replaceChildren(h('div', { class: 'empty' }, '选择左侧一条记录'));
  loadItems().catch(handleError);
}

function renderList() {
  queueList.replaceChildren();
  if (!state.items.length) {
    const empty = state.tab === 'revisions'
      ? '暂无待处理修订'
      : state.tab === 'requests'
        ? '暂无待处理申请'
        : '暂无待处理消息';
    queueList.append(h('p', { class: 'empty' }, empty));
  }
  state.items.forEach(item => {
    let title;
    let meta;
    if (state.tab === 'revisions') {
      title = `修订 · ${item.companyName || item.companyId || item.reviewId}`;
      meta = `评分 ${item.oldScore} → ${item.newScore}`;
    } else if (state.tab === 'requests') {
      title = `${TYPE_LABEL[item.type] || item.type} · ${item.receipt.slice(0, 8)}…`;
      meta = (item.message || '').slice(0, 42);
    } else {
      title = item.contact || '未留联系方式';
      meta = (item.message || '').slice(0, 42);
    }
    queueList.append(h('button', {
      type: 'button',
      class: 'item' + (state.selected?.id === item.id ? ' active' : ''),
      onClick: () => selectItem(item),
    },
      h('div', { class: 'item-head' }, h('strong', {}, title), h('span', {}, beijingDate(item.createdAt))),
      h('div', { class: 'item-meta' }, meta),
    ));
  });
  queueCount.textContent = `共 ${state.items.length} 条`;
}

function field(label, value) {
  return h('p', { class: 'queue-field' }, h('strong', {}, label + '：'), value || '—');
}

function actionButton(label, onClick, className = '') {
  return h('button', { type: 'button', class: className, onClick }, label);
}

function selectItem(item) {
  state.selected = item;
  renderList();
  renderDetail(item);
}

function renderDetail(item) {
  if (state.tab === 'revisions') return renderRevision(item);
  if (state.tab === 'contacts') return renderContact(item);
  return renderRequest(item);
}

function diffRow(label, before, after) {
  return h('tr', {},
    h('th', {}, label),
    h('td', { class: 'diff-from' }, before || '—'),
    h('td', { class: 'diff-to' }, after || '—'),
  );
}

function renderRevision(item) {
  const tenureBefore = TENURE_LABEL[item.oldTenure] || item.oldTenure || '—';
  const tenureAfter = TENURE_LABEL[item.newTenure] || item.newTenure || '—';
  queueDetail.replaceChildren(
    h('h2', {}, '修订申请'),
    field('状态', STATUS_LABEL[item.status] || item.status),
    field('提交时间', beijingDateTime(item.createdAt)),
    field('公司', item.companyName || item.companyId),
    field('项目', item.projectName || '—'),
    field('公司 ID', item.companyId),
    field('评价 ID', item.reviewId),
    h('table', { class: 'diff-table revision-diff' },
      h('thead', {}, h('tr', {}, h('th', {}, '字段'), h('th', {}, '线上版本'), h('th', {}, '修改后'))),
      h('tbody', {},
        diffRow('评分', `${item.oldScore} 星`, `${item.newScore} 星`),
        diffRow('在职时长', tenureBefore, tenureAfter),
        diffRow('正文', item.oldComment, item.newComment),
      ),
    ),
    h('div', { class: 'actions' },
      actionButton('通过修订', () => handleRevisionApprove(item), 'primary'),
      actionButton('拒绝修订', () => handleRevisionReject(item), 'danger'),
    ),
    h('p', { class: 'status', id: 'detail-status', role: 'status' }),
  );
}

async function handleRevisionApprove(item) {
  if (state.busy) return;
  if (!window.confirm('确认通过这条修订？公开评价会立即更新并标记「已更正」。')) return;
  setBusy(true);
  setStatus(detailStatus(), '正在更新公开评价…');
  try {
    const target = await resolveReview(item);
    const review = JSON.parse(target.file.content);
    const nextTenure = item.newTenure || '';
    const alreadyApplied = Number(review.score) === Number(item.newScore) &&
      review.comment === item.newComment &&
      String(review.profile?.tenure || '') === nextTenure;

    let commitSha = '';
    if (!alreadyApplied) {
      const next = {
        ...review,
        score: item.newScore,
        comment: item.newComment,
        revision: Number(review.revision || 1) + 1,
      };
      const profile = { ...(next.profile || {}) };
      if (nextTenure) profile.tenure = nextTenure;
      else delete profile.tenure;
      if (Object.keys(profile).length) next.profile = profile;
      else delete next.profile;

      const updated = await state.client.putFile(config.owner, config.publicRepo, target.path, {
        message: `data: revise ${item.reviewId}`,
        content: JSON.stringify(next, null, 2) + '\n',
        sha: target.file.sha,
        branch: config.publicBranch,
      });
      commitSha = updated?.commit?.sha || '';
    }

    try {
      await state.api.processRevision(item.id, {
        action: 'approve',
        commitSha,
      });
    } catch (error) {
      throw new Error(`已写入公开仓 ${item.reviewId}，但修订状态记录失败，请重试。${error.message}`);
    }
    setStatus(globalStatus, `已通过修订：${item.reviewId}`);
    await loadItems();
  } catch (error) {
    setStatus(detailStatus(), describeError(error), true);
  } finally {
    setBusy(false);
  }
}

async function handleRevisionReject(item) {
  if (state.busy) return;
  const note = window.prompt('填写拒绝修订的说明（必填，只进内部记录）');
  if (note === null) return;
  if (!note.trim()) { setStatus(detailStatus(), '拒绝说明不能为空', true); return; }
  setBusy(true);
  setStatus(detailStatus(), '正在拒绝修订…');
  try {
    await state.api.processRevision(item.id, { action: 'reject', note: note.trim() });
    setStatus(globalStatus, '已拒绝修订');
    await loadItems();
  } catch (error) {
    setStatus(detailStatus(), describeError(error), true);
  } finally {
    setBusy(false);
  }
}

function renderRequest(item) {
  const actions = [];
  if (item.type === 'deletion') {
    actions.push(actionButton('删除公开评价并处理', () => handleDeletion(item)));
  } else {
    actions.push(actionButton('加载并更正正文', () => startCorrection(item)));
  }
  actions.push(actionButton('驳回申请', () => rejectRequest(item), 'danger'));

  queueDetail.replaceChildren(
    h('h2', {}, `${TYPE_LABEL[item.type] || item.type}申请`),
    field('状态', STATUS_LABEL[item.status] || item.status),
    field('回执编号', item.receipt),
    field('评价 ID', item.reviewId),
    field('公司 ID', item.companyId),
    field('提交时间', beijingDateTime(item.createdAt)),
    field('申请原因', item.message),
    h('div', { class: 'actions' }, ...actions),
    h('p', { class: 'status', id: 'detail-status', role: 'status' }),
  );
}

function renderContact(item) {
  queueDetail.replaceChildren(
    h('h2', {}, '联系消息'),
    field('状态', STATUS_LABEL[item.status] || item.status),
    field('提交时间', beijingDateTime(item.createdAt)),
    field('联系方式', item.contact),
    field('内容', item.message),
    h('div', { class: 'actions' }, actionButton('标记已处理', () => handleContact(item))),
    h('p', { class: 'status', id: 'detail-status', role: 'status' }),
  );
}

function detailStatus() {
  return queueDetail.querySelector('#detail-status');
}

async function resolveReview(item) {
  if (!item.reviewId) throw new Error('该申请没有关联评价 ID');
  if (item.companyId) {
    const path = `${config.reviewsDir}/${item.companyId}/${item.reviewId}.json`;
    const file = await state.client.getFile(config.owner, config.publicRepo, path, config.publicBranch);
    if (file) return { path, file, companyId: item.companyId };
  }
  const tree = await state.client.getTree(config.owner, config.publicRepo, config.publicBranch);
  const found = (tree.tree || []).find(entry =>
    entry.type === 'blob' &&
    entry.path.startsWith(`${config.reviewsDir}/`) &&
    entry.path.endsWith(`/${item.reviewId}.json`));
  if (!found) throw new Error('公开仓中找不到该评价文件');
  const companyId = found.path.split('/')[2];
  const file = await state.client.getFile(config.owner, config.publicRepo, found.path, config.publicBranch);
  if (!file) throw new Error('无法读取评价文件');
  return { path: found.path, file, companyId };
}

async function handleDeletion(item) {
  if (state.busy) return;
  if (!window.confirm('确认从公开仓删除这条评价？此操作会立即影响展示站。')) return;
  setBusy(true);
  setStatus(detailStatus(), '正在删除公开评价…');
  try {
    const target = await resolveReview(item);
    let deleted = null;
    try {
      deleted = await state.client.deleteFile(config.owner, config.publicRepo, target.path, {
        message: `data: delete ${item.reviewId}`,
        sha: target.file.sha,
        branch: config.publicBranch,
      });
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    await state.api.processRequest(item.id, {
      action: 'process',
      note: '已删除公开评价',
      reviewId: item.reviewId,
      companyId: target.companyId,
      commitSha: deleted?.commit?.sha || '',
    });
    setStatus(globalStatus, `已删除并处理：${item.reviewId}`);
    await loadItems();
  } catch (error) {
    setStatus(detailStatus(), describeError(error), true);
  } finally {
    setBusy(false);
  }
}

async function startCorrection(item) {
  if (state.busy) return;
  setBusy(true);
  setStatus(detailStatus(), '正在读取公开评价…');
  try {
    const target = await resolveReview(item);
    const review = JSON.parse(target.file.content);
    const textarea = h('textarea', { rows: 8, maxlength: 2000 });
    textarea.value = review.comment || '';
    queueDetail.replaceChildren(
      h('h2', {}, '更正正文'),
      field('回执编号', item.receipt),
      field('评价 ID', item.reviewId),
      h('label', {}, '正文', textarea),
      h('div', { class: 'actions' },
        actionButton('保存更正并处理', async () => {
          const comment = textarea.value.trim();
          if (!comment) { setStatus(detailStatus(), '正文不能为空', true); return; }
          setBusy(true);
          setStatus(detailStatus(), '正在提交更正…');
          try {
            const next = { ...review, comment, revision: Number(review.revision || 1) + 1 };
            const updated = await state.client.putFile(config.owner, config.publicRepo, target.path, {
              message: `data: correct ${item.reviewId}`,
              content: JSON.stringify(next, null, 2) + '\n',
              sha: target.file.sha,
              branch: config.publicBranch,
            });
            await state.api.processRequest(item.id, {
              action: 'process',
              note: '已更正公开评价正文',
              reviewId: item.reviewId,
              companyId: target.companyId,
              commitSha: updated?.commit?.sha || '',
            });
            setStatus(globalStatus, `已更正并处理：${item.reviewId}`);
            await loadItems();
          } catch (error) {
            setStatus(detailStatus(), describeError(error), true);
          } finally {
            setBusy(false);
          }
        }),
        actionButton('取消', () => renderRequest(item), 'ghost'),
      ),
      h('p', { class: 'status', id: 'detail-status', role: 'status' }),
    );
  } catch (error) {
    setStatus(detailStatus(), describeError(error), true);
  } finally {
    setBusy(false);
  }
}

async function rejectRequest(item) {
  if (state.busy) return;
  const note = window.prompt('填写驳回说明（必填）');
  if (note === null) return;
  if (!note.trim()) { setStatus(detailStatus(), '驳回说明不能为空', true); return; }
  setBusy(true);
  setStatus(detailStatus(), '正在驳回…');
  try {
    await state.api.processRequest(item.id, { action: 'reject', note: note.trim() });
    setStatus(globalStatus, `已驳回：${item.receipt.slice(0, 8)}…`);
    await loadItems();
  } catch (error) {
    setStatus(detailStatus(), describeError(error), true);
  } finally {
    setBusy(false);
  }
}

async function handleContact(item) {
  if (state.busy) return;
  const note = window.prompt('处理备注（选填）', '');
  if (note === null) return;
  setBusy(true);
  setStatus(detailStatus(), '正在标记…');
  try {
    await state.api.handleContact(item.id, { note: note.trim() });
    setStatus(globalStatus, '已标记为处理');
    await loadItems();
  } catch (error) {
    setStatus(detailStatus(), describeError(error), true);
  } finally {
    setBusy(false);
  }
}

async function loadItems() {
  if (!state.api) return;
  setStatus(globalStatus, '正在加载…');
  state.selected = null;
  queueDetail.replaceChildren(h('div', { class: 'empty' }, '选择左侧一条记录'));
  state.items = state.tab === 'revisions'
    ? (await state.api.listRevisions('pending')).items || []
    : state.tab === 'requests'
      ? (await state.api.listRequests('received')).items || []
      : (await state.api.listContacts('received')).items || [];
  renderList();
  setStatus(globalStatus, '');
}

function handleError(error) {
  if (error.status === 401) {
    signOut('登录已失效，请重新登录。');
    return;
  }
  setStatus(globalStatus, describeError(error), true);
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
    ? '正在加载队列…'
    : (silent ? '正在验证登录状态，无需重新输入 token…' : '正在登录…'));
  try {
    const api = createApi(token);
    const client = createClient(token);
    let login = cached?.login || '';
    if (!cached) {
      const me = await api.me();
      login = me.login;
      authenticated = true;
      setSession(login);
    }
    setToken(token);
    state.api = api;
    state.client = client;
    state.login = login;
    userLabel.textContent = login ? `@${login}` : '';
    showBoot('登录有效，正在加载队列…');
    await loadItems();
    showApp();
    setStatus(loginStatus, '');
  } catch (error) {
    state.api = null;
    state.client = null;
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
  clearToken();
  clearSession();
  state.api = null;
  state.client = null;
  state.items = [];
  state.selected = null;
  userLabel.textContent = '';
  queueList.replaceChildren();
  queueCount.textContent = '';
  queueDetail.replaceChildren(h('div', { class: 'empty' }, '选择左侧一条记录'));
  showLogin(message);
  setStatus(globalStatus, '');
}

loginForm.addEventListener('submit', event => {
  event.preventDefault();
  signIn(tokenInput.value.trim());
});
logoutButton.addEventListener('click', () => signOut());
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
tabRevisions.addEventListener('click', () => setTab('revisions'));
tabRequests.addEventListener('click', () => setTab('requests'));
tabContacts.addEventListener('click', () => setTab('contacts'));
refreshButton.addEventListener('click', () => loadItems().catch(handleError));

const saved = getToken();
if (saved) signIn(saved, { silent: true });
else {
  clearSession();
  showLogin();
}
