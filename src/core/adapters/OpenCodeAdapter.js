import { applyEdits, modify, parse, printParseErrorCode } from 'jsonc-parser';
import path from 'node:path';

import {
  isObject,
  parseJsonObject,
  pathExists,
  readFileSnapshot,
  restoreFileSnapshot,
  writePrivateJson,
  writePrivateText
} from '../private-file.js';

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

function stringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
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

  async getProviderIds() {
    const configPath = await this.getConfigPath();
    const configSnapshot = await readFileSnapshot(configPath, '{}\n', 'OpenCode config');
    const config = parseJsonc(configSnapshot.content, 'OpenCode config');
    return isObject(config.provider) ? Object.keys(config.provider) : [];
  }

  async apply(profile) {
    const configPath = await this.getConfigPath();
    const configSnapshot = await readFileSnapshot(configPath, '{}\n', 'OpenCode config');
    let source = configSnapshot.content;
    const currentConfig = parseJsonc(source, 'OpenCode config');
    const currentProvider = isObject(currentConfig.provider)
      && isObject(currentConfig.provider[profile.providerId])
      ? currentConfig.provider[profile.providerId]
      : {};
    const currentProviderOptions = isObject(currentProvider.options) ? currentProvider.options : {};
    const modelFilters = {
      whitelist: stringArray(currentProvider.whitelist),
      blacklist: stringArray(currentProvider.blacklist)
    };

    if (!currentConfig.$schema) {
      source = applyModification(source, ['$schema'], OPENCODE_SCHEMA);
    }
    if (profile.npm) {
      source = applyModification(source, ['provider', profile.providerId, 'npm'], profile.npm);
    }
    source = applyModification(source, ['provider', profile.providerId, 'name'], profile.providerName);
    source = applyModification(source, ['provider', profile.providerId, 'options', 'baseURL'], profile.baseUrl);

    const hasConfigKey = typeof currentProviderOptions.apiKey === 'string';
    if (profile.keyStorage === 'config') {
      source = applyModification(source, ['provider', profile.providerId, 'options', 'apiKey'], profile.apiKey);
    } else if (hasConfigKey) {
      source = applyModification(source, ['provider', profile.providerId, 'options', 'apiKey'], undefined);
    }

    const modelsToWrite = new Map(profile.models.map((model) => [model.id, model]));
    if (profile.model) {
      const providerPrefix = `${profile.providerId}/`;
      const modelId = profile.model.startsWith(providerPrefix)
        ? profile.model.slice(providerPrefix.length)
        : profile.model;
      const selectedModel = `${providerPrefix}${modelId}`;
      source = applyModification(source, ['model'], selectedModel);

      if (modelId) {
        modelsToWrite.set(modelId, modelsToWrite.get(modelId) || { id: modelId, name: modelId });
      }
    } else if (profile.clearDefaultModel && (
      typeof currentConfig.model !== 'string'
      || !currentConfig.model.startsWith(`${profile.providerId}/`)
      || currentProviderOptions.baseURL !== profile.baseUrl
    )) {
      source = applyModification(source, ['model'], undefined);
    }

    for (const model of modelsToWrite.values()) {
      const existingModel = isObject(currentProvider.models) && isObject(currentProvider.models[model.id])
        ? currentProvider.models[model.id]
        : {};
      const existingName = typeof existingModel.name === 'string' ? existingModel.name : '';
      source = applyModification(source, ['provider', profile.providerId, 'models', model.id], {
        ...existingModel,
        name: existingName && existingName !== model.id ? existingName : model.name || model.id
      });
    }

    let authSnapshot;
    let nextAuth;
    if (profile.keyStorage === 'authFile') {
      authSnapshot = await readFileSnapshot(this.authPath, '{}\n', 'OpenCode auth.json');
      const auth = parseJsonObject(authSnapshot.content, 'OpenCode auth.json');
      const existing = isObject(auth[profile.providerId]) ? auth[profile.providerId] : {};
      nextAuth = {
        ...auth,
        [profile.providerId]: {
          type: 'api',
          key: profile.apiKey,
          ...(isObject(existing.metadata) ? { metadata: existing.metadata } : {})
        }
      };
    }

    const rollback = async () => {
      const rollbackResults = await Promise.allSettled([
        restoreFileSnapshot(configPath, configSnapshot),
        ...(authSnapshot ? [restoreFileSnapshot(this.authPath, authSnapshot)] : [])
      ]);
      if (rollbackResults.some((result) => result.status === 'rejected')) {
        throw new Error('部分 OpenCode 配置回滚失败');
      }
    };

    try {
      await writePrivateText(configPath, source.endsWith('\n') ? source : `${source}\n`);
      if (authSnapshot) {
        await writePrivateJson(this.authPath, nextAuth);
      }
    } catch (error) {
      try {
        await rollback();
      } catch {
        throw new Error(`${error.message}；部分 OpenCode 配置回滚失败`);
      }
      throw error;
    }

    return { files: await this.getNativeFiles(), modelFilters, rollback };
  }
}

export default OpenCodeAdapter;
