import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type {
  AccountPlan,
  AccountRecord,
  AccountStatus,
  AccountStoreState,
  ImportMode,
} from '../shared/types.js';
import './styles.css';

const PLAN_LABELS: Record<AccountPlan, string> = {
  free: 'Free',
  pro: 'Pro',
  ultra: 'Ultra',
  team: 'Team',
  enterprise: 'Enterprise',
  custom: 'Custom',
};

const STATUS_LABELS: Record<AccountStatus, string> = {
  active: '使用中',
  standby: '待命',
  limited: '受限',
  archived: '归档',
};

interface UiState {
  store: AccountStoreState;
  loading: boolean;
  busy: boolean;
  search: string;
  statusFilter: 'all' | AccountStatus;
  planFilter: 'all' | AccountPlan;
  editingAccount: AccountRecord | null;
  showFormModal: boolean;
  showBackupModal: boolean;
  backupTab: 'export' | 'import';
  exportJsonText: string;
  importJsonText: string;
  importMode: ImportMode;
  modalError: string;
  confirmDeleteId: string | null;
  toast: { text: string; isError: boolean } | null;
}

const uiState: UiState = {
  store: {
    schemaVersion: 1,
    activeAccountId: null,
    updatedAt: '',
    accounts: [],
  },
  loading: true,
  busy: false,
  search: '',
  statusFilter: 'all',
  planFilter: 'all',
  editingAccount: null,
  showFormModal: false,
  showBackupModal: false,
  backupTab: 'export',
  exportJsonText: '',
  importJsonText: '',
  importMode: 'merge',
  modalError: '',
  confirmDeleteId: null,
  toast: null,
};

let toastTimer: number | undefined;
const app = new App({ name: 'Jarvis', version: '0.1.0' }, {});

function showToast(text: string, isError = false) {
  uiState.toast = { text, isError };
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    uiState.toast = null;
    render();
  }, 2600);
  render();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '从未标记';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function extractStoreState(payload: unknown): AccountStoreState | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (Array.isArray(obj.accounts)) {
    return obj as unknown as AccountStoreState;
  }
  if (obj.state && typeof obj.state === 'object') {
    const nested = obj.state as Record<string, unknown>;
    if (Array.isArray(nested.accounts)) {
      return nested as unknown as AccountStoreState;
    }
  }
  return null;
}

function applyHostContext(ctx?: McpUiHostContext) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

async function copyText(text: string, successMessage = '已复制到剪贴板') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    showToast(successMessage);
  } catch {
    showToast('复制失败，请手动选中复制', true);
  }
}

function getToolErrorMessage(result: { isError?: boolean; content?: Array<{ type?: string; text?: string }> }): string {
  const firstText = result.content?.find((c) => typeof c?.text === 'string')?.text;
  return firstText || '工具执行失败';
}

async function callServerTool(name: string, args: Record<string, unknown>) {
  uiState.busy = true;
  render();
  try {
    const result = await app.callServerTool({ name, arguments: args });
    if (result.isError) {
      throw new Error(getToolErrorMessage(result));
    }
    const nextStore = extractStoreState(result.structuredContent);
    if (nextStore) {
      uiState.store = nextStore;
    }
    return result;
  } finally {
    uiState.busy = false;
    uiState.loading = false;
    render();
  }
}

async function refreshAccounts() {
  try {
    await callServerTool('jarvis_list_accounts', {});
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), true);
  }
}

