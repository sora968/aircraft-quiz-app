(function () {
  window.AeroQuiz = window.AeroQuiz || {};

  function shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  // Normalize text for tolerant fill-in-the-blank comparison
  function normText(s) {
    return String(s || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[，。、；：！？（）()【】\[\]"'“”‘’·.,;:!?\-—_]/g, '')
      .replace(/与/g, '及');
  }

  // Build accepted answer variants for slot i
  function getSlotAccepts(question, i) {
    const base = [question.answer[i]];
    if (Array.isArray(question.accept) && Array.isArray(question.accept[i])) {
      for (const alt of question.accept[i]) base.push(alt);
    }
    return base.map(normText);
  }

  function gradeChoice(question, selectedKeys) {
    const expected = new Set(question.answer.map((k) => String(k).toUpperCase()));
    const actual = new Set((selectedKeys || []).map((k) => String(k).toUpperCase()));
    if (expected.size !== actual.size) {
      return { correct: false, expected: Array.from(expected).sort(), actual: Array.from(actual).sort() };
    }
    for (const k of expected) {
      if (!actual.has(k)) {
        return { correct: false, expected: Array.from(expected).sort(), actual: Array.from(actual).sort() };
      }
    }
    return { correct: true, expected: Array.from(expected).sort(), actual: Array.from(actual).sort() };
  }

  function gradeJudge(question, userBool) {
    return {
      correct: userBool === question.answer,
      expected: question.answer,
      actual: userBool
    };
  }

  // Supports both ordered and unordered multi-blank matching via bipartite DFS
  function gradeBlank(question, userInputs) {
    const n = question.answer.length;
    const normInputs = [];
    for (let i = 0; i < n; i++) {
      normInputs.push(normText(userInputs[i] || ''));
    }

    if (question.ordered !== false) {
      const slotResults = [];
      let allOk = true;
      for (let i = 0; i < n; i++) {
        const accepts = getSlotAccepts(question, i);
        const ok = Boolean(normInputs[i]) && accepts.includes(normInputs[i]);
        slotResults.push(ok);
        if (!ok) allOk = false;
      }
      return { correct: allOk, slotResults, expected: question.answer };
    }

    // Unordered matching
    const adj = Array.from({ length: n }, (_, ui) => {
      if (!normInputs[ui]) return [];
      const matches = [];
      for (let ai = 0; ai < n; ai++) {
        if (getSlotAccepts(question, ai).includes(normInputs[ui])) {
          matches.push(ai);
        }
      }
      return matches;
    });

    const matchAns = new Array(n).fill(-1);
    const matchUser = new Array(n).fill(-1);

    function tryMatch(ui, visited) {
      for (const ai of adj[ui]) {
        if (visited[ai]) continue;
        visited[ai] = true;
        if (matchAns[ai] === -1 || tryMatch(matchAns[ai], visited)) {
          matchAns[ai] = ui;
          matchUser[ui] = ai;
          return true;
        }
      }
      return false;
    }

    let matched = 0;
    for (let ui = 0; ui < n; ui++) {
      const visited = new Array(n).fill(false);
      if (tryMatch(ui, visited)) matched++;
    }

    const slotResults = matchUser.map((m) => m !== -1);
    return {
      correct: matched === n,
      slotResults,
      expected: question.answer
    };
  }

  // Return display options in the original authored order without mutating the source question
  function prepareDisplayOptions(question) {
    if (!question.options) return [];
    return question.options.map((o) => ({ key: o.key, text: o.text }));
  }

  window.AeroQuiz.Grader = {
    shuffle,
    normText,
    gradeChoice,
    gradeJudge,
    gradeBlank,
    prepareDisplayOptions
  };
})();
