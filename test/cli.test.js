import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import test from 'node:test';

const execFileAsync = promisify(execFile);
const binPath = path.resolve('bin/agent-cli.js');

test('agent-cli exposes separate Claude Code, Codex, and OpenCode commands', async () => {
  const { stdout } = await execFileAsync(process.execPath, [binPath, '--help']);

  assert.match(stdout, /Usage: agent-cli/);
  assert.match(stdout, /connect/);
  assert.match(stdout, /use/);
  assert.match(stdout, /models/);
  assert.match(stdout, /advanced/);
  assert.match(stdout, /claude/);
  assert.match(stdout, /codex/);
  assert.match(stdout, /opencode/);
  assert.match(stdout, /status/);
});

test('each tool command exposes profile JSON editing and native-config editing routes', async () => {
  for (const tool of ['claude', 'codex', 'opencode']) {
    const { stdout } = await execFileAsync(process.execPath, [binPath, tool, '--help']);
    assert.match(stdout, /--edit-json/);
    assert.match(stdout, /--edit-native/);
  }
});

test('the OpenCode command exposes an on-demand model sync route', async () => {
  const { stdout } = await execFileAsync(process.execPath, [binPath, 'opencode', '--help']);

  assert.match(stdout, /--sync-models <name>/);
});
