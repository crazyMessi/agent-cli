# agent-cli

`agent-cli` 是一个本地配置管理工具，用于在 Claude Code、Codex 和 OpenCode 之间保存、编辑并应用多个 API 连接 profile。

它把 profile 配置库和各工具的原生配置分开：先安全地保存命名 profile，再经由明确的“应用”确认写入目标工具。

## 功能

- Claude Code：管理 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` 和可选模型；留空模型会保留原有设置。
- Codex：管理自定义 `model_provider`、Base URL、模型和 API Key；保留现有 provider、MCP 等无关 TOML 配置。
- OpenCode：管理 provider 的 `options.baseURL`、`options.apiKey` / auth store 和默认模型；以 JSONC 方式修改，保留原有注释。
- 每个工具都有交互式菜单、profile 列表、配置切换和 JSON 编辑入口。

## 安装与启动

```bash
git clone git@github.com:crazyMessi/agent-cli.git
cd agent-cli
npm install
npm link

agent-cli
```

如果不想全局注册命令，也可以运行：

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

## 配置文件与写入目标

| 工具 | agent-cli 管理的 profile | 应用后的原生文件 |
| --- | --- | --- |
| Claude Code | `~/.agent-cli/profiles.json` 的 `profiles.claude` | `~/.claude/settings.json`（或 `CLAUDE_CONFIG_DIR`） |
| Codex | `~/.agent-cli/profiles.json` 的 `profiles.codex` | `~/.codex/config.toml`、`~/.codex/auth.json`（或 `CODEX_HOME`） |
| OpenCode | `~/.agent-cli/profiles.json` 的 `profiles.opencode` | `~/.config/opencode/opencode.jsonc` / 已有 `opencode.json`、`~/.local/share/opencode/auth.json` |

首次保存时，`profiles.json` 和新建的凭据文件会以仅当前用户可读写的权限创建。不要将含明文密钥的文件提交到 Git。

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
        "model": "gpt-5-codex",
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

## 安全提示

- “新增 profile”只保存配置，不会立即覆盖目标工具；只有确认“应用”才写入原生文件。
- Claude Code 只会设置一种认证变量，避免 `ANTHROPIC_AUTH_TOKEN` 与 `ANTHROPIC_API_KEY` 同时冲突。
- Codex 使用官方支持的自定义 `model_providers` 配置，并保留现有无关 table。
- OpenCode 支持 JSONC；不要手动把项目级 `opencode.json` 中的密钥提交到仓库。

## 验证

```bash
npm test
```
