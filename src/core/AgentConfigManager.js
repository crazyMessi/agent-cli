import os from 'node:os';

import ClaudeCodeAdapter from './adapters/ClaudeCodeAdapter.js';
import CodexAdapter from './adapters/CodexAdapter.js';
import OpenCodeAdapter from './adapters/OpenCodeAdapter.js';
import OpenAICompatibleModelCatalog from './OpenAICompatibleModelCatalog.js';
import ProfileStore, { TOOL_NAMES } from './ProfileStore.js';

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label}不能为空`);
  }
}

function assertUrl(value) {
  assertNonEmptyString(value, 'Base URL');
  try {
    new URL(value);
  } catch {
    throw new Error('Base URL 必须是有效的 URL');
  }
}

function normalizeOptionalString(value, label, fallback = '') {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  if (typeof value !== 'string') {
    throw new Error(`${label}必须是字符串`);
  }
  return value.trim() || fallback;
}

function normalizeOpenCodeModels(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error('OpenCode 模型列表必须是数组');
  }

  const models = new Map();
  for (const entry of value) {
    const rawModel = typeof entry === 'string' ? { id: entry } : entry;
    if (rawModel === null || typeof rawModel !== 'object' || Array.isArray(rawModel)) {
      throw new Error('OpenCode 模型必须是字符串或对象');
    }
    assertNonEmptyString(rawModel.id, 'OpenCode 模型 ID');
    const id = rawModel.id.trim();
    if (!models.has(id)) {
      models.set(id, {
        id,
        name: normalizeOptionalString(rawModel.name, 'OpenCode 模型名称', id)
      });
    }
  }
  return [...models.values()];
}

function mergeOpenCodeModels(...modelLists) {
  const models = new Map();
  for (const modelList of modelLists) {
    for (const model of normalizeOpenCodeModels(modelList)) {
      const existing = models.get(model.id);
      if (!existing || (existing.name === existing.id && model.name !== model.id)) {
        models.set(model.id, model);
      }
    }
  }
  return [...models.values()];
}

function normalizeProfile(tool, profile) {
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error('配置必须是一个 JSON 对象');
  }

  const normalized = structuredClone(profile);
  assertUrl(normalized.baseUrl);
  normalized.baseUrl = normalized.baseUrl.trim();
  normalized.model = normalizeOptionalString(normalized.model, '模型');
  if (normalized.clearDefaultModel !== undefined && typeof normalized.clearDefaultModel !== 'boolean') {
    throw new Error('clearDefaultModel 必须是布尔值');
  }

  if (tool === 'claude') {
    normalized.authType = normalized.authType || 'authToken';
    if (!['authToken', 'apiKey'].includes(normalized.authType)) {
      throw new Error('Claude Code 的 authType 必须是 authToken 或 apiKey');
    }
    assertNonEmptyString(normalized.apiKey, 'API Key');
    return normalized;
  }

  assertNonEmptyString(normalized.providerId, 'Provider ID');
  normalized.providerId = normalized.providerId.trim();
  normalized.providerName = normalizeOptionalString(
    normalized.providerName,
    'Provider 名称',
    normalized.providerId
  );

  if (tool === 'codex') {
    normalized.keyStorage = normalized.keyStorage || 'authFile';
    if (!['authFile', 'environment'].includes(normalized.keyStorage)) {
      throw new Error('Codex 的 keyStorage 必须是 authFile 或 environment');
    }
    if (normalized.keyStorage === 'environment') {
      normalized.envKey = normalizeOptionalString(normalized.envKey, '环境变量名', 'OPENAI_API_KEY');
      delete normalized.apiKey;
    } else {
      assertNonEmptyString(normalized.apiKey, 'API Key');
    }
  }

  if (tool === 'opencode') {
    normalized.keyStorage = normalized.keyStorage || 'config';
    if (!['config', 'authFile'].includes(normalized.keyStorage)) {
      throw new Error('OpenCode 的 keyStorage 必须是 config 或 authFile');
    }
    normalized.npm = normalizeOptionalString(normalized.npm, 'OpenCode npm provider', '@ai-sdk/openai-compatible');
    normalized.models = normalizeOpenCodeModels(normalized.models);
    assertNonEmptyString(normalized.apiKey, 'API Key');
  }

  return normalized;
}

class AgentConfigManager {
  constructor({ homeDir = os.homedir(), store, adapters, modelCatalog = new OpenAICompatibleModelCatalog() } = {}) {
    this.store = store || new ProfileStore({ homeDir });
    this.modelCatalog = modelCatalog;
    this.adapters = adapters || {
      claude: new ClaudeCodeAdapter({ homeDir }),
      codex: new CodexAdapter({ homeDir }),
      opencode: new OpenCodeAdapter({ homeDir })
    };
  }

  get profilesPath() {
    return this.store.configPath;
  }

  async ensureProfiles() {
    return this.store.ensure();
  }

  async getProfilesDocument() {
    return this.store.getDocument();
  }

  async upsert(tool, name, profile) {
    this.#assertTool(tool);
    await this.store.upsert(tool, name, normalizeProfile(tool, profile));
  }

  async list(tool) {
    this.#assertTool(tool);
    return this.store.list(tool);
  }

  async getActive(tool) {
    this.#assertTool(tool);
    return this.store.getActive(tool);
  }

  async discoverOpenCodeModels(profile) {
    const normalizedProfile = normalizeProfile('opencode', profile);
    return normalizeOpenCodeModels(await this.modelCatalog.discover(normalizedProfile));
  }

  async syncOpenCodeModels(name) {
    const profile = await this.store.get('opencode', name);
    if (!profile) {
      throw new Error(`找不到 opencode 配置 “${name}”`);
    }

    const normalizedProfile = normalizeProfile('opencode', profile);
    const discoveredModels = await this.discoverOpenCodeModels(normalizedProfile);
    const models = mergeOpenCodeModels(normalizedProfile.models, discoveredModels);
    const updatedProfile = { ...normalizedProfile, models };
    const [result] = await this.applyMany([
      { tool: 'opencode', name, profile: updatedProfile }
    ]);
    return {
      name,
      profile: updatedProfile,
      models,
      discoveredCount: discoveredModels.length,
      ...result
    };
  }

  async apply(tool, name) {
    this.#assertTool(tool);
    const profile = await this.store.get(tool, name);
    if (!profile) {
      throw new Error(`找不到 ${tool} 配置 “${name}”`);
    }

    const [result] = await this.applyMany([{ tool, name, profile }]);
    return result;
  }

  /**
   * Applies one named supplier to several tools as a single transaction.
   * Native files are written first; the profile library is updated only after
   * every adapter succeeds. Any later failure restores both kinds of state.
   */
  async applyMany(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('至少需要应用一个 profile');
    }

    const seen = new Set();
    const prepared = [];
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error('批量应用项必须是对象');
      }
      const { tool, name } = entry;
      this.#assertTool(tool);
      assertNonEmptyString(name, 'Profile 名称');
      const normalizedName = name.trim();
      const identity = `${tool}:${normalizedName}`;
      if (seen.has(identity)) {
        throw new Error(`重复应用 ${tool} profile “${normalizedName}”`);
      }
      seen.add(identity);

      const sourceProfile = Object.hasOwn(entry, 'profile')
        ? entry.profile
        : await this.store.get(tool, normalizedName);
      if (!sourceProfile) {
        throw new Error(`找不到 ${tool} 配置 “${normalizedName}”`);
      }

      const adapter = this.adapters[tool];
      if (!adapter) {
        throw new Error(`${tool} 配置写入尚未实现`);
      }
      // Raw JSON edits bypass upsert(), so validate and normalize before any
      // adapter is allowed to touch a native configuration file.
      prepared.push({
        tool,
        name: normalizedName,
        profile: normalizeProfile(tool, sourceProfile),
        adapter
      });
    }

    const storeSnapshot = typeof this.store.captureSnapshot === 'function'
      ? await this.store.captureSnapshot()
      : null;
    const documentBeforeApply = storeSnapshot ? null : await this.store.getDocument();
    const applied = [];
    try {
      for (const item of prepared) {
        const { rollback, ...result } = await item.adapter.apply(item.profile);
        applied.push({ rollback });
        item.result = result;
      }

      for (const item of prepared) {
        await this.store.upsert(item.tool, item.name, item.profile);
        await this.store.activate(item.tool, item.name);
      }

      return prepared.map(({ tool, name, profile, result }) => ({
        tool,
        name,
        profile,
        ...result
      }));
    } catch (error) {
      const rollbackJobs = [
        ...applied.reverse().map(({ rollback }) => async () => {
          if (typeof rollback === 'function') await rollback();
        }),
        async () => {
          if (storeSnapshot) return this.store.restoreSnapshot(storeSnapshot);
          return this.store.replaceDocument(documentBeforeApply);
        }
      ];
      const rollbackResults = await Promise.allSettled(rollbackJobs.map((job) => job()));
      if (rollbackResults.some((result) => result.status === 'rejected')) {
        throw new Error(`${error.message}；部分配置回滚失败`);
      }
      throw error;
    }
  }

  async getNativeFiles(tool) {
    this.#assertTool(tool);
    const adapter = this.adapters[tool];
    if (!adapter) {
      return [];
    }
    return adapter.getNativeFiles();
  }

  async getNativeProviderIds(tool) {
    this.#assertTool(tool);
    const adapter = this.adapters[tool];
    if (!adapter || typeof adapter.getProviderIds !== 'function') return [];
    const providerIds = await adapter.getProviderIds();
    if (!Array.isArray(providerIds)) return [];
    return [...new Set(providerIds
      .filter((providerId) => typeof providerId === 'string')
      .map((providerId) => providerId.trim())
      .filter(Boolean))];
  }

  #assertTool(tool) {
    if (!TOOL_NAMES.has(tool)) {
      throw new Error(`不支持的工具: ${tool}`);
    }
  }

}

export { normalizeProfile };
export default AgentConfigManager;
