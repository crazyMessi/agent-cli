import { applyEdits, modify, parse, printParseErrorCode } from 'jsonc-parser';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { isObject, pathExists, readJson, writePrivateJson, writePrivateText } from '../private-file.js';

const OPENCODE_SCHEMA = 'https://opencode.ai/config.json';

function formattingOptions() {
  return {
    insertSpaces: true,
    tabSize: 2,
    eol: '\n'
  };
}

function applyModification(source, jsonPath, value) {
  return applyEdits(source, modify(source, jsonPath, value, { formattingOptions: formattingOptions() }));
}

function parseJsonc(source, label) {
  const errors = [];
  const value = parse(source, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length > 0) {
    throw new Error(`${label} 不是有效 JSONC: ${errors.map((error) => printParseErrorCode(error.error)).join(', ')}`);
  }
  if (!isObject(value)) {
    throw new Error(`${label} 的根节点必须是 JSON 对象`);
  }
  return value;
}

class OpenCodeAdapter {
  constructor({
    homeDir,
    opencodeConfig = process.env.OPENCODE_CONFIG,
    opencodeConfigDir = process.env.OPENCODE_CONFIG_DIR,
    xdgConfigHome = process.env.XDG_CONFIG_HOME,
    xdgDataHome = process.env.XDG_DATA_HOME
  } = {}) {
    this.configOverride = opencodeConfig;
    this.configDir = opencodeConfigDir || path.join(xdgConfigHome || path.join(homeDir, '.config'), 'opencode');
    this.dataDir = path.join(xdgDataHome || path.join(homeDir, '.local', 'share'), 'opencode');
    this.authPath = path.join(this.dataDir, 'auth.json');
  }

  async getConfigPath() {
    if (this.configOverride) {
      return path.resolve(this.configOverride);
    }

    const candidates = [
      path.join(this.configDir, 'opencode.jsonc'),
      path.join(this.configDir, 'opencode.json')
    ];

    for (const candidate of candidates) {
      if (await pathExists(candidate)) {
        return candidate;
      }
    }

    return candidates[0];
  }

  async getNativeFiles() {
    return [
      { label: 'OpenCode config', path: await this.getConfigPath(), format: 'jsonc' },
      { label: 'OpenCode auth.json', path: this.authPath, format: 'json' }
    ];
  }

  async apply(profile) {
    const configPath = await this.getConfigPath();
    let source = await this.#readConfigSource(configPath);
    const currentConfig = parseJsonc(source, 'OpenCode config');
    const currentProvider = isObject(currentConfig.provider)
      && isObject(currentConfig.provider[profile.providerId])
      ? currentConfig.provider[profile.providerId]
      : {};

    if (!currentConfig.$schema) {
      source = applyModification(source, ['$schema'], OPENCODE_SCHEMA);
    }
    if (profile.npm) {
      source = applyModification(source, ['provider', profile.providerId, 'npm'], profile.npm);
    }
    source = applyModification(source, ['provider', profile.providerId, 'name'], profile.providerName);
    source = applyModification(source, ['provider', profile.providerId, 'options', 'baseURL'], profile.baseUrl);

    const hasConfigKey = isObject(currentProvider.options) && typeof currentProvider.options.apiKey === 'string';
    if (profile.keyStorage === 'config') {
      source = applyModification(source, ['provider', profile.providerId, 'options', 'apiKey'], profile.apiKey);
    } else if (hasConfigKey) {
      source = applyModification(source, ['provider', profile.providerId, 'options', 'apiKey'], undefined);
    }

    if (profile.model) {
      const providerPrefix = `${profile.providerId}/`;
      const modelId = profile.model.startsWith(providerPrefix)
        ? profile.model.slice(providerPrefix.length)
        : profile.model;
      const selectedModel = `${providerPrefix}${modelId}`;
      source = applyModification(source, ['model'], selectedModel);

      if (modelId) {
        const existingModel = isObject(currentProvider.models) && isObject(currentProvider.models[modelId])
          ? currentProvider.models[modelId]
          : {};
        source = applyModification(source, ['provider', profile.providerId, 'models', modelId], {
          ...existingModel,
          name: existingModel.name || modelId
        });
      }
    }

    await writePrivateText(configPath, source.endsWith('\n') ? source : `${source}\n`);

    if (profile.keyStorage === 'authFile') {
      const auth = await readJson(this.authPath, {}, 'OpenCode auth.json');
      const existing = isObject(auth[profile.providerId]) ? auth[profile.providerId] : {};
      auth[profile.providerId] = {
        type: 'api',
        key: profile.apiKey,
        ...(isObject(existing.metadata) ? { metadata: existing.metadata } : {})
      };
      await writePrivateJson(this.authPath, auth);
    }

    return { files: await this.getNativeFiles() };
  }

  async #readConfigSource(configPath) {
    try {
      return await readFile(configPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        return '{}\n';
      }
      throw new Error(`读取 OpenCode config 失败: ${error.message}`);
    }
  }
}

export default OpenCodeAdapter;
