"use strict";
/* =====================================================================
   puzzle.js — puzzle generation. Pure logic, no DOM.

   THE ONE-SOLUTION GUARANTEE: never hand out a puzzle that isn't
   solvable with exactly one solution. Generation fills a complete
   grid, then removes cells in 180°-symmetric pairs, keeping a removal
   only while the solution stays unique. Even so, generate() verifies
   the finished puzzle once more and regenerates if anything is off —
   bounded by Config.GENERATE_ATTEMPTS so it can never loop forever.

   All randomness comes from Sudoku.Rng (rng.js): unseeded calls are
   Practice deals; a numeric seed makes the deal reproducible, which
   is how Daily fixes one board per date per site (see daily.js).
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const Solver = Sudoku.Solver;
  const Rng = Sudoku.Rng;
  const SIZE = Config.BOARD_SIZE, CELLS = Config.CELL_COUNT;

  /* Every random choice in generation goes through Sudoku.Rng —
     never Math.random directly — so one swap of the source (see
     rng.js) re-points the whole generator: Math.random for
     Practice, a seeded source for Daily. */
  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      let j = Math.floor(Rng.random() * (i + 1));
      let t = list[i]; list[i] = list[j]; list[j] = t;
    }
    return list;
  }

  function emptyGrid() {
    let grid = [];
    for (let i = 0; i < SIZE; i++) grid.push([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return grid;
  }

  function copyGrid(grid) { return grid.map(function (row) { return row.slice(); }); }

  /* Fill an empty grid into a complete valid solution by backtracking
     with a shuffled number order, so every game differs. */
  function fillGrid(grid) {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (grid[r][c] === 0) {
          let nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
          for (let k = 0; k < nums.length; k++) {
            if (Solver.canPlace(grid, r, c, nums[k])) {
              grid[r][c] = nums[k];
              if (fillGrid(grid)) return true;
              grid[r][c] = 0;
            }
          }
          return false;
        }
      }
    }
    return true;
  }

  function generateOnce(difficulty) {
    let solution = emptyGrid();
    fillGrid(solution);
    let puzzle = copyGrid(solution);

    let order = shuffle(Array.from({ length: CELLS }, function (_, i) { return i; }));
    let target = CELLS - Config.GIVENS[difficulty], removed = 0;
    for (let i = 0; i < order.length && removed < target; i++) {
      let idx = order[i], r = Math.floor(idx / SIZE), c = idx % SIZE;
      /* Remove in symmetric pairs (a cell and its 180° mirror) so the
         givens pattern stays balanced; the centre cell pairs with
         itself. A pair is restored when removing it would break the
         one-solution guarantee. */
      let mirror = (SIZE - 1 - r) * SIZE + (SIZE - 1 - c);
      let pair = mirror === idx ? [idx] : [idx, mirror];
      let saved = pair.map(function (p) { return puzzle[Math.floor(p / SIZE)][p % SIZE]; });
      pair.forEach(function (p) { puzzle[Math.floor(p / SIZE)][p % SIZE] = 0; });
      if (Solver.countSolutions(copyGrid(puzzle), Config.SOLUTION_LIMIT) !== 1) {
        pair.forEach(function (p, k) { puzzle[Math.floor(p / SIZE)][p % SIZE] = saved[k]; });
      } else {
        removed += pair.length;
      }
    }
    return { solution: solution, puzzle: puzzle };
  }

  function generateVerified(difficulty) {
    let result = null;
    for (let attempt = 0; attempt < Config.GENERATE_ATTEMPTS; attempt++) {
      result = generateOnce(difficulty);
      /* Verify the finished puzzle independently of the removal loop:
         exactly one solution, or it never reaches the player. */
      if (Solver.countSolutions(copyGrid(result.puzzle), Config.SOLUTION_LIMIT) === 1) return result;
    }
    return result;
  }

  /* generate(difficulty) deals a fresh random puzzle (Practice).
     generate(difficulty, seed) deals THE puzzle for that seed: the
     whole verified-generation loop runs on the seeded source, so a
     Daily date replays the identical attempts and lands on the
     identical board every time — a seeded deal can never quietly
     turn random halfway through. The solver's uniqueness counting
     uses no randomness, so it needs no swap. */
  function generate(difficulty, seed) {
    if (typeof seed === "number" && isFinite(seed)) {
      return Rng.withRandomSource(Rng.seededRandom(seed), function () {
        return generateVerified(difficulty);
      });
    }
    return generateVerified(difficulty);
  }

  Sudoku.Puzzle = Object.freeze({ generate: generate });
})();
