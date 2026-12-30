(function () {
  // One-time migration from the old file:// asset origin to the stable
  // appassets.androidplatform.net origin used by the Android hot updater.
  if (window.AndroidBridge && typeof window.AndroidBridge.saveLegacyStorage === 'function' &&
      location.search.indexOf('legacyExport=1') !== -1) {
    const legacy = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.indexOf('aero_quiz_') === 0) {
          legacy[key] = localStorage.getItem(key);
        }
      }
    } catch {}
    window.AndroidBridge.saveLegacyStorage(JSON.stringify(legacy));
    return;
  }
  if (window.AndroidBridge && typeof window.AndroidBridge.consumeLegacyStorage === 'function') {
    try {
      const raw = window.AndroidBridge.consumeLegacyStorage();
      if (raw) {
        const legacy = JSON.parse(raw);
        Object.keys(legacy || {}).forEach((key) => {
          if (key.indexOf('aero_quiz_') === 0 && typeof legacy[key] === 'string') {
            localStorage.setItem(key, legacy[key]);
          }
        });
      }
    } catch {}
  }

  const { Storage, Validator, Grader, DeepSeek } = window.AeroQuiz;
  const { TYPE_LABELS, isObjectiveType, isSubjectiveType } = Validator;

  // App state
  let banks = Storage.loadBanks();
  let activeBankId = Storage.getActiveBankId(banks);
  let settings = Storage.loadSettings();

  let session = null; // { mode, label, queue: [question], index, answers: {id: any}, results: {id: any}, aiBusy: false }
  let bankFilter = 'all';
  let wrongFilter = 'all';
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function getActiveBank() {
    return banks.find((b) => b.id === activeBankId) || banks[0] || null;
  }

  function getBankState() {
    const b = getActiveBank();
    if (!b) return { wrongIds: [], starIds: [], stats: {}, aiHistory: {} };
    return Storage.getBankState(b.id);
  }

  function saveBankState(st) {
    const b = getActiveBank();
    if (!b) return;
    Storage.saveBankState(b.id, st);
  }

  // A question is complete only after it has received a result in this
  // session. This keeps every mode on the same submit -> feedback -> next
  // question flow and prevents skipping unanswered questions.
  function hasAnswered(q) {
    if (!session) return false;
    if (isObjectiveType(q.type)) return Boolean(session.results[q.id]);
    return Boolean(session.aiResults[q.id]);
  }

  function applyTheme() {
    const t = settings.theme || 'auto';
    if (t === 'auto') {
      const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    } else {
      document.documentElement.setAttribute('data-theme', t);
    }
    document.documentElement.setAttribute('data-glass', settings.liquidGlass === false ? 'off' : 'on');
  }

  function switchTab(tab) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    const view = $('view-' + tab);
    const nav = document.querySelector(`.nav-btn[data-tab="${tab}"]`);
    if (view) view.classList.add('active');
    if (nav) nav.classList.add('active');
    if (tab === 'home') renderHome();
    if (tab === 'quiz') renderQuiz();
    if (tab === 'wrong') renderWrong();
    if (tab === 'bank') renderBank();
    if (tab === 'settings') renderSettings();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function getFilteredPool(bank, filterFn) {
    if (!bank) return [];
    let list = bank.questions.slice();
    const ch = $('chapterSelect') ? $('chapterSelect').value : '__ALL__';
    if (ch && ch !== '__ALL__') {
      list = list.filter((q) => q.chapter === ch);
    }
    if (filterFn) list = list.filter(filterFn);
    return list;
  }

  function updateWrongBadge() {
    const badge = $('navWrongBadge');
    if (!badge) return;
    const count = getBankState().wrongIds.length;
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.classList.toggle('show', count > 0);
  }

  function updateHeader() {
    updateWrongBadge();
  }

  function populateChapterSelect() {
    const sel = $('chapterSelect');
    const prev = sel.value;
    const b = getActiveBank();
    const chapters = b ? Array.from(new Set(b.questions.map((q) => q.chapter))) : [];
    sel.innerHTML = '<option value="__ALL__">全部章节</option>' +
      chapters.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    if (prev && (prev === '__ALL__' || chapters.includes(prev))) sel.value = prev;
  }

  function renderHome() {
    updateHeader();
    const hbs = $('homeBankSelect');
    if (hbs) {
      hbs.innerHTML = banks.length
        ? banks.map((x) => `<option value="${esc(x.id)}" ${x.id === activeBankId ? 'selected' : ''}>${esc(x.title)}（${x.questions.length}题）</option>`).join('')
        : '<option value="">暂无题库，请先导入 JSON</option>';
    }
    populateChapterSelect();
    const b = getActiveBank();
    const st = getBankState();

    const poolAll = b ? b.questions : [];
    const objCount = poolAll.filter((q) => isObjectiveType(q.type)).length;
    const subjCount = poolAll.filter((q) => isSubjectiveType(q.type)).length;

    // Stats across active bank
    let done = 0;
    let totalAttempts = 0;
    let correctAttempts = 0;
    for (const q of poolAll) {
      const s = st.stats[q.id];
      if (s && s.attempts > 0) {
        done++;
        totalAttempts += s.attempts;
        correctAttempts += s.correct || 0;
      }
    }

    $('statTotal').textContent = poolAll.length;
    $('statDone').textContent = done;
    $('statAcc').textContent = totalAttempts > 0 ? Math.round((correctAttempts / totalAttempts) * 100) + '%' : '--';
    $('statWrong').textContent = st.wrongIds.length;

    $('descObjective').textContent = `${objCount} 题 · 单/多/判/填随机`;
    $('descSubjective').textContent = `${subjCount} 题 · DeepSeek 纠错`;
    $('descWrong').textContent = `${st.wrongIds.length} 道待巩固`;
    $('descAll').textContent = `${poolAll.length} 题 · 全题型混刷`;

    $('countSelect').value = String(settings.objectiveCount || 0);
  }

  function startSession(mode) {
    const b = getActiveBank();
    if (!b) {
      toast('请先在“题库”中导入题库');
      return;
    }
    const st = getBankState();
    let pool = [];
    let label = '';

    if (mode === 'objective') {
      pool = getFilteredPool(b, (q) => isObjectiveType(q.type));
      label = '选填判随机刷题';
    } else if (mode === 'subjective') {
      pool = getFilteredPool(b, (q) => isSubjectiveType(q.type));
      label = '计算简答 AI 纠错';
    } else if (mode === 'wrong') {
      pool = b.questions.filter((q) => st.wrongIds.includes(q.id));
      label = '错题库重练';
    } else if (mode === 'wrong-objective') {
      pool = b.questions.filter((q) => st.wrongIds.includes(q.id) && isObjectiveType(q.type));
      label = '选填判错题重练';
    } else if (mode === 'wrong-subjective') {
      pool = b.questions.filter((q) => st.wrongIds.includes(q.id) && isSubjectiveType(q.type));
      label = '简答计算错题重练';
    } else {
      pool = getFilteredPool(b);
      label = '全部随机混刷';
    }

    if (!pool.length) {
      toast(mode.startsWith('wrong') ? '当前筛选下没有错题，真棒！' : '当前筛选条件下没有题目');
      return;
    }

    let queue = Grader.shuffle(pool);
    const limit = Number($('countSelect').value || 0);
    if (limit > 0 && !mode.startsWith('wrong')) {
      queue = queue.slice(0, limit);
    }

    session = {
      mode,
      label,
      queue,
      index: 0,
      userChoices: {},
      userBlanks: {},
      userTexts: {},
      displayOptions: {},
      results: {},
      aiResults: {},
      showRefs: {},
      aiBusy: false
    };
    switchTab('quiz');
  }

  function openSingleQuestion(q) {
    session = {
      mode: 'single-browse',
      label: '单题浏览练习',
      queue: [q],
      index: 0,
      userChoices: {},
      userBlanks: {},
      userTexts: {},
      displayOptions: {},
      results: {},
      aiResults: {},
      showRefs: {},
      aiBusy: false
    };
    switchTab('quiz');
  }

  function recordResult(q, isCorrect) {
    const st = getBankState();
    if (!st.stats[q.id]) st.stats[q.id] = { attempts: 0, correct: 0 };
    st.stats[q.id].attempts += 1;
    if (isCorrect) {
      st.stats[q.id].correct += 1;
      // Remove from wrongIds if answered correctly during wrong-book retry
      st.wrongIds = st.wrongIds.filter((id) => id !== q.id);
    } else {
      if (!st.wrongIds.includes(q.id)) st.wrongIds.push(q.id);
    }
    saveBankState(st);
  }

  function recordAiHistory(q, userText, aiRes) {
    const st = getBankState();
    st.aiHistory[q.id] = {
      userText,
      result: aiRes,
      at: new Date().toISOString()
    };
    if (!st.stats[q.id]) st.stats[q.id] = { attempts: 0, correct: 0 };
    st.stats[q.id].attempts += 1;
    if (aiRes.score >= 70) {
      st.stats[q.id].correct += 1;
      st.wrongIds = st.wrongIds.filter((id) => id !== q.id);
    } else {
      if (!st.wrongIds.includes(q.id)) st.wrongIds.push(q.id);
    }
    saveBankState(st);
  }

  function renderQuiz() {
    updateHeader();
    if (!session || !session.queue.length) {
      $('quizEmpty').style.display = 'block';
      $('quizActive').style.display = 'none';
      $('quizSummary').style.display = 'none';
      return;
    }

    if (session.index >= session.queue.length) {
      $('quizEmpty').style.display = 'none';
      $('quizActive').style.display = 'none';
      $('quizSummary').style.display = 'block';
      const total = session.queue.length;
      const objDone = session.queue.filter((q) => session.results[q.id]);
      const okCount = objDone.filter((q) => session.results[q.id].correct).length;
      const aiCount = session.queue.filter((q) => session.aiResults[q.id]).length;
      let extraMsg = '';
      if (session.mode && session.mode.startsWith('wrong') && !session.wrongCleared) {
        const stClear = getBankState();
        if (session.mode === 'wrong') {
          stClear.wrongIds = [];
        } else {
          const doneIds = new Set(session.queue.map((q) => q.id));
          stClear.wrongIds = stClear.wrongIds.filter((id) => !doneIds.has(id));
        }
        saveBankState(stClear);
        session.wrongCleared = true;
        updateWrongBadge();
        extraMsg = ' · 错题库已清零';
        toast('错题重刷完成，错题库已清零');
      }
      $('summaryText').textContent = `共 ${total} 题 · 客观已判 ${objDone.length} 题（对 ${okCount} 题）· AI 批改 ${aiCount} 题${extraMsg}`;
      return;
    }

    $('quizEmpty').style.display = 'none';
    $('quizSummary').style.display = 'none';
    $('quizActive').style.display = 'block';

    const q = session.queue[session.index];
    const st = getBankState();
    const isStar = st.starIds.includes(q.id);

    $('quizModeLabel').textContent = session.label;
    $('quizCounter').textContent = `${session.index + 1} / ${session.queue.length}`;
    $('quizProgressFill').style.width = `${((session.index + 1) / session.queue.length) * 100}%`;

    $('qChapter').textContent = `${q.chapter}${q.number ? ' · 第' + q.number + '题' : ''}`;
    $('qType').textContent = TYPE_LABELS[q.type] || q.type;
    $('qDupBadge').style.display = q.duplicateOf ? 'inline-flex' : 'none';
    $('qRefBadge').style.display = q.referenceOnly ? 'inline-flex' : 'none';
    const isWrong = st.wrongIds.includes(q.id);
    const wBtn = $('btnToggleWrongQ');
    if (wBtn) {
      wBtn.textContent = isWrong ? '✓ 移出错题' : '+ 错题';
      wBtn.className = isWrong ? 'btn danger sm' : 'btn ghost sm';
    }
    $('btnStar').textContent = isStar ? '★ 已收藏' : '☆ 收藏';

    $('qPrompt').textContent = q.prompt;

    // Images
    const imgWrap = $('qImages');
    if (Array.isArray(q.images) && q.images.length) {
      imgWrap.innerHTML = q.images
        .map((src) => `<img class="q-img" src="${esc(src)}" alt="题目附图（点击放大）" />`)
        .join('');
      imgWrap.querySelectorAll('img').forEach((img) => {
        img.addEventListener('click', () => {
          $('lightboxImg').src = img.src;
          $('lightbox').classList.add('open');
        });
      });
    } else {
      imgWrap.innerHTML = '';
    }

    // Note box
    const noteBox = $('qNoteBox');
    if (q.note) {
      noteBox.textContent = q.note;
      noteBox.style.display = 'block';
    } else {
      noteBox.style.display = 'none';
    }

    // Render interactive section
    renderQuestionInteractive(q);
    renderQuestionFeedback(q);

    $('btnPrevQ').disabled = session.index <= 0;
    $('btnNextQ').disabled = !hasAnswered(q);
    $('btnNextQ').textContent = session.index === session.queue.length - 1 ? '完成本轮 →' : '下一题 →';
  }

  function renderQuestionInteractive(q) {
    const host = $('qInteractive');
    const res = session.results[q.id];

    if (q.type === 'single' || q.type === 'multi') {
      if (!session.displayOptions[q.id]) {
        session.displayOptions[q.id] = Grader.prepareDisplayOptions(q);
      }
      const opts = session.displayOptions[q.id];
      const chosen = new Set(session.userChoices[q.id] || []);
      const exp = new Set(q.answer.map((k) => String(k).toUpperCase()));

      let html = '<div class="options-list">';
      opts.forEach((opt, i) => {
        const displayKey = String.fromCharCode(65 + i);
        let cls = 'option-item';
        if (res) {
          if (exp.has(opt.key.toUpperCase())) cls += ' correct';
          else if (chosen.has(opt.key.toUpperCase())) cls += ' wrong';
        } else if (chosen.has(opt.key.toUpperCase())) {
          cls += ' selected';
        }
        html += `<button class="${cls}" data-origkey="${esc(opt.key)}" ${res ? 'disabled' : ''}>
          <span class="option-key">${displayKey}</span>
          <span>${esc(opt.text)}</span>
        </button>`;
      });
      html += '</div>';

      if (q.type === 'multi' && !res) {
        html += `<button class="btn primary block" id="btnSubmitMulti">提交多选答案</button>`;
      }
      host.innerHTML = html;

      host.querySelectorAll('.option-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (session.results[q.id]) return;
          const okKey = btn.getAttribute('data-origkey').toUpperCase();
          if (q.type === 'single') {
            session.userChoices[q.id] = [okKey];
            const g = Grader.gradeChoice(q, [okKey]);
            session.results[q.id] = g;
            recordResult(q, g.correct);
            renderQuiz();
          } else {
            const cur = new Set(session.userChoices[q.id] || []);
            if (cur.has(okKey)) cur.delete(okKey);
            else cur.add(okKey);
            session.userChoices[q.id] = Array.from(cur);
            renderQuestionInteractive(q);
          }
        });
      });

      const subMulti = $('btnSubmitMulti');
      if (subMulti) {
        subMulti.addEventListener('click', () => {
          const picked = session.userChoices[q.id] || [];
          if (!picked.length) {
            toast('请至少选择一个选项');
            return;
          }
          const g = Grader.gradeChoice(q, picked);
          session.results[q.id] = g;
          recordResult(q, g.correct);
          renderQuiz();
        });
      }
      return;
    }

    if (q.type === 'judge') {
      const chosen = session.userChoices[q.id];
      const items = [
        { val: true, key: '✓', text: '正确' },
        { val: false, key: '✗', text: '错误' }
      ];
      let html = '<div class="options-list">';
      items.forEach((it) => {
        let cls = 'option-item';
        if (res) {
          if (q.answer === it.val) cls += ' correct';
          else if (chosen === it.val) cls += ' wrong';
        }
        html += `<button class="${cls}" data-val="${it.val}" ${res ? 'disabled' : ''}>
          <span class="option-key">${it.key}</span><span>${it.text}</span>
        </button>`;
      });
      html += '</div>';
      host.innerHTML = html;
      host.querySelectorAll('.option-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.getAttribute('data-val') === 'true';
          session.userChoices[q.id] = val;
          const g = Grader.gradeJudge(q, val);
          session.results[q.id] = g;
          recordResult(q, g.correct);
          renderQuiz();
        });
      });
      return;
    }

    if (q.type === 'blank') {
      const vals = session.userBlanks[q.id] || q.answer.map(() => '');
      let html = '<div class="blank-inputs">';
      q.answer.forEach((_, i) => {
        html += `<div class="blank-row">
          <span class="blank-idx">第 ${i + 1} 空</span>
          <input type="text" class="blank-inp" data-idx="${i}" value="${esc(vals[i] || '')}" placeholder="输入答案" ${res ? 'disabled' : ''} />
        </div>`;
      });
      html += '</div>';
      if (!res) {
        html += `<div class="btn-group">
          <button class="btn primary" id="btnSubmitBlank">核对填空</button>
          <button class="btn ghost" id="btnPeekBlank">直接看答案</button>
        </div>`;
      } else if (q.aiSuggest || !res.correct) {
        html += `<div class="btn-group" style="margin-top:8px">
          <button class="btn primary sm" id="btnAiBlank" ${session.aiBusy ? 'disabled' : ''}>
            ${session.aiBusy ? '<span class="spinner"></span> AI 语义评判中…' : '🤖 让 DeepSeek AI 语义纠错'}
          </button>
        </div>`;
      }
      host.innerHTML = html;

      host.querySelectorAll('.blank-inp').forEach((inp) => {
        inp.addEventListener('input', () => {
          const i = Number(inp.getAttribute('data-idx'));
          const cur = session.userBlanks[q.id] || q.answer.map(() => '');
          cur[i] = inp.value;
          session.userBlanks[q.id] = cur;
        });
      });

      const subBlank = $('btnSubmitBlank');
      if (subBlank) {
        subBlank.addEventListener('click', () => {
          const cur = session.userBlanks[q.id] || q.answer.map(() => '');
          const g = Grader.gradeBlank(q, cur);
          session.results[q.id] = g;
          recordResult(q, g.correct);
          renderQuiz();
        });
      }
      const peek = $('btnPeekBlank');
      if (peek) {
        peek.addEventListener('click', () => {
          session.results[q.id] = { correct: false, peeked: true, expected: q.answer };
          renderQuiz();
        });
      }
      const aiBlank = $('btnAiBlank');
      if (aiBlank) {
        aiBlank.addEventListener('click', () => {
          const cur = session.userBlanks[q.id] || [];
          runAiGrade(q, cur.join(' / '));
        });
      }
      return;
    }

    // Subjective: calc / short
    const st = getBankState();
    const prevText = session.userTexts[q.id] != null
      ? session.userTexts[q.id]
      : (st.aiHistory[q.id] ? st.aiHistory[q.id].userText : '');
    const aiDone = Boolean(session.aiResults[q.id]);
    const hintPlaceholder = q.type === 'calc'
      ? '写下你的解题公式、代入步骤与最终结果（含单位），提交后由 DeepSeek 逐项纠错…'
      : '输入你的作答要点（看图/设计题请描述核心元件、连接顺序与工作原理），提交后由 DeepSeek 批改…';

    host.innerHTML = `
      <div class="field">
        <textarea id="subjInput" placeholder="${hintPlaceholder}" ${aiDone ? 'disabled' : ''}>${esc(prevText)}</textarea>
      </div>
      <div class="btn-group">
        <button class="btn primary" id="btnAiGrade" ${session.aiBusy || aiDone ? 'disabled' : ''}>
          ${session.aiBusy ? '<span class="spinner"></span> AI 批改中…' : (aiDone ? '✅ 已完成本题' : '🤖 提交 DeepSeek 纠错')}
        </button>
        <button class="btn ghost" id="btnToggleRef">查看参考答案</button>
      </div>
    `;

    $('subjInput').addEventListener('input', (e) => {
      session.userTexts[q.id] = e.target.value;
    });
    $('btnAiGrade').addEventListener('click', () => {
      const txt = $('subjInput').value;
      session.userTexts[q.id] = txt;
      runAiGrade(q, txt);
    });
    $('btnToggleRef').addEventListener('click', () => {
      session.showRefs[q.id] = !session.showRefs[q.id];
      renderQuestionFeedback(q);
    });
  }

  async function runAiGrade(q, userText) {
    if (!settings.apiKey || !settings.apiKey.trim()) {
      toast('请先在“设置”中填写 DeepSeek API Key');
      switchTab('settings');
      return;
    }
    if (!String(userText || '').trim()) {
      toast('请先输入作答内容');
      return;
    }
    session.aiBusy = true;
    renderQuestionInteractive(q);
    try {
      const res = await DeepSeek.gradeSubjective(settings, q, userText);
      session.aiResults[q.id] = res;
      recordAiHistory(q, userText, res);
      toast(`AI 批改完成：${res.score} 分`);
    } catch (err) {
      toast(err.message || 'AI 批改失败', 3600);
      $('qFeedback').innerHTML = `<div class="notice danger" style="margin-top:12px">${esc(err.message || String(err))}</div>`;
      session.aiBusy = false;
      renderQuestionInteractive(q);
      return;
    }
    session.aiBusy = false;
    renderQuiz();
  }

  function renderQuestionFeedback(q) {
    const fb = $('qFeedback');
    const res = session.results[q.id];
    // Keep previous AI history as a prefilled answer only; it must not count
    // as feedback for the current session.
    const aiRes = session.aiResults[q.id] || null;

    let html = '';

    if (isObjectiveType(q.type) && res) {
      const ok = Boolean(res.correct);
      const ansText = q.type === 'judge'
        ? (q.answer ? '正确' : '错误')
        : q.answer.join(' / ');
      html += `<div class="answer-panel ${res.peeked ? '' : (ok ? 'ok' : 'bad')}">
        <div><b>${res.peeked ? '参考答案' : '正确答案'}：</b>${esc(ansText)}</div>
        ${q.explanation ? `<div class="answer-explain"><b>解析 / 记忆：</b>${esc(q.explanation)}</div>` : ''}
      </div>`;
    }

    if (isSubjectiveType(q.type) && session.showRefs[q.id]) {
      html += `<div class="answer-panel">
        <h4>📖 参考答案${q.rubric ? '与采分点' : ''}</h4>
        <div>${esc(q.answer)}</div>
        ${Array.isArray(q.rubric) && q.rubric.length
          ? `<div style="margin-top:8px"><b>采分要点：</b>\n${q.rubric.map((r, i) => `${i + 1}. ${esc(r)}`).join('\n')}</div>`
          : ''}
        ${q.explanation ? `<div style="margin-top:8px"><b>记忆口诀：</b>${esc(q.explanation)}</div>` : ''}
      </div>`;
    }

    if (aiRes) {
      const scCls = aiRes.score >= 80 ? 'high' : (aiRes.score >= 50 ? 'mid' : 'low');
      html += `<div class="ai-card">
        <div class="ai-header">
          <div>
            <span class="chip">DeepSeek AI 批改</span>
            <div style="font-size:13px;font-weight:700;margin-top:4px">${esc(aiRes.verdict)}</div>
          </div>
          <div class="ai-score ${scCls}">${aiRes.score}<span style="font-size:12px;font-weight:600"> 分</span></div>
        </div>
        ${aiRes.summary ? `<div class="ai-section"><strong>总评</strong>${esc(aiRes.summary)}</div>` : ''}
        ${aiRes.hits && aiRes.hits.length ? `<div class="ai-section"><strong>✅ 答对要点</strong><ul class="ai-list">${aiRes.hits.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${aiRes.missing && aiRes.missing.length ? `<div class="ai-section"><strong>⚠️ 遗漏 / 纠错</strong><ul class="ai-list">${aiRes.missing.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${aiRes.improved_answer ? `<div class="ai-section"><strong>📝 高分示范答案</strong><div style="white-space:pre-wrap">${esc(aiRes.improved_answer)}</div></div>` : ''}
        ${aiRes.memory_tip ? `<div class="ai-section"><strong>💡 记忆口诀</strong>${esc(aiRes.memory_tip)}</div>` : ''}
      </div>`;
    }

    fb.innerHTML = html;
  }

  // Wrong Question Bank view
  function renderWrong() {
    updateHeader();
    const b = getActiveBank();
    const listEl = $('wrongList');
    if (!b) {
      $('wrongTotalBadge').textContent = '0 题';
      $('wrongStatAll').textContent = '0';
      $('wrongStatObj').textContent = '0';
      $('wrongStatSubj').textContent = '0';
      listEl.innerHTML = '<div class="empty-state">暂无题库</div>';
      return;
    }

    const st = getBankState();
    const wrongQuestions = b.questions.filter((q) => st.wrongIds.includes(q.id));
    const objCount = wrongQuestions.filter((q) => isObjectiveType(q.type)).length;
    const subjCount = wrongQuestions.filter((q) => isSubjectiveType(q.type)).length;

    $('wrongTotalBadge').textContent = `${wrongQuestions.length} 题`;
    $('wrongStatAll').textContent = String(wrongQuestions.length);
    $('wrongStatObj').textContent = String(objCount);
    $('wrongStatSubj').textContent = String(subjCount);

    const kw = ($('wrongSearchInput').value || '').trim().toLowerCase();
    const filtered = wrongQuestions.filter((q) => {
      if (wrongFilter === 'objective' && !isObjectiveType(q.type)) return false;
      if (wrongFilter === 'subjective' && !isSubjectiveType(q.type)) return false;
      if (wrongFilter === 'star' && !st.starIds.includes(q.id)) return false;
      if (kw) {
        const ansStr = q.type === 'judge'
          ? (q.answer ? '正确' : '错误')
          : (Array.isArray(q.answer) ? q.answer.join(' ') : String(q.answer || ''));
        const hay = [q.chapter, q.prompt, ansStr, q.explanation || ''].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state"><div class="big">🎉</div><div>${wrongQuestions.length ? '当前筛选下没有错题' : '当前科目错题库是空的，继续保持！'}</div></div>`;
      return;
    }

    listEl.innerHTML = filtered.map((q) => {
      const s = st.stats[q.id] || { attempts: 0, correct: 0 };
      const wrongCount = Math.max(0, (s.attempts || 0) - (s.correct || 0));
      const ansText = q.type === 'judge'
        ? (q.answer ? '正确' : '错误')
        : (Array.isArray(q.answer) ? q.answer.join(' / ') : String(q.answer || ''));
      return `<div class="wrong-card" data-qid="${esc(q.id)}">
        <div class="wrong-card-head">
          <span class="chip">${esc(q.chapter)}${q.number ? '·' + q.number : ''}</span>
          <span class="chip muted">${TYPE_LABELS[q.type]}</span>
          ${wrongCount > 0 ? `<span class="chip danger">错 ${wrongCount} 次</span>` : '<span class="chip warn">手动加入</span>'}
          ${st.starIds.includes(q.id) ? '<span class="chip warn">★</span>' : ''}
        </div>
        <div class="wrong-card-prompt">${esc(q.prompt)}</div>
        <div class="wrong-card-ans"><b>参考答案：</b>${esc(ansText)}</div>
        <div class="btn-group">
          <button class="btn primary sm" data-act="retry" data-qid="${esc(q.id)}">重做此题</button>
          <button class="btn sm" data-act="remove" data-qid="${esc(q.id)}">✓ 已掌握移出</button>
        </div>
      </div>`;
    }).join('');

    listEl.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = btn.getAttribute('data-act');
        const qid = btn.getAttribute('data-qid');
        const q = b.questions.find((x) => x.id === qid);
        if (!q) return;
        if (act === 'retry') {
          openSingleQuestion(q);
        } else if (act === 'remove') {
          const cur = getBankState();
          cur.wrongIds = cur.wrongIds.filter((id) => id !== qid);
          saveBankState(cur);
          toast('已移出错题库');
          renderWrong();
        }
      });
    });
  }

  // Bank view
  function renderBank() {
    updateHeader();
    const sel = $('bankSelect');
    sel.innerHTML = banks
      .map((b) => `<option value="${esc(b.id)}" ${b.id === activeBankId ? 'selected' : ''}>${esc(b.title)}（${b.questions.length}题）</option>`)
      .join('');

    const b = getActiveBank();
    $('bankCountBadge').textContent = b ? `${b.questions.length} 题` : '0 题';

    const listEl = $('bankList');
    if (!b) {
      listEl.innerHTML = '<div class="empty-state">暂无题库，请点击上方导入 JSON</div>';
      return;
    }

    const st = getBankState();
    const kw = ($('searchInput').value || '').trim().toLowerCase();

    const filtered = b.questions.filter((q) => {
      if (bankFilter === 'objective' && !isObjectiveType(q.type)) return false;
      if (bankFilter === 'subjective' && !isSubjectiveType(q.type)) return false;
      if (bankFilter === 'wrong' && !st.wrongIds.includes(q.id)) return false;
      if (bankFilter === 'star' && !st.starIds.includes(q.id)) return false;
      if (kw) {
        const hay = [
          q.chapter,
          q.prompt,
          q.explanation || '',
          (q.tags || []).join(' '),
          (q.options || []).map((o) => o.text).join(' ')
        ].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = '<div class="empty-state">没有匹配的题目</div>';
      return;
    }

    listEl.innerHTML = filtered.map((q) => {
      const isWrong = st.wrongIds.includes(q.id);
      const isStar = st.starIds.includes(q.id);
      return `<div class="q-list-item" data-qid="${esc(q.id)}">
        <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center">
          <span class="chip">${esc(q.chapter)}${q.number ? '·' + q.number : ''}</span>
          <span class="chip muted">${TYPE_LABELS[q.type]}</span>
          ${q.duplicateOf ? '<span class="chip warn">重复</span>' : ''}
          ${q.referenceOnly ? '<span class="chip warn">缺印答案</span>' : ''}
          ${isWrong ? '<span class="chip danger">错题</span>' : ''}
          ${isStar ? '<span class="chip warn">★</span>' : ''}
        </div>
        <div class="q-list-prompt">${esc(q.prompt)}</div>
      </div>`;
    }).join('');

    listEl.querySelectorAll('.q-list-item').forEach((el) => {
      el.addEventListener('click', () => {
        const qid = el.getAttribute('data-qid');
        const q = b.questions.find((x) => x.id === qid);
        if (q) openSingleQuestion(q);
      });
    });
  }

  function importBankObject(rawObj) {
    const valid = Validator.validateBank(rawObj);
    const idx = banks.findIndex((b) => b.id === valid.id);
    if (idx !== -1) banks[idx] = valid;
    else banks.push(valid);
    activeBankId = valid.id;
    Storage.saveBanks(banks);
    Storage.setActiveBankId(activeBankId);
    renderBank();
    renderHome();
    toast(`成功导入「${valid.title}」（共 ${valid.questions.length} 题）`);
  }

  // Settings view
  function renderSettings() {
    updateHeader();
    $('cfgBaseUrl').value = settings.apiBaseUrl || 'https://api.deepseek.com';
    $('cfgApiKey').value = settings.apiKey || '';
    const model = settings.model || 'deepseek-chat';
    if (model === 'deepseek-chat' || model === 'deepseek-reasoner') {
      $('cfgModelPreset').value = model;
      $('customModelField').style.display = 'none';
    } else {
      $('cfgModelPreset').value = '__CUSTOM__';
      $('cfgModelCustom').value = model;
      $('customModelField').style.display = 'block';
    }
    $('cfgTheme').value = settings.theme || 'auto';
    $('cfgSystemPrompt').value = settings.systemPrompt || '';
    if ($('toggleLiquidGlass')) $('toggleLiquidGlass').checked = settings.liquidGlass !== false;
  }

  function readSettingsFromForm() {
    const preset = $('cfgModelPreset').value;
    const model = preset === '__CUSTOM__'
      ? ($('cfgModelCustom').value.trim() || 'deepseek-chat')
      : preset;
    settings.apiBaseUrl = $('cfgBaseUrl').value.trim() || 'https://api.deepseek.com';
    settings.apiKey = $('cfgApiKey').value.trim();
    settings.model = model;
    settings.systemPrompt = $('cfgSystemPrompt').value.trim();
    settings.theme = $('cfgTheme').value;
    Storage.saveSettings(settings);
    applyTheme();
    updateHeader();
  }

  // Wire events
  function bindEvents() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    $('btnStartObjective').addEventListener('click', () => startSession('objective'));
    $('btnStartSubjective').addEventListener('click', () => startSession('subjective'));
    $('btnStartWrong').addEventListener('click', () => startSession('wrong'));
    $('btnStartAll').addEventListener('click', () => startSession('all'));
    $('btnGoHomeFromQuiz').addEventListener('click', () => switchTab('home'));
    if ($('btnQuizBackHome')) {
      $('btnQuizBackHome').addEventListener('click', () => switchTab('home'));
    }
    if ($('btnOpenWrongManager')) {
      $('btnOpenWrongManager').addEventListener('click', () => switchTab('wrong'));
    }

    $('homeBankSelect').addEventListener('change', (e) => {
      if (!e.target.value) return;
      activeBankId = e.target.value;
      Storage.setActiveBankId(activeBankId);
      session = null;
      renderHome();
      toast('已切换科目题库');
    });

    $('countSelect').addEventListener('change', (e) => {
      settings.objectiveCount = Number(e.target.value || 0);
      Storage.saveSettings(settings);
    });

    $('btnPrevQ').addEventListener('click', () => {
      if (session && session.index > 0) {
        session.index--;
        renderQuiz();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
    $('btnNextQ').addEventListener('click', () => {
      if (session) {
        const q = session.queue[session.index];
        if (!hasAnswered(q)) {
          toast('请先完成本题，查看对错后再进入下一题');
          return;
        }
        session.index++;
        renderQuiz();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
    $('btnToggleWrongQ').addEventListener('click', () => {
      if (!session) return;
      const q = session.queue[session.index];
      const st = getBankState();
      if (st.wrongIds.includes(q.id)) {
        st.wrongIds = st.wrongIds.filter((id) => id !== q.id);
        toast('已移出错题库');
      } else {
        st.wrongIds.push(q.id);
        toast('已加入错题库');
      }
      saveBankState(st);
      renderQuiz();
    });
    $('btnStar').addEventListener('click', () => {
      if (!session) return;
      const q = session.queue[session.index];
      const st = getBankState();
      if (st.starIds.includes(q.id)) {
        st.starIds = st.starIds.filter((id) => id !== q.id);
        toast('已取消收藏');
      } else {
        st.starIds.push(q.id);
        toast('已加入收藏');
      }
      saveBankState(st);
      renderQuiz();
    });

    $('btnSummaryHome').addEventListener('click', () => switchTab('home'));
    $('btnSummaryRetry').addEventListener('click', () => {
      if (session) startSession(session.mode === 'single-browse' ? 'objective' : session.mode);
    });

    // Wrong bank events
    $('btnWrongPracticeAll').addEventListener('click', () => startSession('wrong'));
    $('btnWrongPracticeObj').addEventListener('click', () => startSession('wrong-objective'));
    $('btnWrongPracticeSubj').addEventListener('click', () => startSession('wrong-subjective'));
    $('btnWrongClearAll').addEventListener('click', () => {
      const b = getActiveBank();
      if (!b) return;
      const st = getBankState();
      if (!st.wrongIds.length) {
        toast('错题库已经是空的');
        return;
      }
      if (!confirm(`确定清空「${b.title}」的 ${st.wrongIds.length} 道错题吗？`)) return;
      st.wrongIds = [];
      saveBankState(st);
      renderWrong();
      toast('已清空错题库');
    });
    $('wrongSearchInput').addEventListener('input', () => renderWrong());
    document.querySelectorAll('#wrongFilterPills .pill').forEach((p) => {
      p.addEventListener('click', () => {
        document.querySelectorAll('#wrongFilterPills .pill').forEach((x) => x.classList.remove('active'));
        p.classList.add('active');
        wrongFilter = p.getAttribute('data-wfilter');
        renderWrong();
      });
    });

    // Bank events
    $('bankSelect').addEventListener('change', (e) => {
      activeBankId = e.target.value;
      Storage.setActiveBankId(activeBankId);
      session = null;
      renderBank();
      renderHome();
    });
    $('btnImportFile').addEventListener('click', () => $('fileInputJson').click());
    $('fileInputJson').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          importBankObject(JSON.parse(reader.result));
        } catch (err) {
          toast('导入失败：' + err.message, 3500);
        }
      };
      reader.readAsText(file, 'utf-8');
      e.target.value = '';
    });
    $('btnImportPaste').addEventListener('click', () => {
      const txt = $('pasteJsonInput').value.trim();
      if (!txt) {
        toast('请先粘贴 JSON 内容');
        return;
      }
      try {
        importBankObject(JSON.parse(txt));
        $('pasteJsonInput').value = '';
      } catch (err) {
        toast('导入失败：' + err.message, 3500);
      }
    });
    $('btnExportBank').addEventListener('click', () => {
      const b = getActiveBank();
      if (!b) return;
      const jsonStr = JSON.stringify(b, null, 2);
      const filename = `${b.id || 'question-bank'}.json`;
      if (window.AndroidBridge && typeof window.AndroidBridge.shareText === 'function') {
        window.AndroidBridge.shareText(filename, jsonStr);
        toast('已唤起系统分享/导出');
        return;
      }
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast('已导出 JSON 文件');
    });
    $('btnDeleteBank').addEventListener('click', () => {
      const b = getActiveBank();
      if (!b) return;
      if (banks.length <= 1) {
        toast('至少保留一个题库');
        return;
      }
      if (!confirm(`确定删除题库「${b.title}」吗？`)) return;
      banks = banks.filter((x) => x.id !== b.id);
      activeBankId = banks[0].id;
      Storage.saveBanks(banks);
      Storage.setActiveBankId(activeBankId);
      renderBank();
      renderHome();
      toast('已删除题库');
    });
    $('btnRestoreDefault').addEventListener('click', () => {
      if (!window.DEFAULT_QUESTION_BANK) {
        toast('未找到内置默认题库');
        return;
      }
      importBankObject(window.DEFAULT_QUESTION_BANK);
    });
    $('searchInput').addEventListener('input', () => renderBank());
    document.querySelectorAll('#filterPills .pill').forEach((p) => {
      p.addEventListener('click', () => {
        document.querySelectorAll('#filterPills .pill').forEach((x) => x.classList.remove('active'));
        p.classList.add('active');
        bankFilter = p.getAttribute('data-filter');
        renderBank();
      });
    });

    // Settings events
    $('cfgModelPreset').addEventListener('change', (e) => {
      $('customModelField').style.display = e.target.value === '__CUSTOM__' ? 'block' : 'none';
    });
    $('btnPasteKey').addEventListener('click', async () => {
      let text = '';
      if (window.AndroidBridge && typeof window.AndroidBridge.getClipboardText === 'function') {
        try {
          text = window.AndroidBridge.getClipboardText() || '';
        } catch {}
      } else if (navigator.clipboard && navigator.clipboard.readText) {
        try {
          text = await navigator.clipboard.readText();
        } catch {}
      }
      text = String(text || '').trim();
      if (!text) {
        toast('剪贴板为空或无读取权限，请长按输入框粘贴');
        return;
      }
      $('cfgApiKey').value = text;
      toast('已粘贴 API Key，记得点「保存配置」');
    });
    $('btnToggleKey').addEventListener('click', () => {
      const inp = $('cfgApiKey');
      const masked = inp.classList.contains('secret-masked');
      inp.classList.toggle('secret-masked', !masked);
      $('btnToggleKey').textContent = masked ? '🙈 隐藏' : '👁 显示';
    });
    $('btnClearKey').addEventListener('click', () => {
      $('cfgApiKey').value = '';
      toast('已清空输入框');
    });
    $('btnResetPrompt').addEventListener('click', () => {
      $('cfgSystemPrompt').value = DeepSeek.DEFAULT_SYSTEM_PROMPT;
      toast('已填入默认提示词，记得点「保存配置」');
    });
    $('btnSaveAi').addEventListener('click', () => {
      readSettingsFromForm();
      toast('已保存 DeepSeek 配置');
    });
    $('btnTestAi').addEventListener('click', async () => {
      readSettingsFromForm();
      const box = $('aiTestResult');
      box.innerHTML = '<div class="notice info">正在测试连接…</div>';
      try {
        const reply = await DeepSeek.testConnection(settings);
        box.innerHTML = `<div class="notice success">✅ 连接成功！模型回复：${esc(reply)}</div>`;
      } catch (err) {
        box.innerHTML = `<div class="notice danger">❌ ${esc(err.message || String(err))}</div>`;
      }
    });
    $('cfgTheme').addEventListener('change', () => {
      readSettingsFromForm();
    });
    if ($('toggleLiquidGlass')) {
      $('toggleLiquidGlass').addEventListener('change', (e) => {
        settings.liquidGlass = e.target.checked;
        Storage.saveSettings(settings);
        applyTheme();
        toast(e.target.checked ? '已开启液态玻璃效果' : '已切换为简约纯色模式');
      });
    }
    $('btnResetProgress').addEventListener('click', () => {
      const b = getActiveBank();
      if (!b) return;
      if (!confirm(`确定清空「${b.title}」的答题统计、错题本和 AI 批改历史吗？`)) return;
      Storage.resetBankState(b.id);
      renderHome();
      toast('已清空进度');
    });

    // Lightbox
    $('lightbox').addEventListener('click', () => {
      $('lightbox').classList.remove('open');
    });

    // System theme change
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (settings.theme === 'auto') applyTheme();
      });
    }
  }

  // Service worker registration (only on http/https)
  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol) && !window.AndroidBridge) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  applyTheme();
  if (window.AeroQuiz.LiquidGlass) window.AeroQuiz.LiquidGlass.init();
  bindEvents();
  renderHome();
})();
