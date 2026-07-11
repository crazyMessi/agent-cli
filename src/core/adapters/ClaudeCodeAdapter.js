import path from 'node:path';

import { isObject, readJson, writePrivateJson } from '../private-file.js';

const CLAUDE_ENV_KEYS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_MODEL'
];

class ClaudeCodeAdapter {
  constructor({ homeDir, claudeConfigDir = process.env.CLAUDE_CONFIG_DIR } = {}) {
    this.configDir = claudeConfigDir || path.join(homeDir, '.claude');
    this.settingsPath = path.join(this.configDir, 'settings.json');
  }

  getNativeFiles() {
    return [{ label: 'Claude Code settings.json', path: this.settingsPath, format: 'json' }];
  }

  async apply(profile) {
    const settings = await readJson(this.settingsPath, {}, 'Claude Code settings.json');
    const currentEnv = isObject(settings.env) ? { ...settings.env } : {};

    for (const key of CLAUDE_ENV_KEYS) {
      delete currentEnv[key];
    }

    if (isObject(profile.extraEnv)) {
      Object.assign(currentEnv, profile.extraEnv);
    }

    currentEnv.ANTHROPIC_BASE_URL = profile.baseUrl;
    currentEnv[profile.authType === 'apiKey' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN'] = profile.apiKey;
    if (profile.model) {
      currentEnv.ANTHROPIC_MODEL = profile.model;
    }

    settings.env = currentEnv;
    await writePrivateJson(this.settingsPath, settings);

    return { files: this.getNativeFiles() };
  }
}

export default ClaudeCodeAdapter;
