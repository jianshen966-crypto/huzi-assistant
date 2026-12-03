/* 护资小助手 · AI 模块（智谱 BigModel / OpenAI 兼容）
 * - 用户自配 API Key、模型、接口地址（localStorage 持久化）
 * - 支持流式与非流式调用
 * - 统一错误处理与中文提示
 */
(function (global) {
  'use strict';

  const STORE = 'nurse_ai_settings';
  const PRESETS = {
    zhipu: {
      name: '智谱 BigModel',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
      models: ['glm-4-flash', 'glm-4-air', 'glm-4-plus', 'glm-4']
    },
    deepseek: {
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/chat/completions',
      models: ['deepseek-chat', 'deepseek-reasoner']
    },
    custom: {
      name: '自定义（OpenAI 兼容）',
      baseUrl: '',
      models: []
    }
  };
  const DEFAULTS = {
    provider: 'zhipu',
    key: '',
    model: 'glm-4-flash',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    enabled: false
  };

  const SYS_PROMPT =
    '你是“护资小助手”中的护理专业 AI 助教，服务对象为护理学习者与临床护士。' +
    '请基于循证护理与护理学教材知识作答，语言简洁、条理清晰、专业准确。' +
    '涉及药物剂量、操作细节时给出通用原则并提醒以最新指南、药品说明书及医嘱为准。' +
    '不做诊断、不开处方，必要时建议咨询临床医师。回答中使用中文，适当分点。';

  function getSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || '{}');
      return Object.assign({}, DEFAULTS, s);
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function saveSettings(s) {
    localStorage.setItem(STORE, JSON.stringify(s));
  }
  function isConfigured() {
    const s = getSettings();
    return !!(s.key && s.key.trim());
  }

  /* 非流式：返回完整文本 */
  async function chat(messages, opts) {
    const s = getSettings();
    if (!s.key || !s.key.trim()) {
      const err = new Error('NO_KEY'); err.code = 'NO_KEY'; throw err;
    }
    const payload = {
      model: s.model || 'glm-4-flash',
      messages: [{ role: 'system', content: SYS_PROMPT }].concat(messages),
      temperature: 0.6,
      stream: false
    };
    let resp;
    try {
      resp = await fetch(s.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + s.key.trim()
        },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      const err = new Error('NETWORK'); err.code = 'NETWORK'; throw err;
    }
    if (resp.status === 401 || resp.status === 403) {
      const err = new Error('KEY_INVALID'); err.code = 'KEY_INVALID'; throw err;
    }
    if (resp.status === 429) {
      const err = new Error('RATE_LIMIT'); err.code = 'RATE_LIMIT'; throw err;
    }
    if (!resp.ok) {
      const err = new Error('HTTP_' + resp.status); err.code = 'HTTP'; throw err;
    }
    const data = await resp.json();
    return data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : '';
  }

  /* 流式：通过回调逐段返回文本 */
  async function chatStream(messages, onToken, opts) {
    const s = getSettings();
    if (!s.key || !s.key.trim()) {
      const err = new Error('NO_KEY'); err.code = 'NO_KEY'; throw err;
    }
    const payload = {
      model: s.model || 'glm-4-flash',
      messages: [{ role: 'system', content: SYS_PROMPT }].concat(messages),
      temperature: 0.6,
      stream: true
    };
    let resp;
    try {
      resp = await fetch(s.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + s.key.trim()
        },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      const err = new Error('NETWORK'); err.code = 'NETWORK'; throw err;
    }
    if (resp.status === 401 || resp.status === 403) {
      const err = new Error('KEY_INVALID'); err.code = 'KEY_INVALID'; throw err;
    }
    if (resp.status === 429) {
      const err = new Error('RATE_LIMIT'); err.code = 'RATE_LIMIT'; throw err;
    }
    if (!resp.ok) {
      const err = new Error('HTTP_' + resp.status); err.code = 'HTTP'; throw err;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let full = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const t = line.trim();
        if (!t || !t.startsWith('data:')) continue;
        const json = t.slice(5).trim();
        if (json === '[DONE]') continue;
        try {
          const obj = JSON.parse(json);
          const delta = obj.choices && obj.choices[0] && obj.choices[0].delta;
          if (delta && delta.content) {
            full += delta.content;
            if (onToken) onToken(delta.content, full);
          }
        } catch (e) { /* 忽略不完整片段 */ }
      }
    }
    return full;
  }

  function describeError(code) {
    switch (code) {
      case 'NO_KEY': return '尚未配置 AI API Key，请点击右上角设置填写。';
      case 'KEY_INVALID': return 'API Key 无效或权限不足（401/403），请检查 Key 是否正确、是否已开通对应模型。';
      case 'RATE_LIMIT': return '请求过于频繁或额度不足（429），请稍后再试或检查账户余额。';
      case 'NETWORK': return '网络请求失败，请检查网络连接，或确认接口地址是否可达（浏览器可能存在跨域限制）。';
      default: return '调用 AI 失败，请稍后重试。';
    }
  }

  global.AI = {
    getSettings, saveSettings, isConfigured,
    chat, chatStream, describeError, SYS_PROMPT, PRESETS
  };
})(window);
