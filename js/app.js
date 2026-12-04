"use strict";
/* =====================================================================
   app.js — wiring and bootstrap. Creates the audio engine, the game
   (the one state owner), the view and the drag machine, connects
   them (game → view renders; tick → clock only), and binds the
   toolbar, the difficulty bar, the reset confirmation and the
   keyboard. It also owns the shell-level flow the crossword game
   established: the per-mode difficulty memory, the landing page's
   labels, the player register and its gate, and the Daily /
   Practice entry points nav.js and calendar.js call into.

   Handlers here never reach into game state: they call the game's
   explicit actions and let the owner's notification re-render.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const Storage = Sudoku.Storage;
  const I18n = Sudoku.I18n;
  const audio = Sudoku.Audio;

  function element(id) { return document.getElementById(id); }

  /* ---------- remembered difficulty ----------
     The last difficulty chosen in each mode persists in
     localStorage — the same storage the language choice and the
     finished Daily dates already use — so the next visit opens
     each mode where the player left it: Daily deals its puzzle at
     the remembered Daily difficulty, and Practice at the
     remembered practice difficulty. A first visit (or a stored
     value that is no longer a difficulty) falls back to the
     configured defaults. WHY each stored value is checked against
     the real difficulty list before it is used (Sudoku.Storage.get
     does exactly that): localStorage is untrusted input — a
     tampered or stale value must degrade to the default for that
     mode, never reach puzzle generation, where an unknown
     difficulty deals no puzzle at all. The practice memory also
     falls back to the pre-restructure single difficulty key, so
     upgrading players keep the difficulty they last played at. */
  function readDifficultyChoices() {
    return {
      daily: Storage.get(Config.STORAGE_DAILY_DIFFICULTY_KEY,
        Config.DIFFICULTIES, Config.DEFAULT_DAILY_DIFFICULTY),
      practice: Storage.get(Config.STORAGE_PRACTICE_DIFFICULTY_KEY,
        Config.DIFFICULTIES,
        Storage.get(Config.STORAGE_DIFFICULTY_KEY, Config.DIFFICULTIES, Config.DEFAULT_DIFFICULTY))
    };
  }
  let difficultyChoices = readDifficultyChoices();
  function difficultyChoice(mode) { return difficultyChoices[mode]; }
  function saveDifficultyChoice(mode, difficulty) {
    if (Config.DIFFICULTIES.indexOf(difficulty) < 0) return;
    difficultyChoices[mode] = difficulty;
    Storage.set(mode === "daily" ? Config.STORAGE_DAILY_DIFFICULTY_KEY
                                 : Config.STORAGE_PRACTICE_DIFFICULTY_KEY, difficulty);
  }
  /* WHY this exposure: the difficulty memory lives in this file's
     closure, so without a seam the unit tests could only reach it
     by tapping difficulty buttons and watching whole games
     re-deal. Exposing the three functions as they are lets the
     tests pin the remembered-choice behaviour (defaults,
     validation, per-mode separation) directly — the same pattern
     as Sudoku.RegistrationGate below. */
  Sudoku.DifficultyMemory = Object.freeze({
    choice: difficultyChoice,
    read: readDifficultyChoices,
    save: saveDifficultyChoice
  });

  /* ---------- the game, the view, the drag machine ---------- */
  const game = Sudoku.createGame({
    audio: audio,
    initialDifficulty: difficultyChoice("practice"),
    /* A Daily round's seed: the date mixed with this site's host,
       so the same date deals the same board on this site and a
       different board on another site. */
    dailySeedForKey: function (key) { return Sudoku.Daily.seedForKey(key); },
    /* A won Daily round finishes its date on the calendar. */
    onDailyWin: function (key) { Sudoku.Daily.markDone(key); }
  });
  const view = Sudoku.createView({ game: game, audio: audio });
  Sudoku.createDrag({ game: game, boardEl: view.boardEl, padEl: view.padEl });

  game.subscribe(view.render);
  game.onTick(view.renderTimer);

  /* ---------- landing page labels ----------
     The heading, the menu cards and the cards' list label follow
     the chosen language, from the first paint — no mixed
     languages on the landing page. view.applyLanguage calls this
     on every language switch, the same way it refreshes the
     register popup and the calendar. */
  function refreshLanding() {
    let title = element("home-title");
    if (title) title.textContent = I18n.t("title");
    let dailyLabel = element("menu-daily-label");
    if (dailyLabel) dailyLabel.textContent = I18n.t("menuDaily");
    let dailyDesc = element("menu-daily-desc");
    if (dailyDesc) dailyDesc.textContent = I18n.t("menuDailyDesc");
    let practiceLabel = element("menu-practice-label");
    if (practiceLabel) practiceLabel.textContent = I18n.t("menuPractice");
    let practiceDesc = element("menu-practice-desc");
    if (practiceDesc) practiceDesc.textContent = I18n.t("menuPracticeDesc");
    let list = element("menu-list");
    if (list) list.setAttribute("aria-label", I18n.t("menuChoose"));
  }
  Sudoku.refreshLanding = refreshLanding;

  /* ---------- register: a player name on this device ----------
     The Register button at the bottom of the landing page opens
     a popup where the player enters their name. Sudoku.Player
     keeps the registered names in localStorage — the same storage
     the language, difficulties and finished Daily dates use. No
     duplicate name is allowed: before saving, the entered name is
     checked against the names already registered, and a name that
     is taken shows an error inside the popup (and is not saved)
     so the player can try a different one. Every string follows
     the chosen language, like the rest of the page. Once a name
     is registered on this device the user is recognized, so the
     Register button is no longer shown — renderRegister hides it
     and only the names list remains. */
  const registerOverlay = element("register-overlay");
  const registerForm = element("register-form");
  const playerNameInput = element("player-name-input");
  const registerError = element("register-error");
  function showRegisterError(message) {
    if (!registerError) return;
    registerError.textContent = message;
    registerError.classList.remove("hidden");
    if (playerNameInput) playerNameInput.setAttribute("aria-invalid", "true");
  }
  function clearRegisterError() {
    if (registerError) { registerError.textContent = ""; registerError.classList.add("hidden"); }
    if (playerNameInput) playerNameInput.removeAttribute("aria-invalid");
  }
  function renderRegister() {
    let registered = Sudoku.Player.list();
    /* A recognized registered user needs no Register button: once
       a name is saved on this device, the button stays hidden and
       only the names list below shows. With no name registered
       yet, the button is there to tap. */
    let registerBtnEl = element("btn-register");
    if (registerBtnEl) registerBtnEl.classList.toggle("hidden", registered.length > 0);
    let btnLabel = element("register-btn-label");
    if (btnLabel) btnLabel.textContent = I18n.t("register");
    let title = element("register-title");
    if (title) title.textContent = I18n.t("registerTitle");
    let nameLabel = element("register-name-label");
    if (nameLabel) nameLabel.textContent = I18n.t("registerLabel");
    if (playerNameInput) playerNameInput.placeholder = I18n.t("registerPlaceholder");
    let hint = element("register-hint");
    if (hint) hint.textContent = I18n.t("registerHint");
    let saveBtn = element("register-save");
    if (saveBtn) saveBtn.textContent = I18n.t("registerSave");
    let cancelBtn = element("register-cancel");
    if (cancelBtn) cancelBtn.textContent = I18n.t("registerCancel");
    let list = element("player-list");
    if (list) {
      /* WHY textContent, never innerHTML: a player name is text
         the player typed, and it must reach the page as text
         only. Built with innerHTML, a name like "<b>x</b>" — or
         worse, markup carrying a script handler — would be
         parsed as page markup (stored XSS); through textContent
         the same name simply displays, character for character.
         This is the one place registered names touch the DOM as
         a list, and every other name render follows the same
         rule. */
      if (registered.length) {
        list.textContent = I18n.t("registeredPlayers") + ": " + registered.join(", ");
        list.classList.remove("hidden");
      } else {
        list.textContent = "";
        list.classList.add("hidden");
      }
    }
  }
  Sudoku.refreshRegister = renderRegister;
  function openRegister() {
    if (!registerOverlay) return;
    clearRegisterError();
    if (playerNameInput) playerNameInput.value = "";
    registerOverlay.classList.add("show");
    if (playerNameInput) playerNameInput.focus();
  }
  function closeRegister() {
    if (!registerOverlay) return;
    registerOverlay.classList.remove("show");
    let btn = element("btn-register");
    if (btn) btn.focus();
  }

  /* ---------- the registration gate ----------
     Playing requires a registered name on this device. While no
     name is registered, tapping Daily or Practice (a menu card, a
     calendar date, or a direct route into either view) does not
     enter the mode: the register popup opens instead and the
     intended destination waits in pendingDestination. Saving a
     name in that popup carries on to the destination
     (proceedToDestination, called from the submit handler);
     cancelling — button, backdrop or Escape — drops the
     destination and the player stays on the menu, still unable to
     enter a mode until a name is saved. Once any name is
     registered the gate lets every tap straight through. */
  let pendingDestination = null;
  function isRegistered() {
    return Sudoku.Player.list().length > 0;
  }
  /* Returns true when the tap was blocked (popup opened) and
     false when the player is registered and may proceed. */
  function requireRegistration(destination) {
    if (isRegistered()) return false;
    pendingDestination = destination || null;
    openRegister();
    return true;
  }
  function proceedToDestination(destination) {
    if (!destination) return;
    if (destination.type === "calendar") {
      window.location.hash = "#/calendar";
    } else if (destination.type === "practice") {
      Sudoku.playPractice();
      if (window.location.hash !== "#/game") window.location.hash = "#/game";
    } else if (destination.type === "daily" && destination.key) {
      Sudoku.playDaily(destination.key);
    }
  }
  function cancelRegister() {
    pendingDestination = null;
    closeRegister();
  }
  Sudoku.isRegistered = isRegistered;
  Sudoku.requireRegistration = requireRegistration;
  /* Exposed for the unit tests, which pin the gate's verdict
     against the real registry. */
  Sudoku.RegistrationGate = Object.freeze({
    isRegistered: isRegistered,
    requireRegistration: requireRegistration,
    pendingDestination: function () {
      return pendingDestination ? Object.assign({}, pendingDestination) : null;
    }
  });
  let registerBtn = element("btn-register");
  if (registerBtn) registerBtn.addEventListener("click", function () {
    /* A plain Register tap has no destination behind it: saving a
       name here just closes the popup. */
    pendingDestination = null;
    openRegister();
  });
  let registerCancelBtn = element("register-cancel");
  if (registerCancelBtn) registerCancelBtn.addEventListener("click", cancelRegister);
  if (registerOverlay) registerOverlay.addEventListener("click", function (event) {
    /* A tap on the dimmed backdrop (not the dialog itself) closes. */
    if (event.target === registerOverlay) cancelRegister();
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && registerOverlay && registerOverlay.classList.contains("show")) cancelRegister();
  });
  if (playerNameInput) playerNameInput.addEventListener("input", clearRegisterError);
  if (registerForm) registerForm.addEventListener("submit", function (event) {
    event.preventDefault();
    if (!playerNameInput) return;
    let name = playerNameInput.value.trim();
    if (!name) {
      showRegisterError(I18n.t("registerEmpty"));
      playerNameInput.focus();
      return;
    }
    if (Sudoku.Player.isTaken(name)) {
      /* Already registered: error inside the popup, nothing
         saved, the popup stays open for a different name. */
      showRegisterError(I18n.t("registerTaken"));
      playerNameInput.focus();
      playerNameInput.select();
      return;
    }
    if (!Sudoku.Player.add(name)) {
      showRegisterError(I18n.t("registerTaken"));
      return;
    }
    /* A name is saved: when this popup was the gate in front of a
       Daily or Practice tap, carry on to where the player was
       headed; a plain Register-button save just closes. */
    let destination = pendingDestination;
    pendingDestination = null;
    closeRegister();
    renderRegister();
    proceedToDestination(destination);
  });

  /* ---------- daily puzzles & practice ----------
     The calendar hands a date key to Sudoku.playDaily; the key
     waits here until the game view is on screen (nav.js calls
     Sudoku.enterGameView when it opens), then deals that date's
     puzzle at the daily difficulty — the board the date's seed
     fixes for this site: the same board on every opening here, a
     different one on another site. A date that is already
     finished, or still in the future, is never dealt. The menu's
     Practice card likewise hands over a practice request
     (Sudoku.playPractice): entering through Practice ALWAYS deals
     a fresh random puzzle at the remembered practice difficulty,
     whatever round was on the board before — a finished Daily, an
     abandoned Daily, or an earlier practice round. */
  let pendingDailyKey = null;
  let pendingPractice = false;
  function startPendingDaily() {
    if (!pendingDailyKey) return;
    let key = pendingDailyKey;
    pendingDailyKey = null;
    pendingPractice = false; /* the Daily tap is the latest intent */
    game.newGame(difficultyChoice("daily"), key);
  }
  Sudoku.playDaily = function (key) {
    /* An unregistered player tapping a calendar date is sent back
       to the menu's register popup first; the date waits as the
       destination and is dealt once a name is saved. */
    if (requireRegistration({ type: "daily", key: key })) {
      if (window.location.hash !== "#/") window.location.hash = "#/";
      return;
    }
    if (!Sudoku.Daily.isPlayable(key)) return;
    pendingDailyKey = key;
    if (window.location.hash === "#/game") startPendingDaily();
    else window.location.hash = "#/game";
  };
  Sudoku.enterGameView = function () {
    if (pendingDailyKey) { startPendingDaily(); return; }
    if (!pendingPractice) return;
    /* The player tapped Practice: always start a brand-new
       practice game, at the remembered practice difficulty —
       never reopen whatever round was last on the board. */
    pendingPractice = false;
    game.newGame(difficultyChoice("practice"));
  };
  Sudoku.playPractice = function () {
    pendingDailyKey = null; /* the Practice tap is the latest intent */
    pendingPractice = true;
    if (window.location.hash === "#/game") Sudoku.enterGameView();
  };
  /* The menu's Practice card is the one practice entry point:
     wire its tap to playPractice (its "#/game" href then opens
     the game view, and nav.js hands over to enterGameView). */
  let practiceCard = document.querySelector('.menu-card[href="#/game"]');
  if (practiceCard) practiceCard.addEventListener("click", function (event) {
    /* Unregistered: the register popup gates Practice — no name,
       no game. The tap goes nowhere until a name is saved, then
       proceedToDestination deals the practice round. */
    if (requireRegistration({ type: "practice" })) { event.preventDefault(); return; }
    Sudoku.playPractice();
  });
  /* ---------- the Daily card's destination ----------
     Tapping Daily on the landing page goes straight to today's
     game while today is not finished yet — the player came to
     play today, so making them pick today out of the calendar
     first is a wasted step. Only once today IS finished does the
     card open the calendar, where the earlier unfinished days
     wait. WHY the decision lives in one helper
     (dailyEntryDestination): the click handler, the registration
     gate's pending destination and the unit tests must all agree
     on where a Daily tap goes, and the verdict depends on the
     live finished set — today playable exactly when it is a real
     date, not future and not done (Daily.isPlayable on today's
     key says all three). The helper returns a fresh destination
     object per call, in the same shape the gate and
     proceedToDestination already speak: {type:"daily", key} for
     today's game, {type:"calendar"} for the calendar. */
  function dailyEntryDestination() {
    let todayKey = Sudoku.Daily.todayKey();
    return Sudoku.Daily.isPlayable(todayKey)
      ? { type: "daily", key: todayKey }
      : { type: "calendar" };
  }
  /* Exposed for the unit tests, which pin the Daily-entry rule
     (today unfinished → today's game; today finished → calendar)
     against the real finished set without navigating the page. */
  Sudoku.DailyEntry = Object.freeze({
    destination: dailyEntryDestination
  });
  /* The Daily card is gated the same way as Practice: an
     unregistered tap opens the register popup instead of going
     anywhere, and the destination the helper chose waits behind
     the popup — saving a name continues straight to today's game
     (or to the calendar, once today is finished). A registered
     tap to today's game must cancel the card's "#/calendar" href
     and deal today through playDaily; a registered tap to the
     calendar simply follows the href, as before. */
  let dailyCard = document.querySelector('.menu-card[href="#/calendar"]');
  if (dailyCard) dailyCard.addEventListener("click", function (event) {
    let destination = dailyEntryDestination();
    if (requireRegistration(destination)) { event.preventDefault(); return; }
    if (destination.type === "daily") {
      event.preventDefault();
      Sudoku.playDaily(destination.key);
    }
  });

  /* ---------- difficulty bar (delegated: one listener for all four) ----
     The tap is a choice for the mode of the round on screen: in a
     Daily round it re-deals that date's puzzle at the new
     difficulty (the date and this site still fix the board — the
     difficulty is part of the deal) and is remembered as the Daily
     difficulty; in Practice it starts a fresh puzzle and is
     remembered as the practice difficulty. WHY a re-deal rather
     than reshaping the round on screen: a difficulty is a property
     of a whole puzzle (its givens count), not a display setting,
     so there is no meaningful way to convert a half-played board. */
  element("diff-bar").addEventListener("click", function (e) {
    let btn = e.target.closest("[data-diff]");
    if (!btn) return;
    audio.tap();
    let diff = btn.dataset.diff;
    let key = game.getState().dailyKey;
    if (key) {
      saveDifficultyChoice("daily", diff);
      game.newGame(diff, key);
    } else {
      saveDifficultyChoice("practice", diff);
      game.newGame(diff);
    }
  });

  /* ---- controls row ---- */
  element("btn-undo").addEventListener("click", function () { game.undo(); });
  element("btn-hint").addEventListener("click", function () { game.useHint(); });
  element("btn-notes").addEventListener("click", function () { game.toggleNotesMode(); });
  element("btn-solve").addEventListener("click", function () {
    let s = game.getState();
    if (s.finished && !s.solvePeek) return; /* a finished game stays finished */
    game.setPaused(false);
    game.toggleSolve();
  });

  /* ---- top bar: sound lives on the landing page; reset and pause
     stay with the game ---- */
  element("btn-sound").addEventListener("click", function () {
    let on = audio.toggle();
    view.render(); /* swap the speaker icon via its state class */
    if (on) audio.tap();
  });
  element("btn-pause").addEventListener("click", function () { game.togglePause(); });
  element("pause-veil").addEventListener("click", function () { game.setPaused(false); });

  /* ---- Continue: shown only on a completed Daily round (the view
     drives its visibility off the round's Daily-win state, and
     hides the back arrow in the same state). The day is done, so
     it takes the player back to the calendar — not just anywhere:
     it lands on the previous date that has not been practiced yet
     (Daily.previousUnfinishedKey), on that date's month, with the
     date highlighted, so the player can tap it next and keep
     working backwards through missed days. When no earlier day is
     left unfinished, no target is named and the calendar opens on
     the next date to play, as usual. ---- */
  element("btn-continue").addEventListener("click", function () {
    let completedKey = game.getState().dailyKey;
    let target = completedKey ? Sudoku.Daily.previousUnfinishedKey(completedKey) : null;
    if (target) Sudoku.CalendarView.setTarget(target);
    window.location.hash = "#/calendar";
  });

  /* ---- reset: always asks first, always restarts the SAME puzzle ----
     Opening the confirmation pauses the game (timer waits, board is
     veiled); cancelling resumes with board, hints and elapsed time
     completely untouched. */
  const confirmOverlay = element("confirm-overlay");
  element("btn-reset").addEventListener("click", function () {
    game.setPaused(true);
    confirmOverlay.classList.add("show");
  });
  element("confirm-no").addEventListener("click", function () {
    confirmOverlay.classList.remove("show");
    game.setPaused(false);
  });
  element("confirm-yes").addEventListener("click", function () {
    confirmOverlay.classList.remove("show");
    game.resetGame();
  });

  /* ---- keyboard: 1-9 place, Backspace/Delete erase, arrows move ----
     Only while the game view is on screen: the same keys typed on
     the landing page or the calendar must not reach a hidden board. */
  document.addEventListener("keydown", function (e) {
    if (Sudoku.Nav && Sudoku.Nav.currentView() !== "game") return;
    if (registerOverlay && registerOverlay.classList.contains("show")) return;
    if (e.key >= "1" && e.key <= "9") {
      game.placeNumber(parseInt(e.key, 10));
    } else if (e.key === "Backspace" || e.key === "Delete") {
      game.eraseCell();
    } else if (e.key.indexOf("Arrow") === 0) {
      let dr = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      let dc = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (dr !== 0 || dc !== 0) {
        /* moveSelection is a no-op until a cell is selected. */
        if (game.getState().selected >= 0) { game.moveSelection(dr, dc); e.preventDefault(); }
      }
    }
  });

  /* ---------- start ----------
     In the shell the game sits behind the landing menu, so the
     first puzzle is dealt lazily: nav.js calls Sudoku.bootGame()
     the first time the game view opens, and the timer only starts
     then. The landing page itself is labelled right away, in the
     stored language. */
  let booted = false;
  Sudoku.bootGame = function () {
    if (booted) return;
    booted = true;
    if (pendingDailyKey) startPendingDaily();
    else if (pendingPractice) {
      /* A Practice tap brought us here: Sudoku.enterGameView,
         which nav.js calls immediately after boot, deals the
         fresh practice puzzle — dealing one here too would waste
         it. */
    }
    else {
      /* The game view opened directly (a typed or bookmarked
         #/game): deal a practice round at the remembered
         practice difficulty. */
      game.newGame(difficultyChoice("practice"));
    }
    view.applyLanguage();
  };
  renderRegister();
  view.applyLanguage();
})();
