"use strict";
/* =====================================================================
   nav.js — shell navigation.

   The page hosts three views in one document — the landing menu,
   the Daily calendar, and the game — and hash routes pick the
   view: #/ -> menu, #/calendar -> calendar, #/game -> game, so
   the browser back button walks the same path the menu cards
   take. The game itself is booted lazily (Sudoku.bootGame,
   defined in app.js) the first time its view opens, so its timer
   only starts once the board is actually on screen — a player
   sitting on the landing page is not racing a hidden clock.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};

  const VIEWS = { main: "view-main", calendar: "view-calendar", game: "view-game" };
  const ROUTES = { "": "main", "/": "main", "/game": "game", "/calendar": "calendar" };

  let currentView = null;
  let gameBooted = false;

  /* The pure route lookup: strip the leading "#", look the path
     up in the route table, and fall back to the menu for anything
     unknown — an untrusted hash can name no view outside the
     table. WHY it is split out of routeFromHash and exposed: the
     unit tests need to pin the route table (including that
     fallback) without navigating the page away, which reading the
     live location.hash would do. */
  function routeForHash(hash) {
    let path = String(hash == null ? "" : hash).replace(/^#/, "");
    return ROUTES[path] || "main";
  }
  function routeFromHash() {
    return routeForHash(window.location.hash);
  }
  Sudoku.Nav = Object.freeze({
    routeForHash: routeForHash,
    currentView: function () { return currentView; }
  });

  function pauseGameIfRunning() {
    /* Leaving the game mid-round: tap the game's own pause button
       so the timer waits while the player is in the menu. The
       button carries the is-paused class exactly when the game is
       already paused (the reset confirmation pauses through the
       same state), and the game's togglePause already refuses to
       pause a finished game, so the click is safe in every state. */
    let pauseButton = document.getElementById("btn-pause");
    if (pauseButton && !pauseButton.classList.contains("is-paused")) pauseButton.click();
  }

  function showView(name) {
    /* Registration gate: entering the game or the calendar — by
       menu card, browser history or a typed hash — requires a
       registered name on this device. While none is saved, the
       gate (app.js) opens the register popup on the menu and the
       player stays there; saving a name resumes the trip to the
       view they asked for. */
    if ((name === "game" || name === "calendar") && Sudoku.requireRegistration &&
        Sudoku.requireRegistration(name === "game" ? { type: "practice" } : { type: "calendar" })) {
      if (window.location.hash !== "#/") window.location.hash = "#/";
      name = "main";
    }
    if (currentView === "game" && name !== "game" && gameBooted) pauseGameIfRunning();
    currentView = name;
    Object.keys(VIEWS).forEach(function (key) {
      let section = document.getElementById(VIEWS[key]);
      if (section) section.classList.toggle("hidden", key !== name);
    });
    if (name === "calendar" && Sudoku.CalendarView) Sudoku.CalendarView.showCalendar();
    if (name === "game") {
      if (!gameBooted) {
        gameBooted = true;
        if (Sudoku.bootGame) Sudoku.bootGame();
      }
      /* A calendar tap may be carrying a Daily date with it, and a
         menu tap a fresh-practice request: hand them to the game
         now that its view is open. */
      if (Sudoku.enterGameView) Sudoku.enterGameView();
    }
    window.scrollTo(0, 0);
  }

  window.addEventListener("hashchange", function () { showView(routeFromHash()); });
  showView(routeFromHash());
})();
