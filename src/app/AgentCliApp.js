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

const TOOL_NAMES = Object.keys(TOOL_DETAILS);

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

function isLoopbackHostname(hostname) {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname.toLowerCase());
}

function validQuickConnectionUrl(value) {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol)) {
      return '快速连接只支持 HTTP(S) Base URL';
    }
    if (url.protocol === 'http:' && !isLoopbackHostname(url.hostname)) {
      return '远程供应商必须使用 HTTPS；本机 loopback 服务可使用 HTTP';
    }
    if (url.username || url.password || url.search || url.hash) {
      return 'Base URL 不能包含认证信息、查询参数或片段';
    }
    return true;
  } catch {
    return '请输入有效 URL（例如 https://api.example.com/v1）';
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

function parseToolList(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new Error('目标工具必须是逗号分隔的字符串');
  }

  const tools = [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))];
  if (tools.length === 0) {
    throw new Error('请至少指定一个目标工具');
  }
  const unsupported = tools.filter((tool) => !TOOL_NAMES.includes(tool));
  if (unsupported.length > 0) {
    throw new Error(`不支持的目标工具: ${unsupported.join(', ')}；可选 claude、codex、opencode`);
  }
  return tools;
}

function connectionKindFor(tools) {
  const hasClaude = tools.includes('claude');
  const hasOpenAiTool = tools.some((tool) => tool === 'codex' || tool === 'opencode');
  if (hasClaude && hasOpenAiTool) {
    throw new Error('一次快速连接只能配置 Anthropic 或 OpenAI-compatible 接口；如需两种接口，请用相同名称分别连接');
  }
  return hasClaude ? 'anthropic' : 'openai';
}

