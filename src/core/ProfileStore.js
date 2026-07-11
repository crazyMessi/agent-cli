import { chmod, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { writePrivateText } from './private-file.js';

const TOOL_NAMES = new Set(['claude', 'codex', 'opencode']);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return structuredClone(value);
}

function defaultDocument() {
  return {
    schemaVersion: 1,
    profiles: {
      claude: {},
      codex: {},
      opencode: {}
    },
    active: {
      claude: null,
      codex: null,
      opencode: null
    }
  };
}

/**
 * Stores agent-cli's named connection profiles.
 *
 * The store deliberately owns only the profile catalogue. Writing a selected
 * profile to Claude Code, Codex, or OpenCode is an adapter responsibility.
 */
class ProfileStore {
  constructor({ homeDir = os.homedir(), configDir } = {}) {
    this.configDir = configDir || path.join(homeDir, '.agent-cli');
    this.configPath = path.join(this.configDir, 'profiles.json');
  }

  async getDocument() {
    return clone(await this.#readDocument());
  }

  async replaceDocument(document) {
    await this.#writeDocument(clone(document));
  }

  async captureSnapshot() {
    try {
      return { exists: true, content: await readFile(this.configPath, 'utf8') };
    } catch (error) {
      if (error.code === 'ENOENT') return { exists: false };
      throw new Error(`读取 profiles.json 失败: ${error.message}`);
    }
  }

  async restoreSnapshot(snapshot) {
    if (snapshot === null || typeof snapshot !== 'object' || typeof snapshot.exists !== 'boolean') {
      throw new Error('profiles.json 快照无效');
    }
    if (!snapshot.exists) {
      await rm(this.configPath, { force: true });
      return;
    }
    if (typeof snapshot.content !== 'string') {
      throw new Error('profiles.json 快照内容无效');
    }
    await mkdir(this.configDir, { recursive: true, mode: 0o700 });
    await this.#setPrivateMode(this.configDir, 0o700);
    await writePrivateText(this.configPath, snapshot.content);
  }

  async ensure() {
    try {
      await readFile(this.configPath, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw new Error(`读取 profiles.json 失败: ${error.message}`);
      }
      await this.#writeDocument(defaultDocument());
    }
    return this.configPath;
  }

  async list(tool) {
    this.#assertTool(tool);
    const document = await this.#readDocument();
    return Object.entries(document.profiles[tool]).map(([name, profile]) => ({
      name,
      profile: clone(profile)
    }));
  }

  async get(tool, name) {
    this.#assertTool(tool);
    const document = await this.#readDocument();
    const profile = document.profiles[tool][name];
    return profile ? clone(profile) : null;
  }

  async getActive(tool) {
    this.#assertTool(tool);
    const document = await this.#readDocument();
    const name = document.active[tool];
    const profile = name ? document.profiles[tool][name] : null;

    return profile ? { name, profile: clone(profile) } : null;
  }

  async upsert(tool, name, profile) {
    this.#assertTool(tool);
    this.#assertName(name);
    if (!isObject(profile)) {
      throw new Error('配置必须是一个 JSON 对象');
    }

    const document = await this.#readDocument();
    document.profiles[tool][name.trim()] = clone(profile);
    await this.#writeDocument(document);
  }

  async remove(tool, name) {
    this.#assertTool(tool);
    this.#assertName(name);

    const document = await this.#readDocument();
    const normalizedName = name.trim();
    delete document.profiles[tool][normalizedName];
    if (document.active[tool] === normalizedName) {
      document.active[tool] = null;
    }
    await this.#writeDocument(document);
  }

  async activate(tool, name) {
    this.#assertTool(tool);
    this.#assertName(name);

    const document = await this.#readDocument();
    const normalizedName = name.trim();
    if (!document.profiles[tool][normalizedName]) {
      throw new Error(`找不到 ${tool} 配置 “${normalizedName}”`);
    }

    document.active[tool] = normalizedName;
    await this.#writeDocument(document);
  }

  #assertTool(tool) {
    if (!TOOL_NAMES.has(tool)) {
      throw new Error(`不支持的工具: ${tool}`);
    }
  }

  #assertName(name) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('配置名称不能为空');
    }
  }

  async #readDocument() {
    let content;
    try {
      content = await readFile(this.configPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        return defaultDocument();
      }
      throw new Error(`读取 profiles.json 失败: ${error.message}`);
    }

    try {
      return this.#normalize(JSON.parse(content));
    } catch (error) {
      throw new Error(`profiles.json 不是有效 JSON: ${error.message}`);
    }
  }

  #normalize(document) {
    if (!isObject(document)) {
      throw new Error('根节点必须是一个 JSON 对象');
    }

    const profiles = isObject(document.profiles) ? document.profiles : {};
    const active = isObject(document.active) ? document.active : {};
    const defaults = defaultDocument();

    return {
      ...document,
      schemaVersion: document.schemaVersion ?? defaults.schemaVersion,
      profiles: {
        ...profiles,
        claude: isObject(profiles.claude) ? profiles.claude : {},
        codex: isObject(profiles.codex) ? profiles.codex : {},
        opencode: isObject(profiles.opencode) ? profiles.opencode : {}
      },
      active: {
        ...active,
        claude: typeof active.claude === 'string' ? active.claude : null,
        codex: typeof active.codex === 'string' ? active.codex : null,
        opencode: typeof active.opencode === 'string' ? active.opencode : null
      }
    };
  }

  async #writeDocument(document) {
    const normalized = this.#normalize(document);
    await mkdir(this.configDir, { recursive: true, mode: 0o700 });
    await this.#setPrivateMode(this.configDir, 0o700);

    const content = `${JSON.stringify(normalized, null, 2)}\n`;
    await writePrivateText(this.configPath, content);
  }

  async #setPrivateMode(targetPath, mode) {
    if (process.platform !== 'win32') {
      await chmod(targetPath, mode);
    }
  }
}

export { TOOL_NAMES };
export default ProfileStore;
