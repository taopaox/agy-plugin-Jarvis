import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import type {
  AccountBackupPayload,
  AccountPlan,
  AccountRecord,
  AccountStatus,
  AccountStoreState,
  ImportAccountsResult,
  ImportMode,
  UpsertAccountInput,
} from '../shared/types.js';

export const ACCOUNT_PLANS = ['free', 'pro', 'ultra', 'team', 'enterprise', 'custom'] as const;
export const ACCOUNT_STATUSES = ['active', 'standby', 'limited', 'archived'] as const;

const AccountRecordSchema = z.object({
  id: z.string().trim().min(1),
  email: z.string().trim().min(1),
  label: z.string().trim().default(''),
  plan: z.enum(ACCOUNT_PLANS).default('free'),
  status: z.enum(ACCOUNT_STATUSES).default('standby'),
  tags: z.array(z.string()).default([]),
  notes: z.string().default(''),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  lastUsedAt: z.string().nullable().optional().default(null),
});

const BackupPayloadSchema = z.object({
  schemaVersion: z.literal(1).optional().default(1),
  exportedAt: z.string().optional(),
  activeAccountId: z.string().nullable().optional().default(null),
  accounts: z.array(AccountRecordSchema),
});

/**
 * Resolves the persistent data directory from CLI args, environment, or default plugin data path.
 */
export function resolveDataDir(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim();
      if (value) return resolve(value);
    } else if (arg === '--data-dir' && argv[i + 1]?.trim()) {
      return resolve(argv[i + 1].trim());
    }
  }
  const envDir = env.JARVIS_DATA_DIR?.trim();
  if (envDir) return resolve(envDir);
  return join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-plugin-jarvis');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeTags(tags?: string[] | string): string[] {
  const rawList = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? tags.split(/[,，\n]/)
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    const trimmed = String(item).trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function sanitizePlan(plan?: string): AccountPlan {
  return (ACCOUNT_PLANS as readonly string[]).includes(String(plan)) ? (plan as AccountPlan) : 'free';
}

function sanitizeStatus(status?: string): AccountStatus {
  return (ACCOUNT_STATUSES as readonly string[]).includes(String(status))
    ? (status as AccountStatus)
    : 'standby';
}

function emptyState(nowIso: string = new Date().toISOString()): AccountStoreState {
  return {
    schemaVersion: 1,
    activeAccountId: null,
    updatedAt: nowIso,
    accounts: [],
  };
}

function sanitizeAccountRecord(raw: AccountRecord, fallbackIso: string): AccountRecord {
  return {
    id: raw.id.trim(),
    email: raw.email.trim(),
    label: (raw.label ?? '').trim(),
    plan: sanitizePlan(raw.plan),
    status: sanitizeStatus(raw.status),
    tags: normalizeTags(raw.tags),
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    createdAt: raw.createdAt || fallbackIso,
    updatedAt: raw.updatedAt || fallbackIso,
    lastUsedAt: raw.lastUsedAt ?? null,
  };
}

/**
 * Atomic JSON file store for Jarvis account directory metadata.
 */
export class AccountStore {
  readonly filePath: string;
  private readonly now: () => Date;

  constructor(dataDir: string, now: () => Date = () => new Date()) {
    this.filePath = join(dataDir, 'accounts.json');
    this.now = now;
  }