function hasSelectedTools(value) {
  return Array.isArray(value) && value.length > 0 ? true : '请至少选择一个工具';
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
    program
      .command('connect [name]')
      .description('快速连接供应商：只需名称、Base URL 与 API Key')
      .option('--for <tools>', '目标工具，逗号分隔：claude、codex、opencode')
      .action(async (name, options) => this.connectProvider(name, options));

    program
      .command('use [name]')
      .description('将一个已保存的供应商 profile 应用到一个或多个工具')
      .option('--for <tools>', '目标工具，逗号分隔：claude、codex、opencode')
      .action(async (name, options) => this.useProvider(name, options));

    program
      .command('models [name]')
      .description('刷新 OpenCode profile 的模型目录')
      .action(async (name) => this.refreshModels(name));

    program
      .command('advanced')
      .description('打开按工具管理、JSON 与原生配置等高级入口')
      .action(async () => this.showAdvancedMenu());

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
      console.log(chalk.cyan.bold('\nAgent CLI'));
      console.log(chalk.gray('连接、切换和检查供应商；按工具的细节放在高级设置中。'));
      await this.showStatus({ compact: true });
      const { choice } = await inquirer.prompt([
        {
          type: 'list',
          name: 'choice',
          message: '你想做什么？',
          choices: [
            { name: '⚡ 连接新供应商（名称、Base URL、API Key）', value: 'connect' },
            { name: '🔀 切换正在使用的供应商', value: 'use' },
            { name: '↻ 刷新 OpenCode 模型目录', value: 'models' },
            new inquirer.Separator(),
            { name: '📊 查看当前状态', value: 'status' },
            { name: '⚙️ 高级设置（按工具、JSON、原生配置）', value: 'advanced' },
            { name: '🚪 退出', value: 'exit' }
          ]
        }
      ]);

      if (choice === 'exit') return;
      if (choice === 'connect') {
        await this.connectProvider();
        continue;
      }
      if (choice === 'use') {
        await this.useProvider();
        continue;
      }
      if (choice === 'models') {
        await this.refreshModels();
        continue;
      }
      if (choice === 'status') {
        await this.showStatus();
        await waitForEnter();
        continue;
      }
      if (choice === 'advanced') {
        await this.showAdvancedMenu();
        continue;
      }
    }
  }

  async connectProvider(name, options = {}) {
    if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
      throw new Error('供应商名称不能为空');
    }
    const forcedTools = parseToolList(options.for);
    const connectionKind = forcedTools ? connectionKindFor(forcedTools) : await this.#chooseConnectionKind();

    const commonQuestions = [];
    if (!name) {
      commonQuestions.push({
        type: 'input', name: 'name', message: '供应商名称（例如 lizd）：',
        validate: (input) => requiredInput(input, '名称不能为空')
      });
    }
    commonQuestions.push({
      type: 'input', name: 'baseUrl', message: 'Base URL：',
      validate: validQuickConnectionUrl
    });
    const common = await inquirer.prompt(commonQuestions);
    const profileName = (name || common.name).trim();
    const baseUrl = common.baseUrl.trim();
    const apiKey = await this.#promptApiKey();
    const tools = forcedTools || await this.#chooseConnectionTargets(connectionKind);

    const entries = connectionKind === 'anthropic'
      ? [{
          tool: 'claude',
          name: profileName,
          profile: { baseUrl, apiKey, authType: 'authToken', model: '', clearDefaultModel: true }
        }]
      : await this.#buildOpenAiConnectionEntries({ profileName, baseUrl, apiKey, tools });

    if (!entries) {
      console.log(chalk.yellow('已取消，未写入任何配置。'));
      return;
    }

    const approved = await this.#confirmBatchApply(entries, {
      title: `将保存并启用供应商 “${profileName}”`,
      modelCount: entries.find((entry) => entry.tool === 'opencode')?.profile.models?.length
    });
    if (!approved) {
      console.log(chalk.yellow('已取消，未写入任何配置。'));
      return;
    }

    await this.manager.applyMany(entries);
    this.#showBatchApplied(profileName, entries);
  }

  async useProvider(name, options = {}) {
    const forcedTools = parseToolList(options.for);
    const groupedProfiles = await this.#getProfilesGroupedByName();
    if (groupedProfiles.size === 0) {
      console.log(chalk.yellow('还没有保存的供应商，请先选择“连接新供应商”。'));
      return;
    }

    let profileName = name?.trim();
    if (!profileName) {
      const { selectedName } = await inquirer.prompt([
        {
          type: 'list', name: 'selectedName', message: '选择供应商：',
          choices: [...groupedProfiles.entries()].map(([candidate, entries]) => ({
            name: `${candidate} — ${entries.map(({ tool }) => TOOL_DETAILS[tool].title).join('、')}`,
            value: candidate
          }))
        }
      ]);
      profileName = selectedName;
    }

    const availableEntries = groupedProfiles.get(profileName);
    if (!availableEntries) {
      throw new Error(`找不到供应商 profile “${profileName}”`);
    }
    const availableTools = availableEntries.map(({ tool }) => tool);
    const tools = forcedTools || await this.#chooseExistingProfileTargets(profileName, availableTools);
    const missing = tools.filter((tool) => !availableTools.includes(tool));
    if (missing.length > 0) {
      throw new Error(`供应商 “${profileName}” 尚未配置 ${missing.map((tool) => TOOL_DETAILS[tool].title).join('、')}`);
    }

    const entries = availableEntries.filter(({ tool }) => tools.includes(tool));
    const approved = await this.#confirmBatchApply(entries, {
      title: `将把供应商 “${profileName}” 应用到所选工具`
    });
    if (!approved) {
      console.log(chalk.yellow('已取消。'));
      return;
    }

    await this.manager.applyMany(entries);
    this.#showBatchApplied(profileName, entries);
  }

  async refreshModels(name) {
    if (name) return this.syncOpenCodeModels(name);
    return this.chooseAndSyncOpenCodeModels();
  }

  async showAdvancedMenu() {
    while (true) {
      const { choice } = await inquirer.prompt([
        {
          type: 'list',
          name: 'choice',
          message: '高级设置：',
          choices: [
            { name: '按工具管理 profile（Provider ID、协议、存储位置等）', value: 'tool' },
            { name: '查看保存的 profiles', value: 'list' },
            { name: '编辑 agent-cli profiles.json', value: 'edit-json' },
            { name: '编辑原生配置文件', value: 'edit-native' },
            new inquirer.Separator(),
            { name: '← 返回', value: 'back' }
          ]
        }
      ]);

      if (choice === 'back') return;
      if (choice === 'tool') {
        const tool = await this.#chooseTool('选择要管理的工具：');
        await this.showToolMenu(tool);
      }
      if (choice === 'list') {
        const tool = await this.#chooseTool('选择要查看的工具：');
        await this.showProfiles(tool);
        await waitForEnter();
      }
      if (choice === 'edit-json') await this.editProfilesJson();
      if (choice === 'edit-native') {
        const tool = await this.#chooseTool('选择原生配置所属工具：');
        await this.editNativeConfig(tool);
      }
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
        { name: '⚡ 快速连接供应商（推荐）', value: 'quick-connect' },
        { name: '➕ 高级：新增或保存 profile', value: 'add' },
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
          message: `${detail.icon} ${detail.title} 高级配置：`,
          choices
        }
      ]);

      if (choice === 'back') return;
      if (choice === 'quick-connect') await this.connectProvider(undefined, { for: tool });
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

  async #chooseConnectionKind() {
    const { kind } = await inquirer.prompt([
      {
        type: 'list', name: 'kind', message: '供应商提供哪种接口？',
        choices: [
          { name: 'OpenAI-compatible（用于 Codex、OpenCode）', value: 'openai' },
          { name: 'Anthropic-compatible（用于 Claude Code）', value: 'anthropic' }
        ]
      }
    ]);
    return kind;
  }

  async #chooseConnectionTargets(kind) {
    if (kind === 'anthropic') return ['claude'];

    const { tools } = await inquirer.prompt([
      {
        type: 'checkbox', name: 'tools', message: '要用于哪些工具？',
        choices: [
          { name: '💻 Codex', value: 'codex', checked: true },
          { name: '🔧 OpenCode', value: 'opencode', checked: true }
        ],
        validate: hasSelectedTools
      }
    ]);
    return tools;
  }

  async #buildOpenAiConnectionEntries({ profileName, baseUrl, apiKey, tools }) {
    const providerId = await this.#resolveQuickProviderId(profileName, tools);
    const sharedProfile = {
      baseUrl,
      apiKey,
      providerId,
      providerName: profileName,
      model: '',
      clearDefaultModel: true,
      keyStorage: 'authFile'
    };
    let models = [];

    if (tools.includes('opencode')) {
      console.log(chalk.gray('\n正在读取供应商模型目录（只请求 /models，尚未写入本机）…'));
      try {
        models = await this.manager.discoverOpenCodeModels({
          ...sharedProfile,
          npm: '@ai-sdk/openai-compatible',
          models: []
        });
        console.log(chalk.green(`✓ 已发现 ${models.length} 个模型；会导入 OpenCode，默认模型保持未选择。`));
      } catch (error) {
        console.log(chalk.yellow(`无法读取模型目录：${error.message}`));
        const { continueWithoutModels } = await inquirer.prompt([
          {
            type: 'confirm', name: 'continueWithoutModels',
            message: '仍保存连接吗？稍后可用 agent-cli models 刷新模型。',
            default: true
          }
        ]);
        if (!continueWithoutModels) return null;
      }
    }

    const entries = [];
    if (tools.includes('codex')) {
      entries.push({
        tool: 'codex',
        name: profileName,
        profile: { ...sharedProfile }
      });
    }
    if (tools.includes('opencode')) {
      entries.push({
        tool: 'opencode',
        name: profileName,
        profile: {
          ...sharedProfile,
          npm: '@ai-sdk/openai-compatible',
          models
        }
      });
    }
    return entries;
  }

  async #resolveQuickProviderId(profileName, tools) {
    const existingProfiles = (await Promise.all(tools.map(async (tool) => ({
      tool,
      profiles: await this.manager.list(tool)
    })))).flatMap(({ tool, profiles }) => profiles.map((item) => ({ tool, ...item })));
    const nativeProviderIds = typeof this.manager.getNativeProviderIds === 'function'
      ? await Promise.all(tools.map(async (tool) => ({
          tool,
          providerIds: await this.manager.getNativeProviderIds(tool)
        })))
      : [];
    const providerIdFor = (item) => (
      typeof item.profile.providerId === 'string' ? item.profile.providerId.trim() : ''
    );
    const sameNameProviderIds = new Set(existingProfiles
      .filter((item) => item.name === profileName)
      .map(providerIdFor)
      .filter(Boolean));
    const isAvailable = (providerId) => {
      const conflictsWithSavedProfile = existingProfiles.some((item) => (
        item.name !== profileName && providerIdFor(item) === providerId
      ));
      if (conflictsWithSavedProfile) return false;

      return nativeProviderIds.every(({ tool, providerIds }) => {
        if (!providerIds.includes(providerId)) return true;
        return existingProfiles.some((item) => (
          item.tool === tool && item.name === profileName && providerIdFor(item) === providerId
        ));
      });
    };

    if (sameNameProviderIds.size === 1) {
      const [providerId] = sameNameProviderIds;
      if (isAvailable(providerId)) return providerId;
    }

    const baseProviderId = slugify(profileName);
    let providerId = baseProviderId;
    let suffix = 2;
    while (!isAvailable(providerId)) {
      providerId = `${baseProviderId}-${suffix}`;
      suffix += 1;
    }
    return providerId;
  }

  async #getProfilesGroupedByName() {
    const lists = await Promise.all(TOOL_NAMES.map(async (tool) => ({
      tool,
      profiles: await this.manager.list(tool)
    })));
    const grouped = new Map();
    for (const { tool, profiles } of lists) {
      for (const { name, profile } of profiles) {
        const entries = grouped.get(name) || [];
        entries.push({ tool, name, profile });
        grouped.set(name, entries);
      }
    }
    return new Map([...grouped.entries()].sort(([left], [right]) => left.localeCompare(right)));
  }

  async #chooseExistingProfileTargets(profileName, availableTools) {
    const { tools } = await inquirer.prompt([
      {
        type: 'checkbox', name: 'tools', message: `将 “${profileName}” 应用到：`,
        choices: availableTools.map((tool) => ({
          name: `${TOOL_DETAILS[tool].icon} ${TOOL_DETAILS[tool].title}`,
          value: tool,
          checked: true
        })),
        validate: hasSelectedTools
      }
    ]);
    return tools;
  }

  async #chooseTool(message) {
    const { tool } = await inquirer.prompt([
      {
        type: 'list', name: 'tool', message,
        choices: Object.entries(TOOL_DETAILS).map(([value, detail]) => ({
          name: `${detail.icon} ${detail.title} — ${detail.description}`,
          value
        }))
      }
    ]);
    return tool;
  }

  async #confirmBatchApply(entries, { title, modelCount } = {}) {
    const nativeFiles = (await Promise.all(entries.map((entry) => this.manager.getNativeFiles(entry.tool)))).flat();
    const uniquePaths = [...new Set(nativeFiles.map((file) => file.path))];
    console.log(chalk.yellow(`\n${title || '将应用所选 profile'}`));
    for (const entry of entries) {
      console.log(chalk.gray(`  • ${TOOL_DETAILS[entry.tool].title}: ${safeUrlDisplay(entry.profile.baseUrl)}`));
    }
    if (typeof modelCount === 'number') {
      console.log(chalk.gray(`  • OpenCode 模型目录：${modelCount} 个`));
    }
    const toolsThatClearDefaults = entries
      .filter((entry) => entry.profile.clearDefaultModel)
      .map((entry) => TOOL_DETAILS[entry.tool].title);
    if (toolsThatClearDefaults.length > 0) {
      console.log(chalk.gray(`  • 若检测到旧供应商，将清除其默认模型：${toolsThatClearDefaults.join('、')}`));
    }
    if (this.manager.profilesPath) {
      console.log(chalk.gray(`\n将写入 profile 库：${this.manager.profilesPath}`));
    }
    console.log(chalk.gray('将写入原生配置：'));
    uniquePaths.forEach((filePath) => console.log(chalk.gray(`  • ${filePath}`)));
    console.log(chalk.gray('密钥不会显示；写入失败会尝试恢复全部受影响配置。'));
    const { approve } = await inquirer.prompt([
      { type: 'confirm', name: 'approve', message: '确认保存并应用？', default: true }
    ]);
    return approve;
  }

  #showBatchApplied(profileName, entries) {
    console.log(chalk.green(`✅ 供应商 “${profileName}” 已启用：`));
    for (const entry of entries) {
      const modelSummary = entry.tool === 'opencode' && entry.profile.models?.length
        ? ` · ${entry.profile.models.length} 个模型`
        : '';
      console.log(chalk.gray(`  ✓ ${TOOL_DETAILS[entry.tool].title}${modelSummary}`));
    }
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

  async showStatus({ compact = false } = {}) {
    if (!compact) console.log(chalk.cyan.bold('\n📊 Agent CLI 当前状态'));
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
