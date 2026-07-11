# agent-cli

`agent-cli` 是一个本地配置管理工具，用于在 Claude Code、Codex 和 OpenCode 之间保存、编辑并应用多个 API 连接 profile。

它把 profile 配置库和各工具的原生配置分开：先安全地保存命名 profile，再经由明确的“应用”确认写入目标工具。

## 功能

- Claude Code：管理 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` 和可选模型。
- Codex：管理自定义 `model_provider`、Base URL、模型和 API Key；保留现有 provider、MCP 等无关 TOML 配置。
- OpenCode：管理 provider 的 `options.baseURL`、`options.apiKey` / auth store 和默认模型；可从 OpenAI-compatible `/models` 一次同步整个模型目录，以 JSONC 方式修改并保留原有注释与模型元数据。
- 每个工具都有交互式菜单、profile 列表、配置切换和 JSON 编辑入口。

三个工具的默认模型字段都是可选的；留空时 `agent-cli` 保留目标配置中已有的默认模型设置。OpenCode 的自定义 provider 如需在 `/models` 选择器中显示多个模型，可使用下方的模型同步命令一次导入。

## 安装与启动

```bash
git clone git@github.com:crazyMessi/agent-cli.git
cd agent-cli
npm ci
npm link

agent-cli
```

`npm link` 会把当前仓库版本注册为全局 `agent-cli` 命令。如果不想全局注册，也可以运行：

```bash
npm start
```

需要 Node.js 18 或更高版本。

## 命令

```bash
# 进入交互式主菜单
agent-cli

# 各工具的交互式菜单
agent-cli claude
agent-cli codex
agent-cli opencode

# 命令行入口
agent-cli claude --list
agent-cli codex --add
agent-cli opencode --apply team-gateway

# 从 OpenAI-compatible 网关的 <baseUrl>/models 一次同步模型目录
agent-cli opencode --sync-models team-gateway

# 显示或编辑统一的 profile 配置库
agent-cli profiles
agent-cli profiles --edit-json

# 编辑所有 profiles 的 JSON 配置库
agent-cli claude --edit-json
agent-cli codex --edit-json
agent-cli opencode --edit-json

# 编辑目标工具的原生配置（Codex 会让你选择 TOML 或 auth.json）
agent-cli claude --edit-native
agent-cli codex --edit-native
agent-cli opencode --edit-native

