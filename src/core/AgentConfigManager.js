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

function normalizeProfile(tool, profile) {
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error('配置必须是一个 JSON 对象');
  }

  const normalized = structuredClone(profile);
  assertUrl(normalized.baseUrl);
  assertNonEmptyString(normalized.apiKey, 'API Key');
  normalized.baseUrl = normalized.baseUrl.trim();

  if (tool === 'claude') {
    normalized.authType = normalized.authType || 'authToken';
    if (!['authToken', 'apiKey'].includes(normalized.authType)) {
      throw new Error('Claude Code 的 authType 必须是 authToken 或 apiKey');
    }
    return normalized;
  }

  assertNonEmptyString(normalized.providerId, 'Provider ID');
  normalized.providerId = normalized.providerId.trim();
  normalized.providerName = normalized.providerName?.trim() || normalized.providerId;

  if (tool === 'codex') {
    normalized.keyStorage = normalized.keyStorage || 'authFile';
    if (!['authFile', 'environment'].includes(normalized.keyStorage)) {
      throw new Error('Codex 的 keyStorage 必须是 authFile 或 environment');
    }
    if (normalized.keyStorage === 'environment') {
      normalized.envKey = normalized.envKey?.trim() || 'OPENAI_API_KEY';
    }
  }

  if (tool === 'opencode') {
    normalized.keyStorage = normalized.keyStorage || 'config';
    if (!['config', 'authFile'].includes(normalized.keyStorage)) {
      throw new Error('OpenCode 的 keyStorage 必须是 config 或 authFile');
    }
    normalized.npm = normalized.npm?.trim() || '@ai-sdk/openai-compatible';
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

    const result = await adapter.apply(profile);
    await this.store.activate(tool, name);
    return { name, profile, ...result };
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
