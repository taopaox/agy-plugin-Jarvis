export type AccountPlan = 'free' | 'pro' | 'ultra' | 'team' | 'enterprise' | 'custom';

export type AccountStatus = 'active' | 'standby' | 'limited' | 'archived';

export interface AccountRecord {
  id: string;
  email: string;
  label: string;
  plan: AccountPlan;
  status: AccountStatus;
  tags: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

export interface AccountStoreState {
  schemaVersion: 1;
  activeAccountId: string | null;
  updatedAt: string;
  accounts: AccountRecord[];
}

export interface UpsertAccountInput {
  id?: string;
  email: string;
  label?: string;
  plan?: AccountPlan;
  status?: AccountStatus;
  tags?: string[] | string;
  notes?: string;
}

export interface AccountBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  activeAccountId: string | null;
  accounts: AccountRecord[];
}

export type ImportMode = 'merge' | 'replace';

export interface ImportAccountsResult {
  importedCount: number;
  updatedCount: number;
  state: AccountStoreState;
}
