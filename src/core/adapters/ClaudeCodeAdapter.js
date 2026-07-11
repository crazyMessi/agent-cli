import path from 'node:path';

import {
  isObject,
  parseJsonObject,
  readFileSnapshot,
  restoreFileSnapshot,
  writePrivateJson
} from '../private-file.js';

const CLAUDE_ENV_KEYS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY'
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
    const settingsSnapshot = await readFileSnapshot(this.settingsPath, '{}\n', 'Claude Code settings.json');
    const settings = parseJsonObject(settingsSnapshot.content, 'Claude Code settings.json');
    const currentEnv = isObject(settings.env) ? { ...settings.env } : {};
    const previousBaseUrl = currentEnv.ANTHROPIC_BASE_URL;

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
    } else if (profile.clearDefaultModel && previousBaseUrl !== profile.baseUrl) {
      delete currentEnv.ANTHROPIC_MODEL;
    }

    settings.env = currentEnv;
    const rollback = () => restoreFileSnapshot(this.settingsPath, settingsSnapshot);
    try {
      await writePrivateJson(this.settingsPath, settings);
    } catch (error) {
      try {
        await rollback();
      } catch {
        throw new Error(`${error.message}；Claude Code 配置回滚失败`);
      }
      throw error;
    }

    return { files: this.getNativeFiles(), rollback };
  }
}

export default ClaudeCodeAdapter;