function getFilteredAccounts(): AccountRecord[] {
  const q = uiState.search.trim().toLowerCase();
  return uiState.store.accounts.filter((acc) => {
    if (uiState.statusFilter !== 'all' && acc.status !== uiState.statusFilter) return false;
    if (uiState.planFilter !== 'all' && acc.plan !== uiState.planFilter) return false;
    if (!q) return true;
    const haystack = [acc.email, acc.label, acc.plan, acc.status, acc.notes, ...acc.tags]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

function openCreateModal() {
  uiState.editingAccount = null;
  uiState.modalError = '';
  uiState.showFormModal = true;
  render();
}

function openEditModal(id: string) {
  const account = uiState.store.accounts.find((a) => a.id === id) ?? null;
  if (!account) return;
  uiState.editingAccount = account;
  uiState.modalError = '';
  uiState.showFormModal = true;
  render();
}

async function openBackupModal(tab: 'export' | 'import' = 'export') {
  uiState.backupTab = tab;
  uiState.modalError = '';
  uiState.showBackupModal = true;
  render();
  if (tab === 'export') {
    await loadExportPreview();
  }
}

async function loadExportPreview() {
  try {
    const res = await callServerTool('jarvis_export_accounts', {});
    uiState.exportJsonText = JSON.stringify(res.structuredContent ?? {}, null, 2);
  } catch (error) {
    uiState.modalError = error instanceof Error ? error.message : String(error);
  }
  render();
}

function downloadExportJson() {
  if (!uiState.exportJsonText) return;
  const blob = new Blob([uiState.exportJsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `jarvis-accounts-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('已下载备份文件');
}

function renderFormModal(): string {
  if (!uiState.showFormModal) return '';
  const editing = uiState.editingAccount;
  const title = editing ? '编辑账号记录' : '新增账号记录';
  const email = editing ? escapeHtml(editing.email) : '';
  const label = editing ? escapeHtml(editing.label) : '';
  const plan = editing?.plan ?? 'pro';
  const status = editing?.status ?? 'standby';
  const tags = editing ? escapeHtml(editing.tags.join(', ')) : '';
  const notes = editing ? escapeHtml(editing.notes) : '';

  return `
    <div class="modal-backdrop" data-close-modal="form">
      <div class="modal" role="dialog" aria-modal="true" aria-label="${title}">
        <div class="modal-head">
          <h2>${title}</h2>
          <button class="btn btn-sm" type="button" data-action="close-modals">关闭</button>
        </div>
        ${uiState.modalError ? `<div class="error-banner">${escapeHtml(uiState.modalError)}</div>` : ''}
        <form id="account-form" class="form-grid">
          <div class="field">
            <label for="f-email">账号邮箱 *</label>
            <input id="f-email" class="input" name="email" type="email" required placeholder="name@example.com" value="${email}" />
          </div>
          <div class="field">
            <label for="f-label">别名 / 备注名</label>
            <input id="f-label" class="input" name="label" type="text" placeholder="例如：主力 Pro、工作备用号" value="${label}" />
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="f-plan">订阅套餐</label>
              <select id="f-plan" class="select" name="plan">
                ${(Object.keys(PLAN_LABELS) as AccountPlan[])
                  .map(
                    (key) =>
                      `<option value="${key}" ${plan === key ? 'selected' : ''}>${PLAN_LABELS[key]}</option>`,
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="f-status">当前状态</label>
              <select id="f-status" class="select" name="status">
                ${(Object.keys(STATUS_LABELS) as AccountStatus[])
                  .map(
                    (key) =>
                      `<option value="${key}" ${status === key ? 'selected' : ''}>${STATUS_LABELS[key]}</option>`,
                  )
                  .join('')}
              </select>
            </div>
          </div>
          <div class="field">
            <label for="f-tags">标签（英文或中文逗号分隔）</label>
            <input id="f-tags" class="input" name="tags" type="text" placeholder="主力, 团队, 备用" value="${tags}" />
          </div>
          <div class="field">
            <label for="f-notes">备注</label>
            <textarea id="f-notes" class="textarea" name="notes" rows="3" placeholder="记录用途、配额周期说明或切换提示">${notes}</textarea>
          </div>
          <div class="modal-foot">
            <button class="btn" type="button" data-action="close-modals">取消</button>
            <button class="btn btn-primary" type="submit" ${uiState.busy ? 'disabled' : ''}>保存账号</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderBackupModal(): string {
  if (!uiState.showBackupModal) return '';
  return `
    <div class="modal-backdrop" data-close-modal="backup">
      <div class="modal" role="dialog" aria-modal="true" aria-label="导入与导出 JSON 备份">
        <div class="modal-head">
          <h2>导入 / 导出 JSON 备份</h2>
          <button class="btn btn-sm" type="button" data-action="close-modals">关闭</button>
        </div>
        <div class="tabs">
          <button class="pill ${uiState.backupTab === 'export' ? 'is-active' : ''}" type="button" data-action="switch-backup-tab" data-tab="export">导出备份</button>
          <button class="pill ${uiState.backupTab === 'import' ? 'is-active' : ''}" type="button" data-action="switch-backup-tab" data-tab="import">导入备份</button>
        </div>
        ${uiState.modalError ? `<div class="error-banner">${escapeHtml(uiState.modalError)}</div>` : ''}
        ${
          uiState.backupTab === 'export'
            ? `
          <div class="form-grid">
            <div class="field">
              <label for="export-preview">当前台账 JSON（仅包含非敏感台账元数据）</label>
              <textarea id="export-preview" class="textarea" rows="12" readonly>${escapeHtml(uiState.exportJsonText)}</textarea>
            </div>
            <div class="modal-foot">
              <button class="btn" type="button" data-action="copy-export">复制 JSON</button>
              <button class="btn btn-primary" type="button" data-action="download-export">下载 .json 文件</button>
            </div>
          </div>
        `
            : `
          <form id="import-form" class="form-grid">
            <div class="field">
              <label for="import-file">从本地文件读取 .json</label>
              <input id="import-file" class="input" type="file" accept=".json,application/json" />
            </div>
            <div class="field">
              <label for="import-mode">导入策略</label>
              <select id="import-mode" class="select" name="mode">
                <option value="merge" ${uiState.importMode === 'merge' ? 'selected' : ''}>合并（按 ID / 邮箱去重更新）</option>
                <option value="replace" ${uiState.importMode === 'replace' ? 'selected' : ''}>覆盖全部现有台账</option>
              </select>
            </div>
            <div class="field">
              <label for="import-json">或直接粘贴备份 JSON</label>
              <textarea id="import-json" class="textarea" name="payload" rows="10" placeholder='{"schemaVersion": 1, "accounts": [...]}'>${escapeHtml(uiState.importJsonText)}</textarea>
            </div>
            <div class="modal-foot">
              <button class="btn" type="button" data-action="close-modals">取消</button>
              <button class="btn btn-primary" type="submit" ${uiState.busy ? 'disabled' : ''}>执行导入</button>
            </div>
          </form>
        `
        }
      </div>
    </div>
  `;
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  const { accounts, activeAccountId } = uiState.store;
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;
  const standbyCount = accounts.filter((a) => a.status === 'standby').length;
  const limitedOrArchivedCount = accounts.filter(
    (a) => a.status === 'limited' || a.status === 'archived',
  ).length;
  const filtered = getFilteredAccounts();

  root.innerHTML = `
    <div class="page">
      <header class="header">
        <div class="brand">
          <div class="brand-mark">J</div>
          <div>
            <h1 class="title">Jarvis 账号台账</h1>
            <p class="subtitle">仅保存本地台账元数据，不读取系统凭证；实际切号请在 Antigravity 官方账号菜单完成。</p>
          </div>
        </div>
        <div class="header-actions">
          <button class="btn" type="button" data-action="refresh" ${uiState.busy ? 'disabled' : ''}>刷新</button>
          <button class="btn" type="button" data-action="open-backup" ${uiState.busy ? 'disabled' : ''}>导入 / 导出 JSON</button>
          <button class="btn btn-primary" type="button" data-action="open-create" ${uiState.busy ? 'disabled' : ''}>+ 新增账号</button>
        </div>
      </header>

      <section class="summary-grid">
        <div class="summary-card">
          <div class="summary-label">总账号数</div>
          <div class="summary-value">${accounts.length}</div>
        </div>
        <div class="summary-card">
          <div class="summary-label">当前标记账号</div>
          <div class="summary-active">
            <span class="summary-active-text" title="${activeAccount ? escapeHtml(activeAccount.email) : ''}">
              ${activeAccount ? escapeHtml(activeAccount.label || activeAccount.email) : '未标记'}
            </span>
            ${
              activeAccount
                ? `<button class="btn btn-sm" type="button" data-action="copy-email" data-email="${escapeHtml(activeAccount.email)}">复制邮箱</button>`
                : ''
            }
          </div>
        </div>
        <div class="summary-card">
          <div class="summary-label">待命可用</div>
          <div class="summary-value">${standbyCount}</div>
        </div>
        <div class="summary-card">
          <div class="summary-label">受限 / 归档</div>
          <div class="summary-value">${limitedOrArchivedCount}</div>
        </div>
      </section>

      <section class="toolbar">
        <div class="toolbar-left">
          <input
            id="search-box"
            class="input search-input"
            type="search"
            placeholder="搜索邮箱、别名、标签或备注…"
            value="${escapeHtml(uiState.search)}"
          />
          <select id="plan-filter" class="select plan-select" aria-label="按套餐筛选">
            <option value="all" ${uiState.planFilter === 'all' ? 'selected' : ''}>全部套餐</option>
            ${(Object.keys(PLAN_LABELS) as AccountPlan[])
              .map(
                (key) =>
                  `<option value="${key}" ${uiState.planFilter === key ? 'selected' : ''}>${PLAN_LABELS[key]}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="pills">
          ${(['all', 'active', 'standby', 'limited', 'archived'] as const)
            .map((key) => {
              const label = key === 'all' ? '全部状态' : STATUS_LABELS[key];
              return `<button class="pill ${uiState.statusFilter === key ? 'is-active' : ''}" type="button" data-action="filter-status" data-status="${key}">${label}</button>`;
            })
            .join('')}
        </div>
      </section>

      ${
        uiState.loading
          ? `<div class="empty-state"><h3>正在加载账号台账…</h3><p>正在与 Jarvis 本地 MCP 服务同步数据。</p></div>`
          : filtered.length === 0
            ? `<div class="empty-state">
                <h3>${accounts.length === 0 ? '还没有记录任何账号' : '没有匹配的账号记录'}</h3>
                <p>${accounts.length === 0 ? '点击右上角“新增账号”或“导入 / 导出 JSON”开始整理你的账号台账。' : '尝试调整搜索关键词或状态筛选条件。'}</p>
                ${
                  accounts.length === 0
                    ? `<button class="btn btn-primary" type="button" data-action="open-create">+ 新增第一个账号</button>`
                    : ''
                }
              </div>`
            : `<section class="account-list">
                ${filtered
                  .map((acc) => {
                    const isCurrent = acc.id === activeAccountId;
                    const confirming = uiState.confirmDeleteId === acc.id;
                    return `
                      <article class="card ${isCurrent ? 'is-current' : ''}">
                        <div class="card-head">
                          <div>
                            <div class="card-title-row">
                              <span class="card-label">${escapeHtml(acc.label || acc.email)}</span>
                              ${isCurrent ? '<span class="badge badge-current">当前标记</span>' : ''}
                            </div>
                            <div class="email">${escapeHtml(acc.email)}</div>
                          </div>
                          <div class="badges">
                            <span class="badge">${PLAN_LABELS[acc.plan]}</span>
                            <span class="badge badge-status-${acc.status}">${STATUS_LABELS[acc.status]}</span>
                          </div>
                        </div>
                        ${
                          acc.tags.length > 0
                            ? `<div class="tags">${acc.tags.map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join('')}</div>`
                            : ''
                        }
                        ${acc.notes ? `<div class="notes">${escapeHtml(acc.notes)}</div>` : ''}
                        <div class="meta-line">最近标记：${escapeHtml(formatTime(acc.lastUsedAt))} · 更新于：${escapeHtml(formatTime(acc.updatedAt))}</div>
                        <div class="card-actions">
                          <button class="btn btn-sm ${isCurrent ? '' : 'btn-primary'}" type="button" data-action="toggle-active" data-id="${escapeHtml(acc.id)}" ${uiState.busy ? 'disabled' : ''}>
                            ${isCurrent ? '取消当前' : '设为当前'}
                          </button>
                          <button class="btn btn-sm" type="button" data-action="copy-email" data-email="${escapeHtml(acc.email)}">复制邮箱</button>
                          <button class="btn btn-sm" type="button" data-action="edit" data-id="${escapeHtml(acc.id)}" ${uiState.busy ? 'disabled' : ''}>编辑</button>
                          <button class="btn btn-sm btn-danger" type="button" data-action="delete" data-id="${escapeHtml(acc.id)}" ${uiState.busy ? 'disabled' : ''}>
                            ${confirming ? '确认删除？' : '删除'}
                          </button>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </section>`
      }
    </div>
    ${renderFormModal()}
    ${renderBackupModal()}
    ${uiState.toast ? `<div class="toast ${uiState.toast.isError ? 'is-error' : ''}">${escapeHtml(uiState.toast.text)}</div>` : ''}
  `;

  bindDomEvents();
}

function bindDomEvents() {
  const searchInput = document.getElementById('search-box') as HTMLInputElement | null;
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const caret = searchInput.selectionStart;
      uiState.search = searchInput.value;
      render();
      const next = document.getElementById('search-box') as HTMLInputElement | null;
      if (next) {
        next.focus();
        if (caret !== null) next.setSelectionRange(caret, caret);
      }
    });
  }

  const planSelect = document.getElementById('plan-filter') as HTMLSelectElement | null;
  if (planSelect) {
    planSelect.addEventListener('change', () => {
      uiState.planFilter = planSelect.value as 'all' | AccountPlan;
      render();
    });
  }

  const accountForm = document.getElementById('account-form') as HTMLFormElement | null;
  if (accountForm) {
    accountForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(accountForm);
      const email = String(formData.get('email') ?? '').trim();
      if (!email) {
        uiState.modalError = '请输入账号邮箱';
        render();
        return;
      }
      try {
        await callServerTool('jarvis_upsert_account', {
          ...(uiState.editingAccount ? { id: uiState.editingAccount.id } : {}),
          email,
          label: String(formData.get('label') ?? '').trim(),
          plan: String(formData.get('plan') ?? 'pro'),
          status: String(formData.get('status') ?? 'standby'),
          tags: String(formData.get('tags') ?? ''),
          notes: String(formData.get('notes') ?? ''),
        });
        uiState.showFormModal = false;
        uiState.editingAccount = null;
        uiState.modalError = '';
        showToast('账号已保存');
      } catch (error) {
        uiState.modalError = error instanceof Error ? error.message : String(error);
        render();
      }
    });
  }

  const importFile = document.getElementById('import-file') as HTMLInputElement | null;
  if (importFile) {
    importFile.addEventListener('change', () => {
      const file = importFile.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        uiState.importJsonText = typeof reader.result === 'string' ? reader.result : '';
        uiState.modalError = '';
        render();
      };
      reader.onerror = () => {
        uiState.modalError = '读取本地 JSON 文件失败';
        render();
      };
      reader.readAsText(file, 'utf8');
    });
  }

  const importMode = document.getElementById('import-mode') as HTMLSelectElement | null;
  if (importMode) {
    importMode.addEventListener('change', () => {
      uiState.importMode = importMode.value as ImportMode;
    });
  }

  const importTextarea = document.getElementById('import-json') as HTMLTextAreaElement | null;
  if (importTextarea) {
    importTextarea.addEventListener('input', () => {
      uiState.importJsonText = importTextarea.value;
    });
  }

  const importForm = document.getElementById('import-form') as HTMLFormElement | null;
  if (importForm) {
    importForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const raw = uiState.importJsonText.trim();
      if (!raw) {
        uiState.modalError = '请先粘贴 JSON 内容或选择本地备份文件';
        render();
        return;
      }
      try {
        const res = await callServerTool('jarvis_import_accounts', {
          payload: raw,
          mode: uiState.importMode,
        });
        const info = res.structuredContent as { importedCount?: number; updatedCount?: number } | undefined;
        uiState.showBackupModal = false;
        uiState.modalError = '';
        showToast(
          `导入成功：新增 ${info?.importedCount ?? 0} 条，更新 ${info?.updatedCount ?? 0} 条`,
        );
      } catch (error) {
        uiState.modalError = error instanceof Error ? error.message : String(error);
        render();
      }
    });
  }
}

document.addEventListener('click', async (event) => {
  const target = event.target as HTMLElement | null;
  if (!target) return;

  if (target.dataset.closeModal) {
    uiState.showFormModal = false;
    uiState.showBackupModal = false;
    uiState.modalError = '';
    render();
    return;
  }

  const actionEl = target.closest<HTMLElement>('[data-action]');
  if (!actionEl) return;

  const action = actionEl.dataset.action;
  if (action !== 'delete') {
    uiState.confirmDeleteId = null;
  }

  switch (action) {
    case 'refresh':
      await refreshAccounts();
      break;
    case 'open-create':
      openCreateModal();
      break;
    case 'open-backup':
      await openBackupModal('export');
      break;
    case 'close-modals':
      uiState.showFormModal = false;
      uiState.showBackupModal = false;
      uiState.modalError = '';
      render();
      break;
    case 'switch-backup-tab': {
      const tab = actionEl.dataset.tab === 'import' ? 'import' : 'export';
      await openBackupModal(tab);
      break;
    }
    case 'copy-export':
      await copyText(uiState.exportJsonText, '已复制备份 JSON');
      break;
    case 'download-export':
      downloadExportJson();
      break;
    case 'filter-status': {
      uiState.statusFilter = (actionEl.dataset.status ?? 'all') as 'all' | AccountStatus;
      render();
      break;
    }
    case 'copy-email': {
      const email = actionEl.dataset.email ?? '';
      if (email) await copyText(email, `已复制 ${email}`);
      break;
    }
    case 'edit': {
      const id = actionEl.dataset.id ?? '';
      if (id) openEditModal(id);
      break;
    }
    case 'toggle-active': {
      const id = actionEl.dataset.id ?? '';
      if (!id) break;
      const isCurrent = uiState.store.activeAccountId === id;
      try {
        await callServerTool('jarvis_set_active_account', { id: isCurrent ? '' : id });
        showToast(isCurrent ? '已取消当前账号标记' : '已标记为当前使用账号');
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error), true);
      }
      break;
    }
    case 'delete': {
      const id = actionEl.dataset.id ?? '';
      if (!id) break;
      if (uiState.confirmDeleteId !== id) {
        uiState.confirmDeleteId = id;
        render();
        break;
      }
      try {
        await callServerTool('jarvis_delete_account', { id });
        uiState.confirmDeleteId = null;
        showToast('账号记录已删除');
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error), true);
      }
      break;
    }
  }
});

async function bootstrap() {
  app.ontoolinput = () => {
    uiState.loading = true;
    render();
  };

  app.ontoolresult = (result) => {
    const nextStore = extractStoreState(result.structuredContent);
    if (nextStore) {
      uiState.store = nextStore;
    }
    uiState.loading = false;
    render();
  };

  app.onhostcontextchanged = (ctx) => {
    applyHostContext(ctx);
  };

  render();

  try {
    await app.connect();
    applyHostContext(app.getHostContext());
    if (uiState.loading) {
      await refreshAccounts();
    }
  } catch (error) {
    uiState.loading = false;
    render();
    showToast(error instanceof Error ? error.message : '连接 Antigravity 宿主失败', true);
  }
}

void bootstrap();
