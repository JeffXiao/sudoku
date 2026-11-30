"use strict";
/* =====================================================================
   solver.js — pure Sudoku rules on a 9x9 grid of numbers (0 = empty):
   whether a number may go in a cell, and how many solutions a grid
   has. No DOM, no game state — the generator and the uniqueness
   guarantee are built on these two functions, and they are the
   natural unit-test surface for the game's logic.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;
  const SIZE = Config.BOARD_SIZE, BOX = Config.BOX_SIZE;

  /* A number may be placed when it appears nowhere else in the same
     row, column, or 3x3 box. */
  function canPlace(grid, row, col, n) {
    for (let i = 0; i < SIZE; i++) {
      if (grid[row][i] === n || grid[i][col] === n) return false;
    }
    let boxRow = row - row % BOX, boxCol = col - col % BOX;
    for (let x = 0; x < BOX; x++) {
      for (let y = 0; y < BOX; y++) {
        if (grid[boxRow + x][boxCol + y] === n) return false;
      }
    }
    return true;
  }

  /* Count solutions by backtracking, stopping early at `limit`.
     Callers pass limit = 2 (Config.SOLUTION_LIMIT): they only need to
     distinguish "exactly one" from "more than one", and the cap keeps
     the search tree — and therefore generation time — bounded. The
     grid is mutated during the search but restored before returning. */
  function countSolutions(grid, limit) {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (grid[r][c] === 0) {
          let total = 0;
          for (let n = 1; n <= SIZE; n++) {
            if (canPlace(grid, r, c, n)) {
              grid[r][c] = n;
              total += countSolutions(grid, limit - total);
              grid[r][c] = 0;
              if (total >= limit) return total;
            }
          }
          return total;
        }
      }
    }
    return 1; /* no empty cell left: this completed grid is one solution */
  }

  Sudoku.Solver = Object.freeze({ canPlace: canPlace, countSolutions: countSolutions });
})();
