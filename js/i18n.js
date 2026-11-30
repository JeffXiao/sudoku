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
          time: "Time", hintsUsed: "Hints" }),
    zh: Object.freeze({ easy: "简单", medium: "中等", hard: "困难", expert: "专家",
          undo: "撤销", erase: "擦除", notes: "笔记", hint: "提示", solve: "解题",
          newgame: "新游戏", resetq: "重新开始这一局？",
          welldone: "太棒了，完成了！", solved: "解出来了！",
          gameover: "游戏结束", nomatch: "棋盘填满了，但和答案对不上。",
          time: "用时", hintsUsed: "提示" })
  });

  const LANGS = Object.freeze([
    Object.freeze({ code: "en", label: "English" }),
    Object.freeze({ code: "zh", label: "中文" })
  ]);
  const CODES = LANGS.map(function (L) { return L.code; });

  let current = Sudoku.Storage.get(Config.STORAGE_LANG_KEY, CODES, Config.DEFAULT_LANG);

  Sudoku.I18n = Object.freeze({
    langs: LANGS,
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
