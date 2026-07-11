import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function ensureFile(filePath, initialContent) {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  try {
    await writeFile(filePath, initialContent, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600
    });
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw new Error(`创建编辑文件失败: ${error.message}`);
    }
  }
}

function runEditor(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', shell: false });
    child.once('error', (error) => reject(new Error(`无法启动编辑器 ${command}: ${error.message}`)));
    child.once('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`编辑器以状态码 ${code} 退出`));
      }
    });
  });
}

class EditorLauncher {
  async edit(filePath, { initialContent = '{}\n' } = {}) {
    await ensureFile(filePath, initialContent);

    const configuredEditor = process.env.VISUAL || process.env.EDITOR;
    if (configuredEditor) {
      const [command, ...args] = configuredEditor.trim().split(/\s+/);
      if (command) {
        await runEditor(command, [...args, filePath]);
        return;
      }
    }

    if (process.platform === 'darwin') {
      await runEditor('open', ['-W', '-t', filePath]);
      return;
    }
    if (process.platform === 'win32') {
      await runEditor('notepad', [filePath]);
      return;
    }
    await runEditor('nano', [filePath]);
  }
}

export default EditorLauncher;
