(function () {
  window.AeroQuiz = window.AeroQuiz || {};

  function buildEndpoint(baseUrl) {
    const clean = String(baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
    if (clean.endsWith('/chat/completions')) return clean;
    return clean + '/chat/completions';
  }

  function extractJson(text) {
    const raw = String(text || '').trim();
    // Direct parse
    try {
      return JSON.parse(raw);
    } catch {}
    // Fenced code block
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) {
      try {
        return JSON.parse(fence[1].trim());
      } catch {}
    }
    // First { ... }
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {}
    }
    return null;
  }

  const nativeCallbacks = new Map();
  let nativeSeq = 0;

  window.__nativeHttpCallback = function (cbId, status, text, errorMsg) {
    const entry = nativeCallbacks.get(cbId);
    if (!entry) return;
    nativeCallbacks.delete(cbId);
    if (errorMsg) {
      entry.reject(new Error('网络请求失败：' + errorMsg));
      return;
    }
    entry.resolve({
      ok: status >= 200 && status < 300,
      status,
      text: () => Promise.resolve(text || ''),
      json: () => {
        try {
          return Promise.resolve(JSON.parse(text || '{}'));
        } catch (e) {
          return Promise.reject(new Error('响应 JSON 解析失败：' + (e.message || e)));
        }
      }
    });
  };

  function nativePost(url, apiKey, bodyObj, timeoutMs) {
    return new Promise((resolve, reject) => {
      const cbId = 'cb_' + (++nativeSeq) + '_' + Date.now();
      nativeCallbacks.set(cbId, { resolve, reject });
      try {
        window.AndroidBridge.postJson(
          cbId,
          url,
          `Bearer ${apiKey}`,
          JSON.stringify(bodyObj),
          timeoutMs || 45000
        );
      } catch (e) {
        nativeCallbacks.delete(cbId);
        reject(new Error('原生网络桥调用失败：' + (e.message || e)));
      }
    });
  }

  async function postChat(settings, messages, opts) {
    const apiKey = String(settings.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('请先在“设置”中填写 DeepSeek API Key');
    }
    const url = buildEndpoint(settings.apiBaseUrl);
    const model = String(settings.model || 'deepseek-chat').trim();

    const body = {
      model,
      messages,
      temperature: model.includes('reasoner') ? undefined : 0.2
    };
    if (opts && opts.maxTokens) body.max_tokens = opts.maxTokens;
    if (opts && opts.jsonMode && !model.includes('reasoner')) {
      body.response_format = { type: 'json_object' };
    }

    const timeoutMs = (opts && opts.timeoutMs) || 45000;
    let resp;
    if (window.AndroidBridge && typeof window.AndroidBridge.postJson === 'function') {
      resp = await nativePost(url, apiKey, body, timeoutMs);
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify(body),
          signal: controller.signal
        });
      } catch (err) {
        clearTimeout(timer);
        if (err && err.name === 'AbortError') {
          throw new Error('请求超时，请检查网络或稍后重试');
        }
        throw new Error('网络请求失败（可能为断网、域名不可达或浏览器 CORS 限制）：' + (err.message || err));
      }
      clearTimeout(timer);
    }

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      if (resp.status === 401) throw new Error('API Key 无效或未授权（HTTP 401）');
      if (resp.status === 402) throw new Error('DeepSeek 账户余额不足（HTTP 402）');
      if (resp.status === 429) throw new Error('请求过于频繁或触发限流（HTTP 429）');
      throw new Error(`接口返回错误 HTTP ${resp.status}：${errText.slice(0, 180)}`);
    }

    const data = await resp.json();
    const content =
      data &&
      data.choices &&
      data.choices[0] &&
      data.choices[0].message &&
      data.choices[0].message.content;
    if (!content) {
      throw new Error('接口未返回有效内容');
    }
    return content;
  }

  async function testConnection(settings) {
    const reply = await postChat(
      settings,
      [
        { role: 'system', content: '你是一个连通性测试助手，请只回复“连接成功”四个字。' },
        { role: 'user', content: 'ping' }
      ],
      { maxTokens: 20, timeoutMs: 15000 }
    );
    return reply.trim();
  }

  const DEFAULT_SYSTEM_PROMPT = [
    '你是一名严谨、耐心的大学理工科与专业课阅卷老师。',
    '请对照【参考答案】与【采分要点】，对【学生作答】进行客观批改与纠错。',
    '特别注意：',
    '1. 如果学生用了等价表述或同义专业术语，应酌情给分，不要死扣字眼。',
    '2. 对于计算题，重点检查公式、单位、步骤与最终结果。',
    '3. 对于画图/设计/分析题，学生会用文字描述关键要素、结构关系或工作原理，请按是否涵盖核心要点与逻辑评分。',
    '4. 必须严格输出合法 JSON 对象，字段如下：',
    '{"score": 0到100的整数, "verdict": "正确"|"基本正确"|"部分正确"|"错误", "summary": "一句话总评", "hits": ["答对的要点"], "missing": ["遗漏或错误的要点及原因"], "improved_answer": "精炼易背的高分示范答案", "memory_tip": "一句便于记忆的口诀或提示"}'
  ].join('\n');

  async function gradeSubjective(settings, question, userAnswer) {
    const trimmed = String(userAnswer || '').trim();
    if (!trimmed) {
      throw new Error('请先输入你的作答内容再提交 AI 纠错');
    }

    const refAnswer = Array.isArray(question.answer)
      ? question.answer.join(' / ')
      : String(question.answer || '');
    const rubricText = Array.isArray(question.rubric) && question.rubric.length
      ? question.rubric.map((r, i) => `${i + 1}. ${r}`).join('\n')
      : '无单独采分点，请依据参考答案全面评判。';

    const customPrompt = String(settings.systemPrompt || '').trim();
    const systemPrompt = customPrompt || DEFAULT_SYSTEM_PROMPT;

    const userPrompt = [
      `【题型】${question.type}`,
      `【章节】${question.chapter || '未分组'}`,
      `【题目】${question.prompt}`,
      `【参考答案】\n${refAnswer}`,
      `【采分要点】\n${rubricText}`,
      question.note ? `【原卷备注】${question.note}` : '',
      `【学生作答】\n${trimmed}`
    ].filter(Boolean).join('\n\n');

    const raw = await postChat(
      settings,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      { jsonMode: true, maxTokens: 1200, timeoutMs: 60000 }
    );

    const parsed = extractJson(raw);
    if (parsed && typeof parsed === 'object') {
      const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0)));
      return {
        score,
        verdict: String(parsed.verdict || (score >= 85 ? '正确' : score >= 60 ? '基本正确' : score >= 30 ? '部分正确' : '错误')),
        summary: String(parsed.summary || ''),
        hits: Array.isArray(parsed.hits) ? parsed.hits.map(String) : [],
        missing: Array.isArray(parsed.missing) ? parsed.missing.map(String) : [],
        improved_answer: String(parsed.improved_answer || ''),
        memory_tip: String(parsed.memory_tip || ''),
        raw
      };
    }

    return {
      score: 0,
      verdict: '评阅完成',
      summary: '模型未按标准 JSON 返回，以下为原始评语：',
      hits: [],
      missing: [],
      improved_answer: raw,
      memory_tip: '',
      raw
    };
  }

  window.AeroQuiz.DeepSeek = {
    DEFAULT_SYSTEM_PROMPT,
    buildEndpoint,
    testConnection,
    gradeSubjective
  };
})();
