"use strict";
/* =====================================================================
   view.js — rendering. The view reads the game through getState() and
   never mutates it. There is one render entry point (render), called
   by the state owner after every action; the timer tick updates only
   the clock text (renderTimer) so a running timer never repaints the
   board every second.

   Board and pad are built ONCE. render() then updates each cell
   surgically — classes and content — and skips cells whose signature
   is unchanged, instead of rebuilding the board on every placement.
   Notes grids are built with DOM methods (never innerHTML strings),
   so no value from storage or play can become markup.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const I18n = Sudoku.I18n;
  const SIZE = Config.BOARD_SIZE, CELLS = Config.CELL_COUNT;

  function formatTime(totalSeconds) {
    let m = Math.floor(totalSeconds / 60), s = totalSeconds % 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }

  function createView(deps) {
    const game = deps.game, audio = deps.audio;
    const boardEl = document.getElementById("board");
    const padEl = document.getElementById("pad");
    const timerEl = document.getElementById("timer");
    const progressEl = document.getElementById("progress");
    const resultEl = document.getElementById("result-msg");
    const hintBadgeEl = document.getElementById("hint-badge");
    const notesBtn = document.getElementById("btn-notes");
    const solveBtn = document.getElementById("btn-solve");
    const undoBtn = document.getElementById("btn-undo");
    const hintBtn = document.getElementById("btn-hint");
    const veilEl = document.getElementById("pause-veil");
    const pauseBtn = document.getElementById("btn-pause");
    const soundBtn = document.getElementById("btn-sound");
    const langBtn = document.getElementById("btn-lang");
    const langMenu = document.getElementById("lang-menu");
    /* The game view's back arrow and the Daily-win Continue row:
       render() points the arrow at the calendar in a Daily round
       (at the menu in Practice) and swaps it for Continue once a
       Daily round is won. */
    const backEl = document.getElementById("game-back");
    const continueRowEl = document.getElementById("continue-row");

    const cellEls = [];
    /* Last signature rendered per cell; a cell whose signature is
       unchanged is not touched at all. */
    const cellCache = new Array(CELLS).fill(null);
    let chromeCache = "";

    /* ---- one-time construction ---- */
    function buildBoard() {
      let frag = document.createDocumentFragment();
      for (let i = 0; i < CELLS; i++) {
        let cell = document.createElement("button");
        cell.className = "cell";
        cell.dataset.i = i;
        cell.setAttribute("aria-label", "cell " + (i + 1));
        let c = i % SIZE, r = Math.floor(i / SIZE);
        /* Thick borders after columns/rows 2 and 5 draw the 3x3 boxes. */
        if (c === 2 || c === 5) cell.classList.add("br");
        if (r === 2 || r === 5) cell.classList.add("bb");
        if (r === SIZE - 1) cell.classList.add("last-row");
        frag.appendChild(cell);
        cellEls.push(cell);
      }
      boardEl.appendChild(frag);
    }

    function buildPad() {
      let frag = document.createDocumentFragment();
      for (let n = 1; n <= SIZE; n++) {
        let btn = document.createElement("button");
        btn.className = "num";
        btn.dataset.n = n;
        btn.textContent = n; /* + a <small> remaining-count readout — commented out for now (see refreshPadCounts below) */
        btn.setAttribute("aria-label", "Number " + n + " — tap to place, or drag onto the board");
        frag.appendChild(btn);
      }
      padEl.appendChild(frag);
    }

    /* Small remaining-count number under each pad digit — commented
       out for now, per the sudoku_game skill (Nov 20, 2026: "comment
       it out, we don't need it for now"). To revive: give each pad
       button a <small> child in buildPad and call this from render().
    function refreshPadCounts(state) {
      let counts = [0,0,0,0,0,0,0,0,0,0];
      state.board.forEach(function (v) { if (v) counts[v]++; });
      padEl.querySelectorAll(".num small").forEach(function (s, k) { s.textContent = 9 - counts[k + 1]; });
    }
    */

    /* ---- per-cell rendering ---- */
    function notesSignature(cellNotes) { return cellNotes.join(","); }

    function renderCell(state, i) {
      let v = state.board[i];
      let r = Math.floor(i / SIZE), c = i % SIZE;
      let wrong = state.rowWrong[r] || state.colWrong[c];
      /* Green shows only on lines with no duplicate — a duplicated
         line is red even if it was completed earlier. */
      let done = !wrong && (state.doneRows[r] || state.doneCols[c]);
      let signature = [v, state.given[i] ? 1 : 0, notesSignature(state.notes[i]),
                       wrong ? 1 : 0, done ? 1 : 0, i === state.selected ? 1 : 0].join("|");
      if (cellCache[i] === signature) return;
      cellCache[i] = signature;

      let el = cellEls[i];
      el.classList.toggle("given", state.given[i]);
      el.classList.toggle("placed", !state.given[i] && v !== 0);
      el.classList.toggle("wrong-line", wrong);
      el.classList.toggle("done-line", done);
      el.classList.toggle("sel", i === state.selected);

      if (v !== 0) {
        el.textContent = v;
      } else if (state.notes[i].length) {
        /* Build the 3x3 pencil-mark grid with DOM calls so note
           values are text, never markup. */
        let grid = document.createElement("div");
        grid.className = "notes";
        for (let n = 1; n <= SIZE; n++) {
          let span = document.createElement("span");
          span.textContent = state.notes[i].indexOf(n) >= 0 ? n : "";
          grid.appendChild(span);
        }
        el.replaceChildren(grid);
      } else {
        el.textContent = "";
      }
    }

    /* The result line: announced in the status bar, never a popup, so
       the finished board stays fully visible. */
    function resultText(state) {
      if (!state.result) return "";
      if (state.result === "win") {
        return "🎉 " + I18n.t("welldone") + " · " + I18n.t("time") + ": " + formatTime(state.seconds) +
               " · " + I18n.t("hintsUsed") + ": " + (Config.MAX_HINTS - state.hintsLeft);
      }
      if (state.result === "solved") {
        return "🏁 " + I18n.t("solved") + " · " + I18n.t("time") + ": " + formatTime(state.seconds);
      }
      return "💔 " + I18n.t("gameover") + " · " + I18n.t("time") + ": " + formatTime(state.seconds);
    }

    /* ---- the one render entry point ---- */
    function render() {
      let state = game.getState();
      /* Before the first deal (the game boots lazily, when its view
         first opens — see nav.js/app.js) the state arrays are still
         empty and there are no cells to paint; the chrome below
         only reads scalars, so it is safe either way. */
      if (state.board.length === CELLS) {
        for (let i = 0; i < CELLS; i++) renderCell(state, i);
      }

      let filled = 0;
      for (let j = 0; j < CELLS; j++) if (state.board[j]) filled++;

      /* Chrome (everything outside the cells) is cheap text/class
         work, but still guarded by one signature so a no-op render
         touches nothing. */
      let chrome = [filled, state.hintsLeft, state.notesMode ? 1 : 0, state.solvePeek ? 1 : 0,
                    state.undoDepth, state.paused ? 1 : 0, audio.isEnabled() ? 1 : 0,
                    state.difficulty, state.result || "", state.seconds,
                    state.dailyKey || "", state.isDailyWin ? 1 : 0].join("|");
      if (chrome !== chromeCache) {
        chromeCache = chrome;
        progressEl.textContent = filled + "/" + CELLS;
        hintBadgeEl.textContent = state.hintsLeft;
        resultEl.textContent = resultText(state);
        notesBtn.classList.toggle("active", state.notesMode);
        solveBtn.classList.toggle("active", state.solvePeek);
        undoBtn.disabled = state.undoDepth === 0;
        hintBtn.disabled = state.hintsLeft <= 0;
        veilEl.classList.toggle("show", state.paused);
        pauseBtn.classList.toggle("is-paused", state.paused);
        soundBtn.classList.toggle("is-off", !audio.isEnabled());
        document.querySelectorAll(".diff-btn").forEach(function (b) {
          b.classList.toggle("active", b.dataset.diff === state.difficulty);
        });
        /* Back arrow + Continue: after a Daily game the arrow
           returns to the calendar, after a Practice game to the
           menu — and in the Daily-win state the arrow is hidden
           entirely, because Continue (shown below the pad) is the
           way onward from a finished day. */
        if (backEl) {
          backEl.classList.toggle("hidden", state.isDailyWin);
          backEl.setAttribute("href", state.dailyKey ? "#/calendar" : "#/");
          backEl.setAttribute("aria-label",
            I18n.t(state.dailyKey ? "calBackToCalendar" : "calBackToMenu"));
        }
        if (continueRowEl) continueRowEl.classList.toggle("hidden", !state.isDailyWin);
      }
      renderTimer();
    }

    function renderTimer() {
      timerEl.textContent = formatTime(game.getState().seconds);
    }

    /* ---- language ---- */
    function applyLanguage() {
      document.querySelectorAll("[data-i18n]").forEach(function (el) {
        let key = el.dataset.i18n;
        let text = I18n.t(key);
        if (text) el.textContent = text;
      });
      document.querySelectorAll(".diff-btn").forEach(function (b) {
        b.textContent = I18n.t(b.dataset.diff);
      });
      document.documentElement.lang = I18n.htmlLang();
      buildLangMenu();
      /* The other screens follow the language too: the landing
         page's labels, the register popup and the calendar are
         refreshed through the hooks app.js / calendar.js publish
         on the Sudoku namespace. They are looked up at call time
         because those modules load after this one. */
      if (Sudoku.refreshLanding) Sudoku.refreshLanding();
      if (Sudoku.refreshRegister) Sudoku.refreshRegister();
      if (Sudoku.CalendarView) Sudoku.CalendarView.refresh();
      /* The result line is worded in the active language too. */
      chromeCache = "";
      render();
    }

    /* The menu is built from I18n.langs and marks the current language
       with a check; rebuilt on every language change so the check
       always follows the active language. Labels are set as text. */
    function buildLangMenu() {
      langMenu.replaceChildren();
      I18n.langs.forEach(function (L) {
        let item = document.createElement("button");
        item.className = "lang-item";
        item.setAttribute("role", "menuitemradio");
        item.setAttribute("aria-checked", L.code === I18n.current() ? "true" : "false");
        let check = document.createElement("span");
        check.className = "lang-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = "✓";
        item.appendChild(check);
        item.appendChild(document.createTextNode(L.label));
        item.addEventListener("click", function () {
          if (I18n.set(L.code)) audio.tap();
          applyLanguage();
          closeLangMenu();
        });
        langMenu.appendChild(item);
      });
    }

    function closeLangMenu() {
      langMenu.classList.remove("show");
      langBtn.setAttribute("aria-expanded", "false");
    }

    /* The globe button opens the dropdown instead of toggling the
       language directly: tap again, tap anywhere outside, or press
       Escape to close it. */
    function bindLanguageMenu() {
      langBtn.addEventListener("click", function () {
        let open = langMenu.classList.toggle("show");
        langBtn.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) audio.tap();
      });
      document.addEventListener("click", function (e) {
        let wrap = document.querySelector(".lang-wrap");
        if (wrap && !wrap.contains(e.target)) closeLangMenu();
      });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") closeLangMenu();
      });
    }

    buildBoard();
    buildPad();
    bindLanguageMenu();

    return Object.freeze({
      boardEl: boardEl, padEl: padEl,
      render: render, renderTimer: renderTimer, applyLanguage: applyLanguage
    });
  }

  Sudoku.createView = createView;
})();
