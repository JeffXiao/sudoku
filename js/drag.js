"use strict";
/* =====================================================================
   drag.js — pointer gestures, as an explicit state machine:

       idle → pending → dragging → (dropped | cancelled) → idle

   A press starts in `pending`. If the pointer travels less than
   Config.DRAG_THRESHOLD_PX before release, the press was a TAP and
   the tap action runs (select the cell / place the pad number). Past
   the threshold it becomes a drag: a ghost lifts, board cells
   highlight as drop targets, and release performs the drop.

   Why taps are recognised here instead of with click handlers plus a
   suppression flag: the old code set `suppressPadClick = true` on
   drag-end and cleared it with a 350ms setTimeout — a timing hack
   that can swallow a real tap or leak into the next one. Here a tap
   and a drag are different states of one machine, so a click after a
   drag simply has nothing to do. (Keyboard and assistive-tech
   activation still arrives as click events with detail === 0; those
   are forwarded to the same tap actions.)

   All listeners are delegated: one pointerdown on the board, one on
   the pad, and the move/up/cancel trio on the document while a press
   is active. No listener per cell, ever.
   ===================================================================== */
(function () {
  const Sudoku = window.Sudoku = window.Sudoku || {};
  const Config = Sudoku.Config;

  function createDrag(deps) {
    const game = deps.game, boardEl = deps.boardEl, padEl = deps.padEl;

    let phase = "idle"; /* idle | pending | dragging */
    let drag = null;    /* { value, sourceIdx (-1 = pad), sourceEl,
                           startX, startY, canDrag, ghost, hover } */

    function cellIndexFromPoint(x, y) {
      let rect = boardEl.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return -1;
      let c = Math.floor((x - rect.left) / rect.width * Config.BOARD_SIZE);
      let r = Math.floor((y - rect.top) / rect.height * Config.BOARD_SIZE);
      if (c < 0 || c > 8 || r < 0 || r > 8) return -1;
      return r * Config.BOARD_SIZE + c;
    }

    function overPad(x, y) {
      let rect = padEl.getBoundingClientRect();
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    }

    function clearDropHover() {
      boardEl.querySelectorAll(".drop-hover,.drop-hover-invalid").forEach(function (el) {
        el.classList.remove("drop-hover"); el.classList.remove("drop-hover-invalid");
      });
    }

    function updateDropHover(idx) {
      if (drag) drag.hover = idx;
      clearDropHover();
      if (idx < 0) return;
      let el = boardEl.children[idx];
      if (!el) return;
      /* A given cell can never receive a drop: show it invalid (red
         ring) rather than as a target. */
      el.classList.add(game.getState().given[idx] ? "drop-hover-invalid" : "drop-hover");
    }

    function startGhost(x, y) {
      let ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.textContent = drag.value;
      ghost.style.setProperty("left", x + "px");
      ghost.style.setProperty("top", y + "px");
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      if (drag.sourceEl) {
        drag.sourceEl.classList.add(drag.sourceIdx >= 0 ? "drag-src-cell" : "drag-src");
      }
      document.body.classList.add("dragging");
    }

    function endDrag() {
      if (drag && drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
      if (drag && drag.sourceEl) {
        drag.sourceEl.classList.remove("drag-src");
        drag.sourceEl.classList.remove("drag-src-cell");
      }
      document.body.classList.remove("dragging");
      padEl.classList.remove("drop-return");
      clearDropHover();
      drag = null;
      phase = "idle";
    }

    /* ---- press begins (delegated) ---- */
    boardEl.addEventListener("pointerdown", function (e) {
      let cellEl = e.target.closest("[data-i]");
      if (!cellEl || phase !== "idle") return;
      let idx = Number(cellEl.dataset.i);
      let s = game.getState();
      /* Only a number the player placed can be dragged, and never in
         notes mode or while the game is paused/finished. A press that
         cannot drag is still tracked: it may be a tap. */
      let canDrag = !s.paused && !s.finished && !s.notesMode && !s.given[idx] && s.board[idx] !== 0;
      drag = { value: s.board[idx], sourceIdx: idx, sourceEl: cellEl,
               startX: e.clientX, startY: e.clientY, canDrag: canDrag, ghost: null, hover: -1 };
      phase = "pending";
    });

    padEl.addEventListener("pointerdown", function (e) {
      let numEl = e.target.closest("[data-n]");
      if (!numEl || phase !== "idle") return;
      let s = game.getState();
      drag = { value: Number(numEl.dataset.n), sourceIdx: -1, sourceEl: numEl,
               startX: e.clientX, startY: e.clientY,
               canDrag: !s.paused && !s.finished, ghost: null, hover: -1 };
      phase = "pending";
    });

    /* ---- movement promotes pending → dragging ---- */
    document.addEventListener("pointermove", function (e) {
      if (phase === "idle" || !drag) return;
      if (phase === "pending") {
        if (!drag.canDrag) return;
        let dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
        if (Math.sqrt(dx * dx + dy * dy) < Config.DRAG_THRESHOLD_PX) return;
        phase = "dragging";
        startGhost(e.clientX, e.clientY);
      }
      if (drag.ghost) {
        drag.ghost.style.setProperty("left", e.clientX + "px");
        drag.ghost.style.setProperty("top", e.clientY + "px");
      }
      updateDropHover(cellIndexFromPoint(e.clientX, e.clientY));
      /* Dragging a board number over the pad means "take it back":
         outline the pad as the drop zone. */
      if (drag.sourceIdx >= 0) {
        padEl.classList.toggle("drop-return", overPad(e.clientX, e.clientY));
      }
      e.preventDefault();
    }, { passive: false });

    /* ---- release: tap or drop, by state ---- */
    document.addEventListener("pointerup", function (e) {
      if (phase === "idle" || !drag) return;
      let finishedDrag = drag, wasDragging = phase === "dragging";
      if (!wasDragging) {
        /* A tap: a board tap selects; a pad tap places into the
           selected cell. The game actions apply their own guards
           (paused, finished, given), exactly as the old click
           handlers did. */
        endDrag();
        if (finishedDrag.sourceIdx >= 0) game.selectCell(finishedDrag.sourceIdx);
        else game.placeNumber(finishedDrag.value);
        return;
      }
      let target = (typeof finishedDrag.hover === "number" && finishedDrag.hover >= 0)
        ? finishedDrag.hover
        : cellIndexFromPoint(e.clientX, e.clientY);
      let droppedOnPad = overPad(e.clientX, e.clientY);
      let sourceIdx = finishedDrag.sourceIdx, value = finishedDrag.value;
      endDrag();
      if (sourceIdx >= 0) {
        if (target >= 0) game.moveNumber(sourceIdx, target);
        else if (droppedOnPad) game.eraseAt(sourceIdx);
        else game.selectSilently(sourceIdx);
      } else if (target >= 0) {
        game.placeAt(target, value);
      }
    });

    document.addEventListener("pointercancel", function () {
      if (phase !== "idle") endDrag();
    });

    /* ---- keyboard / assistive activation fallback ----
       Pointer taps are handled above; a click with detail === 0 was
       not produced by a pointer (it is keyboard Enter/Space or an
       assistive technology), so forward it to the same tap actions.
       Pointer-produced clicks (detail >= 1) are ignored here — the
       state machine already handled them. */
    boardEl.addEventListener("click", function (e) {
      if (e.detail !== 0) return;
      let cellEl = e.target.closest("[data-i]");
      if (cellEl) game.selectCell(Number(cellEl.dataset.i));
    });
    padEl.addEventListener("click", function (e) {
      if (e.detail !== 0) return;
      let numEl = e.target.closest("[data-n]");
      if (numEl) game.placeNumber(Number(numEl.dataset.n));
    });

    return Object.freeze({});
  }

  Sudoku.createDrag = createDrag;
})();