# 查看当前已应用的 profile
agent-cli status
```

`--apply <name>` 会显示将被写入的原生文件并要求确认；当前没有 `--yes` 或无交互模式。

`--sync-models <name>` 同样会先要求确认。它只适用于 OpenCode profile，会以该 profile 的 API Key 请求标准 OpenAI-compatible `GET <baseUrl>/models`，把发现的模型合并进 profile 和 OpenCode 的模型选择器；不会自动修改 profile 的 `model` 字段，也不会删除已有模型和元数据。若该字段原本非空，应用时会继续保留其指定的默认模型。

## 配置文件与写入目标

| 工具 | agent-cli 管理的 profile | 应用后的原生文件 |
| --- | --- | --- |
| Claude Code | `~/.agent-cli/profiles.json` 的 `profiles.claude` | `~/.claude/settings.json`（或 `CLAUDE_CONFIG_DIR`） |
| Codex | `~/.agent-cli/profiles.json` 的 `profiles.codex` | `~/.codex/config.toml`、`~/.codex/auth.json`（或 `CODEX_HOME`） |
| OpenCode | `~/.agent-cli/profiles.json` 的 `profiles.opencode` | 首个已存在的 `opencode.jsonc` / `opencode.json`，或新建 `~/.config/opencode/opencode.jsonc`；可选 `~/.local/share/opencode/auth.json` |

Claude Code 支持 `CLAUDE_CONFIG_DIR`，Codex 支持 `CODEX_HOME`。OpenCode 默认只操作全局配置：优先使用 `OPENCODE_CONFIG` 指定的文件；否则使用 `OPENCODE_CONFIG_DIR`，再否则 `$XDG_CONFIG_HOME/opencode`（默认 `~/.config/opencode`）。若两个文件都存在，优先 `opencode.jsonc`，其次 `opencode.json`；都不存在时创建 `opencode.jsonc`。OpenCode auth 文件使用 `$XDG_DATA_HOME/opencode/auth.json`（默认 `~/.local/share/opencode/auth.json`）。如需编辑项目或自定义文件，请先设置 `OPENCODE_CONFIG`。

在 macOS/Linux，agent-cli 自身写入的文件会设为 `0600`，`~/.agent-cli` 会设为 `0700`；Windows 则由文件系统 ACL 决定。不要将含明文密钥的文件提交到 Git。

## Profile JSON 示例

`~/.agent-cli/profiles.json` 使用统一的 JSON 结构。你可以从任何一个工具菜单选择“编辑 agent-cli profiles.json”打开它：

```json
{
  "schemaVersion": 1,
  "profiles": {
    "claude": {
      "team-gateway": {
        "baseUrl": "https://claude.example.com",
        "apiKey": "replace-me",
        "authType": "authToken",
        "model": ""
      }
    },
    "codex": {
      "team-gateway": {
        "baseUrl": "https://api.example.com/v1",
        "apiKey": "replace-me",
        "providerId": "team-gateway",
        "providerName": "Team Gateway",
        "model": "gpt-5-codex",
        "keyStorage": "authFile"
      }
    },
    "opencode": {
      "team-gateway": {
        "baseUrl": "https://api.example.com/v1",
        "apiKey": "replace-me",
        "providerId": "team-gateway",
        "providerName": "Team Gateway",
        "model": "",
        "models": [
          { "id": "gpt-5.4", "name": "GPT 5.4" },
          { "id": "claude-sonnet-5", "name": "Claude Sonnet 5" }
        ],
        "npm": "@ai-sdk/openai-compatible",
        "keyStorage": "authFile"
      }
    }
  },
  "active": {
    "claude": null,
    "codex": null,
    "opencode": null
  }
}
```

`keyStorage` 的含义：

- Codex：`authFile` 写入 `~/.codex/auth.json`；`environment` 只在 `config.toml` 引用 `envKey`，不会收集或保存 API Key，需要你自行导出该环境变量。
- OpenCode：`config` 写入 `opencode.json[c]` 的 `options.apiKey`；`authFile` 写入 OpenCode 的 `auth.json`。

可选高级字段：Claude profile 可设置 `extraEnv`（额外环境变量，不能覆盖由 profile 管理的 Base URL/认证字段）；Codex 新 provider 的 `wireApi` 默认为 `responses`；OpenCode profile 可通过 `npm` 选择 `@ai-sdk/openai-compatible` 或 `@ai-sdk/openai`。

字段默认值：Claude 的 `authType` 默认为 `authToken`；Codex 的 `providerName` 默认为 `providerId`、`keyStorage` 默认为 `authFile`；若选择 `environment`，`envKey` 默认 `OPENAI_API_KEY` 且没有 `apiKey` 字段。OpenCode 的 `providerName` 默认为 `providerId`、`keyStorage` 默认为 `config`、`npm` 默认为 `@ai-sdk/openai-compatible`，`models` 默认为空数组。手工编辑时，`models` 的每项可以是模型 ID 字符串，或 `{ "id": "…", "name": "…" }` 对象。

## 应用与编辑行为

- 新增 profile 只保存到 `~/.agent-cli/profiles.json`；选择“应用”或 `--apply <name>` 后会显示目标文件并要求确认。
- “编辑 agent-cli profiles.json”允许直接修改统一配置库；关闭编辑器后会检查 JSON 语法，在写入任一原生配置前还会再次校验该工具所需的字段。
- “编辑原生配置文件”是高级入口：Claude Code 直接编辑 `settings.json`，Codex 可选 `config.toml` 或 `auth.json`，OpenCode 可选 JSONC 配置或 `auth.json`；该入口不会替你校验 JSONC/TOML。
- OpenCode 的自定义 provider 在设置模型时会同时登记 `provider.<id>.models.<model>`；模型 ID 可以包含 `/`。
- OpenCode 的“从供应商同步模型列表”会请求 `<baseUrl>/models` 并合并所有有效模型 ID；标准 `data: [{ id, display_name? }]` 响应会保留展示名。同步有 10 秒超时，远程网关必须使用 HTTPS（仅 localhost/loopback 可使用 HTTP），并拒绝跳转；失败时会回滚 profile 与原生配置。它不会自动选择模型，除非 profile 原本已设置 `model`。已有的 `whitelist` / `blacklist` 会被保留，可能继续隐藏部分已同步模型，命令会给出提示。
- Codex 应用会保留无关 TOML 值，但会重新序列化 `config.toml`；其注释、空白和字段顺序可能变化。
- 编辑器优先使用 `VISUAL`，其次 `EDITOR`；未设置时 macOS 使用 TextEdit、Linux 使用 nano、Windows 使用 Notepad。

## 安全提示

- “新增 profile”只保存配置，不会立即覆盖目标工具；只有确认“应用”才写入原生文件。
- 应用或模型同步会在写入前保存原生文件与 profile 库快照；若后续任一步失败，会尝试恢复原状。若恢复本身失败，命令会明确提示部分回滚失败。
- Claude Code 只会设置一种认证变量，避免 `ANTHROPIC_AUTH_TOKEN` 与 `ANTHROPIC_API_KEY` 同时冲突。
- Codex 使用官方支持的自定义 `model_providers` 配置，并保留现有无关 table。
- OpenCode 支持 JSONC；不要手动把项目级 `opencode.json` 中的密钥提交到仓库。
- 应用 profile 不会清理其他 provider 或 auth 文件中无关的历史凭据；请使用 profile 或原生配置编辑入口删除它们。

## 验证

```bash
npm test
```
