import TOML from '@iarna/toml';
import path from 'node:path';

import { isObject, readJson, writePrivateJson, writePrivateText } from '../private-file.js';

async function readToml(filePath) {
  try {
    const { readFile } = await import('node:fs/promises');
    const content = await readFile(filePath, 'utf8');
    const value = TOML.parse(content);
    if (!isObject(value)) {
      throw new Error('根节点必须是 TOML table');
    }
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {};
    }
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

  async apply(profile) {
    const config = await readToml(this.configPath);
    const providers = isObject(config.model_providers) ? config.model_providers : {};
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
    }

    await writePrivateText(this.configPath, TOML.stringify(config));

    if (profile.keyStorage === 'authFile') {
      const auth = await readJson(this.authPath, {}, 'Codex auth.json');
      auth.OPENAI_API_KEY = profile.apiKey;
      await writePrivateJson(this.authPath, auth);
    }

    return { files: this.getNativeFiles() };
  }
}

export default CodexAdapter;