  load(): AccountStoreState {
    if (!existsSync(this.filePath)) {
      return emptyState(this.now().toISOString());
    }
    const rawText = readFileSync(this.filePath, 'utf8');
    if (!rawText.trim()) {
      return emptyState(this.now().toISOString());
    }
    const parsedJson = JSON.parse(rawText) as unknown;
    const parsed = BackupPayloadSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new Error(`Invalid accounts.json format: ${parsed.error.message}`);
    }
    const nowIso = this.now().toISOString();
    const accounts = parsed.data.accounts.map((item) => sanitizeAccountRecord(item, nowIso));
    const activeExists =
      parsed.data.activeAccountId && accounts.some((a) => a.id === parsed.data.activeAccountId);
    return {
      schemaVersion: 1,
      activeAccountId: activeExists ? parsed.data.activeAccountId : null,
      updatedAt:
        typeof (parsedJson as { updatedAt?: unknown }).updatedAt === 'string'
          ? (parsedJson as { updatedAt: string }).updatedAt
          : nowIso,
      accounts,
    };
  }

  save(state: AccountStoreState): AccountStoreState {
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    const serialized = `${JSON.stringify(state, null, 2)}\n`;
    writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmpPath, this.filePath);
    return state;
  }

  list(query?: string): AccountStoreState {
    const state = this.load();
    const q = query?.trim().toLowerCase();
    if (!q) return state;
    return {
      ...state,
      accounts: state.accounts.filter((item) => {
        const haystack = [item.email, item.label, item.plan, item.status, item.notes, ...item.tags]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      }),
    };
  }

  upsert(input: UpsertAccountInput): { account: AccountRecord; state: AccountStoreState } {
    const email = String(input.email ?? '').trim();
    if (!email) {
      throw new Error('账号邮箱不能为空');
    }

    const state = this.load();
    const nowIso = this.now().toISOString();
    const targetId = input.id?.trim();
    const existingIndex = targetId
      ? state.accounts.findIndex((item) => item.id === targetId)
      : -1;

    if (targetId && existingIndex === -1) {
      throw new Error(`未找到 ID 为 ${targetId} 的账号记录`);
    }

    let savedRecord: AccountRecord;
    if (existingIndex >= 0) {
      const current = state.accounts[existingIndex];
      savedRecord = {
        ...current,
        email,
        label: input.label !== undefined ? input.label.trim() : current.label,
        plan: input.plan !== undefined ? sanitizePlan(input.plan) : current.plan,
        status: input.status !== undefined ? sanitizeStatus(input.status) : current.status,
        tags: input.tags !== undefined ? normalizeTags(input.tags) : current.tags,
        notes: input.notes !== undefined ? input.notes : current.notes,
        updatedAt: nowIso,
      };
      state.accounts[existingIndex] = savedRecord;
    } else {
      savedRecord = {
        id: randomUUID(),
        email,
        label: (input.label ?? '').trim(),
        plan: sanitizePlan(input.plan),
        status: sanitizeStatus(input.status),
        tags: normalizeTags(input.tags),
        notes: input.notes ?? '',
        createdAt: nowIso,
        updatedAt: nowIso,
        lastUsedAt: null,
      };
      state.accounts.unshift(savedRecord);
    }

    state.updatedAt = nowIso;
    this.save(state);
    return { account: savedRecord, state };
  }

  remove(id: string): { deleted: boolean; state: AccountStoreState } {
    const targetId = id.trim();
    if (!targetId) {
      throw new Error('请提供要删除的账号 ID');
    }
    const state = this.load();
    const before = state.accounts.length;
    state.accounts = state.accounts.filter((item) => item.id !== targetId);
    const deleted = state.accounts.length !== before;
    if (deleted) {
      if (state.activeAccountId === targetId) {
        state.activeAccountId = null;
      }
      state.updatedAt = this.now().toISOString();
      this.save(state);
    }
    return { deleted, state };
  }

  setActive(id: string | null): AccountStoreState {
    const state = this.load();
    const nowIso = this.now().toISOString();
    const targetId = id?.trim() || null;

    if (targetId === null) {
      state.activeAccountId = null;
      state.updatedAt = nowIso;
      return this.save(state);
    }

    const index = state.accounts.findIndex((item) => item.id === targetId);
    if (index === -1) {
      throw new Error(`未找到 ID 为 ${targetId} 的账号记录`);
    }

    state.activeAccountId = targetId;
    state.accounts[index] = {
      ...state.accounts[index],
      lastUsedAt: nowIso,
      updatedAt: nowIso,
    };
    state.updatedAt = nowIso;
    return this.save(state);
  }

  exportBackup(): AccountBackupPayload {
    const state = this.load();
    return {
      schemaVersion: 1,
      exportedAt: this.now().toISOString(),
      activeAccountId: state.activeAccountId,
      accounts: state.accounts,
    };
  }

  importBackup(rawPayload: unknown, mode: ImportMode = 'merge'): ImportAccountsResult {
    const candidate =
      typeof rawPayload === 'string' ? (JSON.parse(rawPayload) as unknown) : rawPayload;
    const parsed = BackupPayloadSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new Error(`备份 JSON 格式无效：${parsed.error.issues[0]?.message ?? parsed.error.message}`);
    }

    const nowIso = this.now().toISOString();
    const incomingAccounts = parsed.data.accounts.map((item) => sanitizeAccountRecord(item, nowIso));

    if (mode === 'replace') {
      const deduped: AccountRecord[] = [];
      const seenIds = new Set<string>();
      for (const acc of incomingAccounts) {
        if (seenIds.has(acc.id)) continue;
        seenIds.add(acc.id);
        deduped.push(acc);
      }
      const nextActive =
        parsed.data.activeAccountId && seenIds.has(parsed.data.activeAccountId)
          ? parsed.data.activeAccountId
          : null;
      const nextState: AccountStoreState = {
        schemaVersion: 1,
        activeAccountId: nextActive,
        updatedAt: nowIso,
        accounts: deduped,
      };
      this.save(nextState);
      return {
        importedCount: deduped.length,
        updatedCount: 0,
        state: nextState,
      };
    }

    const state = this.load();
    let importedCount = 0;
    let updatedCount = 0;

    for (const incoming of incomingAccounts) {
      const normalizedIncomingEmail = normalizeEmail(incoming.email);
      const matchIndex = state.accounts.findIndex(
        (existing) =>
          existing.id === incoming.id || normalizeEmail(existing.email) === normalizedIncomingEmail,
      );
      if (matchIndex >= 0) {
        const current = state.accounts[matchIndex];
        state.accounts[matchIndex] = {
          ...current,
          email: incoming.email,
          label: incoming.label || current.label,
          plan: incoming.plan,
          status: incoming.status,
          tags: incoming.tags.length > 0 ? incoming.tags : current.tags,
          notes: incoming.notes || current.notes,
          lastUsedAt: incoming.lastUsedAt ?? current.lastUsedAt,
          updatedAt: nowIso,
        };
        updatedCount += 1;
      } else {
        state.accounts.push({
          ...incoming,
          updatedAt: nowIso,
        });
        importedCount += 1;
      }
    }

    if (
      !state.activeAccountId &&
      parsed.data.activeAccountId &&
      state.accounts.some((acc) => acc.id === parsed.data.activeAccountId)
    ) {
      state.activeAccountId = parsed.data.activeAccountId;
    }

    state.updatedAt = nowIso;
    this.save(state);
    return {
      importedCount,
      updatedCount,
      state,
    };
  }
}
