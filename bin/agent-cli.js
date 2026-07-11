#!/usr/bin/env node

import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import AgentCliApp from '../src/app/AgentCliApp.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const packageJson = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'));

const program = new Command();
program
  .name('agent-cli')
  .description('Claude Code、Codex 与 OpenCode 的连接配置管理工具')
  .version(packageJson.version);

const app = new AgentCliApp();
app.register(program);

try {
  if (process.argv.length === 2) {
    await app.showMainMenu();
  } else {
    await program.parseAsync(process.argv);
  }
} catch (error) {
  console.error(`❌ ${error.message}`);
  process.exitCode = 1;
}
