// ============================================================
//  DeepSeek 对话（PC 端）
//
//  和 Android 端 ChatApi.java 同一套约定：
//    - model 默认 deepseek-chat
//    - system prompt = 人设 + 当前时间 + 「只输出那句话」
//    - 保留最近 N 轮历史
// ============================================================

const HISTORY_MAX = 12;   // 保留的对话条数（user+assistant 合计）

let history = [];         // [{ role: 'user'|'assistant', content }]

function nowCn() {
  const d = new Date();
  const w = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${w} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function defaultPersona(platform) {
  return platform === 'win'
    ? '你是主人电脑桌面上的一只Q版蓝发小女仆小鱼。说话自然随意、短短一句（20字以内），'
      + '温柔乖巧带点俏皮，说人话不啰嗦，不要解释你自己，不要提你是AI。'
    : '你是主人手机桌面上的一只Q版蓝发小女仆小鱼。说话自然随意、短短一句（20字以内），'
      + '温柔乖巧带点俏皮，说人话不啰嗦，不要解释你自己，不要提你是AI。';
}

function systemPrompt(opts) {
  const who = (opts && opts.persona) || defaultPersona('win');
  let extra = '';
  if (opts && opts.windowTitle) {
    extra = `\n【主人正在用的窗口】${opts.windowTitle}`;
  }
  return who
    + extra
    + '\n\n【当前时间】' + nowCn()
    + '\n【规则】只输出你要说的那句话本身，不要加引号、不要加表情前缀、不要解释。';
}

// 所有请求串行执行：whisper 定时器和用户对话如果并发，
// 两条请求会各自基于旧快照并交错 push history，上下文就串了。
let serial = Promise.resolve();

/**
 * 调 DeepSeek。
 * @param {object} cfg  { apiKey, model }
 * @param {string} userText  用户说的话；为 null 时表示「自己找话」
 * @param {object} opts { persona, windowTitle }
 * @returns {Promise<string>} 一句话回复
 */
function ask(cfg, userText, opts) {
  const p = serial.then(() => ask$inner(cfg, userText, opts));
  serial = p.catch(() => {});   // 一条失败不能堵死队列
  return p;
}

async function ask$inner(cfg, userText, opts) {
  const apiKey = (cfg && cfg.apiKey || '').trim();
  if (!apiKey) throw new Error('NO_KEY');

  const hasImg = !!(opts && opts.image);
  const model = hasImg
    ? ((cfg && cfg.visionModel) || (cfg && cfg.model) || 'deepseek-chat')
    : ((cfg && cfg.model) || 'deepseek-chat');

  const msgs = [{ role: 'system', content: systemPrompt(opts) }];
  for (const h of history) msgs.push(h);

  if (hasImg) {
    // OpenAI 兼容的多模态格式
    msgs.push({
      role: 'user',
      content: [
        { type: 'text', text: userText || '看看这个' },
        { type: 'image_url', image_url: { url: opts.image } },
      ],
    });
  } else if (userText) {
    msgs.push({ role: 'user', content: userText });
  } else {
    msgs.push({
      role: 'user',
      content: '（主人没在跟你说话。你自己小声嘀咕一句，或者提一句你看到的东西。只输出那句话。）',
    });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);

  let res;
  try {
    res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey,
      },
      body: JSON.stringify({
        model,
        messages: msgs,
        temperature: 1.15,
        max_tokens: 120,
        stream: false,
      }),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    let msg = `HTTP ${res.status}`;
    try {
      const j = JSON.parse(t);
      if (j.error && j.error.message) msg += ' ' + j.error.message;
    } catch (e) { /* 非 JSON */ }
    throw new Error(msg);
  }

  const j = await res.json();
  let reply = '';
  try {
    reply = j.choices[0].message.content || '';
  } catch (e) {
    throw new Error('返回格式异常');
  }

  reply = String(reply).trim()
    .replace(/^["'「『]|["'」』]$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 120);

  // 记历史（自己嘀咕的那句不记，避免污染上下文）
  if (hasImg) {
    history.push({ role: 'user', content: '（发了一张截图）' + (userText ? '：' + userText : '') });
    history.push({ role: 'assistant', content: reply });
    if (history.length > HISTORY_MAX) history = history.slice(-HISTORY_MAX);
  } else if (userText) {
    history.push({ role: 'user', content: userText });
    history.push({ role: 'assistant', content: reply });
    if (history.length > HISTORY_MAX) history = history.slice(-HISTORY_MAX);
  }

  return reply;
}

function getHistory() { return history.slice(); }
function clearHistory() { history = []; }

module.exports = { ask, getHistory, clearHistory, defaultPersona, nowCn };
