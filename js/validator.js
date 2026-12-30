(function () {
  window.AeroQuiz = window.AeroQuiz || {};

  const VALID_TYPES = ['single', 'multi', 'judge', 'blank', 'calc', 'short'];
  const TYPE_LABELS = {
    single: '单选',
    multi: '多选',
    judge: '判断',
    blank: '填空',
    calc: '计算',
    short: '简答/设计'
  };

  function isObjectiveType(type) {
    return type === 'single' || type === 'multi' || type === 'judge' || type === 'blank';
  }

  function isSubjectiveType(type) {
    return type === 'calc' || type === 'short';
  }

  function normalizeQuestion(raw, idx) {
    if (!raw || typeof raw !== 'object') {
      throw new Error(`第 ${idx + 1} 题不是有效对象`);
    }
    const type = String(raw.type || '').trim().toLowerCase();
    if (!VALID_TYPES.includes(type)) {
      throw new Error(`第 ${idx + 1} 题 type 无效（${raw.type}），仅支持：${VALID_TYPES.join('/')}`);
    }
    const prompt = String(raw.prompt || '').trim();
    if (!prompt) {
      throw new Error(`第 ${idx + 1} 题缺少题干 prompt`);
    }

    const q = {
      id: String(raw.id || `q-${idx + 1}`).trim(),
      chapter: String(raw.chapter || '未分组').trim(),
      number: raw.number != null ? Number(raw.number) : idx + 1,
      type,
      prompt
    };

    if (type === 'single' || type === 'multi') {
      if (!Array.isArray(raw.options) || raw.options.length < 2) {
        throw new Error(`题 ${q.id}（${TYPE_LABELS[type]}）至少需要 2 个选项 options`);
      }
      q.options = raw.options.map((opt, oi) => {
        if (typeof opt === 'string') {
          return { key: String.fromCharCode(65 + oi), text: opt };
        }
        return {
          key: String(opt.key || String.fromCharCode(65 + oi)).trim().toUpperCase(),
          text: String(opt.text || '').trim()
        };
      });
      const ansArr = Array.isArray(raw.answer)
        ? raw.answer.map((a) => String(a).trim().toUpperCase())
        : [String(raw.answer || '').trim().toUpperCase()];
      if (!ansArr.length || ansArr.some((a) => !a)) {
        throw new Error(`题 ${q.id} 缺少答案 answer`);
      }
      q.answer = ansArr;
    } else if (type === 'judge') {
      const a = Array.isArray(raw.answer) ? raw.answer[0] : raw.answer;
      if (typeof a === 'boolean') {
        q.answer = a;
      } else {
        const s = String(a || '').trim().toLowerCase();
        if (['true', 't', '1', '对', '正确', '是', '√'].includes(s)) q.answer = true;
        else if (['false', 'f', '0', '错', '错误', '否', '×'].includes(s)) q.answer = false;
        else throw new Error(`判断题 ${q.id} answer 应为 true/false 或 对/错`);
      }
    } else if (type === 'blank') {
      const arr = Array.isArray(raw.answer)
        ? raw.answer.map((a) => String(a).trim())
        : [String(raw.answer || '').trim()];
      if (!arr.length || arr.some((a) => !a)) {
        throw new Error(`填空题 ${q.id} 缺少答案 answer`);
      }
      q.answer = arr;
      q.ordered = raw.ordered !== false ? Boolean(raw.ordered) : false;
      if (Array.isArray(raw.accept)) {
        q.accept = raw.accept.map((group) =>
          Array.isArray(group) ? group.map((x) => String(x)) : [String(group)]
        );
      }
      if (raw.aiSuggest) q.aiSuggest = true;
    } else {
      // calc / short
      q.answer = Array.isArray(raw.answer)
        ? raw.answer.join('\n')
        : String(raw.answer || '').trim();
      if (!q.answer) {
        throw new Error(`主观题 ${q.id} 缺少参考答案 answer`);
      }
    }

    if (Array.isArray(raw.rubric)) q.rubric = raw.rubric.map((x) => String(x));
    if (Array.isArray(raw.images)) q.images = raw.images.map((x) => String(x));
    if (raw.explanation) q.explanation = String(raw.explanation);
    if (raw.note) q.note = String(raw.note);
    if (raw.duplicateOf) q.duplicateOf = String(raw.duplicateOf);
    if (raw.referenceOnly) q.referenceOnly = true;
    if (Array.isArray(raw.tags)) q.tags = raw.tags.map((x) => String(x));

    return q;
  }

  function validateBank(raw) {
    if (!raw || typeof raw !== 'object') {
      throw new Error('题库 JSON 顶层必须是对象');
    }
    if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
      throw new Error('题库缺少 questions 数组或题库为空');
    }
    const questions = raw.questions.map((q, idx) => normalizeQuestion(q, idx));
    // Ensure unique IDs
    const seen = new Set();
    for (const q of questions) {
      if (seen.has(q.id)) {
        throw new Error(`发现重复题目 ID：${q.id}`);
      }
      seen.add(q.id);
    }

    return {
      schemaVersion: String(raw.schemaVersion || '1.0.0'),
      id: String(raw.id || `bank-${Date.now()}`).trim(),
      title: String(raw.title || '未命名题库').trim(),
      description: String(raw.description || '').trim(),
      course: String(raw.course || '').trim(),
      updatedAt: String(raw.updatedAt || new Date().toISOString().slice(0, 10)),
      questions
    };
  }

  window.AeroQuiz.Validator = {
    VALID_TYPES,
    TYPE_LABELS,
    isObjectiveType,
    isSubjectiveType,
    validateBank
  };
})();
