(function () {
  window.AeroQuiz = window.AeroQuiz || {};

  const KEYS = {
    BANKS: 'aero_quiz_banks_v1',
    ACTIVE_BANK_ID: 'aero_quiz_active_bank_v1',
    STATE: 'aero_quiz_state_v1',
    SETTINGS: 'aero_quiz_settings_v1'
  };

  const DEFAULT_SETTINGS = {
    apiBaseUrl: 'https://api.deepseek.com',
    apiKey: '',
    model: 'deepseek-chat',
    systemPrompt: '',
    theme: 'auto',
    liquidGlass: true,
    objectiveCount: 0
  };

  function safeParse(raw, fallback) {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function loadBanks() {
    const saved = safeParse(localStorage.getItem(KEYS.BANKS), null);
    if (Array.isArray(saved) && saved.length > 0) return saved;
    if (window.DEFAULT_QUESTION_BANK) {
      return [window.DEFAULT_QUESTION_BANK];
    }
    return [];
  }

  function saveBanks(banks) {
    localStorage.setItem(KEYS.BANKS, JSON.stringify(banks));
  }

  function getActiveBankId(banks) {
    const id = localStorage.getItem(KEYS.ACTIVE_BANK_ID);
    if (id && banks.some((b) => b.id === id)) return id;
    return banks[0] ? banks[0].id : null;
  }

  function setActiveBankId(id) {
    localStorage.setItem(KEYS.ACTIVE_BANK_ID, id);
  }

  function loadSettings() {
    const saved = safeParse(localStorage.getItem(KEYS.SETTINGS), {});
    return Object.assign({}, DEFAULT_SETTINGS, saved);
  }

  function saveSettings(settings) {
    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
  }

  function loadAllState() {
    return safeParse(localStorage.getItem(KEYS.STATE), {});
  }

  function getBankState(bankId) {
    const all = loadAllState();
    const s = all[bankId] || {};
    return {
      wrongIds: Array.isArray(s.wrongIds) ? s.wrongIds : [],
      starIds: Array.isArray(s.starIds) ? s.starIds : [],
      stats: s.stats && typeof s.stats === 'object' ? s.stats : {},
      aiHistory: s.aiHistory && typeof s.aiHistory === 'object' ? s.aiHistory : {}
    };
  }

  function saveBankState(bankId, bankState) {
    const all = loadAllState();
    all[bankId] = bankState;
    localStorage.setItem(KEYS.STATE, JSON.stringify(all));
  }

  function resetBankState(bankId) {
    const all = loadAllState();
    delete all[bankId];
    localStorage.setItem(KEYS.STATE, JSON.stringify(all));
  }

  window.AeroQuiz.Storage = {
    DEFAULT_SETTINGS,
    loadBanks,
    saveBanks,
    getActiveBankId,
    setActiveBankId,
    loadSettings,
    saveSettings,
    getBankState,
    saveBankState,
    resetBankState
  };
})();
