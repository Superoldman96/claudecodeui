import type { IBufferLine, Terminal } from '@xterm/xterm';

import { findCodexComposer } from '@/shared/utils';

// Codex moves by grapheme. xterm cells already combine most marks, but a single
// emoji sequence may span several cells. ES2020 typings predate Intl.Segmenter.
type GraphemeSegmenter = new () => { segment(text: string): Iterable<{ index: number }> };
const Segmenter = (Intl as unknown as { Segmenter?: GraphemeSegmenter }).Segmenter;
const segmenter = Segmenter && new Segmenter();

function caretStops(line: IBufferLine, start: number, cursor: number) {
  let text = '';
  const columns: number[] = [];
  // ConPTY explicitly pads the remainder of each row with spaces. Only retain
  // spaces up to the last glyph or the current caret, whichever is farther.
  let end = cursor;
  for (let column = start; column < line.length; column++) {
    const cell = line.getCell(column);
    if (!cell || !cell.getWidth()) continue;
    const chars = cell.getChars() || ' ';
    if (chars.trim()) end = Math.max(end, column + cell.getWidth());
    columns[text.length] = column;
    text += chars;
  }
  const starts = segmenter ? Array.from(segmenter.segment(text), part => columns[part.index]) : columns;
  return [...starts.filter(column => column < end), end];
}

function closest(stops: number[], column: number) {
  const index = stops.findIndex((stop, i) => column < (stop + stops[i + 1]) / 2);
  return index < 0 ? stops.length - 1 : index;
}

/** Bind ordinary clicks to the live inline editor. Native mouse-reporting TUIs own their clicks. */
export function installCodexCursor(terminal: Terminal, composing: () => boolean) {
  const root = terminal.element;
  const screen = root?.querySelector<HTMLElement>('.xterm-screen');
  if (!root || !screen) return;
  const controller = new AbortController();
  const capture = { signal: controller.signal, capture: true };
  let blocked = false;
  let inComposition = false;
  // A second tap can arrive before the remote PTY has echoed the first movement.
  let pending: { row: number; column: number; top: number; until: number } | undefined;
  const data = terminal.onData(() => { pending = undefined; });
  root.addEventListener('compositionstart', () => { inComposition = true; }, capture);
  root.addEventListener('compositionend', () => { inComposition = false; }, capture);
  root.addEventListener('blur', () => { inComposition = false; }, capture);
  root.addEventListener('pointerdown', event => {
    blocked = !event.isPrimary || inComposition || composing() || terminal.hasSelection();
  }, capture);
  root.addEventListener('pointercancel', () => { blocked = true; }, capture);
  root.addEventListener('click', event => {
    if (blocked || composing() || inComposition || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        terminal.modes.mouseTrackingMode !== 'none' ||
        (event.target instanceof Element && event.target.closest('a, button, [role="link"]'))) return;
    const composer = findCodexComposer(terminal);
    if (!composer) return;
    const { top, bottom, cursor, startColumn } = composer;
    const rect = screen.getBoundingClientRect();
    if (!rect.width || !rect.height || event.clientX < rect.left || event.clientX >= rect.right) return;
    const buffer = terminal.buffer.active;
    const row = buffer.baseY + Math.floor((event.clientY - rect.top) * terminal.rows / rect.height);
    if (row <= top || row >= bottom || buffer.cursorX < startColumn) return;
    const line = buffer.getLine(row);
    if (!line) return;
    terminal.focus();
    // The dim hint is display-only and must never produce navigation keys.
    if (bottom === top + 2 && buffer.cursorX === startColumn &&
        (line.getCell(startColumn)?.isDim() || line.translateToString(true, startColumn).trim() === 'Ask Codex to do anything')) return;

    const predicted = pending && pending.top === top && pending.row < bottom && performance.now() < pending.until;
    const from = predicted && pending ? pending.row : cursor;
    const column = predicted && pending ? pending.column : buffer.cursorX;
    const current = buffer.getLine(from);
    if (!current) return;
    const stops = caretStops(current, startColumn, column);
    const target = from === row ? stops : caretStops(line, startColumn, startColumn);
    const x = (event.clientX - rect.left) * terminal.cols / rect.width;
    const destination = closest(target, x);
    const source = closest(stops, column);
    const prefix = terminal.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[';
    const horizontal = (count: number) => (prefix + (count < 0 ? 'D' : 'C')).repeat(Math.abs(count));
    // Home jumps to a logical line start. Left to the visible row's start instead,
    // then move vertically from column zero so soft wraps and newlines both work.
    const sequence = from === row ? horizontal(destination - source) :
      horizontal(-source) + (prefix + (row < from ? 'A' : 'B')).repeat(Math.abs(row - from)) + horizontal(destination);
    if (!sequence) return;
    terminal.input(sequence);
    pending = { row, column: target[destination], top, until: performance.now() + 350 };
  }, capture);
  return () => {
    controller.abort();
    data.dispose();
  };
}
