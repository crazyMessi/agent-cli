import chalk from 'chalk';
import inquirer from 'inquirer';

import AgentConfigManager from '../core/AgentConfigManager.js';
import EditorLauncher from '../utils/EditorLauncher.js';

const TOOL_DETAILS = {
  claude: {
    title: 'Claude Code',
    icon: '🤖',
    description: '管理 ANTHROPIC_BASE_URL 与认证凭据'
  },
  codex: {
    title: 'Codex',
    icon: '💻',
    description: '管理 model provider、Base URL 与 API Key'
  },
  opencode: {
    title: 'OpenCode',
    icon: '🔧',
    description: '管理 provider、Base URL 与 API Key'
  }
};

function profileMask(value) {
  if (!value) return '未设置';
  if (typeof value !== 'string') return '无效值';
  if (value.length <= 8) return '********';
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function credentialSummary(profile) {
  if (profile.keyStorage === 'environment') {
    return `Environment: ${profile.envKey}`;
  }
  return `Key: ${profileMask(profile.apiKey)}`;
}

function validUrl(value) {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function safeUrlDisplay(value) {
  if (typeof value !== 'string') return '无效 URL';
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '无效 URL';
  }
}

function requiredInput(value, message) {
  return typeof value === 'string' && value.trim() ? true : message;
}

function slugify(value) {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'custom-provider';
}

async function waitForEnter() {
  await inquirer.prompt([{ type: 'input', name: 'continue', message: '按 Enter 继续' }]);
}

class AgentCliApp {
  constructor({ manager = new AgentConfigManager(), editor = new EditorLauncher() } = {}) {
    this.manager = manager;
    this.editor = editor;
  }

  register(program) {
    for (const [tool, detail] of Object.entries(TOOL_DETAILS)) {
      const command = program
        .command(tool)
        .description(detail.description)
        .option('-l, --list', '列出保存的 profiles')
        .option('-a, --add', '交互式新增 profile')
        .option('--apply <name>', '应用指定 profile 到原生配置')
        .option('--edit-json', '交互编辑 agent-cli profiles.json')
        .option('--edit-native', '交互编辑原生配置文件');

      if (tool === 'opencode') {
        command.option('--sync-models <name>', '从供应商的 /models 同步模型到 OpenCode');
      }
      command.action(async (options) => this.runTool(tool, options));
    }

    program
      .command('status')
      .description('查看三个工具当前激活的 profile')
      .action(async () => this.showStatus());

    program
      .command('profiles')
      .description('管理 agent-cli 的 profiles.json')
      .option('--edit-json', '交互编辑 profiles.json')
      .action(async (options) => {
        if (options.editJson) {
          await this.editProfilesJson();
          return;
        }
        console.log(chalk.cyan(this.manager.profilesPath));
      });
  }

  async showMainMenu() {
    while (true) {
      const { choice } = await inquirer.prompt([
        {
          type: 'list',
          name: 'choice',
          message: 'Agent CLI — 选择要管理的工具：',
          choices: [
            ...Object.entries(TOOL_DETAILS).map(([tool, detail]) => ({
              name: `${detail.icon} ${detail.title} — ${detail.description}`,
              value: tool
            })),
            new inquirer.Separator(),
            { name: '📊 查看当前状态', value: 'status' },
            { name: '📝 编辑 agent-cli profiles.json', value: 'profiles' },
            { name: '🚪 退出', value: 'exit' }
          ]
        }
      ]);

      if (choice === 'exit') return;
      if (choice === 'status') {
        await this.showStatus();
        await waitForEnter();
        continue;
      }
      if (choice === 'profiles') {
        await this.editProfilesJson();
        continue;
      }
      await this.showToolMenu(choice);
    }
  }

  async runTool(tool, options) {
    if (options.list) return this.showProfiles(tool);
    if (options.add) return this.addProfile(tool);
    if (tool === 'opencode' && options.syncModels) return this.syncOpenCodeModels(options.syncModels);
    if (options.apply) return this.applyProfile(tool, options.apply);
    if (options.editJson) return this.editProfilesJson();
    if (options.editNative) return this.editNativeConfig(tool);
    return this.showToolMenu(tool);
  }

  async showToolMenu(tool) {
    const detail = TOOL_DETAILS[tool];
    while (true) {
      const choices = [
        { name: '➕ 新增或保存 profile', value: 'add' },
        { name: '🔄 应用 profile 到原生配置', value: 'apply' }
      ];
      if (tool === 'opencode') {
        choices.push({ name: '↻ 从供应商同步模型列表', value: 'sync-models' });
      }
      choices.push(
        { name: '📋 查看 profiles', value: 'list' },
        new inquirer.Separator(),
        { name: '📝 编辑 agent-cli profiles.json', value: 'edit-json' },
        { name: '🛠 编辑原生配置文件', value: 'edit-native' },
        new inquirer.Separator(),
        { name: '← 返回', value: 'back' }
      );
      const { choice } = await inquirer.prompt([
        {
          type: 'list',
          name: 'choice',
          message: `${detail.icon} ${detail.title} 配置管理：`,
          choices
        }
      ]);

      if (choice === 'back') return;
      if (choice === 'add') await this.addProfile(tool);
      if (choice === 'apply') await this.chooseAndApply(tool);
      if (choice === 'sync-models') await this.chooseAndSyncOpenCodeModels();
      if (choice === 'list') {
        await this.showProfiles(tool);
        await waitForEnter();
      }
      if (choice === 'edit-json') await this.editProfilesJson();
      if (choice === 'edit-native') await this.editNativeConfig(tool);
    }
  }

  async addProfile(tool) {
    const detail = TOOL_DETAILS[tool];
    console.log(chalk.cyan.bold(`\n${detail.icon} 新增 ${detail.title} profile`));
    console.log(chalk.gray('凭据只会显示为掩码；保存的 profiles.json 权限会限制为当前用户。'));

    const common = await inquirer.prompt([
      {
        type: 'input', name: 'name', message: 'Profile 名称：',
        validate: (input) => requiredInput(input, '名称不能为空')
      },
      {
        type: 'input', name: 'baseUrl', message: 'Base URL：',
        validate: (input) => validUrl(input.trim()) || '请输入有效 URL（例如 https://api.example.com/v1）'
      }
    ]);

    const toolConfig = await this.#collectToolConfig(tool, common.name);
    const name = common.name.trim();
    await this.manager.upsert(tool, name, {
      baseUrl: common.baseUrl.trim(),
      ...toolConfig
    });
    console.log(chalk.green(`✅ 已保存 ${detail.title} profile “${name}”`));

    const { applyNow } = await inquirer.prompt([
      { type: 'confirm', name: 'applyNow', message: '现在写入原生配置吗？', default: false }
    ]);
    if (applyNow) await this.applyProfile(tool, name, { confirmed: true });
  }

  async #collectToolConfig(tool, profileName) {
    if (tool === 'claude') {
      const claudeConfig = await inquirer.prompt([
        {
          type: 'list', name: 'authType', message: '认证头类型：',
          choices: [
            { name: 'Bearer / Authorization（ANTHROPIC_AUTH_TOKEN）', value: 'authToken' },
            { name: 'x-api-key（ANTHROPIC_API_KEY）', value: 'apiKey' }
          ]
        },
        { type: 'input', name: 'model', message: '模型（可选，留空则保留现有 ANTHROPIC_MODEL）：' }
      ]);
      return { ...claudeConfig, apiKey: await this.#promptApiKey() };
    }

    const base = await inquirer.prompt([
      {
        type: 'input', name: 'providerId', message: 'Provider ID：', default: slugify(profileName),
        validate: (input) => requiredInput(input, 'Provider ID 不能为空')
      },
      {
        type: 'input', name: 'providerName', message: 'Provider 显示名称：', default: profileName,
        validate: (input) => requiredInput(input, 'Provider 名称不能为空')
      },
      { type: 'input', name: 'model', message: '模型 ID（可选，留空则保留原生配置）：', default: tool === 'codex' ? 'gpt-5-codex' : '' }
    ]);

    if (tool === 'codex') {
      const storage = await inquirer.prompt([
        {
          type: 'list', name: 'keyStorage', message: 'Codex 如何获取 API Key：',
          choices: [
            { name: '写入 ~/.codex/auth.json（默认）', value: 'authFile' },
            { name: '仅引用环境变量', value: 'environment' }
          ]
        }
      ]);
      if (storage.keyStorage === 'environment') {
        const { envKey } = await inquirer.prompt([
          {
            type: 'input', name: 'envKey', message: '环境变量名：', default: 'OPENAI_API_KEY',
            validate: (input) => requiredInput(input, '环境变量名不能为空')
          }
        ]);
        return { ...base, ...storage, envKey };
      }
      return { ...base, ...storage, apiKey: await this.#promptApiKey() };
    }

    const storage = await inquirer.prompt([
      {
        type: 'list', name: 'keyStorage', message: 'OpenCode 如何保存 API Key：',
        choices: [
          { name: '写入 OpenCode config JSONC', value: 'config' },
          { name: '写入 ~/.local/share/opencode/auth.json', value: 'authFile' }
        ]
      },
      {
        type: 'list', name: 'npm', message: 'Provider 协议：',
        choices: [
          { name: 'OpenAI-compatible Chat Completions', value: '@ai-sdk/openai-compatible' },
          { name: 'OpenAI Responses API', value: '@ai-sdk/openai' }
        ]
      }
    ]);
    return { ...base, ...storage, apiKey: await this.#promptApiKey() };
  }

  async #promptApiKey() {
    const { apiKey } = await inquirer.prompt([
      {
        type: 'password', name: 'apiKey', mask: '*', message: 'API Key / Token：',
        validate: (input) => requiredInput(input, 'API Key / Token 不能为空')
      }
    ]);
    return apiKey;
  }

  async chooseAndApply(tool) {
    const profiles = await this.manager.list(tool);
    if (profiles.length === 0) {
      console.log(chalk.yellow('还没有保存的 profile，请先新增一个。'));
      return;
    }
    const { name } = await inquirer.prompt([
      {
        type: 'list', name: 'name', message: '选择要应用的 profile：',
        choices: profiles.map((item) => ({ name: `${item.name} — ${safeUrlDisplay(item.profile.baseUrl)}`, value: item.name }))
      }
    ]);
    await this.applyProfile(tool, name);
  }

  async chooseAndSyncOpenCodeModels() {
    const profiles = await this.manager.list('opencode');
    if (profiles.length === 0) {
      console.log(chalk.yellow('还没有保存的 OpenCode profile，请先新增一个。'));
      return;
    }
    const { name } = await inquirer.prompt([
      {
        type: 'list', name: 'name', message: '选择要同步模型的 OpenCode profile：',
        choices: profiles.map((item) => ({ name: item.name, value: item.name }))
      }
    ]);
    await this.syncOpenCodeModels(name);
  }

  async syncOpenCodeModels(name) {
    const profile = (await this.manager.list('opencode')).find((item) => item.name === name)?.profile;
    if (!profile) throw new Error(`找不到 OpenCode profile “${name}”`);

    const files = await this.manager.getNativeFiles('opencode');
    console.log(chalk.yellow(`\n将同步 OpenCode profile “${name}” 的模型，并写入：`));
    console.log(chalk.gray(`  • ${this.manager.profilesPath}`));
    files.forEach((file) => console.log(chalk.gray(`  • ${file.path}`)));
    const { approve } = await inquirer.prompt([
      { type: 'confirm', name: 'approve', message: '确认同步并应用到 OpenCode？', default: true }
    ]);
    if (!approve) {
      console.log(chalk.yellow('已取消。'));
      return;
    }

    const result = await this.manager.syncOpenCodeModels(name);
    console.log(chalk.green(`✅ 已同步 ${result.discoveredCount} 个模型；OpenCode 当前可用 ${result.models.length} 个模型。`));
    if (result.profile.model) {
      console.log(chalk.gray(`   默认模型保持为：${result.profile.model}`));
    } else {
      console.log(chalk.gray('   未设置默认模型；请在 OpenCode 中用 /models 选择。'));
    }
    if (result.modelFilters.whitelist.length > 0) {
      console.log(chalk.yellow(`   注意：现有 whitelist 含 ${result.modelFilters.whitelist.length} 项，未列出的模型可能仍被隐藏。`));
    }
    if (result.modelFilters.blacklist.length > 0) {
      console.log(chalk.yellow(`   注意：现有 blacklist 含 ${result.modelFilters.blacklist.length} 项，部分模型可能仍被隐藏。`));
    }
  }

  async applyProfile(tool, name, { confirmed = false } = {}) {
    const profile = (await this.manager.list(tool)).find((item) => item.name === name)?.profile;
    if (!profile) throw new Error(`找不到 profile “${name}”`);

    if (!confirmed) {
      const files = await this.manager.getNativeFiles(tool);
      console.log(chalk.yellow(`\n将把 “${name}” 写入：`));
      files.forEach((file) => console.log(chalk.gray(`  • ${file.path}`)));
      const { approve } = await inquirer.prompt([
        { type: 'confirm', name: 'approve', message: '确认应用此配置？', default: true }
      ]);
      if (!approve) {
        console.log(chalk.yellow('已取消。'));
        return;
      }
    }

    await this.manager.apply(tool, name);
    console.log(chalk.green(`✅ 已应用 ${TOOL_DETAILS[tool].title} profile “${name}”`));
    console.log(chalk.gray(`   Base URL: ${safeUrlDisplay(profile.baseUrl)}`));
    console.log(chalk.gray(`   ${credentialSummary(profile)}`));
  }

  async showProfiles(tool) {
    const profiles = await this.manager.list(tool);
    const active = await this.manager.getActive(tool);
    const detail = TOOL_DETAILS[tool];
    console.log(chalk.cyan.bold(`\n${detail.icon} ${detail.title} profiles`));
    if (profiles.length === 0) {
      console.log(chalk.yellow('暂无保存的 profile。'));
      return;
    }
    for (const { name, profile } of profiles) {
      const activeMark = active?.name === name ? chalk.green(' ★ 当前') : '';
      console.log(`${chalk.white.bold(name)}${activeMark}`);
      console.log(chalk.gray(`  Base URL: ${safeUrlDisplay(profile.baseUrl)}`));
      console.log(chalk.gray(`  ${credentialSummary(profile)}`));
      if (profile.model) console.log(chalk.gray(`  Model: ${profile.model}`));
      if (profile.models?.length) console.log(chalk.gray(`  Models: ${profile.models.length}`));
      if (profile.providerId) console.log(chalk.gray(`  Provider: ${profile.providerId}`));
    }
  }

  async showStatus() {
    console.log(chalk.cyan.bold('\n📊 Agent CLI 当前状态'));
    for (const [tool, detail] of Object.entries(TOOL_DETAILS)) {
      const active = await this.manager.getActive(tool);
      if (!active) {
        console.log(chalk.gray(`${detail.icon} ${detail.title}: 未应用 profile`));
        continue;
      }
      console.log(chalk.white(`${detail.icon} ${detail.title}: ${active.name}`));
      console.log(chalk.gray(`   ${safeUrlDisplay(active.profile.baseUrl)} · ${credentialSummary(active.profile)}`));
    }
  }

  async editProfilesJson() {
    const profilesPath = await this.manager.ensureProfiles();
    console.log(chalk.cyan(`\n编辑配置库：${profilesPath}`));
    await this.editor.edit(profilesPath);
    await this.manager.getProfilesDocument();
    console.log(chalk.green('✅ profiles.json 的 JSON 格式有效；应用时会继续校验对应 profile。'));
  }

  async editNativeConfig(tool) {
    const files = await this.manager.getNativeFiles(tool);
    let selected = files[0];
    if (files.length > 1) {
      const { filePath } = await inquirer.prompt([
        {
          type: 'list', name: 'filePath', message: '选择原生配置文件：',
          choices: files.map((file) => ({ name: `${file.label} (${file.path})`, value: file.path }))
        }
      ]);
      selected = files.find((file) => file.path === filePath);
    }
    console.log(chalk.yellow(`\n高级编辑：${selected.path}`));
    console.log(chalk.gray('保存后由对应工具读取；请确认 JSON/JSONC/TOML 格式正确。'));
    await this.editor.edit(selected.path, { initialContent: selected.format === 'toml' ? '' : '{}\n' });
  }
}

export default AgentCliApp;
