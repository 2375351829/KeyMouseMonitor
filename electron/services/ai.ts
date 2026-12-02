/** OpenAI 兼容 AI 适配器：只发送脱敏聚合摘要，失败时抛出可读错误。 */

/**
 * 归一化对话接口地址：兼容用户填写 baseUrl 带或不带 /v1、以及直接填完整路径的情况。
 * 例如 http://127.0.0.1:3425 与 http://127.0.0.1:3425/v1 都应指向 /v1/chat/completions。
 */
function chatEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) throw new Error('请先在设置页填写 AI 接口地址');
  if (/\/chat\/completions$/i.test(base)) return base;
  if (/\/v1$/i.test(base)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

/** 从响应体里尽量提取可读错误原因，避免只有一句“服务不可用”。 */
function describeFailure(status: number, body: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string }; message?: string };
    detail = parsed?.error?.message || parsed?.message || '';
  } catch {
    detail = body.trim().slice(0, 200);
  }
  return `AI 接口返回 HTTP ${status}${detail ? `：${detail}` : ''}`;
}

export async function tryAnalyze(
  baseUrl: string,
  apiKey: string,
  model: string,
  sanitizedSummary: string,
): Promise<string> {
  const url = chatEndpoint(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  // 本地免鉴权服务（Ollama、LM Studio 等）允许留空 Key，此时不发送 Authorization 头
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              '你是一位工作效率分析师。基于用户提供的本机键鼠行为聚合统计数据（不含任何隐私内容），给出 3~5 条简洁、具体、可执行的工作状态评估与优化建议。用中文回答，语气亲切务实，不要复述数据本身。',
          },
          { role: 'user', content: sanitizedSummary },
        ],
        temperature: 0.7,
        max_tokens: 800,
      }),
      signal: controller.signal,
    });
    const body = await response.text();
    if (!response.ok) throw new Error(describeFailure(response.status, body));
    let json: { choices?: Array<{ message?: { content?: string } }> };
    try {
      json = JSON.parse(body);
    } catch {
      throw new Error('AI 接口返回的不是合法 JSON，请检查接口地址是否正确');
    }
    const text = json.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('AI 返回内容为空');
    return text;
  } catch (err) {
    if (err instanceof Error) {
      if (err.name === 'AbortError') throw new Error('AI 请求超时（60 秒），请检查网络或接口地址');
      throw err;
    }
    throw new Error(`无法连接 AI 服务：${String(err)}`);
  } finally {
    clearTimeout(timer);
  }
}
