import os from 'node:os';

import ClaudeCodeAdapter from './adapters/ClaudeCodeAdapter.js';
import CodexAdapter from './adapters/CodexAdapter.js';
import OpenCodeAdapter from './adapters/OpenCodeAdapter.js';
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

function normalizeProfile(tool, profile) {
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error('配置必须是一个 JSON 对象');
  }

  const normalized = structuredClone(profile);
  assertUrl(normalized.baseUrl);
  normalized.baseUrl = normalized.baseUrl.trim();
  normalized.model = normalizeOptionalString(normalized.model, '模型');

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
    assertNonEmptyString(normalized.apiKey, 'API Key');
  }

  return normalized;
}

class AgentConfigManager {
  constructor({ homeDir = os.homedir(), store, adapters } = {}) {
    this.store = store || new ProfileStore({ homeDir });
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

  async apply(tool, name) {
    this.#assertTool(tool);
    const profile = await this.store.get(tool, name);
    if (!profile) {
      throw new Error(`找不到 ${tool} 配置 “${name}”`);
    }

    const adapter = this.adapters[tool];
    if (!adapter) {
      throw new Error(`${tool} 配置写入尚未实现`);
    }

    // Raw JSON edits bypass upsert(), so validate and normalize again before
    // any adapter is allowed to touch a native configuration file.
    const normalizedProfile = normalizeProfile(tool, profile);
    const result = await adapter.apply(normalizedProfile);
    await this.store.upsert(tool, name, normalizedProfile);
    await this.store.activate(tool, name);
    return { name, profile: normalizedProfile, ...result };
  }

  async getNativeFiles(tool) {
    this.#assertTool(tool);
    const adapter = this.adapters[tool];
    if (!adapter) {
      return [];
    }
    return adapter.getNativeFiles();
  }

  #assertTool(tool) {
    if (!TOOL_NAMES.has(tool)) {
      throw new Error(`不支持的工具: ${tool}`);
    }
  }
}

export { normalizeProfile };
export default AgentConfigManager;
