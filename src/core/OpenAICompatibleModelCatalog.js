function isLoopbackHostname(hostname) {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname.toLowerCase());
}

function modelsEndpoint(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('模型发现的 Base URL 无效');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('模型发现只支持 HTTP(S) Base URL');
  }
  if (url.protocol === 'http:' && !isLoopbackHostname(url.hostname)) {
    throw new Error('模型发现仅允许 HTTPS；本机 loopback 服务可使用 HTTP');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('模型发现的 Base URL 不能包含认证信息、查询参数或片段');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/models`;
  return url.toString();
}

function modelName(entry, id) {
  return typeof entry.display_name === 'string' && entry.display_name.trim()
    ? entry.display_name.trim()
    : id;
}

class OpenAICompatibleModelCatalog {
  constructor({ fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new Error('当前 Node.js 环境不支持模型发现所需的 fetch');
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('模型发现超时时间必须是正数');
    }
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async discover({ baseUrl, apiKey }) {
    const endpoint = modelsEndpoint(baseUrl);
    const controller = new AbortController();
    let timedOut = false;
    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new Error('model discovery timeout'));
      }, this.timeoutMs);
    });

    try {
      let response;
      try {
        response = await Promise.race([
          this.fetchImpl(endpoint, {
            headers: {
              accept: 'application/json',
              authorization: `Bearer ${apiKey}`
            },
            redirect: 'error',
            signal: controller.signal
          }),
          timeout
        ]);
      } catch {
        if (timedOut) {
          throw new Error(`读取供应商模型列表超时（${this.timeoutMs}ms）`);
        }
        throw new Error('无法连接供应商模型列表');
      }

      if (!response?.ok) {
        if ([401, 403].includes(response?.status)) {
          throw new Error('供应商拒绝模型列表请求，请检查 API Key');
        }
        if (response?.status === 404) {
          throw new Error('供应商不支持标准 /models 端点');
        }
        throw new Error(`读取供应商模型列表失败: HTTP ${response?.status ?? '未知状态'}`);
      }

      let payload;
      try {
        payload = await Promise.race([response.json(), timeout]);
      } catch {
        if (timedOut) {
          throw new Error(`读取供应商模型列表超时（${this.timeoutMs}ms）`);
        }
        throw new Error('供应商模型列表不是有效 JSON');
      }

      if (!Array.isArray(payload?.data)) {
        throw new Error('供应商模型列表格式无效：缺少 data 数组');
      }

      const models = new Map();
      for (const entry of payload.data) {
        if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) continue;
        const id = entry.id.trim();
        if (!models.has(id)) {
          models.set(id, { id, name: modelName(entry, id) });
        }
      }
      if (models.size === 0) {
        throw new Error('供应商模型列表中没有可用模型');
      }
      return [...models.values()];
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

export default OpenAICompatibleModelCatalog;
