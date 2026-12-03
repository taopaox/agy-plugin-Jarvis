import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENTRY = join(ROOT_DIR, 'dist', 'server', 'index.js');

function createTempDir() {
  return mkdtempSync(join(tmpdir(), 'jarvis-test-'));
}

class McpStdioClient {
  constructor(dataDir) {
    this.proc = spawn(process.execPath, [SERVER_ENTRY, `--data-dir=${dataDir}`], {
      cwd: ROOT_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        }
      }
    });

    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (chunk) => {
      this.stderr += chunk;
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`MCP request "${method}" timed out. stderr: ${this.stderr}`));
      }, 5000);
      this.pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer);
          resolvePromise(result);
        },
        reject: (err) => {
          clearTimeout(timer);
          rejectPromise(err);
        },
      });
      this.proc.stdin.write(`${payload}\n`);
    });
  }

  notify(method, params = {}) {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async close() {
    this.proc.stdin.end();
    await new Promise((resolveClose) => {
      this.proc.once('exit', () => resolveClose());
      setTimeout(() => {
        this.proc.kill('SIGTERM');
        resolveClose();
      }, 1000);
    });
  }
}

test('Jarvis MCP server exposes global entrypoint, UI resource, and full account CRUD lifecycle', async () => {
  const dataDir = createTempDir();
  const client = new McpStdioClient(dataDir);

  try {
    const init = await client.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'jarvis-test', version: '1.0.0' },
    });
    assert.ok(init.capabilities?.resources);
    assert.ok(init.capabilities?.tools);
    client.notify('notifications/initialized', {});

    const toolsList = await client.request('tools/list');
    const openTool = toolsList.tools.find((t) => t.name === 'open_jarvis');
    assert.ok(openTool, 'open_jarvis tool should be registered');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://jarvis/app.html');
    assert.deepEqual(openTool._meta?.['com.google.antigravity/ui']?.entrypoints, [
      { type: 'global', title: 'Jarvis' },
    ]);

    const appOnlyTools = [
      'jarvis_list_accounts',
      'jarvis_upsert_account',
      'jarvis_delete_account',
      'jarvis_set_active_account',
      'jarvis_export_accounts',
      'jarvis_import_accounts',
    ];
    for (const toolName of appOnlyTools) {
      const tool = toolsList.tools.find((t) => t.name === toolName);
      assert.ok(tool, `${toolName} should be registered`);
      assert.deepEqual(tool._meta?.ui?.visibility, ['app']);
    }

    const resourcesList = await client.request('resources/list');
    assert.ok(resourcesList.resources.some((r) => r.uri === 'ui://jarvis/app.html'));

    const uiResource = await client.request('resources/read', { uri: 'ui://jarvis/app.html' });
    assert.equal(uiResource.contents.length, 1);
    assert.equal(uiResource.contents[0].mimeType, 'text/html;profile=mcp-app');
    const htmlText = uiResource.contents[0].text;
    assert.ok(htmlText.length > 200 && htmlText.length < 10 * 1024 * 1024);
    assert.match(htmlText, /<!doctype html>/i);

    const openRes = await client.request('tools/call', { name: 'open_jarvis', arguments: {} });
    assert.equal(openRes.isError, undefined);
    assert.deepEqual(openRes.structuredContent.accounts, []);

    const upsertRes = await client.request('tools/call', {
      name: 'jarvis_upsert_account',
      arguments: {
        email: 'alpha@example.com',
        label: '主力账号',
        plan: 'ultra',
        status: 'active',
        tags: ['主力', '开发'],
        notes: '日常主力',
      },
    });
    const createdId = upsertRes.structuredContent.account.id;
    assert.equal(upsertRes.structuredContent.account.email, 'alpha@example.com');
    assert.equal(upsertRes.structuredContent.state.accounts.length, 1);

    const activeRes = await client.request('tools/call', {
      name: 'jarvis_set_active_account',
      arguments: { id: createdId },
    });
    assert.equal(activeRes.structuredContent.activeAccountId, createdId);

    const exportRes = await client.request('tools/call', {
      name: 'jarvis_export_accounts',
      arguments: {},
    });
    assert.equal(exportRes.structuredContent.accounts.length, 1);
    assert.equal(exportRes.structuredContent.activeAccountId, createdId);

    const importMergeRes = await client.request('tools/call', {
      name: 'jarvis_import_accounts',
      arguments: {
        mode: 'merge',
        payload: JSON.stringify({
          schemaVersion: 1,
          accounts: [
            {
              id: 'imported-1',
              email: 'beta@example.com',
              label: '备用号',
              plan: 'pro',
              status: 'standby',
              tags: ['备用'],
              notes: '',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        }),
      },
    });
    assert.equal(importMergeRes.structuredContent.importedCount, 1);
    assert.equal(importMergeRes.structuredContent.state.accounts.length, 2);

    const badImportRes = await client.request('tools/call', {
      name: 'jarvis_import_accounts',
      arguments: {
        mode: 'merge',
        payload: '{"accounts": "invalid"}',
      },
    });
    assert.equal(badImportRes.isError, true);

    const deleteRes = await client.request('tools/call', {
      name: 'jarvis_delete_account',
      arguments: { id: createdId },
    });
    assert.equal(deleteRes.structuredContent.deleted, true);
    assert.equal(deleteRes.structuredContent.state.activeAccountId, null);
    assert.equal(deleteRes.structuredContent.state.accounts.length, 1);

    const persisted = JSON.parse(readFileSync(join(dataDir, 'accounts.json'), 'utf8'));
    assert.equal(persisted.accounts.length, 1);
    assert.equal(persisted.accounts[0].email, 'beta@example.com');
  } finally {
    await client.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
