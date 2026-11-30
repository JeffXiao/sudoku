"use strict";
/* =====================================================================
   app.js — wiring and bootstrap. Creates the audio engine, the game
   (the one state owner), the view and the drag machine, connects them
   (game → view renders; tick → clock only), and binds the toolbar,
   the difficulty bar, the reset confirmation and the keyboard.

   Handlers here never reach into game state: they call the game's
   explicit actions and let the owner's notification re-render.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const Storage = Sudoku.Storage;
  const audio = Sudoku.Audio;

  /* The stored difficulty is validated against the known list at the
     boundary — anything else falls back to Easy. */
  const initialDifficulty = Storage.get(
    Config.STORAGE_DIFFICULTY_KEY, Config.DIFFICULTIES, Config.DEFAULT_DIFFICULTY);

  const game = Sudoku.createGame({ audio: audio, initialDifficulty: initialDifficulty });
  const view = Sudoku.createView({ game: game, audio: audio });
  Sudoku.createDrag({ game: game, boardEl: view.boardEl, padEl: view.padEl });

  game.subscribe(view.render);
  game.onTick(view.renderTimer);

  /* ---- difficulty bar (delegated: one listener for all four) ---- */
  document.getElementById("diff-bar").addEventListener("click", function (e) {
    let btn = e.target.closest("[data-diff]");
    if (!btn) return;
    audio.tap();
    game.newGame(btn.dataset.diff);
  });

  /* ---- controls row ---- */
  document.getElementById("btn-undo").addEventListener("click", function () { game.undo(); });
  document.getElementById("btn-hint").addEventListener("click", function () { game.useHint(); });
  document.getElementById("btn-notes").addEventListener("click", function () { game.toggleNotesMode(); });
  document.getElementById("btn-solve").addEventListener("click", function () {
    let s = game.getState();
    if (s.finished && !s.solvePeek) return; /* a finished game stays finished */
    game.setPaused(false);
    game.toggleSolve();
  });

  /* ---- top bar ---- */
  document.getElementById("btn-sound").addEventListener("click", function () {
    let on = audio.toggle();
    view.render(); /* swap the speaker icon via its state class */
    if (on) audio.tap();
  });
  document.getElementById("btn-pause").addEventListener("click", function () { game.togglePause(); });
  document.getElementById("pause-veil").addEventListener("click", function () { game.setPaused(false); });

  /* ---- reset: always asks first, always restarts the SAME puzzle ----
     Opening the confirmation pauses the game (timer waits, board is
     veiled); cancelling resumes with board, hints and elapsed time
     completely untouched. */
  const confirmOverlay = document.getElementById("confirm-overlay");
  document.getElementById("btn-reset").addEventListener("click", function () {
    game.setPaused(true);
    confirmOverlay.classList.add("show");
  });
  document.getElementById("confirm-no").addEventListener("click", function () {
    confirmOverlay.classList.remove("show");
    game.setPaused(false);
  });
  document.getElementById("confirm-yes").addEventListener("click", function () {
    confirmOverlay.classList.remove("show");
    game.resetGame();
  });

  /* ---- keyboard: 1-9 place, Backspace/Delete erase, arrows move ---- */
  document.addEventListener("keydown", function (e) {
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

  /* ---- go ----
     Deal the game FIRST, then apply the language. applyLanguage()
     ends in a full render(), and render() reads all 81 cells of game
     state — before the first newGame() those arrays are still empty,
     so rendering first throws (notes[i] is undefined) and the throw
     would stop this script before any puzzle is ever dealt. */
  game.newGame(initialDifficulty);
  view.applyLanguage();
})();
