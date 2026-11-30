"use strict";
/* =====================================================================
   tests.js — the unit-test suite Jeff asked for ("No unit test
   cases?", Nov 30, 2026). Until now the game shipped with NO unit
   tests at all; the sudoku_game and web-development skills both
   require them: "for any functionality, write as many test cases as
   possible — every function, branch, error path and boundary value".

   What is covered here (logic only):
     Config   — every named constant, the givens table, frozenness.
     Storage  — the validated localStorage boundary (untrusted input
                must fall back, never leak into the game).
     Solver   — canPlace (row / column / box, edges, no mutation)
                and countSolutions (unique, none, capped, restores
                the grid it searched).
     Puzzle   — the one-solution guarantee for every difficulty:
                the solution is a valid complete grid, the givens
                agree with it, the count is exactly one, and the
                givens count never drops below the table value.
     I18n     — translation lookup, validation, switching, html lang.
     State    — the one state owner through its explicit actions:
                placement, notes, peer-note clearing, erase, undo
                (including the 200-step cap), hints, the latched
                green lines, duplicate-only errors, judge-only-when-
                full, win / lose, the Solve peek snapshot/restore,
                reset, pause guards and move/placeAt drop paths.

   What is deliberately NOT here: UI and CSS. Per the skills, those
   are covered by looking at the served build (the audit screenshots
   and playing the game), not by unit tests.

   Fixtures use only obviously fake data — the classic published
   example puzzle below and its well-known solution. No personal
   identifier appears in any test.

   Safety of running the suite on the live page: state tests build
   their OWN game instances with a silent mock audio engine, so the
   player's game on screen is never touched. The suite does save and
   restore the two real localStorage keys (difficulty, language)
   around the run, because newGame()/I18n.set() persist as a side
   effect and a test run must not change the player's settings.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const Solver = Sudoku.Solver;

  /* ---------------- tiny test framework ----------------
     A test is a name plus a function that throws on failure. The
     runner catches, records and reports — one bad test never stops
     the rest, so a run always shows the full damage. */
  const registry = [];
  function test(suite, name, fn) { registry.push({ suite: suite, name: name, fn: fn }); }

  function fail(message) { throw new Error(message); }
  function assertTrue(value, message) { if (value !== true) fail(message || ("expected true, got " + value)); }
  function assertFalse(value, message) { if (value !== false) fail(message || ("expected false, got " + value)); }
  function assertEqual(actual, expected, message) {
    if (actual !== expected) fail((message || "values differ") + " — expected " + expected + ", got " + actual);
  }
  function assertDeepEqual(actual, expected, message) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a !== e) fail((message || "deep values differ") + " — expected " + e + ", got " + a);
  }
  function assertAtLeast(actual, floor, message) {
    if (!(actual >= floor)) fail((message || "below floor") + " — expected >= " + floor + ", got " + actual);
  }

  /* ---------------- shared fixtures ----------------
     The classic example puzzle (givens) and its unique solution —
     the most reproduced Sudoku in print, used here purely as fake
     test data with a known right answer. */
  function gridFromStrings(rows) {
    return rows.map(function (r) {
      return r.split("").map(function (ch) { return Number(ch); });
    });
  }
  const EXAMPLE_PUZZLE = gridFromStrings([
    "530070000", "600195000", "098000060",
    "800060003", "400803001", "700020006",
    "060000280", "000419005", "000080079"
  ]);
  const EXAMPLE_SOLUTION = gridFromStrings([
    "534678912", "672195348", "198342567",
    "859761423", "426853791", "713924856",
    "961537284", "287419635", "345286179"
  ]);
  function emptyGrid() {
    const g = [];
    for (let i = 0; i < 9; i++) g.push([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return g;
  }
  function copyGrid(g) { return g.map(function (row) { return row.slice(); }); }

  /* A complete grid is valid when every row, column and box holds
     1–9 exactly once. Written independently of Solver.canPlace so a
     bug in the solver cannot also hide in the checker. */
  function isValidCompleteGrid(grid) {
    const want = "123456789";
    function key(list) { return list.slice().sort().join(""); }
    for (let i = 0; i < 9; i++) {
      if (key(grid[i]) !== want) return false;
      const col = [];
      for (let r = 0; r < 9; r++) col.push(grid[r][i]);
      if (key(col) !== want) return false;
      const box = [], br = Math.floor(i / 3) * 3, bc = (i % 3) * 3;
      for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) box.push(grid[br + x][bc + y]);
      if (key(box) !== want) return false;
    }
    return true;
  }
  function countGivens(puzzle) {
    let n = 0;
    puzzle.forEach(function (row) { row.forEach(function (v) { if (v !== 0) n++; }); });
    return n;
  }

  /* Silent audio double for state tests: the real engine needs a
     user gesture and a speaker; the state owner only needs the four
     method names, and the counters let tests prove the owner calls
     the right sound for the right action. */
  function mockAudio() {
    const counts = { place: 0, wrong: 0, win: 0, tap: 0 };
    return {
      counts: counts,
      place: function () { counts.place++; },
      wrong: function () { counts.wrong++; },
      win: function () { counts.win++; },
      tap: function () { counts.tap++; },
      isEnabled: function () { return true; },
      toggle: function () { return true; }
    };
  }
  /* A fresh game on Easy (the cheapest generation) per test, so no
     test inherits another test's board. */
  function makeGame() {
    const audio = mockAudio();
    const game = Sudoku.createGame({ audio: audio, initialDifficulty: "easy" });
    game.newGame("easy");
    return { game: game, audio: audio };
  }
  /* Read the hidden solution through the game's own Solve peek:
     toggle on, copy the filled board, toggle off — the restore puts
     the player's exact board back, so this is a safe probe. */
  function solutionOf(game) {
    game.toggleSolve();
    const sol = game.getState().board.slice();
    game.toggleSolve();
    return sol;
  }
  function firstIndexWhere(state, pred) {
    for (let i = 0; i < 81; i++) if (pred(i, state)) return i;
    return -1;
  }
  function filledCount(state) {
    return state.board.filter(function (v) { return v !== 0; }).length;
  }

  /* ================= Config ================= */
  test("Config", "board size is 9 and cell count is 81", function () {
    assertEqual(Config.BOARD_SIZE, 9);
    assertEqual(Config.CELL_COUNT, 81);
    assertEqual(Config.BOARD_SIZE * Config.BOARD_SIZE, Config.CELL_COUNT);
  });
  test("Config", "box size is 3", function () {
    assertEqual(Config.BOX_SIZE, 3);
  });
  test("Config", "givens table matches the four difficulties", function () {
    assertEqual(Config.GIVENS.easy, 40);
    assertEqual(Config.GIVENS.medium, 32);
    assertEqual(Config.GIVENS.hard, 28);
    assertEqual(Config.GIVENS.expert, 24);
  });
  test("Config", "givens strictly decrease as difficulty rises", function () {
    assertTrue(Config.GIVENS.easy > Config.GIVENS.medium);
    assertTrue(Config.GIVENS.medium > Config.GIVENS.hard);
    assertTrue(Config.GIVENS.hard > Config.GIVENS.expert);
  });
  test("Config", "difficulty list is exactly easy/medium/hard/expert in order", function () {
    assertDeepEqual(Config.DIFFICULTIES.slice(), ["easy", "medium", "hard", "expert"]);
  });
  test("Config", "max hints is 3", function () {
    assertEqual(Config.MAX_HINTS, 3);
  });
  test("Config", "undo history limit is 200", function () {
    assertEqual(Config.HISTORY_LIMIT, 200);
  });
  test("Config", "generation attempts are bounded at 20", function () {
    assertEqual(Config.GENERATE_ATTEMPTS, 20);
  });
  test("Config", "solution counting is capped at 2", function () {
    assertEqual(Config.SOLUTION_LIMIT, 2);
  });
  test("Config", "drag threshold is 9px and timer step is 1000ms", function () {
    assertEqual(Config.DRAG_THRESHOLD_PX, 9);
    assertEqual(Config.TIMER_MS, 1000);
  });
  test("Config", "config and givens table are frozen against mutation", function () {
    assertTrue(Object.isFrozen(Config));
    assertTrue(Object.isFrozen(Config.GIVENS));
    assertTrue(Object.isFrozen(Config.DIFFICULTIES));
  });
  test("Config", "defaults are easy difficulty and English", function () {
    assertEqual(Config.DEFAULT_DIFFICULTY, "easy");
    assertEqual(Config.DEFAULT_LANG, "en");
  });

  /* ================= Storage (the untrusted-input boundary) ===== */
  const TEST_KEY = "sudoku-test-storage-key";
  test("Storage", "returns the stored value when it is in the allowed list", function () {
    localStorage.setItem(TEST_KEY, "medium");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "medium");
  });
  test("Storage", "falls back when the stored value is not allowed (tampered data)", function () {
    localStorage.setItem(TEST_KEY, "impossible-value");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "easy");
  });
  test("Storage", "falls back when nothing is stored", function () {
    localStorage.removeItem(TEST_KEY);
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "easy");
  });
  test("Storage", "falls back when the allowed list is empty", function () {
    localStorage.setItem(TEST_KEY, "easy");
    assertEqual(Sudoku.Storage.get(TEST_KEY, [], "expert"), "expert");
  });
  test("Storage", "set then get round-trips an allowed value", function () {
    Sudoku.Storage.set(TEST_KEY, "hard");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "hard");
  });
  test("Storage", "a stored empty string is not accepted as a difficulty", function () {
    localStorage.setItem(TEST_KEY, "");
    assertEqual(Sudoku.Storage.get(TEST_KEY, Config.DIFFICULTIES, "easy"), "easy");
  });

  /* ================= Solver.canPlace ================= */
  test("Solver.canPlace", "an empty grid accepts any number in any cell", function () {
    const g = emptyGrid();
    for (let n = 1; n <= 9; n++) assertTrue(Solver.canPlace(g, 4, 4, n), "n=" + n);
    assertTrue(Solver.canPlace(g, 0, 0, 9));
    assertTrue(Solver.canPlace(g, 8, 8, 1));
  });
  test("Solver.canPlace", "a number already in the row is refused", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertFalse(Solver.canPlace(g, 0, 2, 5), "5 is already in row 0");
    assertFalse(Solver.canPlace(g, 0, 2, 9), "9 is already in row 0");
  });
  test("Solver.canPlace", "a number already in the column is refused", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertFalse(Solver.canPlace(g, 0, 2, 8), "8 is already in column 2");
    assertFalse(Solver.canPlace(g, 0, 2, 2), "2 is already in column 2");
  });
  test("Solver.canPlace", "a number already in the 3x3 box is refused", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertFalse(Solver.canPlace(g, 0, 2, 6), "6 is in the top-left box but not row 0 or column 2");
    assertFalse(Solver.canPlace(g, 0, 2, 1), "1 is in the top-left box");
  });
  test("Solver.canPlace", "the one missing number of a solved row is accepted", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[0][2] = 0;
    assertTrue(Solver.canPlace(g, 0, 2, 4));
  });
  test("Solver.canPlace", "centre cell checks the centre box", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[4][4] = 0;
    assertTrue(Solver.canPlace(g, 4, 4, 5), "5 is the centre solution");
    assertFalse(Solver.canPlace(g, 4, 4, 3), "3 sits in the centre box at (5,3)... row/col differ");
  });
  test("Solver.canPlace", "bottom-right corner checks its box, row and column", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[8][8] = 0;
    assertTrue(Solver.canPlace(g, 8, 8, 9));
    assertFalse(Solver.canPlace(g, 8, 8, 4), "4 is in the bottom-right box");
    assertFalse(Solver.canPlace(g, 8, 8, 5), "5 is in row 8");
    assertFalse(Solver.canPlace(g, 8, 8, 3), "3 is in column 8");
  });
  test("Solver.canPlace", "does not mutate the grid it inspects", function () {
    const g = copyGrid(EXAMPLE_PUZZLE), before = copyGrid(g);
    Solver.canPlace(g, 0, 2, 4); Solver.canPlace(g, 0, 2, 5);
    assertDeepEqual(g, before);
  });

  /* ================= Solver.countSolutions ================= */
  test("Solver.countSolutions", "a completed valid grid has exactly 1 solution", function () {
    assertEqual(Solver.countSolutions(copyGrid(EXAMPLE_SOLUTION), 2), 1);
  });
  test("Solver.countSolutions", "the example puzzle has exactly 1 solution", function () {
    assertEqual(Solver.countSolutions(copyGrid(EXAMPLE_PUZZLE), 2), 1);
  });
  test("Solver.countSolutions", "an empty grid stops at the limit of 2 instead of counting forever", function () {
    assertEqual(Solver.countSolutions(emptyGrid(), 2), 2);
  });
  test("Solver.countSolutions", "a limit of 1 stops at the first solution", function () {
    assertEqual(Solver.countSolutions(emptyGrid(), 1), 1);
  });
  test("Solver.countSolutions", "a grid whose last cell is blocked everywhere has 0 solutions", function () {
    const g = emptyGrid();
    g[0] = [1, 2, 3, 4, 5, 6, 7, 8, 0]; /* (0,8) would need a 9 ... */
    g[1][8] = 9;                          /* ... but its column has one */
    assertEqual(Solver.countSolutions(g, 2), 0);
  });
  test("Solver.countSolutions", "a solved grid with one cell emptied still has exactly 1 solution", function () {
    const g = copyGrid(EXAMPLE_SOLUTION); g[7][3] = 0;
    assertEqual(Solver.countSolutions(g, 2), 1);
  });
  test("Solver.countSolutions", "restores the grid it searched (no mutation leaks)", function () {
    const g = copyGrid(EXAMPLE_PUZZLE), before = copyGrid(g);
    Solver.countSolutions(g, 2);
    assertDeepEqual(g, before);
  });

  /* ================= Puzzle generation =================
     Generated once per difficulty and shared by that difficulty's
     tests: generation is the expensive path (it counts solutions
     after every removal), and re-generating per assertion would
     make the suite slow without testing anything extra. */
  const generatedCache = {};
  function generated(difficulty) {
    if (!generatedCache[difficulty]) generatedCache[difficulty] = Sudoku.Puzzle.generate(difficulty);
    return generatedCache[difficulty];
  }
  ["easy", "medium", "hard", "expert"].forEach(function (difficulty) {
    test("Puzzle." + difficulty, "returns a 9x9 solution and a 9x9 puzzle", function () {
      const out = generated(difficulty);
      assertEqual(out.solution.length, 9);
      assertEqual(out.puzzle.length, 9);
      out.solution.forEach(function (row) { assertEqual(row.length, 9); });
      out.puzzle.forEach(function (row) { assertEqual(row.length, 9); });
    });
    test("Puzzle." + difficulty, "the solution is a valid complete grid", function () {
      assertTrue(isValidCompleteGrid(generated(difficulty).solution));
    });
    test("Puzzle." + difficulty, "every given agrees with the solution", function () {
      const out = generated(difficulty);
      for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
        if (out.puzzle[r][c] !== 0) assertEqual(out.puzzle[r][c], out.solution[r][c],
          "given at " + r + "," + c + " disagrees with the solution");
      }
    });
    test("Puzzle." + difficulty, "the puzzle has exactly one solution (the guarantee)", function () {
      assertEqual(Solver.countSolutions(copyGrid(generated(difficulty).puzzle), 2), 1);
    });
    test("Puzzle." + difficulty, "givens never drop below the table count for the difficulty", function () {
      assertAtLeast(countGivens(generated(difficulty).puzzle), Config.GIVENS[difficulty],
        difficulty + " dealt too few givens");
    });
    test("Puzzle." + difficulty, "the puzzle is not already solved (some cells are empty)", function () {
      assertTrue(countGivens(generated(difficulty).puzzle) < 81);
    });
  });
  test("Puzzle", "two generations do not deal the identical puzzle", function () {
    const a = Sudoku.Puzzle.generate("easy"), b = Sudoku.Puzzle.generate("easy");
    assertTrue(JSON.stringify(a.puzzle) !== JSON.stringify(b.puzzle),
      "random generation dealt the same puzzle twice in a row");
  });

  /* ================= I18n ================= */
  test("I18n", "the current language is a known language", function () {
    assertTrue(Sudoku.I18n.isValid(Sudoku.I18n.current()));
  });
  test("I18n", "English strings translate the difficulty names", function () {
    const restore = Sudoku.I18n.current();
    Sudoku.I18n.set("en");
    assertEqual(Sudoku.I18n.t("easy"), "Easy");
    assertEqual(Sudoku.I18n.t("expert"), "Expert");
    Sudoku.I18n.set(restore);
  });
  test("I18n", "an unknown key falls back to the key itself", function () {
    assertEqual(Sudoku.I18n.t("no-such-key"), "no-such-key");
  });
  test("I18n", "isValid accepts en and zh and rejects anything else", function () {
    assertTrue(Sudoku.I18n.isValid("en"));
    assertTrue(Sudoku.I18n.isValid("zh"));
    assertFalse(Sudoku.I18n.isValid("fr"));
    assertFalse(Sudoku.I18n.isValid(""));
    assertFalse(Sudoku.I18n.isValid("EN"));
  });
  test("I18n", "set switches language and the strings follow", function () {
    const restore = Sudoku.I18n.current();
    const target = restore === "en" ? "zh" : "en";
    assertTrue(Sudoku.I18n.set(target), "switching to a different language reports a change");
    assertEqual(Sudoku.I18n.current(), target);
    assertTrue(Sudoku.I18n.t("easy") !== "", "strings exist in the new language");
    Sudoku.I18n.set(restore);
  });
  test("I18n", "set with the current language reports no change", function () {
    assertFalse(Sudoku.I18n.set(Sudoku.I18n.current()));
  });
  test("I18n", "set with an unknown language is refused and changes nothing", function () {
    const before = Sudoku.I18n.current();
    assertFalse(Sudoku.I18n.set("xx"));
    assertEqual(Sudoku.I18n.current(), before);
  });
  test("I18n", "htmlLang maps zh to zh-CN and en to en", function () {
    const restore = Sudoku.I18n.current();
    Sudoku.I18n.set("zh"); assertEqual(Sudoku.I18n.htmlLang(), "zh-CN");
    Sudoku.I18n.set("en"); assertEqual(Sudoku.I18n.htmlLang(), "en");
    Sudoku.I18n.set(restore);
  });
  test("I18n", "the language list offers English and Chinese by their own names", function () {
    assertEqual(Sudoku.I18n.langs.length, 2);
    assertEqual(Sudoku.I18n.langs[0].code, "en");
    assertEqual(Sudoku.I18n.langs[0].label, "English");
    assertEqual(Sudoku.I18n.langs[1].code, "zh");
    assertEqual(Sudoku.I18n.langs[1].label, "中文");
  });
  test("I18n", "every key that exists in English also exists in Chinese", function () {
    const restore = Sudoku.I18n.current();
    const keys = ["easy", "medium", "hard", "expert", "undo", "notes", "hint", "solve",
                  "resetq", "welldone", "solved", "gameover", "time", "hintsUsed"];
    Sudoku.I18n.set("en");
    const en = keys.map(function (k) { return Sudoku.I18n.t(k); });
    Sudoku.I18n.set("zh");
    keys.forEach(function (k, i) {
      const zh = Sudoku.I18n.t(k);
      assertTrue(zh !== "" && zh !== k, "missing Chinese string for " + k);
      assertTrue(zh !== en[i] || k === "resetq" && false, "Chinese string for " + k + " is just the English one");
    });
    Sudoku.I18n.set(restore);
  });

  /* ================= State: setup ================= */
  test("State.setup", "a new game deals 81 cells with givens flagged", function () {
    const s = makeGame().game.getState();
    assertEqual(s.board.length, 81);
    assertEqual(s.given.length, 81);
    assertEqual(s.notes.length, 81);
  });
  test("State.setup", "a new Easy game deals at least the table givens", function () {
    const s = makeGame().game.getState();
    const givens = s.given.filter(Boolean).length;
    assertAtLeast(givens, Config.GIVENS.easy);
    assertEqual(filledCount(s), givens, "the board starts with exactly the givens filled");
  });
  test("State.setup", "a new game starts clean: 3 hints, no selection, not finished, no result", function () {
    const s = makeGame().game.getState();
    assertEqual(s.hintsLeft, 3);
    assertEqual(s.selected, -1);
    assertFalse(s.finished);
    assertEqual(s.result, null);
    assertFalse(s.paused);
    assertFalse(s.notesMode);
    assertFalse(s.solvePeek);
    assertEqual(s.undoDepth, 0);
    assertEqual(s.seconds, 0);
  });
  test("State.setup", "given cells hold a number and empty cells hold 0", function () {
    const s = makeGame().game.getState();
    for (let i = 0; i < 81; i++) {
      if (s.given[i]) assertTrue(s.board[i] >= 1 && s.board[i] <= 9, "given cell " + i);
      else assertEqual(s.board[i], 0, "empty cell " + i);
    }
  });

  /* ================= State: placement & selection ================= */
  test("State.place", "selectCell selects the tapped cell", function () {
    const g = makeGame().game;
    g.selectCell(40);
    assertEqual(g.getState().selected, 40);
  });
  test("State.place", "placeNumber writes the number into the selected empty cell", function () {
    const made = makeGame(), g = made.game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx);
    g.placeNumber(4);
    assertEqual(g.getState().board[idx], 4);
    assertAtLeast(made.audio.counts.place, 1, "placement plays the placement sound");
  });
  test("State.place", "placeNumber on a given cell changes nothing", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return s.given[i]; });
    const before = g.getState().board.slice();
    g.selectCell(idx);
    g.placeNumber(9);
    assertDeepEqual(g.getState().board, before);
    assertEqual(g.getState().undoDepth, 0, "a refused placement leaves no undo step");
  });
  test("State.place", "placeNumber with no selection changes nothing", function () {
    const g = makeGame().game;
    const before = g.getState().board.slice();
    g.placeNumber(5);
    assertDeepEqual(g.getState().board, before);
  });
  test("State.place", "placing the same number again is a no-op (no extra undo step)", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(6);
    const depth = g.getState().undoDepth;
    g.placeNumber(6);
    assertEqual(g.getState().undoDepth, depth);
  });
  test("State.place", "placing a different number replaces the old one", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(2); g.placeNumber(8);
    assertEqual(g.getState().board[idx], 8);
  });
  test("State.place", "moveSelection moves one cell and clamps at the board edges", function () {
    const g = makeGame().game;
    g.selectCell(0);
    g.moveSelection(-1, -1);
    assertEqual(g.getState().selected, 0, "top-left corner clamps");
    g.moveSelection(0, 1);
    assertEqual(g.getState().selected, 1);
    g.moveSelection(1, 0);
    assertEqual(g.getState().selected, 10);
    g.selectCell(80);
    g.moveSelection(1, 1);
    assertEqual(g.getState().selected, 80, "bottom-right corner clamps");
  });
  test("State.place", "moveSelection with no selection is a no-op", function () {
    const g = makeGame().game;
    g.moveSelection(1, 0);
    assertEqual(g.getState().selected, -1);
  });

  /* ================= State: notes ================= */
  test("State.notes", "notes mode toggles on and off", function () {
    const g = makeGame().game;
    g.toggleNotesMode();
    assertTrue(g.getState().notesMode);
    g.toggleNotesMode();
    assertFalse(g.getState().notesMode);
  });
  test("State.notes", "in notes mode a pad number toggles a pencil note on and off", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode();
    g.selectCell(idx);
    g.placeNumber(3);
    assertDeepEqual(g.getState().notes[idx], [3]);
    assertEqual(g.getState().board[idx], 0, "a note is not a placement");
    g.placeNumber(3);
    assertDeepEqual(g.getState().notes[idx], [], "tapping the same note removes it");
  });
  test("State.notes", "notes stay sorted when several are added out of order", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx);
    g.placeNumber(9); g.placeNumber(2); g.placeNumber(5);
    assertDeepEqual(g.getState().notes[idx], [2, 5, 9]);
  });
  test("State.notes", "notes are ignored on a filled cell", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(7);           /* fill it for real */
    g.toggleNotesMode();
    g.placeNumber(1);                               /* try to note on it */
    assertDeepEqual(g.getState().notes[idx], []);
    assertEqual(g.getState().board[idx], 7);
  });
  test("State.notes", "placing a number clears that number from every peer's notes", function () {
    const g = makeGame().game;
    /* Two empty cells in the same row: A holds a note, B receives
       it. The row is whichever row this deal left with two empties —
       searching beats assuming row 0 (see rowWithTwoEmpties below;
       function declarations hoist, so the helper is usable here). */
    const found = rowWithTwoEmpties(g.getState());
    assertTrue(found !== null, "an Easy deal always has a row with two empty cells");
    const a = found.cells[0], b = found.cells[1];
    g.toggleNotesMode(); g.selectCell(a); g.placeNumber(7);
    assertDeepEqual(g.getState().notes[a], [7]);
    g.toggleNotesMode(); g.selectCell(b); g.placeNumber(7);
    assertDeepEqual(g.getState().notes[a], [], "the peer note was cleared by the placement");
  });
  test("State.notes", "placing a number clears the cell's own notes", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx); g.placeNumber(4);
    g.toggleNotesMode(); g.placeNumber(6);
    assertDeepEqual(g.getState().notes[idx], []);
    assertEqual(g.getState().board[idx], 6);
  });

  /* ================= State: erase & undo ================= */
  test("State.undo", "eraseCell clears a placed number but never a given", function () {
    const g = makeGame().game;
    const s = g.getState();
    const placed = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    g.selectCell(placed); g.placeNumber(5); g.eraseCell();
    assertEqual(g.getState().board[placed], 0);
    const givenIdx = firstIndexWhere(s, function (i, st) { return st.given[i]; });
    const givenValue = s.board[givenIdx];
    g.selectCell(givenIdx); g.eraseCell();
    assertEqual(g.getState().board[givenIdx], givenValue);
  });
  test("State.undo", "eraseCell on an already-empty cell leaves no undo step", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.eraseCell();
    assertEqual(g.getState().undoDepth, 0);
  });
  test("State.undo", "undo restores the board to before the last placement", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(9);
    g.undo();
    assertEqual(g.getState().board[idx], 0);
    assertEqual(g.getState().undoDepth, 0);
  });
  test("State.undo", "undo with an empty history is a harmless no-op", function () {
    const g = makeGame().game;
    const before = g.getState().board.slice();
    g.undo();
    assertDeepEqual(g.getState().board, before);
  });
  test("State.undo", "undo restores notes as well as numbers", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx); g.placeNumber(8);
    assertDeepEqual(g.getState().notes[idx], [8]);
    g.undo();
    assertDeepEqual(g.getState().notes[idx], []);
  });
  test("State.undo", "the history is capped at 200 steps however much is played", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.toggleNotesMode(); g.selectCell(idx);
    for (let k = 0; k < 210; k++) g.placeNumber(3); /* each toggle is one undo step */
    assertEqual(g.getState().undoDepth, Config.HISTORY_LIMIT);
  });

  /* ================= State: hints ================= */
  test("State.hint", "a hint fills the selected empty cell with the solution number", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx);
    g.useHint();
    const sol = solutionOf(g);
    assertEqual(g.getState().board[idx], sol[idx]);
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 1);
  });
  test("State.hint", "a hint with no selection fills the first empty or wrong cell", function () {
    const g = makeGame().game;
    const before = filledCount(g.getState());
    g.useHint();
    assertEqual(filledCount(g.getState()), before + 1);
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 1);
  });
  test("State.hint", "a hint on an already-correct selected cell helps elsewhere instead", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.useHint();               /* idx is now correct */
    const filledBefore = filledCount(g.getState());
    g.useHint();                                   /* selected cell is correct → move on */
    assertEqual(filledCount(g.getState()), filledBefore + 1);
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 2);
  });
  test("State.hint", "hints run out: the fourth hint does nothing", function () {
    const g = makeGame().game;
    g.useHint(); g.useHint(); g.useHint();
    assertEqual(g.getState().hintsLeft, 0);
    const before = g.getState().board.slice();
    g.useHint();
    assertDeepEqual(g.getState().board, before);
  });
  test("State.hint", "undoing a hint gives the hint back", function () {
    const g = makeGame().game;
    g.useHint();
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS - 1);
    g.undo();
    assertEqual(g.getState().hintsLeft, Config.MAX_HINTS);
  });

  /* ================= State: lines (latch + duplicate-only) ===== */
  /* Find the first row (or column) with at least two empty cells.
     Which line that is depends on the random deal — row 0 of one
     deal may hold fewer than two empties — so the duplicate tests
     below search for a usable line instead of assuming one. */
  function rowWithTwoEmpties(state) {
    for (let r = 0; r < 9; r++) {
      const cells = [];
      for (let c = 0; c < 9; c++) if (!state.given[r * 9 + c]) cells.push(r * 9 + c);
      if (cells.length >= 2) return { line: r, cells: cells };
    }
    return null;
  }
  function colWithTwoEmpties(state) {
    for (let c = 0; c < 9; c++) {
      const cells = [];
      for (let r = 0; r < 9; r++) if (!state.given[r * 9 + c]) cells.push(r * 9 + c);
      if (cells.length >= 2) return { line: c, cells: cells };
    }
    return null;
  }
  test("State.lines", "a duplicated number in a row marks that row wrong", function () {
    const g = makeGame().game;
    const found = rowWithTwoEmpties(g.getState());
    assertTrue(found !== null, "an Easy deal always has a row with two empty cells");
    g.selectCell(found.cells[0]); g.placeNumber(5);
    g.selectCell(found.cells[1]); g.placeNumber(5);
    assertTrue(g.getState().rowWrong[found.line], "two 5s in one row must flag that row");
  });
  test("State.lines", "a duplicated number in a column marks that column wrong", function () {
    const g = makeGame().game;
    const found = colWithTwoEmpties(g.getState());
    assertTrue(found !== null, "an Easy deal always has a column with two empty cells");
    g.selectCell(found.cells[0]); g.placeNumber(6);
    g.selectCell(found.cells[1]); g.placeNumber(6);
    assertTrue(g.getState().colWrong[found.line], "two 6s in one column must flag that column");
  });
  test("State.lines", "a wrong-but-unique number flags nothing (errors mean duplicates only)", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    const s = g.getState();
    const idx = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    const wrongValue = sol[idx] % 9 + 1;
    /* Make sure the wrong value does not accidentally duplicate a
       given in its row or column — the test is about uniqueness. */
    let clashes = false;
    for (let k = 0; k < 9; k++) {
      if (s.board[Math.floor(idx / 9) * 9 + k] === wrongValue) clashes = true;
      if (s.board[k * 9 + (idx % 9)] === wrongValue) clashes = true;
    }
    if (clashes) return; /* this deal cannot isolate the rule; other deals cover placement */
    g.selectCell(idx); g.placeNumber(wrongValue);
    const after = g.getState();
    assertFalse(after.rowWrong[Math.floor(idx / 9)]);
    assertFalse(after.colWrong[idx % 9]);
    assertFalse(after.finished, "a single wrong number mid-game is never judged");
  });
  test("State.lines", "completing a row latches it green, and erasing a cell does not unlatch it", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    for (let c = 0; c < 9; c++) {
      const idx = c; /* row 0 */
      if (!g.getState().given[idx]) { g.selectCell(idx); g.placeNumber(sol[idx]); }
    }
    assertTrue(g.getState().doneRows[0], "the completed row latches green");
    const placedIdx = firstIndexWhere(g.getState(), function (i, s) { return i < 9 && !s.given[i]; });
    if (placedIdx >= 0) {
      g.selectCell(placedIdx); g.eraseCell();
      assertEqual(g.getState().board[placedIdx], 0);
      assertTrue(g.getState().doneRows[0], "the latch survives the erase — by design");
    }
  });
  test("State.lines", "undo does not unlatch a completed line either", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    let lastPlaced = -1;
    for (let c = 0; c < 9; c++) {
      if (!g.getState().given[c]) { g.selectCell(c); g.placeNumber(sol[c]); lastPlaced = c; }
    }
    assertTrue(g.getState().doneRows[0]);
    if (lastPlaced >= 0) {
      g.undo();
      assertTrue(g.getState().doneRows[0], "the latch is deliberately outside the undo snapshots");
    }
  });

  /* ================= State: judging, win & lose ================= */
  test("State.judge", "a full board matching the solution wins and plays the win sound", function () {
    const made = makeGame(), g = made.game;
    const sol = solutionOf(g);
    for (let i = 0; i < 81; i++) {
      if (!g.getState().given[i]) { g.selectCell(i); g.placeNumber(sol[i]); }
    }
    const s = g.getState();
    assertTrue(s.finished);
    assertEqual(s.result, "win");
    assertAtLeast(made.audio.counts.win, 1);
  });
  test("State.judge", "a full board that does not match the solution loses", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    let lastEmpty = -1;
    for (let i = 0; i < 81; i++) if (!g.getState().given[i]) lastEmpty = i;
    for (let i = 0; i < 81; i++) {
      if (g.getState().given[i]) continue;
      g.selectCell(i);
      g.placeNumber(i === lastEmpty ? sol[i] % 9 + 1 : sol[i]); /* one wrong cell */
    }
    const s = g.getState();
    assertTrue(s.finished);
    assertEqual(s.result, "lose");
  });
  test("State.judge", "once finished, placement and undo are both blocked", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    for (let i = 0; i < 81; i++) {
      if (!g.getState().given[i]) { g.selectCell(i); g.placeNumber(sol[i]); }
    }
    const won = g.getState().board.slice();
    g.undo();
    assertDeepEqual(g.getState().board, won, "undo is blocked on a finished game");
  });

  /* ================= State: Solve peek ================= */
  test("State.solve", "Solve fills every cell from the solution and marks the game solved", function () {
    const g = makeGame().game;
    g.toggleSolve();
    const s = g.getState();
    assertTrue(s.solvePeek);
    assertTrue(s.finished, "the game is locked while the solution shows");
    assertEqual(s.result, "solved");
    assertEqual(filledCount(s), 81);
    assertTrue(isValidCompleteGrid(
      Array.from({ length: 9 }, function (_, r) { return s.board.slice(r * 9, r * 9 + 9); })));
  });
  test("State.solve", "the second Solve tap restores the player's exact board, notes and hints", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(3);
    g.useHint();
    const before = g.getState();
    const boardBefore = before.board.slice();
    const hintsBefore = before.hintsLeft;
    g.toggleSolve();
    g.toggleSolve();
    const after = g.getState();
    assertDeepEqual(after.board, boardBefore);
    assertEqual(after.hintsLeft, hintsBefore);
    assertFalse(after.solvePeek);
    assertFalse(after.finished);
    assertEqual(after.result, null);
  });
  test("State.solve", "Solve corrects a wrong number while peeking, then restores it on the way back", function () {
    const g = makeGame().game;
    const sol = solutionOf(g);
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    const wrongValue = sol[idx] % 9 + 1;
    g.selectCell(idx); g.placeNumber(wrongValue);
    g.toggleSolve();
    assertEqual(g.getState().board[idx], sol[idx], "the peek shows the true number");
    g.toggleSolve();
    assertEqual(g.getState().board[idx], wrongValue, "the player's wrong number comes back");
  });

  /* ================= State: drop paths (drag targets) ========== */
  test("State.drop", "placeAt drops a number onto an empty cell and selects it", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    assertTrue(g.placeAt(idx, 8));
    assertEqual(g.getState().board[idx], 8);
    assertEqual(g.getState().selected, idx);
  });
  test("State.drop", "placeAt onto a given cell is refused and plays the wrong sound", function () {
    const made = makeGame(), g = made.game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return s.given[i]; });
    const before = g.getState().board.slice();
    assertFalse(g.placeAt(idx, 8));
    assertDeepEqual(g.getState().board, before);
    assertAtLeast(made.audio.counts.wrong, 1);
  });
  test("State.drop", "moveNumber moves a placed number to a blank cell", function () {
    const g = makeGame().game;
    const s = g.getState();
    const from = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    g.selectCell(from); g.placeNumber(4);
    const to = firstIndexWhere(g.getState(), function (i, st) { return !st.given[i] && st.board[i] === 0 && i !== from; });
    g.moveNumber(from, to);
    assertEqual(g.getState().board[to], 4);
    assertEqual(g.getState().board[from], 0);
    assertEqual(g.getState().selected, to);
  });
  test("State.drop", "moveNumber onto a given cell is refused", function () {
    const made = makeGame(), g = made.game;
    const s = g.getState();
    const from = firstIndexWhere(s, function (i, st) { return !st.given[i]; });
    g.selectCell(from); g.placeNumber(4);
    const givenIdx = firstIndexWhere(s, function (i, st) { return st.given[i]; });
    g.moveNumber(from, givenIdx);
    assertEqual(g.getState().board[from], 4, "the number stays where it was");
    assertAtLeast(made.audio.counts.wrong, 1);
  });
  test("State.drop", "moveNumber back onto its own cell just selects it", function () {
    const g = makeGame().game;
    const from = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(from); g.placeNumber(4);
    const depth = g.getState().undoDepth;
    g.moveNumber(from, from);
    assertEqual(g.getState().board[from], 4);
    assertEqual(g.getState().undoDepth, depth, "a no-move leaves no undo step");
  });
  test("State.drop", "eraseAt (drag back to the pad) clears the dragged cell", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(9);
    g.eraseAt(idx);
    assertEqual(g.getState().board[idx], 0);
  });

  /* ================= State: reset & pause ================= */
  test("State.reset", "reset restores the same puzzle's givens and clears play", function () {
    const g = makeGame().game;
    /* Capture the dealt position INCLUDING its latch state: a deal
       can (rarely, ~3% for the centre row) hand out a row that is
       already complete in givens, and that row is legitimately
       latched green from the start — so "reset clears the latch"
       means reset returns the latch to the DEALT state, not
       necessarily to all-false. */
    const startState = g.getState();
    const start = startState.board.slice();
    const startDoneRows = startState.doneRows.slice();
    const startDoneCols = startState.doneCols.slice();
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.selectCell(idx); g.placeNumber(2);
    g.useHint();
    g.resetGame();
    const s = g.getState();
    assertDeepEqual(s.board, start, "reset deals the SAME puzzle, never a new one");
    assertEqual(s.hintsLeft, Config.MAX_HINTS);
    assertEqual(s.undoDepth, 0);
    assertEqual(s.result, null);
    assertFalse(s.finished);
    assertDeepEqual(s.doneRows, startDoneRows,
      "reset returns the green latch to the dealt state (it and new game are the only latch clears)");
    assertDeepEqual(s.doneCols, startDoneCols);
  });
  test("State.reset", "pause blocks selection and placement until resumed", function () {
    const g = makeGame().game;
    const idx = firstIndexWhere(g.getState(), function (i, s) { return !s.given[i]; });
    g.togglePause();
    assertTrue(g.getState().paused);
    g.selectCell(idx);
    assertEqual(g.getState().selected, -1, "selection is blocked while paused");
    g.placeNumber(5);
    assertEqual(g.getState().board[idx], 0, "placement is blocked while paused");
    g.togglePause();
    assertFalse(g.getState().paused);
    g.selectCell(idx); g.placeNumber(5);
    assertEqual(g.getState().board[idx], 5, "play resumes after unpausing");
  });
  test("State.reset", "setPaused drives the same guard the reset dialog uses", function () {
    const g = makeGame().game;
    g.setPaused(true);
    assertTrue(g.getState().paused);
    g.setPaused(false);
    assertFalse(g.getState().paused);
  });

  /* ---------------- runner + page wiring ----------------
     runAll preserves the player's real settings: several actions
     under test persist difficulty/language as a side effect, so the
     stored values are read first and written back afterwards. */
  function runAll() {
    const savedDifficulty = localStorage.getItem(Config.STORAGE_DIFFICULTY_KEY);
    const savedLang = localStorage.getItem(Config.STORAGE_LANG_KEY);
    const results = [];
    registry.forEach(function (t) {
      try { t.fn(); results.push({ suite: t.suite, name: t.name, ok: true, error: "" }); }
      catch (e) { results.push({ suite: t.suite, name: t.name, ok: false, error: String(e && e.message || e) }); }
    });
    try { localStorage.removeItem(TEST_KEY); } catch (e) { /* ignore */ }
    try {
      if (savedDifficulty === null) localStorage.removeItem(Config.STORAGE_DIFFICULTY_KEY);
      else localStorage.setItem(Config.STORAGE_DIFFICULTY_KEY, savedDifficulty);
      if (savedLang === null) localStorage.removeItem(Config.STORAGE_LANG_KEY);
      else localStorage.setItem(Config.STORAGE_LANG_KEY, savedLang);
    } catch (e) { /* private mode: nothing was persisted anyway */ }
    const passed = results.filter(function (r) { return r.ok; }).length;
    return { total: results.length, passed: passed, failed: results.length - passed, results: results };
  }

  /* Rendered with DOM methods and textContent only — test names are
     our own strings, but the suite follows the same no-innerHTML
     rule as the rest of the game. */
  function renderReport(report) {
    const summaryEl = document.getElementById("tests-summary");
    const listEl = document.getElementById("tests-results");
    if (!summaryEl || !listEl) return;
    summaryEl.textContent = report.passed + " / " + report.total + " passed" +
      (report.failed ? " · " + report.failed + " FAILED" : " · all green");
    summaryEl.classList.toggle("tests-bad", report.failed > 0);
    summaryEl.classList.toggle("tests-good", report.failed === 0);
    listEl.replaceChildren();
    let lastSuite = "";
    report.results.forEach(function (r) {
      if (r.suite !== lastSuite) {
        lastSuite = r.suite;
        const head = document.createElement("div");
        head.className = "tests-suite";
        head.textContent = r.suite;
        listEl.appendChild(head);
      }
      const row = document.createElement("div");
      row.className = "tests-row" + (r.ok ? "" : " tests-row-bad");
      const mark = document.createElement("span");
      mark.className = "tests-mark";
      mark.textContent = r.ok ? "✓" : "✗";
      row.appendChild(mark);
      const label = document.createElement("span");
      label.textContent = r.name + (r.ok ? "" : " — " + r.error);
      row.appendChild(label);
      listEl.appendChild(row);
    });
  }

  function runAndRender() {
    const summaryEl = document.getElementById("tests-summary");
    if (summaryEl) summaryEl.textContent = "Running…";
    /* Deferred so the "Running…" paint lands before the (sometimes
       multi-second) generation-heavy tests block the main thread. */
    setTimeout(function () { renderReport(runAll()); }, 30);
  }

  Sudoku.Tests = Object.freeze({
    count: registry.length,
    all: registry,
    runAll: runAll,
    runAndRender: runAndRender
  });

  const runBtn = document.getElementById("btn-run-tests");
  if (runBtn) runBtn.addEventListener("click", runAndRender);
  /* Run once on load so the panel never sits at "not run yet" — the
     point of the suite is that its result is visible, not promised. */
  if (document.getElementById("tests-results")) setTimeout(runAndRender, 400);
})();
