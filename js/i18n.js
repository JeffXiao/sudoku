"use strict";
/* =====================================================================
   i18n.js — UI strings, the language list, and the current language.

   To add a language later: give it a full set of strings in STRINGS
   below and add one line to LANGS — the dropdown menu in view.js is
   built from LANGS, so nothing else changes. Each label is the
   language's own name for itself, so it stays readable whatever the
   current language is.

   The chosen language persists across visits (validated on load via
   Sudoku.Storage — a stored value that names no known language falls
   back to English instead of breaking every label).
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;

  const STRINGS = Object.freeze({
    en: Object.freeze({ easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert",
          undo: "Undo", erase: "Erase", notes: "Notes", hint: "Hint", solve: "Solve",
          newgame: "New Game", resetq: "Reset this game?",
          welldone: "Well done!", solved: "Solved!",
          gameover: "Game over", nomatch: "The filled board doesn't match the solution.",
          time: "Time", hintsUsed: "Hints",
          /* landing page, register gate and Daily calendar (the
             crossword flow): every visible string on those screens
             comes from this same table, so no screen ever mixes
             languages */
          title: "Sudoku",
          menuDaily: "Daily", menuDailyDesc: "One puzzle a day — same board all day here, different on each site",
          menuPractice: "Practice", menuPracticeDesc: "Play anytime, any difficulty",
          menuChoose: "Choose a mode",
          register: "Register", registerTitle: "Register",
          registerLabel: "Player name", registerPlaceholder: "Your name",
          registerSave: "Save", registerCancel: "Cancel",
          registerHint: "Kept on this device only.",
          registerEmpty: "Please enter a name.",
          registerTaken: "That name is already registered. Try a different name.",
          registeredPlayers: "Registered players",
          calWeekdays: Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]),
          calPrevMonth: "Previous month", calNextMonth: "Next month",
          calBackToMenu: "Back to menu", calBackToCalendar: "Back to calendar",
          calCompletedSuffix: " — completed", calFutureSuffix: " — not available yet",
          calPlayDaily: function (dateText) { return "Play the daily puzzle for " + dateText; },
          continueBtn: "Continue" }),
    zh: Object.freeze({ easy: "简单", medium: "中等", hard: "困难", expert: "专家",
          undo: "撤销", erase: "擦除", notes: "笔记", hint: "提示", solve: "解题",
          newgame: "新游戏", resetq: "重新开始这一局？",
          welldone: "太棒了，完成了！", solved: "解出来了！",
          gameover: "游戏结束", nomatch: "棋盘填满了，但和答案对不上。",
          time: "用时", hintsUsed: "提示",
          title: "数独",
          menuDaily: "每日", menuDailyDesc: "每日一题——本站全天同题，各站不同",
          menuPractice: "练习", menuPracticeDesc: "随时玩，任意难度",
          menuChoose: "选择模式",
          register: "注册", registerTitle: "注册",
          registerLabel: "玩家名字", registerPlaceholder: "你的名字",
          registerSave: "保存", registerCancel: "取消",
          registerHint: "仅保存在本设备上。",
          registerEmpty: "请输入名字。",
          registerTaken: "这个名字已经注册过了，换一个名字试试。",
          registeredPlayers: "已注册玩家",
          calWeekdays: Object.freeze(["日", "一", "二", "三", "四", "五", "六"]),
          calPrevMonth: "上个月", calNextMonth: "下个月",
          calBackToMenu: "返回菜单", calBackToCalendar: "返回日历",
          calCompletedSuffix: " — 已完成", calFutureSuffix: " — 尚未开放",
          calPlayDaily: function (dateText) { return "打开" + dateText + "的每日题目"; },
          continueBtn: "继续" })
  });

  const LANGS = Object.freeze([
    Object.freeze({ code: "en", label: "English" }),
    Object.freeze({ code: "zh", label: "中文" })
  ]);
  const CODES = LANGS.map(function (L) { return L.code; });

  let current = Sudoku.Storage.get(Config.STORAGE_LANG_KEY, CODES, Config.DEFAULT_LANG);

  Sudoku.I18n = Object.freeze({
    langs: LANGS,
    /* The raw tables, exposed for the unit tests: the parity tests
       pin that both languages carry exactly the same keys (a string
       added to one table only would silently fall back to the key
       name on the other language's screens). */
    tables: STRINGS,
    current: function () { return current; },
    isValid: function (code) { return STRINGS[code] !== undefined; },
    /* Switch language. Returns true only when the language actually
       changed, so the caller knows whether to play the tap sound. */
    set: function (code) {
      if (STRINGS[code] === undefined || code === current) return false;
      current = code;
      Sudoku.Storage.set(Config.STORAGE_LANG_KEY, current);
      return true;
    },
    t: function (key) { return STRINGS[current][key] || key; },
    /* The <html lang> value for the active language. */
    htmlLang: function () { return current === "zh" ? "zh-CN" : "en"; }
  });
})();
