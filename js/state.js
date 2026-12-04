"use strict";
/* =====================================================================
   state.js — the game state and its actions. ONE owner: createGame()
   holds every piece of mutable state in a closure, and nothing
   outside this module mutates it. Handlers in app.js / drag.js call
   the explicit actions below; the view only reads through getState()
   and re-renders when the owner notifies it (subscribe). There are no
   top-level mutable globals.

   Rules that live here and nowhere else:
   - Judging happens ONLY when the board is completely filled: a full
     board matching the solution wins, anything else loses. A placed
     number is never compared to the solution during play.
   - An "error" highlight means one thing only — a duplicated number
     in a row or column (computed in refreshLines).
   - The green "done" highlight LATCHES (doneRows/doneCols): once a
     line has been completed it stays green for the rest of the game,
     even if Undo or Erase later empties one of its cells. The latch
     is deliberately NOT part of the undo snapshots, so Undo never
     switches it off; only a new game or a reset clears it.
   - Solve is a peek toggle whose snapshot DOES include the latch, so
     restoring the peek brings the player's exact highlights back.
   - A Daily round is a newGame with a date key: it is dealt from
     that date's seed (looked up through deps.dailySeedForKey at
     deal time — see newGame), tagged with the key, and a win on it
     reports the key through deps.onDailyWin so the app layer can
     mark the date finished. A Practice round has no key and deals
     fully random. Reset restarts the same puzzle either way, so a
     Daily round keeps its key across a reset.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const SIZE = Config.BOARD_SIZE, CELLS = Config.CELL_COUNT;

  function createGame(deps) {
    const audio = deps.audio;
    /* Daily wiring, supplied by app.js: how to turn a date key into
       that date's seed on this site, and what to do when a Daily
       round is won. Both are optional — the unit tests build games
       without them (or with spies) and Daily simply stays off. */
    const dailySeedForKey = deps.dailySeedForKey || null;
    const onDailyWin = deps.onDailyWin || null;

    /* ---- private state ---- */
    let difficulty = deps.initialDifficulty;
    /* The calendar date ("YYYY-MM-DD") this round belongs to, or
       null for a Practice round. Set at deal time only; resetGame
       deliberately leaves it alone (a reset restarts the SAME
       puzzle, so the round still belongs to its date). */
    let dailyKey = null;
    let solution = [], puzzle = [];        /* 9x9 grids from the generator */
    let board = [], given = [], notes = []; /* flat, 81 cells */
    let selected = -1, notesMode = false;
    let doneRows = freshLatch(), doneCols = freshLatch();
    let rowWrong = freshLatch(), colWrong = freshLatch();
    let hintsLeft = Config.MAX_HINTS, undoStack = [];
    let seconds = 0, timerId = null, paused = false, finished = false;
    let result = null; /* null | "win" | "lose" | "solved" */
    /* Solve-peek snapshot: the player's exact position, restored by
       the second Solve tap. */
    let solvePeek = false, preSolve = null;

    let changeListener = null, tickListener = null;

    function freshLatch() { return [false, false, false, false, false, false, false, false, false]; }
    function rowOf(i) { return Math.floor(i / SIZE); }
    function colOf(i) { return i % SIZE; }
    function solutionAt(i) { return solution[rowOf(i)][colOf(i)]; }

    /* Every action ends in emit(): line state is refreshed first (so
       the latch is always current), then the view re-renders once.
       Handlers never render piecemeal from scattered places. */
    function emit() { refreshLines(); if (changeListener) changeListener(); }

    /* Recompute which rows/columns contain a duplicate, and latch the
       green state of any line that is now complete and duplicate-free.
       Latching here — on every state change — is what makes the green
       survive later edits: this function only ever sets latch flags
       to true, never back to false. */
    function refreshLines() {
      for (let li = 0; li < SIZE; li++) {
        let rFull = true, cFull = true, rBad = false, cBad = false;
        let rSeen = {}, cSeen = {};
        for (let lj = 0; lj < SIZE; lj++) {
          let rv = board[li * SIZE + lj], cv = board[lj * SIZE + li];
          if (rv === 0) rFull = false;
          else { if (rSeen[rv]) rBad = true; rSeen[rv] = true; }
          if (cv === 0) cFull = false;
          else { if (cSeen[cv]) cBad = true; cSeen[cv] = true; }
        }
        rowWrong[li] = rBad; colWrong[li] = cBad;
        if (rFull && !rBad) doneRows[li] = true;
        if (cFull && !cBad) doneCols[li] = true;
      }
    }

    /* ---- timer ---- */
    function startTimer() {
      if (timerId) clearInterval(timerId);
      timerId = setInterval(function () {
        if (!paused && !finished) { seconds++; if (tickListener) tickListener(); }
      }, Config.TIMER_MS);
      if (tickListener) tickListener();
    }

    /* ---- undo snapshots ----
       Plain serialisable data (board values, note lists, hint count) —
       never live references into the state. The green latch is NOT in
       the snapshot, on purpose (see the header). */
    function snapshot() {
      return { board: board.slice(), notes: notes.map(function (a) { return a.slice(); }), hintsLeft: hintsLeft };
    }
    function pushHistory() {
      undoStack.push(snapshot());
      if (undoStack.length > Config.HISTORY_LIMIT) undoStack.shift();
    }

    /* ---- game flow ---- */
    /* newGame(diff) deals a Practice round: a fresh random puzzle.
       newGame(diff, dailyKey) deals a Daily round: the puzzle the
       date's seed fixes for this site (the seed mixes the date with
       the site's host — see daily.js), tagged with the date so a
       win can mark that date finished.
       WHY the seed is looked up here, at deal time, and not stored
       on the round: the difficulty bar re-deals a Daily round at a
       new difficulty through this same function, and looking the
       seed up from the key each time keeps every difficulty of a
       date reproducible from the one seed, with nothing extra to
       keep in step. A key the Daily module refuses to seed (not a
       real date) yields null and the round deals random, like
       Practice — unreachable in play, where only playable keys are
       dealt, but a safe degradation, never a throw.
       The difficulty is NOT persisted here: remembering it (per
       mode) is the app layer's job — it knows which mode the
       player came through; this owner only deals. */
    function newGame(diff, key) {
      difficulty = diff || difficulty;
      let seed = null;
      if (key && dailySeedForKey) {
        let found = dailySeedForKey(key);
        if (typeof found === "number" && isFinite(found)) seed = found;
      }
      dailyKey = key || null;
      let generated = Sudoku.Puzzle.generate(difficulty, seed);
      solution = generated.solution; puzzle = generated.puzzle;
      board = []; given = []; notes = []; undoStack = [];
      doneRows = freshLatch(); doneCols = freshLatch();
      for (let i = 0; i < CELLS; i++) {
        let v = puzzle[rowOf(i)][colOf(i)];
        board.push(v); given.push(v !== 0); notes.push([]);
      }
      selected = -1; hintsLeft = Config.MAX_HINTS; seconds = 0;
      finished = false; paused = false; notesMode = false;
      solvePeek = false; preSolve = null; result = null;
      startTimer(); emit();
    }

    /* Reset restarts THIS puzzle — it never deals a new game. A fresh
       game starts only by picking a difficulty. */
    function resetGame() {
      board = [];
      for (let i = 0; i < CELLS; i++) board.push(puzzle[rowOf(i)][colOf(i)]);
      notes = []; for (let j = 0; j < CELLS; j++) notes.push([]);
      undoStack = []; hintsLeft = Config.MAX_HINTS; seconds = 0;
      doneRows = freshLatch(); doneCols = freshLatch();
      finished = false; paused = false; selected = -1;
      solvePeek = false; preSolve = null; result = null;
      startTimer(); emit();
    }

    /* ---- end of game: judged only on a completely filled board ---- */
    function checkEnd() {
      for (let i = 0; i < CELLS; i++) if (board[i] === 0) return false;
      let matches = true;
      for (let j = 0; j < CELLS; j++) if (board[j] !== solutionAt(j)) { matches = false; break; }
      if (matches) winGame(); else loseGame();
      return true;
    }
    /* No end-of-game popup: the result is announced in the status line
       (the view reads `result`) so the finished board stays visible. */
    function winGame() {
      finished = true; result = "win"; emit(); audio.win();
      /* A won Daily round finishes its date: the app layer marks
         it done (Daily.markDone), which grays and disables that
         date on the calendar. Practice wins report nothing. */
      if (dailyKey && onDailyWin) onDailyWin(dailyKey);
    }
    function loseGame() { finished = true; result = "lose"; emit(); audio.wrong(); }

    /* ---- actions ---- */
    function selectCell(i) {
      if (paused || finished) return;
      selected = i; audio.tap(); emit();
    }
    /* Selection without the tap sound — used when a drag ends back on
       its own cell, and by placeAt/moveNumber which make their own
       placement sound. */
    function selectSilently(i) { selected = i; emit(); }
    function moveSelection(dr, dc) {
      if (selected < 0) return;
      let r = Math.max(0, Math.min(SIZE - 1, rowOf(selected) + dr));
      let c = Math.max(0, Math.min(SIZE - 1, colOf(selected) + dc));
      selected = r * SIZE + c; emit();
    }

    function clearPeerNotes(r, c, n) {
      for (let i = 0; i < CELLS; i++) {
        let rr = rowOf(i), cc = colOf(i);
        if (rr === r || cc === c ||
            (Math.floor(rr / Config.BOX_SIZE) === Math.floor(r / Config.BOX_SIZE) &&
             Math.floor(cc / Config.BOX_SIZE) === Math.floor(c / Config.BOX_SIZE))) {
          let k = notes[i].indexOf(n); if (k >= 0) notes[i].splice(k, 1);
        }
      }
    }

    function placeNumber(n) {
      if (selected < 0 || paused || finished || given[selected]) return;
      if (notesMode) {
        if (board[selected] !== 0) return;
        pushHistory();
        let arr = notes[selected], k = arr.indexOf(n);
        if (k >= 0) arr.splice(k, 1); else { arr.push(n); arr.sort(); }
        audio.tap(); emit(); return;
      }
      if (board[selected] === n) return;
      pushHistory();
      board[selected] = n; notes[selected] = [];
      audio.place();
      clearPeerNotes(rowOf(selected), colOf(selected), n);
      if (!checkEnd()) emit();
    }

    /* Drop path for drag: aim at a cell, then place. Dropping onto a
       given cell is an illegal drop — wrong sound, nothing changes. */
    function placeAt(idx, n) {
      if (idx < 0 || paused || finished) return false;
      if (given[idx]) { audio.wrong(); return false; }
      selected = idx;
      placeNumber(n);
      return true;
    }

    /* Drag a placed number from one cell to another. Dropping it back
       on its own cell just selects it; dropping onto a given cell is
       an illegal drop. */
    function moveNumber(fromIdx, toIdx) {
      if (fromIdx === toIdx) { selected = toIdx; emit(); return; }
      if (given[toIdx]) { audio.wrong(); return; }
      let n = board[fromIdx];
      if (!n) return;
      pushHistory();
      board[fromIdx] = 0; notes[fromIdx] = [];
      board[toIdx] = n; notes[toIdx] = [];
      selected = toIdx;
      audio.place();
      clearPeerNotes(rowOf(toIdx), colOf(toIdx), n);
      if (!checkEnd()) emit();
    }

    function eraseCell() {
      if (selected < 0 || paused || finished || given[selected]) return;
      if (board[selected] === 0 && notes[selected].length === 0) return;
      pushHistory();
      board[selected] = 0; notes[selected] = [];
      audio.tap(); emit();
    }
    /* Drag-to-pad erase: aim at the dragged cell, then erase it. */
    function eraseAt(idx) { selected = idx; eraseCell(); }

    function undo() {
      if (!undoStack.length || finished) return;
      let s = undoStack.pop();
      board = s.board; notes = s.notes; hintsLeft = s.hintsLeft;
      audio.tap(); emit();
    }

    function useHint() {
      if (hintsLeft <= 0 || paused || finished) return;
      let idx = selected;
      /* Prefer the selected cell when it needs help; otherwise help
         the first cell that is empty or wrong. */
      if (idx < 0 || given[idx] || board[idx] === solutionAt(idx)) {
        idx = -1;
        for (let i = 0; i < CELLS; i++) {
          if (board[i] !== solutionAt(i)) { idx = i; break; }
        }
        if (idx < 0) return;
      }
      pushHistory(); hintsLeft--; selected = idx;
      board[idx] = solutionAt(idx); notes[idx] = [];
      clearPeerNotes(rowOf(idx), colOf(idx), board[idx]);
      audio.place();
      if (!checkEnd()) emit();
    }

    function toggleNotesMode() {
      if (paused || finished) return;
      notesMode = !notesMode; audio.tap(); emit();
    }
    function setPaused(value) { paused = value; emit(); }
    function togglePause() {
      if (finished) return;
      paused = !paused; audio.tap(); emit();
    }

    /* Solve is a toggle. First tap: snapshot the player's exact board
       — numbers, notes, hints, selection, undo history, latched green
       lines and the current result — then fill every cell from the
       puzzle's one true solution, correcting any wrong numbers placed
       along the way. The game is locked while the solution shows.
       Second tap: restore the snapshot exactly and resume play and
       the timer from where the player left off, so they can practise. */
    function toggleSolve() {
      if (solvePeek) { restoreSolve(); return; }
      if (paused || finished) return;
      preSolve = {
        board: board.slice(),
        notes: notes.map(function (a) { return a.slice(); }),
        hintsLeft: hintsLeft,
        selected: selected,
        undoStack: undoStack.slice(),
        doneRows: doneRows.slice(),
        doneCols: doneCols.slice(),
        result: result
      };
      solvePeek = true;
      for (let i = 0; i < CELLS; i++) { board[i] = solutionAt(i); notes[i] = []; }
      selected = -1;
      finished = true; result = "solved";
      emit(); audio.win();
    }
    function restoreSolve() {
      if (!preSolve) { solvePeek = false; finished = false; result = null; emit(); return; }
      board = preSolve.board;
      notes = preSolve.notes;
      hintsLeft = preSolve.hintsLeft;
      selected = preSolve.selected;
      undoStack = preSolve.undoStack;
      doneRows = preSolve.doneRows;
      doneCols = preSolve.doneCols;
      result = preSolve.result;
      preSolve = null;
      solvePeek = false;
      finished = false;
      paused = false;
      audio.tap();
      emit();
    }

    return Object.freeze({
      /* wiring */
      subscribe: function (fn) { changeListener = fn; },
      onTick: function (fn) { tickListener = fn; if (fn) fn(); },
      /* read-only view of the state for view.js and drag.js — they
         must never write through this object */
      getState: function () {
        return {
          difficulty: difficulty, board: board, given: given, notes: notes,
          selected: selected, notesMode: notesMode,
          doneRows: doneRows, doneCols: doneCols,
          rowWrong: rowWrong, colWrong: colWrong,
          hintsLeft: hintsLeft, undoDepth: undoStack.length,
          seconds: seconds, paused: paused, finished: finished,
          solvePeek: solvePeek, result: result,
          /* The view drives the back arrow's target and the
             Continue button off these two: in a Daily round the
             arrow returns to the calendar (in Practice, to the
             menu), and a Daily WIN swaps the arrow for Continue. */
          dailyKey: dailyKey,
          isDailyWin: result === "win" && !!dailyKey
        };
      },
      /* actions */
      newGame: newGame, resetGame: resetGame,
      selectCell: selectCell, selectSilently: selectSilently, moveSelection: moveSelection,
      placeNumber: placeNumber, placeAt: placeAt, moveNumber: moveNumber,
      eraseCell: eraseCell, eraseAt: eraseAt,
      undo: undo, useHint: useHint,
      toggleNotesMode: toggleNotesMode, setPaused: setPaused, togglePause: togglePause,
      toggleSolve: toggleSolve
    });
  }

  Sudoku.createGame = createGame;
})();
