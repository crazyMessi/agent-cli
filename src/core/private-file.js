import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function pathExists(filePath) {
  try {
    await readFile(filePath);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function readJson(filePath, fallback, label = path.basename(filePath)) {
  let content;
  try {
    content = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return structuredClone(fallback);
    }
    throw new Error(`读取 ${label} 失败: ${error.message}`);
  }

  try {
    const value = JSON.parse(content);
    if (!isObject(value)) {
      throw new Error('根节点必须是 JSON 对象');
    }
    return value;
  } catch (error) {
    throw new Error(`${label} 不是有效 JSON: ${error.message}`);
  }
}

async function writePrivateText(filePath, content) {
  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });

  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`
  );

  try {
    await writeFile(temporaryPath, content, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') {
      await chmod(temporaryPath, 0o600);
    }
    await rename(temporaryPath, filePath);
    if (process.platform !== 'win32') {
      await chmod(filePath, 0o600);
    }
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw new Error(`写入 ${path.basename(filePath)} 失败: ${error.message}`);
  }
}

async function writePrivateJson(filePath, value) {
  await writePrivateText(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export { isObject, pathExists, readJson, writePrivateJson, writePrivateText };
