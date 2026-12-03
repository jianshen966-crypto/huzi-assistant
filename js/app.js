/* 护资小助手 · 主程序
 * 路由 / 首页 / 知识大全 / 护理评估与宣教 / 考试 / AI 面板 / 设置
 */
(function () {
  'use strict';
  const { KNOWLEDGE, ASSESSMENT, QUESTIONS, DAILY_POINTS, LEVELS, LEVEL_ORDER } = window.DATA;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  /* ---------- 工具 ---------- */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  let toastTimer;
  function toast(msg, type) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, 2600);
  }
  // 字符串散列 + 可重复随机（用于每日固定选题）
  function hashStr(s) {
    let h = 1779033703 ^ s.length;
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return (h >>> 0);
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function yesterdayStr() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // 安全轻 Markdown 渲染（先 HTML 转义防 XSS，再支持加粗与换行）
  function renderMd(str) {
    return esc(str)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }
  // 以每日 08:00 为日界：08:00 前算「前一天」，08:00 起算「当天」。用于每日推送刷新。
  function day8Key() {
    const d = new Date();
    d.setHours(d.getHours() - 8);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function pickN(arr, n, seed) {
    const rng = mulberry32(seed);
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, n);
  }
  function sameSet(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const sb = new Set(b);
    return a.every(x => sb.has(x));
  }
  // 职称等级联动筛选：题目/知识点可带 level 字段，缺省=通用（适用全部等级）
  let currentLevel = (function () { try { return localStorage.getItem('na_level') || '护士资格证'; } catch (e) { return '护士资格证'; } })();
  if (!LEVELS[currentLevel]) currentLevel = '护士资格证';
  function matchLevel(item, level) {
    if (!item || item.level == null) return true; // 通用
    if (Array.isArray(item.level)) return item.level.includes(level);
    return item.level === level;
  }
  // 切换待考职称：持久化并联动重渲染受影响的视图
  function setLevel(lv) {
    if (!LEVELS[lv]) return;
    currentLevel = lv;
    try { localStorage.setItem('na_level', lv); } catch (e) {}
    const sel = $('#levelSel'); if (sel) sel.value = lv;
    if (currentView === 'home') renderHomeDaily();
    if (currentView === 'exam') { renderExam(); afterExamBody(); }
    toast('已切换到「' + lv + '」', 'ok');
  }

  // 手机端答题布局：动态测量顶栏/底栏高度，避免 sticky 定位把题目挤出视口
  function setChromeHeights() {
    const tb = $('.topbar');
    const bt = $('.bottom-tab');
    document.documentElement.style.setProperty('--topbar-real-h', tb ? tb.offsetHeight + 'px' : '52px');
    document.documentElement.style.setProperty('--btab-real-h', bt ? bt.offsetHeight + 'px' : '64px');
    const et = $('#view-exam .exam-tabs');
    document.documentElement.style.setProperty('--exam-tabs-h', et ? et.offsetHeight + 'px' : '44px');
  }
  function enterQuizFocus() {
    const view = $('#view-exam');
    if (view) view.classList.add('quiz-active');
    document.body.classList.add('quiz-active');
    requestAnimationFrame(() => {
      setChromeHeights();
      const wrap = $('#quizWrap');
      if (wrap && wrap.scrollIntoView) wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  function exitQuizFocus() {
    const view = $('#view-exam');
    if (view) view.classList.remove('quiz-active');
    document.body.classList.remove('quiz-active');
  }

  /* ---------- 本地学习档案：错题本 / 收藏 / 学习进度 ---------- */
  const Store = {
    KW: 'na_wrong', KF: 'na_fav', KS: 'na_stat', KP: 'na_prac',
    KI: 'na_imports', KIW: 'na_imp_wrong',
    _get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    _set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    wrong() { return this._get(this.KW, {}); },
    fav() { return this._get(this.KF, {}); },
    stat() { return this._get(this.KS, { total: 0, right: 0, streak: 0, last: '' }); },
    /* 刷题进度持久化：按「等级::科目」分别记忆，保证下次打开续练 */
    pracKey(level, section) { return this.KP + '::' + level + '::' + section; },
    getPractice(level, section) { return this._get(this.pracKey(level, section), null); },
    setPractice(level, section, idx, answered) {
      this._set(this.pracKey(level, section), { idx: idx || 0, answered: answered || {}, ts: Date.now() });
    },
    clearPractice(level, section) { try { localStorage.removeItem(this.pracKey(level, section)); } catch (e) {} },
    addWrong(id) { const w = this.wrong(); w[id] = Date.now(); this._set(this.KW, w); },
    rmWrong(id) { const w = this.wrong(); delete w[id]; this._set(this.KW, w); },
    clearWrong() { this._set(this.KW, {}); },
    isFav(id) { return !!this.fav()[id]; },
    toggleFav(id) { const f = this.fav(); const on = !f[id]; if (on) f[id] = 1; else delete f[id]; this._set(this.KF, f); return on; },
    /* 仅更新学习统计（不写入全局错题本），供自录题库练习复用 */
    recordStat(answered, qs, opts) {
      const isAns = (v) => v !== undefined && !(Array.isArray(v) && v.length === 0);
      const target = (opts && opts.onlyAnswered) ? qs.filter(q => isAns(answered[q.id])) : qs;
      if (!target.length) return this.stat();
      const wrongN = target.filter(q => { const u = answered[q.id]; return q.type === 'multi' ? !sameSet(u, q.answer) : (u !== q.answer); }).length;
      const s = this.stat();
      s.total += target.length; s.right += (target.length - wrongN);
      const t = todayStr();
      if (s.last !== t) {
        const y = yesterdayStr();
        s.streak = (s.last === y) ? s.streak + 1 : 1;
        s.last = t;
      }
      this._set(this.KS, s);
      return s;
    },
    record(answered, qs, opts) {
      const isAns = (v) => v !== undefined && !(Array.isArray(v) && v.length === 0);
      const target = (opts && opts.onlyAnswered) ? qs.filter(q => isAns(answered[q.id])) : qs;
      const wrongIds = [];
      target.forEach(q => {
        const u = answered[q.id];
        const ok = q.type === 'multi' ? sameSet(u, q.answer) : (u === q.answer);
        if (!ok) wrongIds.push(q.id);
      });
      this.recordStat(answered, target);
      wrongIds.forEach(id => this.addWrong(id));
      return this.stat();
    },
    /* 学习档案导出 / 导入（不含 API Key） */
    exportAll() {
      const prac = {};
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(this.KP + '::') === 0) prac[k] = this._get(k, null);
        }
      } catch (e) {}
      return {
        version: 1, exportedAt: new Date().toISOString(), level: currentLevel,
        wrong: this.wrong(), fav: this.fav(), stat: this.stat(),
        imports: this.imports(), impWrong: this.impWrong(), prac: prac
      };
    },
    importAll(data) {
      if (!data || typeof data !== 'object') throw new Error('无效的备份文件');
      if (data.wrong && typeof data.wrong === 'object') this._set(this.KW, data.wrong);
      if (data.fav && typeof data.fav === 'object') this._set(this.KF, data.fav);
      if (data.stat && typeof data.stat === 'object') this._set(this.KS, data.stat);
      if (Array.isArray(data.imports)) this._set(this.KI, data.imports);
      if (data.impWrong && typeof data.impWrong === 'object') this._set(this.KIW, data.impWrong);
      if (data.prac && typeof data.prac === 'object') {
        Object.keys(data.prac).forEach(k => { if (k.indexOf(this.KP + '::') === 0) this._set(k, data.prac[k]); });
      }
    },
    /* ===== 自录题库（导入的题库，按 bankId 隔离） ===== */
    imports() { return this._get(this.KI, []); },
    addImport(bank) { const a = this.imports(); a.push(bank); this._set(this.KI, a); },
    rmImport(id) {
      const a = this.imports().filter(b => b.id !== id);
      this._set(this.KI, a);
      // 清掉该题库的分库错题
      const w = this.impWrong();
      Object.keys(w).forEach(k => { if (k.indexOf(id + '::') === 0) delete w[k]; });
      this._set(this.KIW, w);
    },
    impWrong() { return this._get(this.KIW, {}); },
    addImpWrong(bankId, qid) { const w = this.impWrong(); w[bankId + '::' + qid] = Date.now(); this._set(this.KIW, w); },
    rmImpWrong(bankId, qid) { const w = this.impWrong(); delete w[bankId + '::' + qid]; this._set(this.KIW, w); },
    isImpWrong(bankId, qid) { return !!this.impWrong()[bankId + '::' + qid]; },
    impWrongCount(bankId) { const w = this.impWrong(); return Object.keys(w).filter(k => k.indexOf(bankId + '::') === 0).length; }
  };

  /* ---------- AI 面板 ---------- */
  const aiHistory = [];
  let aiBusy = false;
  function openAIPanel() { $('#aiPanel').classList.add('show'); refreshKeyHint(); }
  function closeAIPanel() { $('#aiPanel').classList.remove('show'); }
  function refreshKeyHint() {
    let hint = $('#aiKeyHint');
    if (!AI.isConfigured()) {
      if (!hint) {
        hint = document.createElement('div');
        hint.id = 'aiKeyHint'; hint.className = 'ai-key-hint';
        hint.innerHTML = icon('alert') + '<span>未配置 AI Key，点此处打开设置后即可对话。</span>';
        hint.onclick = openSettings;
        $('#aiPanel').insertBefore(hint, $('.ai-input'));
      }
    } else if (hint) { hint.remove(); }
  }
  function addBubble(role, text) {
    const m = $('#aiMsgs');
    const b = document.createElement('div');
    b.className = 'bubble ' + role;
    if (role === 'ai' && text) b.innerHTML = renderMd(text);
    else b.textContent = text;
    m.appendChild(b);
    m.scrollTop = m.scrollHeight;
    return b;
  }
  async function sendToAI(text, opts) {
    if (aiBusy) return;
    if (!AI.isConfigured()) { refreshKeyHint(); toast('请先配置 AI API Key', 'err'); openAIPanel(); return; }
    opts = opts || {};
    aiBusy = true;
    addBubble('user', text);
    aiHistory.push({ role: 'user', content: text });
    const aiBubble = addBubble('ai', '');
    aiBubble.classList.add('typing');
    let acc = '';
    try {
      await AI.chatStream(aiHistory.slice(), (tok) => {
        acc += tok;
        aiBubble.innerHTML = renderMd(acc);
        $('#aiMsgs').scrollTop = $('#aiMsgs').scrollHeight;
      });
      aiBubble.classList.remove('typing');
      aiHistory.push({ role: 'assistant', content: acc });
    } catch (e) {
      aiBubble.classList.remove('typing');
      aiBubble.textContent = '⚠️ ' + AI.describeError(e.code);
    }
    aiBusy = false;
  }
  function prefillAI(text) {
    openAIPanel();
    $('#aiText').value = text;
    sendToAI(text);
  }

  /* ---------- 设置弹窗 ---------- */
  function openSettings() {
    const s = AI.getSettings();
    const presets = AI.PRESETS || {};
    const prov = s.provider || (/deepseek/i.test(s.baseUrl) ? 'deepseek' : (/bigmodel/i.test(s.baseUrl) ? 'zhipu' : 'custom'));
    $('#setBox').innerHTML = `
      <div class="modal-head">
        <h3>${icon('settings')} 设置与数据备份</h3>
        <button class="icon-btn close" id="setClose">${icon('x')}</button>
      </div>
      <div class="modal-body">
        <div class="setting-field">
          <label>AI 服务商</label>
          <select id="setProvider">
            <option value="zhipu" ${prov === 'zhipu' ? 'selected' : ''}>智谱 BigModel（推荐 · 免费 glm-4-flash）</option>
            <option value="deepseek" ${prov === 'deepseek' ? 'selected' : ''}>DeepSeek（deepseek-chat）</option>
            <option value="custom" ${prov === 'custom' ? 'selected' : ''}>自定义（OpenAI 兼容接口）</option>
          </select>
        </div>
        <div class="setting-field">
          <label>API Key</label>
          <input type="password" id="setKey" value="${esc(s.key)}" placeholder="例如 sk-xxxxxxxx" />
          <div class="hint">仅保存在本机浏览器 localStorage，不上传至任何第三方服务器。</div>
        </div>
        <div class="setting-field">
          <label>模型名称</label>
          <input type="text" id="setModel" list="setModelList" value="${esc(s.model)}" placeholder="如 glm-4-flash / deepseek-chat" />
          <datalist id="setModelList">
            <option value="glm-4-flash"></option>
            <option value="glm-4-air"></option>
            <option value="glm-4-plus"></option>
            <option value="deepseek-chat"></option>
          </datalist>
        </div>
        <div class="setting-field">
          <label>接口地址</label>
          <input type="text" id="setUrl" value="${esc(s.baseUrl)}" />
          <div class="hint">切换服务商时自动填充；若浏览器存在跨域限制，可填自有代理。</div>
        </div>
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:6px">
          <button class="btn ghost sm" id="setTest">测试连接</button>
          <button class="btn sm" id="setSave">保存</button>
        </div>
        <div class="setting-divider">
          <div class="small" style="font-weight:700;margin-bottom:6px">学习档案备份与恢复</div>
          <p class="muted small" style="margin-bottom:10px">导出或恢复你的错题本、收藏、打卡进度及自录题库（不含 API Key），换设备或清缓存不丢失。</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn soft sm" id="btnBackupExport">${icon('download')} 导出学习档案</button>
            <button class="btn ghost sm" id="btnBackupImport">${icon('fileText')} 导入恢复</button>
            <input type="file" id="backupFile" accept=".json" style="display:none" />
          </div>
        </div>
        <div class="disclaimer" style="margin-top:16px">${icon('alert')}<span>模型输出为通用护理知识，仅供参考与学习，不能替代医嘱与临床诊疗决策。</span></div>
      </div>`;
    $('#setMask').classList.add('show');
    $('#setClose').onclick = () => $('#setMask').classList.remove('show');
    $('#setProvider').onchange = () => {
      const p = presets[$('#setProvider').value];
      if (!p) return;
      if (p.baseUrl) $('#setUrl').value = p.baseUrl;
      if (p.models && p.models.length) $('#setModel').value = p.models[0];
    };
    $('#setSave').onclick = () => {
      const ns = {
        provider: $('#setProvider').value,
        key: $('#setKey').value.trim(),
        model: $('#setModel').value.trim() || 'glm-4-flash',
        baseUrl: $('#setUrl').value.trim() || 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
      };
      AI.saveSettings(ns);
      $('#setMask').classList.remove('show');
      updateKeyPill();
      refreshKeyHint();
      toast('已保存 AI 设置', 'ok');
    };
    $('#setTest').onclick = async () => {
      const key = $('#setKey').value.trim();
      if (!key) { toast('请先填写 Key', 'err'); return; }
      AI.saveSettings({
        provider: $('#setProvider').value, key,
        model: $('#setModel').value.trim() || 'glm-4-flash',
        baseUrl: $('#setUrl').value.trim() || 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
      });
      const btn = $('#setTest'); btn.disabled = true; btn.textContent = '测试中…';
      try {
        await AI.chat([{ role: 'user', content: '你好，用一句话介绍自己。' }]);
        toast('连接成功 ✔', 'ok'); updateKeyPill(); refreshKeyHint();
      } catch (e) { toast(AI.describeError(e.code), 'err'); }
      btn.disabled = false; btn.textContent = '测试连接';
    };
    $('#btnBackupExport').onclick = () => {
      const data = Store.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = '护资小助手_学习档案_' + todayStr() + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('已导出学习档案', 'ok');
    };
    $('#btnBackupImport').onclick = () => $('#backupFile').click();
    $('#backupFile').onchange = () => {
      const f = $('#backupFile').files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          Store.importAll(JSON.parse(String(r.result)));
          updateHomeStat();
          if (currentView === 'exam') { renderExam(); afterExamBody(); }
          $('#setMask').classList.remove('show');
          toast('已恢复学习档案', 'ok');
        } catch (e) { toast('导入失败：' + e.message, 'err'); }
      };
      r.readAsText(f, 'utf-8');
    };
  }
  function updateKeyPill() {
    const ok = AI.isConfigured();
    const pill = $('#keyPill');
    pill.classList.toggle('ok', ok);
    $('#keyText').textContent = ok ? 'AI Key 已配置' : '未配置 AI Key';
  }

  /* ---------- 首页 ---------- */
  function renderHome() {
    const big6kCount = getBig6kQuestions().length;
    $('#view-home').innerHTML = `
      <div class="home-quick">
        <button class="hq-btn" data-quick="daily">
          <span class="hq-ic">${icon('calendar')}</span>
          <span class="hq-t">每日小练</span>
          <span class="hq-s">20 题按考纲抽题</span>
        </button>
        <button class="hq-btn" data-quick="big6k">
          <span class="hq-ic blue">${icon('book')}</span>
          <span class="hq-t">六千题库</span>
          <span class="hq-s">共 ${big6kCount} 题 · 可搜题</span>
        </button>
        <button class="hq-btn" data-quick="mock">
          <span class="hq-ic amber">${icon('target')}</span>
          <span class="hq-t">模拟考试</span>
          <span class="hq-s">分科计时全真演练</span>
        </button>
        <button class="hq-btn" data-quick="assessment">
          <span class="hq-ic coral">${icon('clipboardCheck')}</span>
          <span class="hq-t">评估宣教</span>
          <span class="hq-s">多病组合导出 PDF</span>
        </button>
      </div>
      <div class="home-daily" id="homeDaily"></div>
      <div class="progress-card" id="homeStat"></div>
    `;
    $$('#view-home [data-quick]').forEach(b => b.onclick = () => {
      const q = b.dataset.quick;
      if (q === 'assessment') { switchView('assessment'); return; }
      examTab = q;
      switchView('exam');
    });
    updateHomeStat();
    renderHomeDaily();
  }
  // 首页「每日知识点推送」：按 8 点为日界选 5 条，每天 08:00 刷新
  function renderHomeDaily() {
    const el = $('#homeDaily'); if (!el) return;
    const key = day8Key();
    const pool = DAILY_POINTS.filter(p => matchLevel(p, currentLevel));
    const src = pool.length >= 5 ? pool : DAILY_POINTS;
    const pts = pickN(src, 5, hashStr('home-daily-' + currentLevel + '-' + key));
    el.innerHTML = `
      <div class="hd-head">
        <div class="hd-title">${icon('lightbulb')} 每日知识点 · 今日推送</div>
        <div class="hd-meta">${esc(currentLevel)} · 每日 08:00 更新 · ${esc(key)}</div>
      </div>
      <div class="hd-list">
        ${pts.map((p, i) => `
          <div class="hd-point">
            <span class="hd-num">${i + 1}</span>
            <div class="hd-body">
              <span class="hd-tag">${esc(p.tag)}</span>
              <div class="hd-name">${esc(p.title)}</div>
              <div class="hd-text">${esc(p.body)}</div>
            </div>
          </div>`).join('')}
      </div>
      <div class="hd-foot">
        <button class="btn soft sm" id="hdAI">${icon('sparkles')} AI 展开讲解今日 5 条</button>
        <button class="btn ghost sm" id="hdQuiz">${icon('brain')} 去刷题巩固</button>
      </div>`;
    const ai = $('#hdAI');
    if (ai) ai.onclick = () => {
      const text = '请围绕以下今日护理知识点逐条展开讲解（临床意义、常见考点、记忆技巧）：\n' +
        pts.map((p, i) => `${i + 1}.【${p.tag}】${p.title}：${p.body}`).join('\n');
      prefillAI(text);
    };
    const quizBtn = $('#hdQuiz');
    if (quizBtn) quizBtn.onclick = () => startAIQuiz(pts);
  }

  /* 首页「去刷题巩固」：AI 围绕今日知识点直接出题巩固；未配置 Key / 网络异常时回退题库匹配 */
  function startAIQuiz(points) {
    if (!points || !points.length) { toast('暂无可出题的知识点', 'err'); return; }
    switchView('exam');
    const body = $('#examBody');
    if (!body) return;
    body.innerHTML = `
      <button class="btn ghost sm" id="aiQuizBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回</button>
      <div class="card ai-quiz-card">
        <div class="section-title">${icon('sparkles')} AI 智能出题巩固</div>
        <p class="muted small">正在围绕今日推送的 ${points.length} 条知识点，调用 AI 实时为你生成自测题，请稍候…</p>
        <div class="ai-loading"><span class="spinner"></span><span>AI 正在出题…</span></div>
      </div>`;
    $('#aiQuizBack').onclick = () => { examTab = 'point'; renderExam(); afterExamBody(); };
    enterQuizFocus();
    if (!AI.isConfigured()) { renderAIQuizNeedKey(points); return; }
    const prompt = buildAIQuizPrompt(points);
    AI.chat([{ role: 'user', content: prompt }])
      .then(text => {
        const qs = parseAIQuiz(text);
        if (!qs || !qs.length) { renderAIQuizError('AI 返回的内容无法解析为题目，请重试。', points); return; }
        renderAIQuiz(qs, points, false);
      })
      .catch(e => {
        const code = e && e.code;
        if (code === 'RATE_LIMIT' || code === 'NETWORK' || code === 'HTTP') {
          const fb = fallbackBankQuiz(points);
          if (fb && fb.length) { renderAIQuiz(fb, points, true); return; }
        }
        renderAIQuizError(AI.describeError(code || ''), points);
      });
  }
  function buildAIQuizPrompt(points) {
    const list = points.map((p, i) => `${i + 1}.【${p.tag}】${p.title}：${p.body}`).join('\n');
    return `你是护理执业考试辅导专家。请基于以下${points.length}条护理知识点，出 6 道单项选择题用于自测巩固。
要求：
1. 每题 4 个选项（A、B、C、D），只有一个正确答案。
2. 考查点紧扣下方知识点，难度贴近护士执业资格考试。
3. 严格只返回 JSON 数组，不要任何额外说明文字。
4. 数组每项字段：{"stem":"题干（不含选项编号）","options":["A选项文本","B选项文本","C选项文本","D选项文本"],"answer":"正确选项字母（A-D 之一）","explanation":"简短解析（1-2 句）","subject":"该知识点标题"}。
知识点：
${list}`;
  }
  function parseAIQuiz(text) {
    if (!text) return null;
    let s = String(text).trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1].trim();
    let arr;
    try { arr = JSON.parse(s); }
    catch (e) {
      const a = s.indexOf('['); const b = s.lastIndexOf(']');
      if (a < 0 || b <= a) return null;
      try { arr = JSON.parse(s.slice(a, b + 1)); } catch (e2) { return null; }
    }
    if (!Array.isArray(arr)) return null;
    const BASE = 'A'.charCodeAt(0);
    const qs = [];
    arr.forEach((it, i) => {
      try {
        const stem = String(it.stem || it.question || '').trim();
        if (!stem) return;
        let opts = it.options;
        if (typeof opts === 'string') opts = opts.split(/[\n;；]/).map(x => x.replace(/^[A-D][\.\、\s]*/, '').trim()).filter(Boolean);
        if (!Array.isArray(opts) || opts.length < 2 || opts.length > 6) return;
        opts = opts.map((o, k) => String(o).replace(new RegExp('^' + String.fromCharCode(65 + k) + '[\\.\\、\\s]+'), '').trim());
        let ansIdx;
        const ans = it.answer;
        if (typeof ans === 'number') ansIdx = ans;
        else {
          const t = String(ans).trim().toUpperCase();
          const m = t.match(/[A-F]/);
          if (m) ansIdx = m[0].charCodeAt(0) - BASE;
          else { const n = parseInt(t, 10); ansIdx = isNaN(n) ? 0 : n - 1; }
        }
        if (ansIdx < 0 || ansIdx >= opts.length) ansIdx = 0;
        qs.push({
          id: 'aiq-' + Date.now() + '-' + i,
          type: 'single',
          stem, options: opts,
          answer: ansIdx,
          explanation: String(it.explanation || it.analysis || '').trim() || '（AI 未提供解析，可点「AI 解读」获取讲解）',
          subject: String(it.subject || '').trim() || 'AI 出题巩固',
          source: 'ai-quiz'
        });
      } catch (e) { /* 跳过无法解析的单题 */ }
    });
    return qs.length ? qs : null;
  }
  function fallbackBankQuiz(points) {
    const kw = points.map(p => p.title + ' ' + p.tag).join(' ');
    const kws = kw.split(/[\s，,、；;：:。.]+/).filter(w => w.length >= 2);
    const pool = QUESTIONS.filter(q => q.stem);
    const scored = pool.map(q => {
      const hay = (q.stem + ' ' + (q.subject || '')).toLowerCase();
      let score = 0;
      kws.forEach(w => { if (hay.indexOf(w.toLowerCase()) >= 0) score++; });
      return { q, score };
    }).filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map(x => x.q);
    return scored.length ? scored : null;
  }
  function renderAIQuiz(qs, points, fromBank) {
    const body = $('#examBody'); if (!body) return;
    const title = (fromBank ? '题库匹配巩固' : 'AI 出题巩固') + ' · 今日知识点';
    const back = `<button class="btn ghost sm" id="aiQuizBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回</button>`;
    body.innerHTML = back + `<div class="quiz-cap muted small" style="margin:0 0 10px">${icon('sparkles')} ${esc(title)}（共 ${qs.length} 题）</div>` +
      `<div id="quizWrap" data-mode="daily" data-aiquiz="1">` +
      quizShell(qs, { mode: 'daily', title: title, submitLabel: '完成练习' }) + `</div>`;
    $('#aiQuizBack').onclick = () => { examTab = 'point'; renderExam(); afterExamBody(); };
    attachQuiz('daily', qs);
    enterQuizFocus();
  }
  function renderAIQuizNeedKey(points) {
    const body = $('#examBody'); if (!body) return;
    const back = `<button class="btn ghost sm" id="aiQuizBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回</button>`;
    const fb = fallbackBankQuiz(points);
    body.innerHTML = back + `<div class="card">
      <div class="section-title">${icon('alert')} 先配置 AI Key 以智能出题</div>
      <p class="muted small">AI 实时出题需要你的智谱 API Key。请点右上角「设置」填写；也可先使用题库中匹配到的相关题目巩固（${fb ? fb.length : 0} 道）。</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">
        ${fb && fb.length ? `<button class="btn soft" id="aiQuizBank">${icon('list')} 用题库题目巩固</button>` : ''}
        <button class="btn" id="aiQuizSet">${icon('settings')} 去配置 Key</button>
      </div>
    </div>`;
    $('#aiQuizBack').onclick = () => { examTab = 'point'; renderExam(); afterExamBody(); };
    const setBtn = $('#aiQuizSet'); if (setBtn) setBtn.onclick = openSettings;
    const bankBtn = $('#aiQuizBank'); if (bankBtn) bankBtn.onclick = () => renderAIQuiz(fb, points, true);
  }
  function renderAIQuizError(msg, points) {
    const body = $('#examBody'); if (!body) return;
    const back = `<button class="btn ghost sm" id="aiQuizBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回</button>`;
    const fb = fallbackBankQuiz(points);
    body.innerHTML = back + `<div class="card">
      <div class="section-title">${icon('alert')} 出题失败</div>
      <p class="muted small">${esc(msg)}</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">
        <button class="btn soft" id="aiQuizRetry">${icon('refresh')} 重试</button>
        ${fb && fb.length ? `<button class="btn ghost" id="aiQuizBank">${icon('list')} 用题库题目巩固（${fb.length}）</button>` : ''}
      </div>
    </div>`;
    $('#aiQuizBack').onclick = () => { examTab = 'point'; renderExam(); afterExamBody(); };
    const rt = $('#aiQuizRetry'); if (rt) rt.onclick = () => startAIQuiz(points);
    const bankBtn = $('#aiQuizBank'); if (bankBtn) bankBtn.onclick = () => renderAIQuiz(fb, points, true);
  }
  // 安排每天 08:00 自动刷新首页推送（若首页正显示则实时重渲染）
  let _homeDailyTimer = null;
  function scheduleHomeDailyRefresh() {
    if (_homeDailyTimer) clearTimeout(_homeDailyTimer);
    const now = new Date();
    const next = new Date(now);
    next.setHours(8, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    _homeDailyTimer = setTimeout(() => {
      if (currentView === 'home') renderHomeDaily();
      scheduleHomeDailyRefresh();
    }, next - now);
  }
  function updateHomeStat() {
    const el = $('#homeStat'); if (!el) return;
    const s = Store.stat(); const w = Store.wrong(); const f = Store.fav();
    const rate = s.total ? Math.round(s.right / s.total * 100) : 0;
    el.innerHTML = `
      <div class="pc-title">${icon('activity')} 我的学习档案</div>
      <div class="pc-grid">
        <div class="pc-item"><div class="pc-num">${s.total}</div><div class="pc-lab">累计答题</div></div>
        <div class="pc-item"><div class="pc-num">${rate}<small>%</small></div><div class="pc-lab">总正确率</div></div>
        <div class="pc-item"><div class="pc-num">${s.streak}</div><div class="pc-lab">连续打卡</div></div>
        <div class="pc-item clickable" data-stat-tab="wrong" title="点击进入错题本"><div class="pc-num">${Object.keys(w).length}</div><div class="pc-lab">错题本 ›</div></div>
        <div class="pc-item clickable" data-stat-tab="fav" title="点击进入我的收藏"><div class="pc-num">${Object.keys(f).length}</div><div class="pc-lab">我的收藏 ›</div></div>
      </div>`;
    $$('#homeStat [data-stat-tab]').forEach(c => c.onclick = () => {
      examTab = c.dataset.statTab;
      switchView('exam');
    });
  }

  /* ---------- 知识大全 ---------- */
  let curSys = KNOWLEDGE[0].id;
  let knowQuery = '';
  let _sysResizeHandler = null;
  function renderKnowledge() {
    const totalDis = KNOWLEDGE.reduce((a, s) => a + s.diseases.length, 0);
    $('#view-knowledge').innerHTML = `
      <div class="card">
        <div class="section-title">${icon('book')} 护理知识大全</div>
        <p class="muted small">共收录 ${KNOWLEDGE.length} 大学科、${totalDis} 个常见疾病；支持全局关键词检索，点击查看完整病因、评估、措施与健康宣教。</p>
        <div class="search-bar">
          <span class="sb-ic">${icon('search')}</span>
          <input type="search" id="knowSearch" value="${esc(knowQuery)}" placeholder="搜索疾病、症状、护理措施（如：心衰、糖尿病、压疮）…" />
          <button class="sb-clear" id="knowClear" title="清空" style="display:${knowQuery ? 'grid' : 'none'}">×</button>
        </div>
      </div>
      <div class="know-cats" id="knowCats" style="display:${knowQuery ? 'none' : 'flex'}"></div>
      <div class="dis-list" id="disList" style="margin-top:16px"></div>`;
    renderSysNav();
    renderDiseaseList();
    const inp = $('#knowSearch');
    const clr = $('#knowClear');
    if (inp) inp.oninput = () => {
      knowQuery = inp.value.trim();
      if (clr) clr.style.display = knowQuery ? 'grid' : 'none';
      const kc = $('#knowCats'); if (kc) kc.style.display = knowQuery ? 'none' : 'flex';
      renderDiseaseList();
    };
    if (clr) clr.onclick = () => {
      knowQuery = '';
      if (inp) { inp.value = ''; inp.focus(); }
      clr.style.display = 'none';
      const kc = $('#knowCats'); if (kc) kc.style.display = 'flex';
      renderDiseaseList();
    };
  }
  function renderSysNav() {
    const nav = $('#knowCats'); if (!nav) return;
    const pills = KNOWLEDGE.map(s =>
      `<button class="sys-btn ${s.id === curSys ? 'active' : ''}" data-sys="${s.id}"
        title="${esc(s.name)} · ${s.diseases.length} 个疾病">
        ${icon(s.icon)}<span class="nm">${esc(s.name)}</span><span class="ct">${s.diseases.length}</span>
      </button>`).join('');
    nav.innerHTML = `<div class="nav-track" id="sysTrack">${pills}</div>`;
    const track = $('#sysTrack');

    const updateFade = () => {
      const l = track.scrollLeft > 4;
      const r = track.scrollLeft + track.clientWidth < track.scrollWidth - 4;
      nav.classList.toggle('fade-l', l);
      nav.classList.toggle('fade-r', r);
    };
    track.addEventListener('scroll', updateFade, { passive: true });
    if (_sysResizeHandler) window.removeEventListener('resize', _sysResizeHandler);
    _sysResizeHandler = updateFade;
    window.addEventListener('resize', _sysResizeHandler);

    const centerActive = () => {
      const act = track.querySelector('.sys-btn.active');
      if (!act) return;
      const target = Math.max(0, act.offsetLeft - (track.clientWidth - act.offsetWidth) / 2);
      if (typeof track.scrollTo === 'function') track.scrollTo({ left: target, behavior: 'smooth' });
      else track.scrollLeft = target;
    };

    $$('#sysTrack [data-sys]').forEach(b => b.onclick = () => {
      curSys = b.dataset.sys;
      $$('#sysTrack [data-sys]').forEach(x => x.classList.toggle('active', x.dataset.sys === curSys));
      centerActive();
      renderDiseaseList();
    });
    updateFade();
    centerActive();
  }
  function renderDiseaseList() {
    const kw = knowQuery.toLowerCase();
    if (kw) {
      const hits = [];
      KNOWLEDGE.forEach(s => {
        s.diseases.forEach(d => {
          const ptsTxt = Object.values(d.points || {}).flat().join(' ');
          const hay = (d.name + ' ' + d.summary + ' ' + (d.tags || []).join(' ') + ' ' + ptsTxt).toLowerCase();
          if (hay.indexOf(kw) >= 0) hits.push({ sys: s, dis: d });
        });
      });
      if (!hits.length) {
        $('#disList').innerHTML = `<div class="empty-box">${icon('search')}<p>未找到与「${esc(knowQuery)}」相关的疾病知识，试试其他关键词。</p></div>`;
        return;
      }
      const head = `<div class="search-meta"><span>共找到 <b>${hits.length}</b> 个匹配疾病</span></div>`;
      const items = hits.map(({ sys, dis }) => `
        <div class="dis-item" data-dis="${dis.id}">
          <div class="row"><h4>${icon('stethoscope')}${esc(dis.name)}</h4>${icon('chevronRight')}</div>
          <div class="sum">${esc(dis.summary)}</div>
          <div style="margin-top:9px"><span class="tag">${esc(sys.name)}</span>${(dis.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        </div>`).join('');
      $('#disList').innerHTML = head + items;
      $$('#disList [data-dis]').forEach(b => b.onclick = () => openDisease(b.dataset.dis));
      return;
    }
    const sys = KNOWLEDGE.find(s => s.id === curSys);
    const head = `
      <div class="dis-head">
        <div class="ic">${icon(sys.icon)}</div>
        <div class="tx"><div class="t">${esc(sys.name)}</div><div class="s">共 ${sys.diseases.length} 个疾病</div></div>
      </div>`;
    const items = sys.diseases.map(d => `
      <div class="dis-item" data-dis="${d.id}">
        <div class="row"><h4>${icon('stethoscope')}${esc(d.name)}</h4>${icon('chevronRight')}</div>
        <div class="sum">${esc(d.summary)}</div>
        <div style="margin-top:9px">${(d.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      </div>`).join('');
    $('#disList').innerHTML = head + items;
    $$('#disList [data-dis]').forEach(b => b.onclick = () => openDisease(b.dataset.dis));
  }
  function findDisease(id) {
    for (const s of KNOWLEDGE) {
      const d = s.diseases.find(x => x.id === id);
      if (d) return { sys: s, dis: d };
    }
    return null;
  }
  function openDisease(id) {
    const found = findDisease(id);
    if (!found) return;
    const { sys, dis } = found;
    const groups = Object.keys(dis.points).map(k => {
      const items = dis.points[k];
      const lis = (Array.isArray(items) ? items : [items]).map(i => `<li>${esc(i)}</li>`).join('');
      return `<div class="kp-group"><h5>${esc(k)}</h5><ul>${lis}</ul></div>`;
    }).join('');
    $('#modalBox').innerHTML = `
      <div class="modal-head">
        <h3>${icon('stethoscope')}${esc(dis.name)}</h3>
        <button class="icon-btn close" id="dClose">${icon('x')}</button>
      </div>
      <div class="modal-body">
        <div>${(dis.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        <p class="muted" style="margin:10px 0 16px">${esc(dis.summary)}</p>
        ${groups}
        <div class="modal-actions">
          <button class="btn soft sm" id="dAI">${icon('sparkles')} AI 智能讲解</button>
          <button class="btn ghost sm" id="dCopy">${icon('notes')} 复制要点</button>
          <button class="btn ghost sm" id="dAssess">${icon('clipboardCheck')} 加入宣教组合</button>
        </div>
      </div>`;
    $('#modalMask').classList.add('show');
    $('#dClose').onclick = () => $('#modalMask').classList.remove('show');
    $('#dAI').onclick = () => prefillAI('请用通俗语言、分点讲解「' + dis.name + '」的护理要点，重点说明临床表现观察、护理措施与健康宣教，便于护士向患者解释。');
    $('#dCopy').onclick = () => {
      const lines = ['【' + dis.name + '】' + dis.summary];
      Object.keys(dis.points).forEach(k => {
        const arr = Array.isArray(dis.points[k]) ? dis.points[k] : [dis.points[k]];
        lines.push('\n' + k + '：\n' + arr.map(x => '· ' + x).join('\n'));
      });
      copyText(lines.join('\n'), '已复制疾病护理要点');
    };
    $('#dAssess').onclick = () => {
      $('#modalMask').classList.remove('show');
      switchView('assessment');
      const cb = $('#pick-' + dis.id);
      if (cb && !cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change')); }
      toast('已加入宣教组合', 'ok');
    };
  }

  /* ---------- 护理评估 & 宣教 ---------- */
  const selected = new Set();
  let aiEducationText = '';
  const patientDraft = { name: '', gender: '男', age: '', bed: '', diag: '', note: '' };
  function renderAssessment() {
    const groups = {};
    ASSESSMENT.forEach(a => {
      (groups[a.system] = groups[a.system] || []).push(a);
    });
    let picker = '';
    Object.keys(groups).forEach(sys => {
      picker += `<div class="pick-group" data-sys="${esc(sys)}"><div class="gh">${esc(sys)}</div>`;
      picker += groups[sys].map(a => `
        <label class="pick-item ${selected.has(a.id) ? 'sel' : ''}" data-id="${a.id}" data-name="${esc(a.name.toLowerCase())}">
          <input type="checkbox" id="pick-${a.id}" ${selected.has(a.id) ? 'checked' : ''}/>
          <span class="nm">${esc(a.name)}</span>
        </label>`).join('');
      picker += `</div>`;
    });

    $('#view-assessment').innerHTML = `
      <div class="card">
        <div class="section-title">${icon('clipboardCheck')} 护理评估 · 宣教一览表</div>
        <p class="muted small">勾选患者相关疾病（可多选组合），填写患者信息，实时生成宣教单，支持一键导出 PDF 或直接打印；还可让 AI 生成个性化宣教建议。</p>
      </div>
      <div class="assess-layout" style="margin-top:18px">
        <div>
          <div class="card" style="padding:16px">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
              <strong class="small">选择疾病组合 <span id="selCount" class="muted">（已选 ${selected.size}）</span></strong>
              <div style="display:flex;gap:8px">
                <button class="btn ghost sm" id="selAll">全选</button>
                <button class="btn ghost sm" id="selNone">清空</button>
              </div>
            </div>
            <div class="search-bar" style="margin-top:0;margin-bottom:10px">
              <span class="sb-ic">${icon('search')}</span>
              <input type="search" id="assessSearch" placeholder="筛选疾病名称…" />
            </div>
            <div class="disease-picker" id="diseasePicker">${picker}</div>
          </div>
        </div>
        <div>
          <div class="card builder-card">
            <div class="section-title" style="margin-bottom:12px">${icon('user')} 患者信息</div>
            <div class="form-row">
              <div class="field"><label>姓名</label><input id="pName" value="${esc(patientDraft.name)}" placeholder="如：张××" /></div>
              <div class="field"><label>性别</label>
                <select id="pGender"><option ${patientDraft.gender === '男' ? 'selected' : ''}>男</option><option ${patientDraft.gender === '女' ? 'selected' : ''}>女</option><option ${patientDraft.gender === '不详' ? 'selected' : ''}>不详</option></select></div>
              <div class="field"><label>年龄</label><input id="pAge" value="${esc(patientDraft.age)}" placeholder="如：65" /></div>
            </div>
            <div class="form-row">
              <div class="field"><label>床号 / 住院号</label><input id="pBed" value="${esc(patientDraft.bed)}" placeholder="如：12-3" /></div>
              <div class="field"><label>主要诊断</label><input id="pDiag" value="${esc(patientDraft.diag)}" placeholder="可留空，自动汇总" /></div>
            </div>
            <div class="field" style="margin-bottom:10px"><label>备注 / 特殊情况</label><textarea id="pNote" rows="2" placeholder="如：过敏体质、听力下降、需家属陪同等">${esc(patientDraft.note)}</textarea></div>
            <div class="builder-actions">
              <button class="btn sm" id="btnPreview">${icon('fileText')} 生成预览</button>
              <button class="btn coral sm" id="btnAI">${icon('sparkles')} AI 个性化宣教</button>
              <button class="btn ghost sm" id="btnCopyEdu" disabled>${icon('notes')} 复制文本</button>
              <button class="btn soft sm" id="btnPDF" disabled>${icon('download')} 导出 PDF</button>
              <button class="btn ghost sm" id="btnPrint" disabled>${icon('external')} 打印</button>
            </div>
          </div>
          <div class="preview-wrap" id="previewWrap">
            <div class="empty-hint">${icon('clipboard')}<div>勾选疾病并点击「生成预览」<br/>即可在此查看宣教一览表</div></div>
          </div>
        </div>
      </div>`;

    const syncSelCount = () => { const sc = $('#selCount'); if (sc) sc.textContent = '（已选 ' + selected.size + '）'; };
    $$('#view-assessment .pick-item input').forEach(cb => {
      cb.onchange = () => {
        const id = cb.id.replace('pick-', '');
        if (cb.checked) selected.add(id); else selected.delete(id);
        if (cb.parentElement) cb.parentElement.classList.toggle('sel', cb.checked);
        syncSelCount();
      };
    });
    const aSearch = $('#assessSearch');
    if (aSearch) aSearch.oninput = () => {
      const kw = aSearch.value.trim().toLowerCase();
      $$('#diseasePicker .pick-group').forEach(g => {
        let visible = 0;
        $$('.pick-item', g).forEach(it => {
          const show = !kw || (it.dataset.name || '').indexOf(kw) >= 0;
          it.style.display = show ? 'flex' : 'none';
          if (show) visible++;
        });
        g.style.display = visible ? 'block' : 'none';
      });
    };
    ['pName', 'pGender', 'pAge', 'pBed', 'pDiag', 'pNote'].forEach(id => {
      const el = $('#' + id);
      if (el) el.addEventListener('input', () => { getPatient(); });
      if (el && el.tagName === 'SELECT') el.addEventListener('change', () => { getPatient(); });
    });
    $('#selAll').onclick = () => {
      selected.clear(); ASSESSMENT.forEach(a => selected.add(a.id));
      $$('#view-assessment .pick-item input').forEach(c => { c.checked = true; if (c.parentElement) c.parentElement.classList.add('sel'); });
      syncSelCount(); toast('已全选', 'ok');
    };
    $('#selNone').onclick = () => {
      selected.clear();
      $$('#view-assessment .pick-item input').forEach(c => { c.checked = false; if (c.parentElement) c.parentElement.classList.remove('sel'); });
      syncSelCount();
      $('#previewWrap').innerHTML = '<div class="empty-hint">' + icon('clipboard') + '<div>勾选疾病并点击「生成预览」<br/>即可在此查看宣教一览表</div></div>';
      $('#btnPDF').disabled = true;
      const bp = $('#btnPrint'); if (bp) bp.disabled = true;
      const bc = $('#btnCopyEdu'); if (bc) bc.disabled = true;
      aiEducationText = '';
    };
    $('#btnPreview').onclick = () => { buildPreview(); const pw = $('#previewWrap'); if (pw && pw.scrollIntoView) pw.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    $('#btnCopyEdu').onclick = () => copyEducationText();
    $('#btnPDF').onclick = () => exportPDF();
    $('#btnPrint').onclick = () => { if (!$('#previewDoc')) { toast('请先生成预览', 'err'); return; } window.print(); };
    $('#btnAI').onclick = () => generateAIEducation();
    if (selected.size > 0) buildPreview();
  }

  function getPatient() {
    patientDraft.name = ($('#pName') ? $('#pName').value.trim() : patientDraft.name);
    patientDraft.gender = ($('#pGender') ? $('#pGender').value : patientDraft.gender);
    patientDraft.age = ($('#pAge') ? $('#pAge').value.trim() : patientDraft.age);
    patientDraft.bed = ($('#pBed') ? $('#pBed').value.trim() : patientDraft.bed);
    patientDraft.diag = ($('#pDiag') ? $('#pDiag').value.trim() : patientDraft.diag);
    patientDraft.note = ($('#pNote') ? $('#pNote').value.trim() : patientDraft.note);
    return Object.assign({}, patientDraft);
  }

  function buildPreview() {
    const ids = Array.from(selected);
    if (ids.length === 0) { toast('请先勾选至少一个疾病', 'err'); return; }
    const p = getPatient();
    const chosen = ASSESSMENT.filter(a => ids.includes(a.id));
    const diagText = p.diag || chosen.map(a => a.name).join('、');

    let meta = '';
    meta += `<div><b>姓名</b>${esc(p.name || '—')}</div>`;
    meta += `<div><b>性别 / 年龄</b>${esc(p.gender)} / ${esc(p.age || '—')}</div>`;
    meta += `<div><b>床号 / 住院号</b>${esc(p.bed || '—')}</div>`;
    meta += `<div><b>主要诊断</b>${esc(diagText)}</div>`;

    let blocks = chosen.map(a => {
      const lis = a.education.map(e => `<li><strong>${esc(e.title)}：</strong>${esc(e.content)}</li>`).join('');
      return `<div class="educ-block">
        <h4>${icon('stethoscope')}<span>${esc(a.name)}</span><span class="badge">${esc(a.system)}</span></h4>
        <ul>${lis}</ul>
      </div>`;
    }).join('');

    // 护理评估要点汇总
    let assessLis = '';
    chosen.forEach(a => a.assessments.forEach(x => assessLis += `<li>${esc(x)}</li>`));
    const assessBlock = `<div class="educ-block">
      <h4>${icon('clipboard')}<span>护理评估要点（综合）</span></h4>
      <ul>${assessLis}</ul>
    </div>`;

    const aiBlock = aiEducationText ? `<div class="educ-block">
      <h4>${icon('sparkles')}<span>AI 个性化宣教建议</span><span class="badge">智谱生成</span></h4>
      <ul><li>${esc(aiEducationText)}</li></ul>
    </div>` : '';

    const noteBlock = p.note ? `<div class="educ-block"><h4>${icon('notes')}<span>特别备注</span></h4><ul><li>${esc(p.note)}</li></ul></div>` : '';

    const today = todayStr();
    $('#previewWrap').innerHTML = `
      <div class="preview-doc" id="previewDoc">
        <div class="doc-h">
          <h2>护理宣教一览表</h2>
          <div class="sub">护资小助手 · 生成日期 ${today}</div>
        </div>
        <div class="meta">${meta}</div>
        ${assessBlock}
        ${blocks}
        ${aiBlock}
        ${noteBlock}
        <div class="sign-area">
          <div>宣教护士签名：____________　日期：______</div>
          <div>患者 / 家属确认：____________</div>
        </div>
      </div>`;
    $('#btnPDF').disabled = false;
    const bp = $('#btnPrint'); if (bp) bp.disabled = false;
    const bc = $('#btnCopyEdu'); if (bc) bc.disabled = false;
    toast('已生成预览', 'ok');
  }
  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(okMsg || '已复制', 'ok')).catch(() => fallbackCopy(text, okMsg));
    } else {
      fallbackCopy(text, okMsg);
    }
  }
  function fallbackCopy(text, okMsg) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
      toast(okMsg || '已复制', 'ok');
    } catch (e) { toast('复制失败，请长按手动复制', 'err'); }
  }
  function copyEducationText() {
    const ids = Array.from(selected);
    if (!ids.length) { toast('请先勾选疾病', 'err'); return; }
    const p = getPatient();
    const chosen = ASSESSMENT.filter(a => ids.includes(a.id));
    const out = ['【护理宣教一览表 · ' + todayStr() + '】'];
    out.push('患者：' + (p.name || '—') + ' | ' + p.gender + ' | ' + (p.age || '—') + '岁 | 床号：' + (p.bed || '—'));
    out.push('诊断：' + (p.diag || chosen.map(a => a.name).join('、')));
    out.push('\n[护理评估要点]');
    chosen.forEach(a => a.assessments.forEach(x => out.push('· ' + x)));
    chosen.forEach(a => {
      out.push('\n[' + a.name + ' 宣教]');
      a.education.forEach(e => out.push('· ' + e.title + '：' + e.content));
    });
    if (aiEducationText) out.push('\n[个性化建议]\n' + aiEducationText);
    if (p.note) out.push('\n[特别备注]\n' + p.note);
    copyText(out.join('\n'), '已复制宣教文本，可直接粘贴到微信');
  }

  async function generateAIEducation() {
    const ids = Array.from(selected);
    if (ids.length === 0) { toast('请先勾选疾病', 'err'); return; }
    if (!AI.isConfigured()) { toast('请先配置智谱 Key', 'err'); openSettings(); return; }
    const p = getPatient();
    const names = ASSESSMENT.filter(a => ids.includes(a.id)).map(a => a.name).join('、');
    const prompt = `请为以下患者生成一段「个性化护理宣教建议」（中文，150-250 字，分2-3点，口语化、便于护士直接对患者/家属讲解）：\n` +
      `患者信息：姓名「${p.name || '某'}」，性别 ${p.gender}，年龄 ${p.age || '不详'}，主要诊断/疾病组合：${names}。` +
      `请结合这些疾病给出饮食、活动、用药与安全方面的关键提醒，并指出需要重点观察的警示症状。`;
    // 先生成预览骨架（若未生成），再插入 AI 结果
    if (!$('#previewDoc')) buildPreview();
    if (!$('#previewDoc')) return;
    const btn = $('#btnAI'); btn.disabled = true; btn.textContent = 'AI 生成中…';
    try {
      aiEducationText = await AI.chat([{ role: 'user', content: prompt }]);
      buildPreview();
      toast('AI 宣教建议已生成', 'ok');
    } catch (e) {
      toast(AI.describeError(e.code), 'err');
    }
    btn.disabled = false; btn.innerHTML = icon('sparkles') + ' AI 个性化宣教';
  }

  function exportPDF() {
    const el = $('#previewDoc');
    if (!el) { toast('请先生成预览', 'err'); return; }
    const btn = $('#btnPDF'); btn.disabled = true; const old = btn.innerHTML;
    btn.innerHTML = icon('download') + ' 导出中…';
    const opt = {
      margin: 12,
      filename: '护理宣教一览表_' + todayStr() + '.pdf',
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };
    if (window.html2pdf) {
      window.html2pdf().set(opt).from(el).save().then(() => {
        btn.disabled = false; btn.innerHTML = old; toast('PDF 已导出', 'ok');
      }).catch(() => {
        btn.disabled = false; btn.innerHTML = old; toast('PDF 导出失败，请重试', 'err');
      });
    } else {
      btn.disabled = false; btn.innerHTML = old;
      toast('PDF 组件未加载（需联网）', 'err');
    }
  }

  /* ---------- 考试 ---------- */
  let examTab = 'daily';
  let selfWrongId = null; // 自录题库「错题本」视图当前所在题库 id
  let dailyQs = null; // renderDaily 生成的题集，供 afterExamBody 绑定使用（避免题集不一致）
  function renderExam() {
    exitQuizFocus();
    const tabs = [
      { id: 'daily', name: '每日小练', ic: 'calendar' },
      { id: 'practice', name: '刷题练习', ic: 'list' },
      { id: 'big6k', name: '六千题库', ic: 'book' },
      { id: 'import', name: '自录题库', ic: 'fileText' },
      { id: 'mock', name: '模拟考试', ic: 'target' },
      { id: 'point', name: '每日知识点', ic: 'lightbulb' },
      { id: 'wrong', name: '错题本', ic: 'alert', count: Object.keys(Store.wrong()).length },
      { id: 'fav', name: '我的收藏', ic: 'star', count: Object.keys(Store.fav()).length }
    ];
    const tabHtml = tabs.map(t => `<button class="exam-tab ${t.id === examTab ? 'active' : ''}" data-tab="${t.id}">${icon(t.ic)}${t.name}${t.count ? `<span class="tab-badge">${t.count}</span>` : ''}</button>`).join('');
    $('#view-exam').innerHTML = `
      <div class="card">
        <div class="section-title">${icon('brain')} 护理职业考试</div>
        <p class="muted small">每日小练 20 题、按系统刷题、全真模拟考试，外加每日知识点推送；答错可一键让 AI 讲解。</p>
      </div>
      <div class="exam-tabs" style="margin-top:18px">${tabHtml}</div>
      <div id="examBody"></div>`;
    $$('#view-exam .exam-tab').forEach(b => b.onclick = () => { examTab = b.dataset.tab; renderExam(); afterExamBody(); });
    renderExamBody();
    setChromeHeights();
  }
  function renderExamBody() {
    const body = $('#examBody');
    if (!body) return;
    if (examTab === 'daily') body.innerHTML = renderDaily();
    else if (examTab === 'practice') body.innerHTML = renderPractice();
    else if (examTab === 'big6k') body.innerHTML = renderBig6k();
    else if (examTab === 'import') body.innerHTML = (selfWrongId ? renderSelfWrong(selfWrongId) : renderSelfBank());
    else if (examTab === 'mock') body.innerHTML = renderMock();
    else if (examTab === 'point') body.innerHTML = renderPoint();
    else if (examTab === 'wrong') body.innerHTML = renderWrongBook();
    else if (examTab === 'fav') body.innerHTML = renderFavBook();
  }

  /* 每日小练 */
  function renderDaily() {
    const lv = LEVELS[currentLevel];
    const pool = QUESTIONS.filter(q => matchLevel(q, currentLevel));
    const seed = hashStr('daily-' + currentLevel + '-' + todayStr());
    const total = Math.min(20, pool.length);
    const taken = new Set();
    let qs = [];
    // 按真实考试板块（section）均衡抽题：每科先取本板块题，不足再用通用题补齐
    lv.subjects.forEach((s, i) => {
      const isLast = i === lv.subjects.length - 1;
      const n = isLast ? (total - qs.length) : Math.min(Math.floor(total / lv.subjects.length), total - qs.length);
      if (n <= 0) return;
      const cand = pool.filter(q => !taken.has(q.id) && (!q.section || q.section === s.id));
      const secMatch = cand.filter(q => q.section === s.id);
      const uni = cand.filter(q => !q.section);
      let chosen = pickN(secMatch, Math.min(n, secMatch.length), seed + '-' + i);
      chosen = chosen.concat(pickN(uni, n - chosen.length, seed + '-' + i + 'u'));
      chosen.forEach(q => taken.add(q.id));
      qs = qs.concat(chosen);
    });
    if (qs.length < total) {
      const rem = pool.filter(q => !taken.has(q.id));
      qs = qs.concat(pickN(rem, total - qs.length, seed + '-x'));
    }
    const plan = lv.subjects.map(s => s.name + ' ' + qs.filter(q => q.section === s.id).length + ' 题').join(' · ');
    dailyQs = qs; // 记录本次题集，供 afterExamBody 绑定
    return `<div class="card" style="padding:14px 16px;margin-bottom:14px">
        <div class="section-title">${icon('list')} 每日训练 · 按考试板块抽题</div>
        <div class="muted small">${esc(currentLevel)} · ${esc(todayStr())} · ${esc(plan)}</div>
      </div><div id="quizWrap" data-mode="daily">` + quizShell(qs, { mode: 'daily', title: '每日训练（' + todayStr() + ' · ' + currentLevel + '）' }) + `</div>`;
  }
  /* 刷题练习 */
  function renderPractice() {
    // 按三等级展示，每等级下按真实考试科目（section）分科卡片
    const blocks = LEVEL_ORDER.map(level => {
      const lv = LEVELS[level];
      const subCards = lv.subjects.map(s => {
        const qs = QUESTIONS.filter(q => q.level === level && q.section === s.id);
        const total = qs.length;
        const prog = Store.getPractice(level, s.id);
        const done = (prog && prog.answered) ? Object.keys(prog.answered).length : 0;
        let act;
        if (!total) act = `<span class="ps-act muted">题库待录入</span>`;
        else if (done >= total) act = `<span class="prac-badge done">已完成 ✓</span>`;
        else if (done > 0) act = `<span class="prac-badge cont">续练 ${done}/${total}</span>`;
        else act = `<span class="ps-act">开始刷题</span>`;
        return `<button class="prac-subj" data-level="${esc(level)}" data-section="${esc(s.id)}" ${total ? '' : 'disabled'}>
          <span class="ps-name">${esc(s.name)}</span>
          <span class="ps-meta">${total} 题 · ${s.minutes} 分钟</span>
          ${act}
        </button>`;
      }).join('');
      return `<div class="prac-level">
        <div class="pl-head"><span class="pl-title">${esc(lv.name)}</span><span class="pl-grade">${esc(lv.grade)}</span></div>
        <p class="muted small pl-note">${esc(lv.note)}</p>
        <div class="prac-subs">${subCards}</div>
      </div>`;
    }).join('');
    return `<div id="pracLevels" class="prac-levels">${blocks}</div><div id="prBody"></div>`;
  }

  /* 进入某等级·某科目刷题：加载已存进度（续练）、作答与翻页时保存进度、交卷后清除进度 */
  function startPractice(level, section) {
    const qs = QUESTIONS.filter(q => q.level === level && q.section === section);
    if (!qs.length) { toast('该科目暂无题目', 'err'); return; }
    const saved = Store.getPractice(level, section);
    const hasProg = saved && saved.answered && Object.keys(saved.answered).length > 0;
    const resumeIdx = hasProg ? (saved.idx || 0) : 0;
    const answered = hasProg ? saved.answered : {};
    const lvName = (LEVELS[level] && LEVELS[level].name) || level;
    const back = `<button class="btn ghost sm" id="pracBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回科目</button>`;
    $('#prBody').innerHTML = back + `<div id="quizWrap" data-mode="practice" data-level="${esc(level)}" data-section="${esc(section)}">`
      + quizShell(qs, { mode: 'practice', title: lvName + ' · ' + section, submitLabel: '完成练习' }) + `</div>`;
    const pb = $('#pracBack');
    if (pb) pb.onclick = () => { exitQuizFocus(); $('#examBody').innerHTML = renderPractice(); afterExamBody(); };
    const lv = $('#pracLevels'); if (lv) lv.style.display = 'none';
    attachQuiz('practice', qs, answered, {
      resumeIdx: resumeIdx,
      onProgress: (idx, ans) => Store.setPractice(level, section, idx, ans),
      onComplete: () => Store.clearPractice(level, section)
    });
    enterQuizFocus();
  }

  /* ---------- 六千题库（PDF 6000 题） ---------- */
  function getBig6kQuestions() { return QUESTIONS.filter(q => q.source === '六千题库' || q.bank === '六千题库' || /六千/.test(q.subject || '')); }
  function big6kSubjects() {
    const qs = getBig6kQuestions();
    const map = new Map();
    qs.forEach(q => {
      const subj = q.subjectMain || q.subject || '未分类';
      if (!map.has(subj)) map.set(subj, { name: subj, qs: [] });
      map.get(subj).qs.push(q);
    });
    return Array.from(map.values()).sort((a, b) => b.qs.length - a.qs.length);
  }
  let big6kSearchVal = '';
  let big6kDiffVal = 'all';
  let big6kLimitVal = '50';
  function renderBig6k() {
    const qs = getBig6kQuestions();
    const subs = big6kSubjects();
    const header = `<div class="card" style="padding:14px 18px;margin-bottom:14px">
      <div class="section-title">${icon('book')} 六千题库</div>
      <p class="muted small">完整收录 ${qs.length} 道护理专业题，按科目与难度分类；支持关键词搜题、分批刷题（流畅不卡顿）与每日随机 20 题。</p>
      <div class="big6k-stat">共 ${qs.length} 题 · ${subs.length} 个科目</div>
      <div class="search-bar">
        <span class="sb-ic">${icon('search')}</span>
        <input type="search" id="big6kSearch" value="${esc(big6kSearchVal)}" placeholder="搜索六千题库题干或章节关键词（如：心肺复苏、压疮、休克）…" />
        <button class="sb-clear" id="big6kSearchClear" title="清空" style="display:${big6kSearchVal ? 'grid' : 'none'}">×</button>
      </div>
    </div>`;
    if (!qs.length) {
      return header + `<div class="empty-box">${icon('book')}<p>六千题库数据正在生成中，请稍后刷新。</p></div>`;
    }
    const diffHtml = `<div class="big6k-filters" id="big6kFilters" style="margin-bottom:12px">
      <select id="big6kDiff" class="big6k-select" aria-label="筛选难度">
        <option value="all" ${big6kDiffVal === 'all' ? 'selected' : ''}>全部难度</option>
        <option value="easy" ${big6kDiffVal === 'easy' ? 'selected' : ''}>易（概念题）</option>
        <option value="medium" ${big6kDiffVal === 'medium' ? 'selected' : ''}>中（理解题）</option>
        <option value="hard" ${big6kDiffVal === 'hard' ? 'selected' : ''}>难（病例/综合题）</option>
      </select>
      <select id="big6kLimit" class="big6k-select" aria-label="每次刷题量">
        <option value="20" ${big6kLimitVal === '20' ? 'selected' : ''}>每次 20 题</option>
        <option value="50" ${big6kLimitVal === '50' ? 'selected' : ''}>每次 50 题（推荐）</option>
        <option value="100" ${big6kLimitVal === '100' ? 'selected' : ''}>每次 100 题</option>
        <option value="all" ${big6kLimitVal === 'all' ? 'selected' : ''}>全部顺序</option>
      </select>
      <button class="btn soft sm" id="big6kDaily">${icon('calendar')} 每日小练 20 题</button>
    </div>`;
    const subCards = subs.map(s => {
      const diffs = { easy: s.qs.filter(q => q.difficulty === 'easy').length, medium: s.qs.filter(q => q.difficulty === 'medium').length, hard: s.qs.filter(q => q.difficulty === 'hard').length };
      const progKey = s.name + '::' + big6kDiffVal + '::' + big6kLimitVal;
      const prog = Store.getPractice('big6k', progKey) || Store.getPractice('big6k', s.name);
      const done = (prog && prog.answered) ? Object.keys(prog.answered).length : 0;
      const off = getBig6kOffset(s.name, big6kDiffVal);
      let act;
      if (done > 0) act = `<span class="prac-badge cont">续练 ${done} 题</span>`;
      else if (off > 0) act = `<span class="ps-act">第 ${off + 1} 题起</span>`;
      else act = `<span class="ps-act">进入刷题</span>`;
      return `<button class="prac-subj big6k-subj" data-subj="${esc(s.name)}">
        <span class="ps-name">${esc(s.name)}</span>
        <span class="ps-meta">${s.qs.length} 题 · 易${diffs.easy} 中${diffs.medium} 难${diffs.hard}</span>
        ${act}
      </button>`;
    }).join('');
    return header + diffHtml + `<div id="big6kSearchResult"></div><div id="big6kSubs" class="prac-subs" style="margin-bottom:14px">${subCards}</div><div id="big6kBody"></div>`;
  }
  function big6kOffKey(subj, diff) { return 'na_6k_off::' + (subj || '__all__') + '::' + (diff || 'all'); }
  function getBig6kOffset(subj, diff) { try { return parseInt(localStorage.getItem(big6kOffKey(subj, diff)) || '0', 10) || 0; } catch (e) { return 0; } }
  function setBig6kOffset(subj, diff, v) { try { localStorage.setItem(big6kOffKey(subj, diff), String(v)); } catch (e) {} }
  function startBig6k(subject, difficulty, limitStr) {
    let allQs = getBig6kQuestions();
    if (subject && subject !== '__all__') allQs = allQs.filter(q => (q.subjectMain || q.subject || '未分类') === subject);
    if (difficulty && difficulty !== 'all') allQs = allQs.filter(q => q.difficulty === difficulty);
    if (!allQs.length) { toast('当前筛选条件下暂无题目', 'err'); return; }
    const lim = limitStr || '50';
    const limitNum = lim === 'all' ? allQs.length : parseInt(lim, 10) || 50;
    let offset = lim === 'all' ? 0 : getBig6kOffset(subject, difficulty);
    if (offset >= allQs.length) { offset = 0; setBig6kOffset(subject, difficulty, 0); }
    const qs = limitNum < allQs.length ? allQs.slice(offset, offset + limitNum) : allQs;
    const key = 'big6k';
    const secKey = (subject || '__all__') + '::' + (difficulty || 'all') + '::' + lim;
    const saved = Store.getPractice(key, secKey);
    const hasProg = saved && saved.answered && Object.keys(saved.answered).length > 0;
    const resumeIdx = hasProg ? Math.min(saved.idx || 0, qs.length - 1) : 0;
    const answered = hasProg ? saved.answered : {};
    const diffName = { all: '', easy: ' · 易', medium: ' · 中', hard: ' · 难' }[difficulty || 'all'] || '';
    const rangeLabel = limitNum < allQs.length ? `（第 ${offset + 1}-${offset + qs.length}/${allQs.length} 题）` : '';
    const title = '六千题库 · ' + (subject && subject !== '__all__' ? subject : '全部') + diffName;
    const back = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0 0 12px">
      <button class="btn ghost sm" id="big6kBack">${icon('chevronLeft')} 返回六千题库</button>
      ${rangeLabel ? `<span class="small muted">${rangeLabel}</span>` : ''}
    </div>`;
    $('#big6kBody').innerHTML = back + `<div id="quizWrap" data-mode="practice" data-big6k="1">`
      + quizShell(qs, { mode: 'practice', title: title, submitLabel: '完成本批' }) + `</div>`;
    $('#big6kBack').onclick = () => { exitQuizFocus(); $('#examBody').innerHTML = renderBig6k(); bindBig6kActions(); };
    const subsEl = $('#big6kSubs'); if (subsEl) subsEl.style.display = 'none';
    const fltEl = $('#big6kFilters'); if (fltEl) fltEl.style.display = 'none';
    const srEl = $('#big6kSearchResult'); if (srEl) srEl.style.display = 'none';
    attachQuiz('practice', qs, answered, {
      resumeIdx: resumeIdx,
      onProgress: (idx, ans) => Store.setPractice(key, secKey, idx, ans),
      onComplete: () => {
        Store.clearPractice(key, secKey);
        if (limitNum < allQs.length) {
          const nextOff = (offset + qs.length >= allQs.length) ? 0 : offset + qs.length;
          setBig6kOffset(subject, difficulty, nextOff);
          const qr = $('#quizResult');
          if (qr) {
            const btnWrap = document.createElement('div');
            btnWrap.style.marginTop = '12px';
            btnWrap.innerHTML = `<button class="btn sm" id="big6kNextBatch">${icon('chevronRight')} ${nextOff === 0 ? '从头开始下一轮' : '继续下一批（第 ' + (nextOff + 1) + ' 题起）'}</button>`;
            const box = qr.querySelector('.result-box');
            if (box) box.appendChild(btnWrap);
            const nb = $('#big6kNextBatch');
            if (nb) nb.onclick = () => startBig6k(subject, difficulty, lim);
          }
        }
      }
    });
    enterQuizFocus();
  }
  let _big6kSearchTimer = null;
  function renderBig6kSearch(kw) {
    const sr = $('#big6kSearchResult');
    const subsEl = $('#big6kSubs');
    if (!sr) return;
    const q = (kw || '').trim().toLowerCase();
    if (!q) {
      sr.innerHTML = '';
      if (subsEl) subsEl.style.display = '';
      return;
    }
    if (subsEl) subsEl.style.display = 'none';
    let pool = getBig6kQuestions();
    if (big6kDiffVal !== 'all') pool = pool.filter(x => x.difficulty === big6kDiffVal);
    const hits = pool.filter(x => ((x.stem || '') + ' ' + (x.subject || '') + ' ' + (x.subjectMain || '')).toLowerCase().indexOf(q) >= 0);
    if (!hits.length) {
      sr.innerHTML = `<div class="empty-box">${icon('search')}<p>在六千题库中未找到含「${esc(kw)}」的题目。</p></div>`;
      return;
    }
    const practiceCount = Math.min(hits.length, 50);
    const preview = hits.slice(0, 20).map((item, i) => {
      const optsHtml = (item.options || []).map((o, j) => `<div class="small ${j === item.answer ? 'ok' : 'muted'}" style="margin-top:3px;${j === item.answer ? 'color:var(--primary-dark);font-weight:700' : ''}">${String.fromCharCode(65 + j)}. ${esc(o)}</div>`).join('');
      return `<details class="card q-card" style="padding:14px 16px;margin-bottom:10px">
        <summary style="list-style:none;cursor:pointer">
          <div class="q-head" style="margin-bottom:6px">
            <span class="q-no">#${i + 1}</span>
            <span class="q-sub">${esc(item.subjectMain || item.subject || '')}</span>
            <span class="small muted" style="margin-left:auto">点击展开选项</span>
          </div>
          <div class="q-stem" style="margin-bottom:0">${esc(item.stem)}</div>
        </summary>
        <div style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)">${optsHtml}</div>
      </details>`;
    }).join('');
    sr.innerHTML = `<div class="card" style="padding:12px 16px;margin-bottom:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <span class="small">搜到 <b>${hits.length}</b> 道相关题目${hits.length > 20 ? '（下方预览前 20 道）' : ''}</span>
        <button class="btn sm" id="big6kPracticeHits">${icon('brain')} 练习这 ${practiceCount} 题</button>
      </div>
    </div>` + preview;
    const pb = $('#big6kPracticeHits');
    if (pb) pb.onclick = () => startBig6kDaily(hits.slice(0, practiceCount), '六千题库 · 搜题专项（' + kw + '）');
  }
  function bindBig6kActions() {
    const diffSel = $('#big6kDiff');
    const limSel = $('#big6kLimit');
    if (diffSel) diffSel.onchange = () => {
      big6kDiffVal = diffSel.value;
      if (big6kSearchVal) renderBig6kSearch(big6kSearchVal);
    };
    if (limSel) limSel.onchange = () => { big6kLimitVal = limSel.value; };
    const sInp = $('#big6kSearch');
    const sClr = $('#big6kSearchClear');
    if (sInp) sInp.oninput = () => {
      big6kSearchVal = sInp.value.trim();
      if (sClr) sClr.style.display = big6kSearchVal ? 'grid' : 'none';
      clearTimeout(_big6kSearchTimer);
      _big6kSearchTimer = setTimeout(() => renderBig6kSearch(big6kSearchVal), 180);
    };
    if (sClr) sClr.onclick = () => {
      big6kSearchVal = '';
      if (sInp) { sInp.value = ''; sInp.focus(); }
      sClr.style.display = 'none';
      renderBig6kSearch('');
    };
    if (big6kSearchVal) renderBig6kSearch(big6kSearchVal);
    $$('#big6kSubs .big6k-subj').forEach(b => b.onclick = () => {
      const diff = diffSel ? diffSel.value : 'all';
      const lim = limSel ? limSel.value : '50';
      startBig6k(b.dataset.subj, diff, lim);
    });
    const bd = $('#big6kDaily'); if (bd) bd.onclick = () => {
      let qs = getBig6kQuestions();
      const diff = diffSel ? diffSel.value : 'all';
      if (diff !== 'all') qs = qs.filter(q => q.difficulty === diff);
      if (!qs.length) { toast('当前筛选条件下暂无题目', 'err'); return; }
      const seed = hashStr('big6k-daily-' + todayStr() + diff);
      const daily = shuffleWithSeed(qs, seed).slice(0, 20);
      startBig6kDaily(daily);
    };
  }
  function startBig6kDaily(qs, customTitle) {
    const back = `<button class="btn ghost sm" id="big6kBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回六千题库</button>`;
    $('#big6kBody').innerHTML = back + `<div id="quizWrap" data-mode="daily" data-big6k="1">`
      + quizShell(qs, { mode: 'daily', title: customTitle || '六千题库 · 每日小练', submitLabel: '完成练习' }) + `</div>`;
    $('#big6kBack').onclick = () => { exitQuizFocus(); $('#examBody').innerHTML = renderBig6k(); bindBig6kActions(); };
    const subsEl = $('#big6kSubs'); if (subsEl) subsEl.style.display = 'none';
    const fltEl = $('#big6kFilters'); if (fltEl) fltEl.style.display = 'none';
    const srEl = $('#big6kSearchResult'); if (srEl) srEl.style.display = 'none';
    attachQuiz('daily', qs);
    enterQuizFocus();
  }
  function shuffleWithSeed(arr, seed) {
    const a = arr.slice();
    let s = seed % 2147483647;
    for (let i = a.length - 1; i > 0; i--) {
      s = (s * 16807) % 2147483647;
      const j = s % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* 模拟考试 · 按真实考级蓝图 */
  /* 题库充足度说明：区分「外部真实题库（带 level 字段）」与「内置通用练习样例（无 level）」 */
  function mockAvailabilityHtml(level) {
    const lv = LEVELS[level];
    const poolAll = QUESTIONS.filter(q => matchLevel(q, level));
    const sampleN = poolAll.filter(q => q.level == null).length;
    const realBank = poolAll.filter(q => q.level === level);
    if (realBank.length === 0) {
      const sup = sampleN ? `（另有 ${sampleN} 道通用练习题为补充）` : '';
      return `<span style="color:var(--warn)">本等级暂无按科目录入的真实题库${sup}。如需真实「${esc(lv.name)}」真题，请补充对应题库文件。</span>`;
    }
    const sec = lv.subjects.map(s => {
      const n = realBank.filter(q => q.section === s.id).length;
      return { name: s.name, n: n, count: s.count };
    });
    const lacksReal = sec.filter(x => x.n === 0);
    return `<span style="color:var(--ok)">真实题库已录入 ${realBank.length} 道</span>；` +
      sec.map(s => esc(s.name) + ' ' + s.n + '/' + s.count + ' 题').join(' · ') +
      (lacksReal.length ? `（${lacksReal.map(x => esc(x.name)).join('、')} 暂缺真实题，用通用题补充）` : '') +
      '。模拟将按现有真实题量组卷。';
  }
  function renderMock() {
    const lv = LEVELS[currentLevel];
    const subOpts = lv.subSpecialty ? lv.subSpecialties.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('') : '';
    const plan = lv.subjects.map((s, i) => `
      <div class="mp-row">
        <span class="mp-idx">第 ${i + 1} 科</span>
        <span class="mp-name">${esc(s.name)}</span>
        <span class="mp-meta">${s.count} 题 · ${s.minutes} 分钟</span>
        <span class="mp-types">${s.types.join(' / ')}</span>
      </div>`).join('');
    const avail = mockAvailabilityHtml(currentLevel);
    return `<div class="card mock-intro">
      <div class="section-title">${icon('target')} 模拟考试 · ${esc(lv.name)}</div>
      <div class="mock-grade">${esc(lv.grade)}</div>
      <p class="muted small">${esc(lv.note)}</p>
      <div class="mock-plan">
        <div class="mp-head"><span>考试顺序</span><span>题量 / 时长</span><span>题型</span></div>
        ${plan}
      </div>
      ${lv.subSpecialty ? `<div style="margin-top:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label class="small" style="font-weight:600">报考亚专业：</label>
        <select id="mockSub" style="padding:8px 10px;border:1px solid var(--line);border-radius:10px">${subOpts}</select>
      </div>` : ''}
      <div class="muted small" id="mockAvail" style="margin-top:12px">${avail}</div>
      <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
        <button class="btn" id="mockStart">${icon('target')} 开始模拟考试</button>
      </div>
      <div id="mockBody" style="margin-top:16px"></div>
    </div>`;
  }

  /* 模拟考试引擎：按真实考级分科、逐科（人机对话式）进行 */
  let mockState = null;
  let mockTimerId = null;
  function startMock() {
    const lv = LEVELS[currentLevel];
    const sub = lv.subSpecialty ? ($('#mockSub') ? $('#mockSub').value : lv.subSpecialties[0]) : null;
    // 题库过滤：等级匹配 + 亚专业匹配（题目可带 sub 字段）
    let poolAll = QUESTIONS.filter(q => matchLevel(q, currentLevel));
    if (sub && lv.subSpecialty) poolAll = poolAll.filter(q => !q.sub || q.sub === sub);
    // 按蓝图分科取题：优先用题目 section 字段映射到对应科目，跨科不重复
    const used = new Set();
    const mockSeed = Date.now();
    const sections = lv.subjects.map((s, i) => {
      let cand = poolAll.filter(q => !q.section || q.section === s.id);
      if (cand.length === 0) cand = poolAll; // 题库未标注 section 时共用全量池
      cand = cand.filter(q => !used.has(q.id));
      const n = Math.min(s.count, cand.length);
      const qs = pickN(cand, n, hashStr('mock-' + mockSeed + '-' + i));
      qs.forEach(q => used.add(q.id));
      return Object.assign({}, s, { qs: qs, idx: i });
    });
    mockState = { lv, sub, sections, idx: 0, answers: {}, results: [], locked: false };
    // 题库充足度提示（与开场一致，如实区分真实真题 / 通用题）
    const availEl = $('#mockAvail');
    if (availEl) availEl.innerHTML = mockAvailabilityHtml(currentLevel);
    startMockSection(0);
  }
  function startMockSection(i) {
    if (!mockState) return;
    const sec = mockState.sections[i];
    mockState.idx = i; mockState.locked = false;
    const body = $('#mockBody');
    const total = mockState.sections.length;
    const secAnswers = {};
    mockState.answers[i] = secAnswers;
    body.innerHTML = `
      <div class="mock-sec-head">
        <div class="msh-info">
          <span class="msh-k">第 ${i + 1} / ${total} 科</span>
          <span class="msh-name">${esc(sec.name)}</span>
          ${mockState.sub ? `<span class="msh-sub">${esc(mockState.sub)}</span>` : ''}
        </div>
      </div>
      <div id="quizWrap" data-mode="mock">${quizShell(sec.qs, { mode: 'mock', title: sec.name + '（第 ' + (i + 1) + '/' + total + ' 科）', timer: true })}</div>`;
    attachQuiz('mock', sec.qs, secAnswers);
    enterQuizFocus();
    // 每科独立倒计时
    if (mockTimerId) clearInterval(mockTimerId);
    mockTimerId = startTimer(sec.minutes * 60, sec.qs, () => submitMockSection(i));
  }
  // 交卷本部分：仅锁定、不提前揭晓对错，不显示结果；末科交卷则汇总出成绩
  function submitMockSection(i) {
    if (!mockState || mockState.locked) return;
    mockState.locked = true;
    if (mockTimerId) { clearInterval(mockTimerId); mockTimerId = null; }
    const sec = mockState.sections[i];
    const wrap = $('#quizWrap');
    if (wrap) { wrap.style.opacity = '.97'; wrap.classList.add('mock-locked'); }
    const sb = $('#submitQuiz'); if (sb) sb.style.display = 'none';  // 本部分已交卷，隐藏交卷按钮，避免重复点击
    const isLast = (i === mockState.sections.length - 1);
    const rb = $('#quizResult');
    if (rb) {
      rb.innerHTML = `<div class="card result-box" style="padding:22px">
        <div class="section-title">${esc(sec.name)} 已交卷</div>
        <div class="muted" style="margin-top:6px">本部分 ${sec.qs.length} 题已提交${isLast ? '，全部科目作答完成。' : '，即将进入下一科。'}</div>
        <div style="margin-top:14px"><button class="btn" id="mockNext">${isLast ? icon('check') + ' 查看总成绩' : icon('chevronRight') + ' 进入下一科'}</button></div>
      </div>`;
      const nb = $('#mockNext');
      if (nb) nb.onclick = () => { if (isLast) finishMock(); else startMockSection(i + 1); };
    }
  }
  // 全部科目答完：汇总成绩、写入学习档案
  function finishMock() {
    if (!mockState) return;
    const all = []; const answers = {};
    mockState.sections.forEach((sec, i) => {
      sec.qs.forEach(q => all.push(q));
      const a = mockState.answers[i] || {};
      Object.keys(a).forEach(k => { answers[k] = a[k]; });
    });
    const results = mockState.sections.map((sec, i) => {
      const a = mockState.answers[i] || {};
      let correct = 0;
      sec.qs.forEach(q => { const u = a[q.id]; const ok = q.type === 'multi' ? sameSet(u, q.answer) : (u === q.answer); if (ok) correct++; });
      return { name: sec.name, correct: correct, done: sec.qs.length, target: sec.count };
    });
    mockState.results = results;
    mockState._reviewAll = all; mockState._reviewAnswers = answers;
    Store.record(answers, all);
    updateHomeStat();
    showMockFinal(results, all, answers);
  }
  function showMockFinal(results, all, answers) {
    if (!mockState) return;
    exitQuizFocus();
    const totCorrect = results.reduce((a, x) => a + x.correct, 0);
    const totDone = results.reduce((a, x) => a + x.done, 0);
    const totTarget = results.reduce((a, x) => a + x.target, 0);
    const pct = totDone ? Math.round(totCorrect / totDone * 100) : 0;
    const rows = results.map((x, i) => `
      <div class="mp-row ${x.done < x.target ? 'mp-short' : ''}">
        <span class="mp-idx">第 ${i + 1} 科</span>
        <span class="mp-name">${esc(x.name)}</span>
        <span class="mp-meta">${x.correct} / ${x.done} 题</span>
        <span class="mp-types">${Math.round(x.done ? x.correct / x.done * 100 : 0)} 分</span>
      </div>`).join('');
    const allWrong = all.filter(q => { const u = answers[q.id]; return q.type === 'multi' ? !sameSet(u, q.answer) : (u !== q.answer); });
    const body = $('#mockBody');
    body.innerHTML = `
      <div class="card result-box mock-final">
        <div class="section-title">${icon('target')} 模拟考试成绩 · ${esc(mockState.lv.name)}</div>
        <div class="score">${pct}<small> 分</small></div>
        <div class="muted">答对 ${totCorrect} / ${totDone} 题（目标组卷 ${totTarget} 题）${mockState.sub ? ' · ' + esc(mockState.sub) : ''}</div>
        <div class="mock-plan" style="margin-top:16px">
          <div class="mp-head"><span>科目</span><span>得分</span><span>正确率</span></div>
          ${rows}
        </div>
        <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
          ${allWrong.length ? `<button class="btn soft" id="mockAIWrong">${icon('sparkles')} AI 讲解 ${allWrong.length} 道错题</button>` : `<span class="muted">全部正确，太棒了！</span>`}
          <button class="btn ghost" id="mockReview">${icon('list')} 查看答题卡复盘</button>
          <button class="btn ghost" id="mockRestart">${icon('refresh')} 重新模拟</button>
        </div>
      </div>`;
    const aw = $('#mockAIWrong'); if (aw) aw.onclick = () => explainWrong(answers, all);
    const rv = $('#mockReview'); if (rv) rv.onclick = () => renderMockReview(all, answers);
    const rs = $('#mockRestart'); if (rs) rs.onclick = () => { exitQuizFocus(); $('#examBody').innerHTML = renderMock(); afterExamBody(); };
  }
  // 复盘：合并全部题目，单题 pager + 可点击答题卡，逐题显示对错
  function renderMockReview(all, answers) {
    const body = $('#mockBody');
    if (!body) return;
    body.innerHTML = `<div id="quizWrap" class="review" data-mode="review">` + quizShell(all, { mode: 'review', title: '复盘' }) + `</div>`;
    attachQuiz('review', all, answers);
    enterQuizFocus();
  }
  /* 每日知识点 */
  function renderPoint() {
    const idx = hashStr('point-' + todayStr()) % DAILY_POINTS.length;
    const p = DAILY_POINTS[idx];
    return `<div class="daily-point">
      <span class="dp-tag">${esc(p.tag)}</span>
      <h3>${icon('lightbulb')}${esc(p.title)}</h3>
      <p>${esc(p.body)}</p>
      <div style="margin-top:12px;display:flex;gap:10px">
        <button class="btn soft sm" id="ptAI">${icon('sparkles')} AI 展开讲解</button>
      </div>
    </div>
    <div class="card"><div class="section-title">${icon('list')} 往期知识点速览</div>
      <div style="display:flex;flex-direction:column;gap:10px">
        ${DAILY_POINTS.map((d, i) => `<div style="padding:10px 12px;border:1px solid var(--line);border-radius:10px"><div class="small" style="color:var(--accent);font-weight:600">${esc(d.tag)}</div><div style="font-size:14px">${esc(d.title)}：${esc(d.body)}</div></div>`).join('')}
      </div>
    </div>`;
  }

  /* 通用答题外壳（单题翻页 + 侧边答题卡模式） */
  // 答题外壳：顶部 sticky 交卷条（内含答题卡横滑条）+ 单题 pager + 底部 sticky 翻页导航
  function quizShell(qs, cfg) {
    const items = qs.map((q, i) => {
      const multi = q.type === 'multi';
      const opts = q.options.map((o, j) => `
        <div class="opt ${multi ? 'multi' : ''}" data-q="${q.id}" data-j="${j}">
          <span class="mk">${String.fromCharCode(65 + j)}</span>
          <span class="tx">${esc(o)}</span>
        </div>`).join('');
      return `<div class="card q-card qc-page ${i === 0 ? 'cur' : ''}" data-qid="${q.id}" data-idx="${i}">
        <div class="q-head">
          <span class="q-no">第 ${i + 1} 题</span>
          <span class="q-sub">${esc(q.subject || q.section)}</span>
          <span class="q-type ${multi ? 'multi' : ''}">${multi ? '多选' : '单选'}</span>
          <button class="fav-btn ${Store.isFav(q.id) ? 'on' : ''}" data-fav="${q.id}" title="收藏本题">${icon('star')}</button>
        </div>
        <div class="q-stem">${esc(q.stem)}</div>
        <div class="q-options">${opts}</div>
        <div class="q-fb" style="margin-top:10px;display:none"></div>
      </div>`;
    }).join('');
    const sheet = qs.map((q, i) => `<button class="as-num" type="button" data-idx="${i}">${i + 1}</button>`).join('');
    const bar = `<div class="exam-bar quiz-top">
      <div class="eb-line">
        <span class="progress-pill" id="pg">已答 0 / ${qs.length}</span>
        ${cfg.timer ? `<span class="timer" id="timer">${icon('clock')}<span id="timeLeft"></span></span>` : ''}
        <span class="eb-grow"></span>
        ${cfg.mode === 'review' ? `<button class="btn ghost" id="backResult">${icon('chevronLeft')} 返回成绩</button>` : `<button class="btn" id="submitQuiz">${icon('check')} ${esc(cfg.submitLabel || '交卷')}</button>`}
        ${cfg.mode === 'daily' ? `<button class="btn soft" id="aiWrong" style="display:none">${icon('sparkles')} AI 讲错题</button>` : ''}
      </div>
      <div class="as-strip"><div class="as-grid" id="asGrid">${sheet}</div></div>
    </div>`;
    const layout = `<div class="q-stage">${items}</div>`;
    const nav = `<div class="quiz-nav" id="quizNav">
      <button class="btn ghost" id="prevQ" type="button">${icon('chevronLeft')} 上一题</button>
      <span class="q-pos" id="curQ">第 1 / ${qs.length} 题</span>
      <button class="btn ghost" id="flagQ" type="button">${icon('flag')} 标记</button>
      <button class="btn" id="nextQ" type="button">下一题 ${icon('chevronRight')}</button>
    </div>`;
    return bar + layout + nav + `<div id="quizResult"></div>`;
  }

  // 答题卡着色（顶层函数，供 attachQuiz 与 grade 共用）
  function paintSheetInto(wrap, qs, answered, mode, flagged, curIdx) {
    const isAns = (v) => v !== undefined && !(Array.isArray(v) && v.length === 0);
    $$('.as-num', wrap).forEach(b => {
      const i = +b.dataset.idx; const q = qs[i];
      const v = answered[q.id]; const done = isAns(v);
      b.classList.remove('done', 'right', 'wrong', 'flagged', 'current');
      if (mode === 'mock') {
        if (done) b.classList.add('done');
      } else if (mode === 'review') {
        if (done) { const ok = q.type === 'multi' ? sameSet(v, q.answer) : (v === q.answer); b.classList.add(ok ? 'done' : 'wrong'); }
      } else {
        // 即时反馈模式：正确用中性蓝（不出现绿色「已选」标记），错误用红
        if (done) { const ok = q.type === 'multi' ? sameSet(v, q.answer) : (v === q.answer); b.classList.add(ok ? 'done' : 'wrong'); }
      }
      if (flagged && flagged.has(q.id)) b.classList.add('flagged');
      if (i === curIdx) b.classList.add('current');
    });
  }

  function attachQuiz(mode, qs, store, opts) {
    const wrap = $('#quizWrap'); if (!wrap) return;
    const answered = store || {};
    const resumeIdx = (opts && opts.resumeIdx != null) ? opts.resumeIdx : null;
    const onProg = opts && opts.onProgress;
    const onComplete = opts && opts.onComplete;
    let finished = false;
    const saveProg = () => { if (!finished && onProg) onProg(idx, answered); };
    let idx = 0;
    const flagged = new Set();
    const lockedQs = new Set();
    const cards = $$('.qc-page', wrap);
    const sheetBtns = $$('.as-num', wrap);
    const isAns = (v) => v !== undefined && !(Array.isArray(v) && v.length === 0);
    const paintSheet = () => paintSheetInto(wrap, qs, answered, mode, flagged, idx);

    function showCard(i) {
      i = Math.max(0, Math.min(qs.length - 1, i));
      idx = i;
      cards.forEach((c, k) => c.classList.toggle('cur', k === i));
      const cur = $('#curQ'); if (cur) cur.textContent = '第 ' + (i + 1) + ' / ' + qs.length + ' 题';
      const pv = $('#prevQ'); if (pv) pv.disabled = (i === 0);
      const nx = $('#nextQ'); if (nx) nx.disabled = (i === qs.length - 1);
      const fg = $('#flagQ'); if (fg) fg.classList.toggle('on', flagged.has(qs[i].id));
      paintSheet();
      const activeBtn = sheetBtns[i];
      if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
        try { activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
      }
      saveProg();
    }
    function updatePg() {
      const pg = $('#pg');
      if (pg) pg.textContent = '已答 ' + Object.keys(answered).filter(k => isAns(answered[k])).length + ' / ' + qs.length;
    }
    function autoNext() {
      const cur = idx;
      if (cur >= qs.length - 1) return;
      setTimeout(() => { if (idx === cur) showCard(cur + 1); }, 600);
    }

    // 选项作答（复盘模式只读）
    if (mode !== 'review') {
      $$('.opt', wrap).forEach(o => {
        o.onclick = () => {
          const qid = o.dataset.q, j = +o.dataset.j;
          const q = qs.find(x => x.id === qid);
          if (!q) return;
          const single = q.type !== 'multi';
          if (mode !== 'mock' && single && isAns(answered[qid])) return;   // 单选作答后锁定
          if (mode !== 'mock' && !single && lockedQs.has(qid)) return;       // 多选答对后锁定
          if (single) {
            $$('.opt[data-q="' + qid + '"]', wrap).forEach(x => x.classList.remove('chosen'));
            o.classList.add('chosen');
            answered[qid] = j;
          } else {
            let cur = Array.isArray(answered[qid]) ? answered[qid].slice() : [];
            cur = cur.includes(j) ? cur.filter(x => x !== j) : cur.concat(j);
            answered[qid] = cur;
            $$('.opt[data-q="' + qid + '"]', wrap).forEach(x => x.classList.remove('chosen'));
            cur.forEach(k => { const el = $('.opt[data-q="' + qid + '"][data-j="' + k + '"]', wrap); if (el) el.classList.add('chosen'); });
          }
          updatePg(); paintSheet(); saveProg();
          if (mode === 'mock') return; // 模拟考：不即时判分
          const ok = single ? (j === q.answer) : sameSet(answered[qid], q.answer);
          showFeedback(qid, single ? j : answered[qid], qs, wrap);
          if (ok) { lockedQs.add(qid); autoNext(); }
        };
      });
    }
    // 收藏
    $$('.fav-btn', wrap).forEach(b => b.onclick = () => {
      const on = Store.toggleFav(b.dataset.fav);
      b.classList.toggle('on', on);
      toast(on ? '已收藏本题' : '已取消收藏', 'ok');
    });
    // 答题卡跳转
    sheetBtns.forEach(b => b.onclick = () => showCard(+b.dataset.idx));
    // 上下题 / 标记
    const pv = $('#prevQ'); if (pv) pv.onclick = () => showCard(idx - 1);
    const nx = $('#nextQ'); if (nx) nx.onclick = () => showCard(idx + 1);
    const fg = $('#flagQ'); if (fg) fg.onclick = () => {
      const qid = qs[idx].id;
      if (flagged.has(qid)) flagged.delete(qid); else flagged.add(qid);
      fg.classList.toggle('on', flagged.has(qid));
      paintSheet();
    };
    // 交卷 / AI 讲错题 / 返回成绩
    const submit = $('#submitQuiz');
    if (submit) submit.onclick = () => {
      const ansCount = Object.keys(answered).filter(k => isAns(answered[k])).length;
      if (mode === 'mock') {
        if (ansCount < qs.length && !confirm('还有 ' + (qs.length - ansCount) + ' 题未作答，确定交卷本部分？')) return;
        submitMockSection(mockState.idx); return;
      }
      if (ansCount < qs.length && !confirm('还有 ' + (qs.length - ansCount) + ' 题未作答，确定交卷？')) return;
      grade(answered, qs, wrap, mode, opts && opts.onGrade);
      finished = true;
      if (onComplete) onComplete();
    };
    const aiWrong = $('#aiWrong'); if (aiWrong) aiWrong.onclick = () => explainWrong(answered, qs);
    const backResult = $('#backResult'); if (backResult) backResult.onclick = () => showMockFinal(mockState.results, mockState._reviewAll, mockState._reviewAnswers);

    // 桌面端键盘快捷键：←/→ 翻页，1-5 / A-E 选答案，F 标记
    if (window._quizKeyHandler) document.removeEventListener('keydown', window._quizKeyHandler);
    window._quizKeyHandler = (e) => {
      if (!document.body.contains(wrap) || currentView !== 'exam') return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ($('#modalMask').classList.contains('show') || $('#setMask').classList.contains('show') || $('#aiPanel').classList.contains('show')) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); showCard(idx - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); showCard(idx + 1); }
      else if (e.key === 'f' || e.key === 'F') { const fgBtn = $('#flagQ'); if (fgBtn) fgBtn.click(); }
      else if (mode !== 'review' && !finished) {
        const map = { '1': 0, '2': 1, '3': 2, '4': 3, '5': 4, a: 0, b: 1, c: 2, d: 3, e: 4 };
        const k = map[String(e.key).toLowerCase()];
        if (k !== undefined) {
          const curCard = cards[idx];
          const optEl = curCard ? $('.opt[data-j="' + k + '"]', curCard) : null;
          if (optEl) optEl.click();
        }
      }
    };
    document.addEventListener('keydown', window._quizKeyHandler);

    // 手机端左右滑动切题（避开答题卡横滑条）
    const stage = $('.q-stage', wrap);
    if (stage) {
      let sx = 0, sy = 0;
      stage.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      }, { passive: true });
      stage.addEventListener('touchend', (e) => {
        if (mode === 'review' || finished || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6) {
          if (dx < 0 && idx < qs.length - 1) showCard(idx + 1);
          else if (dx > 0 && idx > 0) showCard(idx - 1);
        }
      }, { passive: true });
    }

    if (resumeIdx != null) {
      // 续练：把已作答的题目重新着色（显示对错），再跳到上次进度位置
      Object.keys(answered).forEach(qid => { if (isAns(answered[qid])) showFeedback(qid, answered[qid], qs, wrap); });
      showCard(resumeIdx);
    } else {
      showCard(0);
    }
    updatePg();
    bindAIExplain(wrap, qs);
  }

  /* 在题目卡片上标注用户答案与正确项（含「你的答案 / 正确答案」标签）
     单选：仅用户所选那一项作为高亮框；正确答案用浅色 + 标签提示，避免被误读为「多选」。
     多选：用户所选标 chosen，正确项标 correct，错误所选标 wrong。 */
  function markOptions(card, q, chosenArr) {
    const multi = q.type === 'multi';
    const isAns = (oj) => multi ? q.answer.includes(oj) : (oj === q.answer);
    $$('.opt', card).forEach(op => {
      const oj = +op.dataset.j;
      op.classList.remove('correct', 'wrong', 'chosen', 'correct-ro');
      const isUser = chosenArr.includes(oj);
      const isRightOpt = isAns(oj);
      if (isUser) op.classList.add('chosen');
      if (multi) {
        if (isRightOpt) op.classList.add(isUser ? 'correct' : 'correct-ro');
        if (isUser && !isRightOpt) op.classList.add('wrong');
      } else {
        if (isRightOpt && isUser) op.classList.add('correct');
        else if (isRightOpt) op.classList.add('correct-ro');
        if (isUser && !isRightOpt) op.classList.add('wrong');
      }
      const oldTag = op.querySelector('.opt-tag'); if (oldTag) oldTag.remove();
      let tag = '';
      if (isRightOpt && !isUser) tag = '<span class="opt-tag ans">✔ 正确答案</span>';
      else if (isUser && !isRightOpt) tag = '<span class="opt-tag mine">✘ 你的答案</span>';
      else if (isUser && isRightOpt) tag = '<span class="opt-tag ok">✔ 回答正确</span>';
      if (tag) op.insertAdjacentHTML('beforeend', tag);
    });
  }

  function aiExplainHtml(q) {
    return `<div class="ai-explain-box" style="margin-top:10px">
      <button class="btn soft sm ai-explain-btn" data-qid="${esc(q.id)}">${icon('sparkles')} AI 解读</button>
      <div class="ai-explain-out" data-qid="${esc(q.id)}" style="display:none;margin-top:8px"></div>
    </div>`;
  }
  async function doAIExplain(btn, qs) {
    const qid = btn.dataset.qid;
    const q = qs.find(x => x.id === qid);
    if (!q) return;
    const out = btn.parentElement.querySelector('.ai-explain-out');
    if (!out) return;
    out.style.display = 'block';
    if (!AI.isConfigured()) {
      out.innerHTML = '<div class="small muted">未配置 AI Key，点击右上角设置填写智谱 API Key 后即可使用 AI 实时解读。</div>';
      openAIPanel();
      return;
    }
    if (btn.dataset.loading === '1') return;
    btn.dataset.loading = '1';
    out.innerHTML = '<div class="small muted">AI 正在实时解读本题...</div>';
    const ans = q.type === 'multi' ? q.answer.map(a => String.fromCharCode(65 + a)).join('、') : String.fromCharCode(65 + q.answer);
    const prompt = `请对下面这道护理考试题目进行专业解读：指出考查知识点、分析每个选项为什么对或错、给出记忆要点。\n\n题目：${q.stem}\n选项：\n${q.options.map((o, i) => String.fromCharCode(65 + i) + '. ' + o).join('\n')}\n正确答案：${ans}\n${q.explanation ? '已知解析：' + q.explanation : ''}\n\n请用中文回答，条理清晰，不要编造答案。`;
    try {
      const text = await AI.chat([{ role: 'user', content: prompt }]);
      out.innerHTML = `<div class="ai-explain-title">${icon('sparkles')} AI 解读</div><div class="ai-explain-body">${renderMd(text)}</div>`;
    } catch (e) {
      out.innerHTML = '<div class="small muted">AI 解读失败：' + esc(AI.describeError(e.code || '')) + '</div>';
    } finally {
      btn.dataset.loading = '';
    }
  }
  function bindAIExplain(container, qs) {
    if (!container) return;
    container._aiExplainQs = qs;
    if (container._aiExplainBound) return;
    container._aiExplainBound = true;
    container.addEventListener('click', e => {
      const btn = e.target.closest('.ai-explain-btn');
      if (!btn) return;
      doAIExplain(btn, container._aiExplainQs || QUESTIONS);
    });
  }

  function showFeedback(qid, chosen, qs, wrap) {
    const q = qs.find(x => x.id === qid);
    const card = $('.q-card[data-qid="' + qid + '"]', wrap);
    const fb = card ? $('.q-fb', card) : null;
    if (!fb) return;
    const multi = q.type === 'multi';
    const chosenArr = multi ? (Array.isArray(chosen) ? chosen : []) : [chosen];
    markOptions(card, q, chosenArr);
    const ok = multi ? sameSet(chosen, q.answer) : (chosen === q.answer);
    const ansTxt = multi ? q.answer.map(a => String.fromCharCode(65 + a)).join('、') : String.fromCharCode(65 + q.answer);
    fb.style.display = 'block';
    fb.innerHTML = `<div style="font-size:13px;${ok ? 'color:var(--ok)' : 'color:var(--err)'}">${ok ? '✔ 回答正确' : '✘ 回答错误，正确答案：' + ansTxt}</div>
      <div class="small muted" style="margin-top:6px">解析：${esc(q.explanation)}</div>` + aiExplainHtml(q);
  }

  function grade(answered, qs, wrap, mode, onGrade) {
    let correct = 0; const wrong = [];
    qs.forEach(q => {
      const j = answered[q.id];
      const isRight = q.type === 'multi' ? sameSet(j, q.answer) : (j === q.answer);
      if (isRight) correct++; else wrong.push(q);
      const card = $('.q-card[data-qid="' + q.id + '"]', wrap);
      const fb = card ? $('.q-fb', card) : null;
      if (card) {
        const multi = q.type === 'multi';
        const chosenArr = multi ? (Array.isArray(j) ? j : []) : [j];
        markOptions(card, q, chosenArr);
        if (fb) {
          const ansTxt = multi ? q.answer.map(a => String.fromCharCode(65 + a)).join('、') : String.fromCharCode(65 + q.answer);
          fb.style.display = 'block';
          fb.innerHTML = `<div style="font-size:13px;${isRight ? 'color:var(--ok)' : 'color:var(--err)'}">${isRight ? '✔ 正确' : '✘ 错误，正确答案：' + ansTxt}</div>
            <div class="small muted" style="margin-top:6px">解析：${esc(q.explanation)}</div>` + aiExplainHtml(q);
        }
      }
    });
    const isAns = (v) => v !== undefined && !(Array.isArray(v) && v.length === 0);
    const ansQs = qs.filter(q => isAns(answered[q.id]));
    const isPartialPractice = (mode !== 'mock') && ansQs.length > 0 && ansQs.length < qs.length;
    const denom = isPartialPractice ? ansQs.length : qs.length;
    const scorePct = denom ? Math.round(correct / denom * 100) : 0;
    if (onGrade) onGrade(answered, qs);
    else Store.record(answered, qs, { onlyAnswered: mode !== 'mock' });
    updateHomeStat();
    const subNote = isPartialPractice
      ? `已作答 ${ansQs.length} / ${qs.length} 题，答对 ${correct} 题（未答题不计入错题本）`
      : `答对 ${correct} / ${qs.length} 题　·　已记入学习档案`;
    $('#quizResult').innerHTML = `
      <div class="card result-box">
        <div class="score">${scorePct}<small> 分</small></div>
        <div class="muted">${subNote}</div>
        ${wrong.length ? `<div style="margin-top:14px"><button class="btn soft" id="aiWrong2">${icon('sparkles')} AI 讲解这 ${wrong.length} 道错题</button></div>` : `<div class="muted" style="margin-top:14px">太棒了，全部正确！</div>`}
      </div>`;
    const aw = $('#aiWrong2');
    if (aw) aw.onclick = () => explainWrong(answered, qs);
    const qr = $('#quizResult');
    if (mode !== 'mock') {
      // 交卷后展开全部题目供复盘，隐藏交卷/计时/导航，答题卡按对错着色（不出现绿色）
      if (wrap) wrap.classList.add('review');
      const nav = $('#quizNav'); if (nav) nav.style.display = 'none';
      const sb = $('#submitQuiz'); if (sb) sb.style.display = 'none';
      const tm = $('#timer'); if (tm) tm.style.display = 'none';
      const aiw = $('#aiWrong'); if (aiw) aiw.style.display = 'none';
      paintSheetInto(wrap, qs, answered, mode, null, -1);
    }
    if (qr && qr.scrollIntoView) qr.scrollIntoView({ behavior: 'smooth' });
  }

  function explainWrong(answered, qs) {
    const wrong = qs.filter(q => {
      const u = answered[q.id];
      return q.type === 'multi' ? !sameSet(u, q.answer) : (u !== q.answer);
    });
    if (!wrong.length) { toast('没有错题', 'ok'); return; }
    let text = '我在以下护理考题上答错了，请逐题用通俗语言讲解正确选项及记忆要点：\n';
    wrong.forEach((q, i) => {
      const ans = q.type === 'multi' ? q.answer.map(a => String.fromCharCode(65 + a)).join('、') : String.fromCharCode(65 + q.answer);
      text += `\n${i + 1}.【${q.subject}】${q.stem}\n选项：${q.options.map((o, k) => String.fromCharCode(65 + k) + '.' + o).join('；')}\n正确答案：${ans}。请讲清为什么。`;
    });
    prefillAI(text);
  }

  /* 错题本 / 我的收藏 列表（支持按科目筛选、分页与一键重练） */
  let wrongFilter = 'all', wrongPage = 1;
  let favFilter = 'all', favPage = 1;
  const BOOK_PAGE_SIZE = 20;
  function renderWrongBook() {
    const ids = Object.keys(Store.wrong());
    if (!ids.length) return `<div class="empty-box">${icon('alert')}<p>还没有错题～ 去刷题、模拟考中答错会自动收集到这里。</p></div>`;
    const allQs = ids.map(id => QUESTIONS.find(q => q.id === id)).filter(Boolean);
    const subjects = Array.from(new Set(allQs.map(q => q.subjectMain || q.subject || '未分类')));
    if (wrongFilter !== 'all' && !subjects.includes(wrongFilter)) wrongFilter = 'all';
    const filtered = wrongFilter === 'all' ? allQs : allQs.filter(q => (q.subjectMain || q.subject || '未分类') === wrongFilter);
    const totalPages = Math.max(1, Math.ceil(filtered.length / BOOK_PAGE_SIZE));
    wrongPage = Math.min(Math.max(1, wrongPage), totalPages);
    const slice = filtered.slice((wrongPage - 1) * BOOK_PAGE_SIZE, wrongPage * BOOK_PAGE_SIZE);
    const subjOpts = `<option value="all">全部科目（${allQs.length}）</option>` + subjects.map(s => `<option value="${esc(s)}" ${wrongFilter === s ? 'selected' : ''}>${esc(s)}</option>`).join('');
    const pager = totalPages > 1 ? `<div class="pager-mini">
      <button class="btn ghost sm" id="wrongPrev" ${wrongPage <= 1 ? 'disabled' : ''}>上一页</button>
      <span class="small muted">第 ${wrongPage} / ${totalPages} 页</span>
      <button class="btn ghost sm" id="wrongNext" ${wrongPage >= totalPages ? 'disabled' : ''}>下一页</button>
    </div>` : '';
    return `<div class="card" style="padding:14px 18px;margin-bottom:14px">
      <div class="section-title">${icon('alert')} 错题本（${allQs.length}）</div>
      <p class="muted small">支持一键重练错题（答对自动移出错题本），或按科目筛选逐条复习。</p>
      <div class="book-toolbar">
        <button class="btn sm" id="btnRetryWrong">${icon('refresh')} 重练错题（${Math.min(filtered.length, 50)} 题）</button>
        <select id="wrongSubjSel" aria-label="按科目筛选">${subjOpts}</select>
        <button class="btn ghost sm" id="btnClearWrong">${icon('trash')} 清空错题</button>
      </div>
    </div>` + slice.map(q => bookItemHtml(q, 'wrong')).join('') + pager;
  }
  function renderFavBook() {
    const ids = Object.keys(Store.fav());
    if (!ids.length) return `<div class="empty-box">${icon('star')}<p>还没有收藏～ 在任意题目右上角点 ★ 即可收藏。</p></div>`;
    const allQs = ids.map(id => QUESTIONS.find(q => q.id === id)).filter(Boolean);
    const subjects = Array.from(new Set(allQs.map(q => q.subjectMain || q.subject || '未分类')));
    if (favFilter !== 'all' && !subjects.includes(favFilter)) favFilter = 'all';
    const filtered = favFilter === 'all' ? allQs : allQs.filter(q => (q.subjectMain || q.subject || '未分类') === favFilter);
    const totalPages = Math.max(1, Math.ceil(filtered.length / BOOK_PAGE_SIZE));
    favPage = Math.min(Math.max(1, favPage), totalPages);
    const slice = filtered.slice((favPage - 1) * BOOK_PAGE_SIZE, favPage * BOOK_PAGE_SIZE);
    const subjOpts = `<option value="all">全部科目（${allQs.length}）</option>` + subjects.map(s => `<option value="${esc(s)}" ${favFilter === s ? 'selected' : ''}>${esc(s)}</option>`).join('');
    const pager = totalPages > 1 ? `<div class="pager-mini">
      <button class="btn ghost sm" id="favPrev" ${favPage <= 1 ? 'disabled' : ''}>上一页</button>
      <span class="small muted">第 ${favPage} / ${totalPages} 页</span>
      <button class="btn ghost sm" id="favNext" ${favPage >= totalPages ? 'disabled' : ''}>下一页</button>
    </div>` : '';
    return `<div class="card" style="padding:14px 18px;margin-bottom:14px">
      <div class="section-title">${icon('star')} 我的收藏（${allQs.length}）</div>
      <p class="muted small">收藏的易错、易混或重点题，支持一键重练或按科目筛选复习。</p>
      <div class="book-toolbar">
        <button class="btn sm" id="btnRetryFav">${icon('refresh')} 重练收藏（${Math.min(filtered.length, 50)} 题）</button>
        <select id="favSubjSel" aria-label="按科目筛选">${subjOpts}</select>
      </div>
    </div>` + slice.map(q => bookItemHtml(q, 'fav')).join('') + pager;
  }
  function startBookPractice(kind, qs) {
    if (!qs || !qs.length) { toast('暂无可重练的题目', 'err'); return; }
    const label = kind === 'wrong' ? '错题重练' : '收藏重练';
    const back = `<button class="btn ghost sm" id="bookBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回${kind === 'wrong' ? '错题本' : '我的收藏'}</button>`;
    $('#examBody').innerHTML = back + `<div id="quizWrap" data-mode="practice" data-book="${kind}">` + quizShell(qs, { mode: 'practice', title: label, submitLabel: '完成重练' }) + `</div>`;
    $('#bookBack').onclick = () => { exitQuizFocus(); renderExam(); afterExamBody(); };
    attachQuiz('practice', qs, {}, {
      onGrade: (answeredMap, qsAll) => {
        const isAns = (v) => v !== undefined && !(Array.isArray(v) && v.length === 0);
        const ansQs = qsAll.filter(q => isAns(answeredMap[q.id]));
        Store.recordStat(answeredMap, ansQs);
        if (kind === 'wrong') {
          let removed = 0;
          ansQs.forEach(q => {
            const u = answeredMap[q.id];
            const ok = q.type === 'multi' ? sameSet(u, q.answer) : (u === q.answer);
            if (ok) { Store.rmWrong(q.id); removed++; }
          });
          if (removed > 0) toast('本次答对 ' + removed + ' 题，已自动移出错题本', 'ok');
        }
      }
    });
    enterQuizFocus();
  }
  function isAnsOf(q, j) { return q.type === 'multi' ? q.answer.includes(j) : (j === q.answer); }
  function bookItemHtml(q, kind) {
    const multi = q.type === 'multi';
    const ansTxt = multi ? q.answer.map(a => String.fromCharCode(65 + a)).join('、') : String.fromCharCode(65 + q.answer);
    const opts = q.options.map((o, j) => `<div class="opt ro ${multi ? 'multi' : ''} ${isAnsOf(q, j) ? 'correct-ro' : ''}"><span class="mk">${String.fromCharCode(65 + j)}</span><span class="tx">${esc(o)}</span></div>`).join('');
    const btn = kind === 'wrong'
      ? `<button class="fav-btn" data-rmwrong="${q.id}">${icon('trash')} 移出</button>`
      : `<button class="fav-btn" data-rmfav="${q.id}">${icon('trash')} 取消收藏</button>`;
    return `<div class="card q-card">
      <div class="q-head"><span class="q-no">${kind === 'wrong' ? '错题' : '收藏'}</span><span class="q-sub">${esc(q.subject)}</span><span class="q-type ${multi ? 'multi' : ''}">${multi ? '多选' : '单选'}</span>${btn}</div>
      <div class="q-stem">${esc(q.stem)}</div>
      <div class="q-options ro">${opts}</div>
      <div class="q-fb" style="display:block;margin-top:10px"><div style="font-size:13px;color:var(--ok)">正确答案：${ansTxt}</div><div class="small muted" style="margin-top:6px">解析：${esc(q.explanation)}</div>${aiExplainHtml(q)}</div>
    </div>`;
  }

  /* ===== 自录题库：导入 + 自选方向 + 分库错题本 ===== */
  function selfDirections(qs) {
    const map = new Map();
    qs.forEach(q => {
      const name = q.subject || q.section || q.category || q.tag || '未分类';
      if (!map.has(name)) map.set(name, { name: name, qs: [] });
      map.get(name).qs.push(q);
    });
    return Array.from(map.values());
  }
  function renderSelfBank() {
    const banks = Store.imports();
    const importBtn = `<button class="btn" id="selfImport">${icon('fileText')} 导入题库</button>`;
    if (!banks.length) {
      return `<div class="card self-empty">
        <div class="section-title">${icon('fileText')} 自录题库</div>
        <p class="muted small">把你自己的题库（护士资格证 / 护师 / 主管护师 / 其他）导入进来，按科目或自定义方向抽题练习，答错自动归集到本题库的错题本。</p>
        <div style="margin-top:14px">${importBtn}</div>
      </div>`;
    }
    const cards = banks.map(b => {
      const dirs = selfDirections(b.questions);
      const wrong = Store.impWrongCount(b.id);
      const dirHtml = dirs.map(d => {
        const w = d.qs.filter(q => Store.isImpWrong(b.id, q.id)).length;
        return `<button class="ps-subj self-dir" data-bank="${esc(b.id)}" data-dir="${esc(d.name)}">
            <span class="ps-name">${esc(d.name)}</span>
            <span class="ps-meta">${d.qs.length} 题${w ? ' · 错题 ' + w : ''}</span>
          </button>`;
      }).join('');
      return `<div class="card self-bank">
        <div class="self-bank-head">
          <div><div class="section-title" style="margin-bottom:4px">${icon('fileText')} ${esc(b.name)}</div>
          <div class="muted small">${b.questions.length} 题 · 导入于 ${esc(b.createdAt)}</div></div>
          <button class="icon-btn danger" data-delbank="${esc(b.id)}" title="删除题库">${icon('trash')}</button>
        </div>
        <div class="self-dirs">${dirHtml}</div>
        <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap">
          <button class="btn soft sm" data-selfall="${esc(b.id)}">${icon('list')} 全部练习（${b.questions.length}）</button>
          <button class="btn ghost sm" data-selfwrong="${esc(b.id)}">${icon('alert')} 错题本${wrong ? '（' + wrong + '）' : ''}</button>
        </div>
      </div>`;
    }).join('');
    return `<div class="card self-empty" style="padding:14px 16px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div class="section-title" style="margin:0">${icon('fileText')} 自录题库</div>
          ${importBtn}
        </div>
        <p class="muted small" style="margin-top:8px">导入的题库仅保存在本机（localStorage），不会上传。点方向即可按该方向抽题练习。</p>
      </div>${cards}`;
  }
  function bindSelfBankActions() {
    const imp = $('#selfImport'); if (imp) imp.onclick = openImportModal;
    $$('#view-exam [data-delbank]').forEach(b => b.onclick = () => {
      const id = b.dataset.delbank;
      if (!confirm('确定删除该题库？错题本中对应记录也会一并清除。')) return;
      Store.rmImport(id); renderExamBody(); bindSelfBankActions(); toast('已删除题库', 'ok');
    });
    $$('#view-exam [data-selfall]').forEach(b => b.onclick = () => startSelfPractice(b.dataset.selfall, '__all__'));
    $$('#view-exam [data-selfwrong]').forEach(b => b.onclick = () => { selfWrongId = b.dataset.selfwrong; renderExamBody(); bindSelfBankActions(); });
    $$('#view-exam .self-dir').forEach(b => b.onclick = () => startSelfPractice(b.dataset.bank, b.dataset.dir));
    // 错题本视图内的按钮
    const wb = $('#selfWrongBack'); if (wb) wb.onclick = () => { selfWrongId = null; renderExamBody(); bindSelfBankActions(); };
    const wp = $('#selfWrongPractice'); if (wp) wp.onclick = () => {
      const bank = Store.imports().find(x => x.id === selfWrongId); if (!bank) return;
      const w = Store.impWrong();
      const qs = bank.questions.filter(q => w[selfWrongId + '::' + q.id]);
      startSelfPractice(selfWrongId, '__all__', qs);
    };
    $$('#view-exam [data-rmimpwrong]').forEach(b => b.onclick = () => {
      const kv = b.dataset.rmimpwrong.split('::'); Store.rmImpWrong(kv[0], kv.slice(1).join('::')); renderExamBody(); bindSelfBankActions(); toast('已移出错题本', 'ok');
    });
    if (selfWrongId) {
      const bank = Store.imports().find(x => x.id === selfWrongId);
      if (bank) bindAIExplain($('#view-exam'), bank.questions);
    }
  }
  function startSelfPractice(bankId, dir, qsOverride) {
    const bank = Store.imports().find(b => b.id === bankId);
    if (!bank) return;
    let qs = qsOverride || (dir && dir !== '__all__' ? bank.questions.filter(q => (q.subject || q.section || q.category || q.tag || '未分类') === dir) : bank.questions);
    if (!qs.length) { toast('该方向暂无题目', 'err'); return; }
    const key = 'imp:' + bankId;
    const saved = Store.getPractice(key, dir || '__all__');
    const has = saved && saved.answered && Object.keys(saved.answered).length > 0;
    const resumeIdx = has ? (saved.idx || 0) : 0;
    const answered = has ? saved.answered : {};
    const title = esc(bank.name) + ' · ' + (dir && dir !== '__all__' ? esc(dir) : '全部');
    const back = `<button class="btn ghost sm" id="selfBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回题库</button>`;
    $('#examBody').innerHTML = back + `<div id="quizWrap" data-mode="practice" data-selfbank="${esc(bankId)}" data-selfdir="${esc(dir || '__all__')}">`
      + quizShell(qs, { mode: 'practice', title: title, submitLabel: '完成练习' }) + `</div>`;
    $('#selfBack').onclick = () => { exitQuizFocus(); selfWrongId = null; $('#examBody').innerHTML = renderSelfBank(); bindSelfBankActions(); };
    attachQuiz('practice', qs, answered, {
      resumeIdx: resumeIdx,
      onProgress: (idx, ans) => Store.setPractice(key, dir || '__all__', idx, ans),
      onComplete: () => Store.clearPractice(key, dir || '__all__'),
      onGrade: (answeredMap, qsAll) => {
        Store.recordStat(answeredMap, qsAll);
        qsAll.forEach(q => { const u = answeredMap[q.id]; const ok = q.type === 'multi' ? sameSet(u, q.answer) : (u === q.answer); if (!ok) Store.addImpWrong(bankId, q.id); });
      }
    });
    enterQuizFocus();
  }
  function renderSelfWrong(bankId) {
    const bank = Store.imports().find(b => b.id === bankId); if (!bank) return '';
    const wids = Store.impWrong();
    const qs = bank.questions.filter(q => wids[bankId + '::' + q.id]);
    if (!qs.length) return `<button class="btn ghost sm" id="selfWrongBack" style="margin-bottom:12px">${icon('chevronLeft')} 返回题库</button><div class="empty-box">${icon('alert')}<p>本题库还没有错题～</p></div>`;
    const items = qs.map(q => selfBookItemHtml(bankId, q)).join('');
    return `<button class="btn ghost sm" id="selfWrongBack" style="margin:0 0 12px">${icon('chevronLeft')} 返回题库</button>
      <div class="card" style="padding:14px 18px;margin-bottom:14px"><div class="section-title">${icon('alert')} ${esc(bank.name)} · 错题本（${qs.length}）</div><p class="muted small">以下为本题库曾经答错的题目，建议反复练至掌握。点「移出」可移除。</p></div>
      <div style="margin-bottom:12px"><button class="btn soft sm" id="selfWrongPractice">${icon('refresh')} 重练这些错题</button></div>` + items;
  }
  function selfBookItemHtml(bankId, q) {
    const multi = q.type === 'multi';
    const ansTxt = multi ? q.answer.map(a => String.fromCharCode(65 + a)).join('、') : String.fromCharCode(65 + q.answer);
    const opts = q.options.map((o, j) => `<div class="opt ro ${multi ? 'multi' : ''} ${isAnsOf(q, j) ? 'correct-ro' : ''}"><span class="mk">${String.fromCharCode(65 + j)}</span><span class="tx">${esc(o)}</span></div>`).join('');
    return `<div class="card q-card">
      <div class="q-head"><span class="q-no">错题</span><span class="q-sub">${esc(q.subject || q.section || '')}</span><span class="q-type ${multi ? 'multi' : ''}">${multi ? '多选' : '单选'}</span>
        <button class="fav-btn" data-rmimpwrong="${esc(bankId + '::' + q.id)}">${icon('trash')} 移出</button></div>
      <div class="q-stem">${esc(q.stem)}</div>
      <div class="q-options ro">${opts}</div>
      <div class="q-fb" style="display:block;margin-top:10px"><div style="font-size:13px;color:var(--ok)">正确答案：${ansTxt}</div><div class="small muted" style="margin-top:6px">解析：${esc(q.explanation)}</div>${aiExplainHtml(q)}</div>
    </div>`;
  }

  /* ----- 导入解析（JSON / CSV / Excel） ----- */
  let pendingImport = null;
  function openImportModal() {
    const box = $('#modalBox');
    box.innerHTML = `
      <div class="self-import">
        <div class="section-title">${icon('fileText')} 导入题库</div>
        <p class="muted small">支持 JSON / CSV / Excel(xlsx)。每行一题，需含题干、≥2 个选项与答案。可用「方向/科目/分类」字段分组出题。</p>
        <label class="self-label">题库名称</label>
        <input id="impName" class="self-input" placeholder="例如：内科护理自测 / 护考冲刺" />
        <label class="self-label">方式一：粘贴文本（JSON 或 CSV）</label>
        <textarea id="impText" class="self-ta" placeholder='JSON 示例：
[{"stem":"慢性支气管炎最主要的发病因素是？","options":["A.吸烟","B.气候变化","C.感染","D.过敏"],"answer":"A","explanation":"吸烟是最主要因素","subject":"呼吸系统"},
 {"stem":"...","options":["A","B"],"answer":"B","subject":"循环系统"}]

CSV 示例（首行表头，答案可写 A 或 A,C）：
subject,type,stem,optionA,optionB,optionC,answer,explanation'></textarea>
        <label class="self-label">方式二：上传文件（.json/.csv/.xlsx）</label>
        <input id="impFile" type="file" accept=".json,.csv,.xlsx,.xls" class="self-file" />
        <div id="impPreview" class="self-preview"></div>
        <div style="display:flex;gap:10px;margin-top:6px">
          <button class="btn" id="impSave">${icon('check')} 保存题库</button>
          <button class="btn ghost" id="impCancel">${icon('x')} 取消</button>
        </div>
      </div>`;
    $('#modalMask').classList.add('show');
    const fileInput = $('#impFile');
    fileInput.onchange = () => {
      const f = fileInput.files[0]; if (!f) return;
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      if (ext === 'xlsx' || ext === 'xls') {
        const r = new FileReader();
        r.onload = () => handleXlsx(new Uint8Array(r.result), f.name);
        r.readAsArrayBuffer(f);
      } else {
        const r = new FileReader();
        r.onload = () => tryParseImport(String(r.result), ext, f.name);
        r.readAsText(f, 'utf-8');
      }
    };
    const ta = $('#impText');
    ta.oninput = () => { const t = ta.value.trim(); if (t) tryParseImport(t, guessType(t), ''); else setImpPreview(null); };
    $('#impSave').onclick = saveImport;
    $('#impCancel').onclick = () => $('#modalMask').classList.remove('show');
  }
  function guessType(t) { const s = t.trim(); return (s[0] === '[' || s[0] === '{') ? 'json' : 'csv'; }
  function setImpPreview(p) {
    const el = $('#impPreview'); if (!el) return;
    if (!p) { el.innerHTML = ''; return; }
    if (p.error) { el.innerHTML = `<div class="self-prev-err">${icon('alert')} ${esc(p.error)}</div>`; return; }
    const dirs = (p.dirs && p.dirs.length) ? ' · 方向：' + p.dirs.map(esc).join('、') : '';
    const skip = p.skip ? ` <span class="muted">（跳过 ${p.skip} 行无效数据）</span>` : '';
    el.innerHTML = `<div class="self-prev-ok">${icon('check')} 已识别 <b>${p.count}</b> 道有效题${p.multi ? '（含多选 ' + p.multi + '）' : ''}${skip}${dirs}</div>`;
  }
  function normQ(item, i, bankId) {
    const g = (...ks) => { for (const k of ks) { if (item[k] != null && String(item[k]).trim() !== '') return item[k]; } return undefined; };
    const stem = g('stem', 'question', '题干', '题目', 'title');
    if (stem == null || String(stem).trim() === '') return null;
    let options = [];
    if (Array.isArray(item.options)) options = item.options.map(String).filter(o => o.trim() !== '');
    else if (item.options && typeof item.options === 'object') { for (const L of 'ABCDE') { if (item.options[L] != null && String(item.options[L]).trim() !== '') options.push(String(item.options[L])); } }
    else { for (const L of 'ABCDE') { const v = (item['选项' + L] != null) ? item['选项' + L] : item['option' + L]; if (v != null && String(v).trim() !== '') options.push(String(v)); } }
    if (options.length < 2) return null;
    const answerRaw = g('answer', '正确答案', '答案');
    if (answerRaw == null) return null;
    let answer;
    if (Array.isArray(answerRaw)) {
      answer = answerRaw.map(x => typeof x === 'number' ? x : 'ABCDE'.indexOf(String(x).toUpperCase())).filter(x => x >= 0 && x < options.length);
    } else {
      const letters = String(answerRaw).toUpperCase().match(/[A-E]/g) || [];
      if (letters.length) answer = letters.map(L => L.charCodeAt(0) - 65).filter(x => x >= 0 && x < options.length);
      else if (typeof answerRaw === 'number') { if (answerRaw < 0 || answerRaw >= options.length) return null; answer = answerRaw; }
      else return null;
    }
    if (!answer.length) return null;
    const multi = Array.isArray(answer) ? (answer.length > 1) : (/multi/i.test(item.type || '') || item.type === '多选');
    if (multi && !Array.isArray(answer)) answer = [answer];
    if (!multi && Array.isArray(answer)) { if (answer.length !== 1) return null; answer = answer[0]; }
    const subject = g('subject', 'section', 'category', 'tag', '方向', '科目', '分类') || '未分类';
    const explanation = g('explanation', '解析', 'analysis') || '';
    const id = (item.id != null && String(item.id).trim() !== '') ? String(item.id) : ('imp-' + bankId + '-' + i);
    return { id: id, subject: subject, type: multi ? 'multi' : 'single', stem: String(stem).trim(), options: options, answer: answer, explanation: String(explanation) };
  }
  function parseImportJSON(text) {
    const data = JSON.parse(text);
    const arr = Array.isArray(data) ? data : (data.questions || data.bank || data.data || data.items);
    if (!Array.isArray(arr)) throw new Error('JSON 顶层应为数组，或包含 questions 字段');
    return arr;
  }
  function parseCSV(text) {
    const rows = []; let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else {
        if (c === '"') q = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else if (c !== '\r') field += c;
      }
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }
  function rowsToQuestions(rows) {
    if (!rows.length) return [];
    const header = rows[0].map(h => String(h).trim());
    const idx = (...names) => { for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i; } return -1; };
    const iStem = idx('stem', 'question', '题干', '题目', 'title');
    const iSubj = idx('subject', 'section', 'category', 'tag', '方向', '科目', '分类');
    const iType = idx('type', '题型');
    const iAns = idx('answer', '正确答案', '答案');
    const iExp = idx('explanation', '解析', 'analysis');
    const optIdxs = 'ABCDE'.split('').map(L => idx('选项' + L, 'option' + L, L)).filter(i => i >= 0);
    if (iStem < 0) throw new Error('未找到题干列（期望表头含 stem/题干/题目）');
    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r]; if (!row || row.every(c => String(c).trim() === '')) continue;
      const item = {};
      const stem = row[iStem]; if (stem == null || String(stem).trim() === '') continue;
      item.stem = stem;
      if (iSubj >= 0) item.subject = row[iSubj];
      if (iType >= 0) item.type = row[iType];
      if (iAns >= 0) item.answer = row[iAns];
      if (iExp >= 0) item.explanation = row[iExp];
      item.options = optIdxs.map(i => row[i]).filter(v => v != null && String(v).trim() !== '');
      out.push(item);
    }
    return out;
  }
  function tryParseImport(text, type, fileName) {
    try {
      let raw;
      if (type === 'json') raw = parseImportJSON(text);
      else if (type === 'csv') raw = rowsToQuestions(parseCSV(text));
      else throw new Error('不支持的格式：' + type);
      const qs = []; const errs = [];
      raw.forEach((it, i) => { const q = normQ(it, i, 'pending'); if (q) qs.push(q); else errs.push(i + 1); });
      if (!qs.length) { setImpPreview({ error: '未解析到有效题目，请检查格式（需题干、≥2 个选项与答案）。' }); pendingImport = null; return; }
      pendingImport = qs;
      setImpPreview({ count: qs.length, skip: errs.length, multi: qs.filter(q => q.type === 'multi').length, dirs: Array.from(new Set(qs.map(q => q.subject))) });
    } catch (e) {
      setImpPreview({ error: '解析失败：' + e.message }); pendingImport = null;
    }
  }
  function loadSheetJS(cb) {
    if (window.XLSX) return cb();
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    s.onload = () => cb();
    s.onerror = () => toast('表格解析组件加载失败（需联网），请改用 JSON 或 CSV 导入', 'err');
    document.head.appendChild(s);
  }
  function handleXlsx(u8, fileName) {
    loadSheetJS(() => {
      try {
        const wb = XLSX.read(u8, { type: 'array' });
        let all = [];
        wb.SheetNames.forEach(sheet => {
          const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { defval: '' });
          rows.forEach(r => {
            const item = Object.assign({}, r);
            if (!item.subject && !item.section && !item.category && !item.tag && !item['方向'] && !item['科目'] && !item['分类']) item.subject = sheet;
            all.push(item);
          });
        });
        const norm = all.map((it, i) => normQ(it, i, 'pending')).filter(Boolean);
        if (!norm.length) { setImpPreview({ error: 'Excel 中未解析到有效题目' }); pendingImport = null; return; }
        pendingImport = norm;
        setImpPreview({ count: norm.length, multi: norm.filter(q => q.type === 'multi').length, dirs: Array.from(new Set(norm.map(q => q.subject))) });
      } catch (e) { setImpPreview({ error: 'Excel 解析失败：' + e.message }); pendingImport = null; }
    });
  }
  function saveImport() {
    if (!pendingImport || !pendingImport.length) { toast('请先粘贴或上传有效的题库', 'err'); return; }
    if (JSON.stringify(pendingImport).length > 4 * 1024 * 1024) { toast('题库过大（>4MB），本机存储可能无法保存', 'err'); return; }
    const name = ($('#impName').value || '').trim() || ('自录题库 ' + new Date().toLocaleDateString('zh-CN'));
    const bank = { id: 'b' + Date.now(), name: name, createdAt: todayStr(), questions: pendingImport };
    Store.addImport(bank);
    pendingImport = null;
    $('#modalMask').classList.remove('show');
    toast('已导入「' + name + '」共 ' + bank.questions.length + ' 题', 'ok');
    selfWrongId = null;
    $('#examBody').innerHTML = renderSelfBank(); bindSelfBankActions();
  }

  /* 各考试 tab 的初始化（事件绑定） */
  function afterExamBody() {
    if (examTab === 'daily') {
      const dKey = currentLevel + '::' + todayStr();
      const saved = Store.getPractice('daily', dKey);
      const hasProg = saved && saved.answered && Object.keys(saved.answered).length > 0;
      attachQuiz('daily', dailyQs || [], hasProg ? saved.answered : {}, {
        resumeIdx: hasProg ? (saved.idx || 0) : null,
        onProgress: (idx, ans) => Store.setPractice('daily', dKey, idx, ans),
        onComplete: () => Store.clearPractice('daily', dKey)
      });
      enterQuizFocus();
    } else if (examTab === 'practice') {
      $$('#pracLevels .prac-subj').forEach(b => {
        if (b.disabled) return;
        b.onclick = () => startPractice(b.dataset.level, b.dataset.section);
      });
    } else if (examTab === 'big6k') {
      bindBig6kActions();
    } else if (examTab === 'import') {
      bindSelfBankActions();
    } else if (examTab === 'mock') {
      $('#mockStart').onclick = () => startMock();
    } else if (examTab === 'point') {
      $('#ptAI').onclick = () => {
        const idx = hashStr('point-' + todayStr()) % DAILY_POINTS.length;
        const p = DAILY_POINTS[idx];
        prefillAI('请围绕护理知识点「' + p.title + '」展开讲解：说明其临床意义、常见考点与记忆技巧。内容：' + p.body);
      };
    } else if (examTab === 'wrong' || examTab === 'fav') {
      bindBookActions();
    }
  }
  function bindBookActions() {
    $$('#view-exam [data-rmwrong]').forEach(b => b.onclick = () => {
      Store.rmWrong(b.dataset.rmwrong); renderExam(); afterExamBody(); updateHomeStat(); toast('已移出错题本', 'ok');
    });
    $$('#view-exam [data-rmfav]').forEach(b => b.onclick = () => {
      Store.toggleFav(b.dataset.rmfav); renderExam(); afterExamBody(); updateHomeStat(); toast('已取消收藏', 'ok');
    });
    const ws = $('#wrongSubjSel');
    if (ws) ws.onchange = () => { wrongFilter = ws.value; wrongPage = 1; renderExamBody(); bindBookActions(); };
    const wp = $('#wrongPrev'); if (wp) wp.onclick = () => { wrongPage--; renderExamBody(); bindBookActions(); };
    const wn = $('#wrongNext'); if (wn) wn.onclick = () => { wrongPage++; renderExamBody(); bindBookActions(); };
    const rw = $('#btnRetryWrong');
    if (rw) rw.onclick = () => {
      const allQs = Object.keys(Store.wrong()).map(id => QUESTIONS.find(q => q.id === id)).filter(Boolean);
      const filtered = wrongFilter === 'all' ? allQs : allQs.filter(q => (q.subjectMain || q.subject || '未分类') === wrongFilter);
      startBookPractice('wrong', filtered.slice(0, 50));
    };
    const cw = $('#btnClearWrong');
    if (cw) cw.onclick = () => {
      if (!confirm('确定清空全部错题记录？此操作不可撤销。')) return;
      Store.clearWrong(); renderExam(); afterExamBody(); updateHomeStat(); toast('已清空错题本', 'ok');
    };
    const fs = $('#favSubjSel');
    if (fs) fs.onchange = () => { favFilter = fs.value; favPage = 1; renderExamBody(); bindBookActions(); };
    const fp = $('#favPrev'); if (fp) fp.onclick = () => { favPage--; renderExamBody(); bindBookActions(); };
    const fn = $('#favNext'); if (fn) fn.onclick = () => { favPage++; renderExamBody(); bindBookActions(); };
    const rf = $('#btnRetryFav');
    if (rf) rf.onclick = () => {
      const allQs = Object.keys(Store.fav()).map(id => QUESTIONS.find(q => q.id === id)).filter(Boolean);
      const filtered = favFilter === 'all' ? allQs : allQs.filter(q => (q.subjectMain || q.subject || '未分类') === favFilter);
      startBookPractice('fav', filtered.slice(0, 50));
    };
    bindAIExplain($('#view-exam'), QUESTIONS);
  }
  function startTimer(sec, qs, onTimeout) {
    const tl = $('#timeLeft'); if (!tl) return null;
    const timerEl = $('#timer');
    let left = sec;
    const tick = () => {
      const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
      tl.textContent = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      if (timerEl) timerEl.classList.toggle('warn', left <= 300 && left > 0);
      if (left <= 0) { clearInterval(timerId); if (onTimeout) onTimeout(); else toast('时间到，已自动交卷', 'err'); return; }
      left--;
    };
    tick();
    const timerId = setInterval(tick, 1000);
    return timerId;
  }

  /* ---------- 路由 ---------- */
  const TITLES = {
    home: ['首页', '欢迎使用护资小助手'],
    knowledge: ['护理知识大全', '按学科与疾病系统梳理护理知识点'],
    assessment: ['护理评估 · 宣教', '组合疾病、生成宣教一览表并导出 PDF'],
    exam: ['护理职业考试', '每日练习、刷题、模拟考与知识点推送']
  };
  let currentView = 'home';
  function switchView(v) {
    currentView = v;
    if (v !== 'exam' && mockTimerId) { clearInterval(mockTimerId); mockTimerId = null; }
    exitQuizFocus();
    $$('.btab').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    $$('.view').forEach(s => s.classList.remove('active'));
    $('#view-' + v).classList.add('active');
    $('#pageTitle').textContent = TITLES[v][0];
    $('#pageCrumb').textContent = TITLES[v][1];
    if (v === 'knowledge') renderKnowledge();
    if (v === 'assessment') renderAssessment();
    if (v === 'exam') { renderExam(); afterExamBody(); }
  }

  /* ---------- PWA / 安装 / 分享 ---------- */
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  let installPromptEvent = null;

  function registerSW() {
    if (!navigator.serviceWorker || typeof navigator.serviceWorker.register !== 'function') return;
    const okProto = /^https?:$/.test(location.protocol) || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!okProto) return;
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => { console.log('[PWA] SW registered:', reg.scope); })
      .catch((err) => { console.warn('[PWA] SW registration failed:', err); });
  }

  function shouldShowInstallBanner() {
    try {
      if (isStandalone) return false;
      const hideUntil = localStorage.getItem('na_install_hide');
      if (hideUntil && Date.now() < parseInt(hideUntil, 10)) return false;
      localStorage.removeItem('na_install_hide');
      return true;
    } catch (e) { return true; }
  }

  function hideInstallBanner(days) {
    const banner = $('#installBanner');
    if (banner) banner.classList.remove('show');
    try {
      const d = days ? Date.now() + days * 24 * 60 * 60 * 1000 : Date.now() + 7 * 24 * 60 * 60 * 1000;
      localStorage.setItem('na_install_hide', String(d));
    } catch (e) {}
  }

  function showInstallBanner(mode) {
    if (!shouldShowInstallBanner()) return;
    const banner = $('#installBanner');
    const tip = $('#installTip');
    const btn = $('#installBtn');
    if (!banner) return;
    banner.setAttribute('aria-hidden', 'false');
    banner.classList.add('show');
    if (mode === 'ios' && tip) {
      tip.textContent = '在 Safari 点击底部「分享」→「添加到主屏幕」即可安装';
      btn.textContent = '知道了';
      btn.onclick = () => hideInstallBanner(14);
    } else {
      tip.textContent = '像 App 一样使用，支持离线学习';
      btn.textContent = '添加';
      btn.onclick = async () => {
        if (!installPromptEvent) { hideInstallBanner(1); return; }
        installPromptEvent.prompt();
        const { outcome } = await installPromptEvent.userChoice;
        installPromptEvent = null;
        if (outcome === 'accepted') hideInstallBanner(365);
        else hideInstallBanner(3);
      };
    }
    $('#installClose').onclick = () => hideInstallBanner(7);
  }

  function setupInstallBanner() {
    if (isStandalone) return;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installPromptEvent = e;
      showInstallBanner('chrome');
    });
    // iOS 没有 beforeinstallprompt，延迟 2s 给一次提示
    if (isIOS) {
      setTimeout(() => showInstallBanner('ios'), 2000);
    }
  }

  async function doShare() {
    const payload = {
      title: '护资小助手 · 护理学习 & 临床宣教工具',
      text: '推荐一款护士资格证/护师/主管护师的学习小工具：知识大全、评估宣教、智能刷题与模拟考试。',
      url: location.href
    };
    if (navigator.share) {
      try { await navigator.share(payload); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    // fallback：复制链接
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(location.href);
        toast('链接已复制，快去分享给朋友吧', 'ok');
      } else {
        const ta = document.createElement('textarea');
        ta.value = location.href;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        toast('链接已复制', 'ok');
      }
    } catch (err) {
      toast('复制失败，请手动复制地址栏链接');
    }
  }

  /* ---------- 初始化 ---------- */
  function init() {
    // 图标注入
    $('#brandLogo').innerHTML = icon('heart');
    $('#btHome').innerHTML = icon('stethoscope');
    $('#btKnowledge').innerHTML = icon('book');
    $('#btAssess').innerHTML = icon('clipboardCheck');
    $('#btExam').innerHTML = icon('brain');
    $('#btnSettings').innerHTML = icon('settings');
    $('#aiFab').innerHTML = icon('robot');
    $('#aiHeadIcon').innerHTML = icon('robot');
    const aiClrBtn = $('#aiClear');
    if (aiClrBtn) {
      aiClrBtn.innerHTML = icon('trash');
      aiClrBtn.onclick = () => {
        if (!aiHistory.length && !$('#aiMsgs').children.length) return;
        aiHistory.length = 0;
        $('#aiMsgs').innerHTML = '';
        toast('已清空对话记录', 'ok');
      };
    }
    $('#aiClose').innerHTML = icon('x');
    $('#aiSend').innerHTML = icon('send');
    $('#btnShare').innerHTML = icon('share');
    $('#installIc').innerHTML = icon('smartphone');
    // 待考职称选择器
    $('#lsIc').innerHTML = icon('award');
    const sel = $('#levelSel');
    if (sel) { sel.value = currentLevel; sel.onchange = () => setLevel(sel.value); }

    renderHome();
    updateKeyPill();
    setChromeHeights();
    window.addEventListener('resize', setChromeHeights);

    // 底部主导航
    $$('.btab').forEach(b => b.onclick = () => switchView(b.dataset.view));
    // 设置 / 分享 / PWA
    $('#btnSettings').onclick = openSettings;
    $('#keyPill').onclick = openSettings;
    $('#btnShare').onclick = doShare;
    registerSW();
    setupInstallBanner();
    $('#setMask').onclick = (e) => { if (e.target.id === 'setMask') $('#setMask').classList.remove('show'); };
    $('#modalMask').onclick = (e) => { if (e.target.id === 'modalMask') $('#modalMask').classList.remove('show'); };
    // AI 面板
    $('#aiFab').onclick = () => { const p = $('#aiPanel'); p.classList.contains('show') ? closeAIPanel() : openAIPanel(); };
    $('#aiClose').onclick = closeAIPanel;
    $('#aiSend').onclick = () => {
      const t = $('#aiText').value.trim();
      if (!t) return;
      $('#aiText').value = '';
      sendToAI(t);
    };
    $('#aiText').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#aiSend').click(); }
    });
    // 建议气泡
    const suggests = ['用通俗的话讲讲 COPD 护理', '术后患者怎么预防压疮？', '糖尿病饮食原则有哪些？', '帮我出一道内科选择题'];
    $('#aiSuggest').innerHTML = suggests.map(s => `<span class="chip" data-s="${esc(s)}">${esc(s)}</span>`).join('');
    $$('#aiSuggest .chip').forEach(c => c.onclick = () => {
      const t = c.dataset.s;
      $('#aiText').value = t;
      sendToAI(t);
    });

    // 默认进入首页
    switchView('home');
    scheduleHomeDailyRefresh();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
