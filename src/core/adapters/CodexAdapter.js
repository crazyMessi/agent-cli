import TOML from '@iarna/toml';
import path from 'node:path';

import {
  isObject,
  parseJsonObject,
  readFileSnapshot,
  restoreFileSnapshot,
  writePrivateJson,
  writePrivateText
} from '../private-file.js';

function parseToml(content) {
  try {
    const value = TOML.parse(content);
    if (!isObject(value)) {
      throw new Error('根节点必须是 TOML table');
    }
    return value;
  } catch (error) {
    throw new Error(`config.toml 不是有效 TOML: ${error.message}`);
  }
}

class CodexAdapter {
  constructor({ homeDir, codexHome = process.env.CODEX_HOME } = {}) {
    this.configDir = codexHome || path.join(homeDir, '.codex');
    this.configPath = path.join(this.configDir, 'config.toml');
    this.authPath = path.join(this.configDir, 'auth.json');
  }

  getNativeFiles() {
    return [
      { label: 'Codex config.toml', path: this.configPath, format: 'toml' },
      { label: 'Codex auth.json', path: this.authPath, format: 'json' }
    ];
  }

  async getProviderIds() {
    const configSnapshot = await readFileSnapshot(this.configPath, '', 'Codex config.toml');
    const config = parseToml(configSnapshot.content);
    const providers = isObject(config.model_providers) ? config.model_providers : {};
    return Object.keys(providers);
  }

  async apply(profile) {
    const configSnapshot = await readFileSnapshot(this.configPath, '', 'Codex config.toml');
    const config = parseToml(configSnapshot.content);
    const providers = isObject(config.model_providers) ? config.model_providers : {};
    const previousProviderId = typeof config.model_provider === 'string' ? config.model_provider : '';
    const existingProvider = isObject(providers[profile.providerId])
      ? providers[profile.providerId]
      : {};

    const provider = {
      ...existingProvider,
      name: profile.providerName,
      base_url: profile.baseUrl,
      wire_api: profile.wireApi || existingProvider.wire_api || 'responses'
    };

    if (profile.keyStorage === 'environment') {
      provider.env_key = profile.envKey;
      provider.requires_openai_auth = false;
    } else {
      delete provider.env_key;
      provider.requires_openai_auth = true;
    }

    config.model_providers = {
      ...providers,
      [profile.providerId]: provider
    };
    config.model_provider = profile.providerId;
    if (profile.model) {
      config.model = profile.model;
    } else if (profile.clearDefaultModel && (
      previousProviderId !== profile.providerId || existingProvider.base_url !== profile.baseUrl
    )) {
      delete config.model;
    }

    let authSnapshot;
    let nextAuth;
    if (profile.keyStorage === 'authFile') {
      authSnapshot = await readFileSnapshot(this.authPath, '{}\n', 'Codex auth.json');
      const auth = parseJsonObject(authSnapshot.content, 'Codex auth.json');
      nextAuth = { ...auth, OPENAI_API_KEY: profile.apiKey };
    }

    const rollback = async () => {
      const rollbackResults = await Promise.allSettled([
        restoreFileSnapshot(this.configPath, configSnapshot),
        ...(authSnapshot ? [restoreFileSnapshot(this.authPath, authSnapshot)] : [])
      ]);
      if (rollbackResults.some((result) => result.status === 'rejected')) {
        throw new Error('部分 Codex 配置回滚失败');
      }
    };

    try {
      await writePrivateText(this.configPath, TOML.stringify(config));
      if (authSnapshot) {
        await writePrivateJson(this.authPath, nextAuth);
      }
    } catch (error) {
      try {
        await rollback();
      } catch {
        throw new Error(`${error.message}；部分 Codex 配置回滚失败`);
      }
      throw error;
    }

    return { files: this.getNativeFiles(), rollback };
  }
}

export default CodexAdapter;
