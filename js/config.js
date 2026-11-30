"use strict";
/* =====================================================================
   config.js — every named constant in one frozen object, plus the
   validated storage boundary.

   Why a frozen CONFIG: the web-development skill's rule is "name every
   number". A literal buried in game logic (3 hints, 200 undo steps, a
   9px drag threshold) is invisible to the next reader and impossible
   to tune in one place; here they all sit in one table.

   Why Storage validates: values in localStorage are input from
   outside the app — a stale or hostile value must never reach the
   game. Storage.get only ever returns a value from the caller's
   allowed list, otherwise the fallback. (Security gate, Nov 29 rule.)
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};

  Sudoku.Config = Object.freeze({
    BOARD_SIZE: 9,
    BOX_SIZE: 3,
    CELL_COUNT: 81,
    /* Difficulty is a data table: givens dealt per level. Fewer givens
       = harder puzzle; the generator's uniqueness check is what makes
       the low Expert count fair. */
    GIVENS: Object.freeze({ easy: 40, medium: 32, hard: 28, expert: 24 }),
    DIFFICULTIES: Object.freeze(["easy", "medium", "hard", "expert"]),
    MAX_HINTS: 3,
    /* Undo history cap: bounds memory no matter how long a game runs
       (bound the work, not just the input). */
    HISTORY_LIMIT: 200,
    /* The generator re-verifies each finished puzzle and regenerates
       if it is not uniquely solvable — but only this many times, so a
       pathological run can never loop forever. */
    GENERATE_ATTEMPTS: 20,
    /* Solution counting stops at 2: the generator only needs to know
       "exactly one" vs "more than one", and capping keeps the search
       tree small. */
    SOLUTION_LIMIT: 2,
    /* Pointer travel (px) before a press becomes a drag. Below this a
       press is a tap; above it the number lifts into a ghost. */
    DRAG_THRESHOLD_PX: 9,
    TIMER_MS: 1000,
    GHOST_SIZE_PX: 54,
    STORAGE_LANG_KEY: "sudoku-lang",
    STORAGE_DIFFICULTY_KEY: "sudoku-difficulty",
    DEFAULT_LANG: "en",
    DEFAULT_DIFFICULTY: "easy"
  });

  Sudoku.Storage = Object.freeze({
    /* Return the stored value only when it is a member of `allowed`;
       anything else (missing, tampered, from an older version) falls
       back. Never trust stored data. */
    get: function (key, allowed, fallback) {
      try {
        let value = localStorage.getItem(key);
        return allowed.indexOf(value) >= 0 ? value : fallback;
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { localStorage.setItem(key, value); } catch (e) { /* private mode: play on without persisting */ }
    }
  });
})();
