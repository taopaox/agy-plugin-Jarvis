# agy-plugin-Jarvis

一个符合 Antigravity 官方插件与 MCP App 规范的**左侧导航栏全屏页**账号台账管理插件。

## 功能特性

- **左侧导航栏全屏入口（`global` entrypoint）**：通过 Antigravity MCP App 官方扩展 `com.google.antigravity/ui` 挂载到左侧栏独立页面，自动适配浅色 / 深色主题。
- **账号台账管理**：支持新增、编辑、删除账号记录（邮箱、别名、订阅套餐、使用状态、标签、备注）。
- **当前使用标记与快速复制**：一键标记/取消当前正在使用的账号，并支持一键复制邮箱，配合 Antigravity 官方账号菜单完成切换。
- **JSON 备份导入与导出**：支持导出标准 JSON 备份文件、复制备份内容，以及选择本地 `.json` 文件或粘贴文本执行合并（按 ID/邮箱去重）或覆盖导入。
- **安全边界**：所有数据仅保存在插件专属持久化目录（`${PLUGIN_DATA}/accounts.json`）中，**不读取、不修改任何系统凭证（Keychain）或客户端私有状态，不做自动切号或进程注入**。

## 目录结构

```text
agy-plugin-Jarvis/
├── plugin.json          # Antigravity 插件清单
├── mcp_config.json      # MCP Server 启动配置
├── assets/logo.svg      # 插件图标
├── src/
│   ├── shared/types.ts  # 共享数据结构
│   ├── server/
│   │   ├── store.ts     # 原子化 JSON 持久化存储
│   │   └── index.ts     # MCP App Server（ui://jarvis/app.html + 工具注册）
│   └── ui/              # 单文件打包的前端界面
├── dist/                # 编译产物（开箱即用）
└── tests/               # 单元测试与 MCP stdio 端到端测试
```

## 本地安装

将本仓库目录软链接（或复制）到 `~/.gemini/config/plugins/agy-plugin-jarvis`：

```bash
ln -s /path/to/agy-plugin-Jarvis ~/.gemini/config/plugins/agy-plugin-jarvis
```

也可以用 Antigravity CLI 校验插件结构：

```bash
agy plugin validate ~/.gemini/config/plugins/agy-plugin-jarvis --strict
```

## 开发与构建

要求 Node.js >= 22、pnpm >= 10：

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```

数据默认持久化路径：`${PLUGIN_DATA}/accounts.json`（可通过 `--data-dir=<path>` 或环境变量 `JARVIS_DATA_DIR` 覆盖）。
