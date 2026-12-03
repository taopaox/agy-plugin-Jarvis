import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { ACCOUNT_PLANS, ACCOUNT_STATUSES, AccountStore, resolveDataDir } from './store.js';
import type { AccountStoreState } from '../shared/types.js';

const APP_URI = 'ui://jarvis/app.html';
const APP_MIME_TYPE = 'text/html;profile=mcp-app';

function resolveAppHtmlPath(): string {
  const overridePath = process.env.JARVIS_APP_HTML?.trim();
  if (overridePath) {
    return resolve(overridePath);
  }
  const serverDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(serverDir, '../ui/app.html'),
    resolve(serverDir, '../ui/index.html'),
    resolve(serverDir, '../../dist/ui/app.html'),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
}

function loadAppHtml(): string {
  const htmlPath = resolveAppHtmlPath();
  if (!existsSync(htmlPath)) {
    throw new Error(`Jarvis UI bundle not found at ${htmlPath}. Run "pnpm run build" first.`);
  }
  return readFileSync(htmlPath, 'utf8');
}

function summarizeStateText(state: AccountStoreState): string {
  const total = state.accounts.length;
  const active = state.accounts.find((a) => a.id === state.activeAccountId);
  if (total === 0) {
    return 'Jarvis 账号台账当前为空（0 个账号）。请在左侧栏打开 Jarvis 页面新增或导入账号。';
  }
  const activeText = active
    ? `当前标记使用中：${active.label ? `${active.label} (${active.email})` : active.email}`
    : '当前未标记使用中的账号';
  return `Jarvis 账号台账共记录 ${total} 个账号；${activeText}。`;
}

function formatErrorResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: `操作失败：${message}` }],
  };
}

export function createJarvisServer(store: AccountStore): McpServer {
  const server = new McpServer(
    {
      name: 'agy-plugin-jarvis',
      version: '0.1.0',
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    },
  );

  server.registerResource(
    'Jarvis Account Directory UI',
    APP_URI,
    {
      description: 'Full-page Antigravity account directory management UI',
      mimeType: APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME_TYPE,
          text: loadAppHtml(),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    }),
  );

  server.registerTool(
    'open_jarvis',
    {
      title: 'Jarvis',
      description:
        'Open the Jarvis full-page account directory in Antigravity and summarize tracked accounts.',
      inputSchema: {
        query: z.string().optional().describe('Optional filter keyword for accounts'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            {
              type: 'global',
              title: 'Jarvis',
            },
          ],
        },
      },
    },
    async (args) => {
      try {
        const state = store.list(args?.query);
        return {
          content: [{ type: 'text', text: summarizeStateText(state) }],
          structuredContent: state as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    'jarvis_list_accounts',
    {
      title: 'List Jarvis Accounts',
      description: 'List all locally tracked accounts for the Jarvis UI.',
      inputSchema: {
        query: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const state = store.list(args?.query);
        return {
          content: [{ type: 'text', text: summarizeStateText(state) }],
          structuredContent: state as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    'jarvis_upsert_account',
    {
      title: 'Save Jarvis Account',
      description: 'Create or update an account metadata entry in Jarvis.',
      inputSchema: {
        id: z.string().optional(),
        email: z.string().min(1),
        label: z.string().optional(),
        plan: z.enum(ACCOUNT_PLANS).optional(),
        status: z.enum(ACCOUNT_STATUSES).optional(),
        tags: z.union([z.array(z.string()), z.string()]).optional(),
        notes: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const result = store.upsert(args);
        return {
          content: [
            {
              type: 'text',
              text: `已保存账号 ${result.account.email}（共 ${result.state.accounts.length} 个账号）`,
            },
          ],
          structuredContent: result as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    'jarvis_delete_account',
    {
      title: 'Delete Jarvis Account',
      description: 'Delete an account metadata entry from Jarvis by ID.',
      inputSchema: {
        id: z.string().min(1),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const result = store.remove(args.id);
        return {
          content: [
            {
              type: 'text',
              text: result.deleted ? '已删除账号记录。' : '未找到对应账号记录。',
            },
          ],
          structuredContent: result as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    'jarvis_set_active_account',
    {
      title: 'Set Active Jarvis Account',
      description: 'Mark an account as active (or pass empty string to clear active marker).',
      inputSchema: {
        id: z.string(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const state = store.setActive(args.id.trim() || null);
        return {
          content: [{ type: 'text', text: summarizeStateText(state) }],
          structuredContent: state as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    'jarvis_export_accounts',
    {
      title: 'Export Jarvis Accounts',
      description: 'Export account directory metadata as a JSON backup object.',
      inputSchema: {},
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async () => {
      try {
        const backup = store.exportBackup();
        return {
          content: [{ type: 'text', text: JSON.stringify(backup, null, 2) }],
          structuredContent: backup as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    'jarvis_import_accounts',
    {
      title: 'Import Jarvis Accounts',
      description: 'Import account directory metadata from JSON backup.',
      inputSchema: {
        payload: z.union([z.string(), z.record(z.unknown())]),
        mode: z.enum(['merge', 'replace']).default('merge'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const result = store.importBackup(args.payload, args.mode);
        return {
          content: [
            {
              type: 'text',
              text: `导入完成：新增 ${result.importedCount} 条，更新 ${result.updatedCount} 条。`,
            },
          ],
          structuredContent: result as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  return server;
}

async function main() {
  const dataDir = resolveDataDir();
  const store = new AccountStore(dataDir);
  const server = createJarvisServer(store);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntryPoint =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isEntryPoint) {
  main().catch((error) => {
    console.error('Jarvis MCP server failed:', error);
    process.exit(1);
  });
}
