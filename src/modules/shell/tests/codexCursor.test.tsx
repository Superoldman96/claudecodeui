import { fireEvent, render } from '@testing-library/react';
import type { Terminal } from '@xterm/xterm';
import { afterEach, expect, test, vi } from 'vitest';

import TerminalShortcutsPanel from '@/modules/shell/TerminalShortcutsPanel';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  document.querySelector('.xterm')?.remove();
  vi.unstubAllGlobals();
});

function setup(draft = ['A中文 B'], cursorX = 9, codex = true, coarse = true) {
  vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
  const element = document.createElement('div');
  element.className = 'xterm';
  const field = document.createElement('textarea');
  const screen = document.createElement('div');
  screen.className = 'xterm-screen';
  element.append(screen, field);
  document.body.append(element);
  const cols = 36;
  const lines = ['• history', '────────────', ...draft.map((text, i) => (i ? '  ' : '› ') + text), '────────────', '  footer'];
  const rows = lines.length;
  screen.getBoundingClientRect = () => new DOMRect(10, 40, cols * 10, rows * 20);
  const buffer = {
    type: 'normal', viewportY: 25, baseY: 25, cursorY: rows - 3, cursorX, length: rows + 25,
    getLine: (row: number) => {
      const text = lines[row - 25];
      if (text === undefined) return;
      const cells = Array.from(text).flatMap(char => /\p{Script=Han}/u.test(char) ? [char, ''] : [char]);
      return {
        length: cols,
        getCell: (x: number) => ({
          getWidth: () => cells[x] === '' ? 0 : cells[x + 1] === '' ? 2 : 1,
          getChars: () => cells[x] ?? ' ', isDim: () => false,
        }),
        translateToString: (_trim: boolean, start = 0) => cells.slice(start).join(''),
      };
    },
  };
  const terminal = {
    cols, rows, element, textarea: field, buffer: { active: buffer }, options: { fontSize: 14 },
    modes: { applicationCursorKeysMode: false, mouseTrackingMode: 'none' },
    onRender: () => ({ dispose: vi.fn() }), onData: () => ({ dispose: vi.fn() }),
    hasSelection: vi.fn().mockReturnValue(false), scrollToBottom: vi.fn(),
    input: vi.fn(), focus: () => field.focus(),
  };
  const ref = { current: terminal as unknown as Terminal };
  const view = render(<TerminalShortcutsPanel terminalRef={ref} isConnected codexEditor={codex} />);
  const tap = (column: number, row = 2) => fireEvent.click(screen, { clientX: 10 + column * 10, clientY: 50 + row * 20 });
  return { tap, screen, terminal, buffer, field, lines, ...view };
}

test('tap between CJK cells, then commit through the same mobile IME exactly once', () => {
  const { tap, field, terminal, unmount } = setup();
  tap(5);
  expect(document.activeElement).toBe(field);
  expect(terminal.input).toHaveBeenCalledExactlyOnceWith('\x1b[D'.repeat(3));
  fireEvent.compositionStart(field);
  tap(2);
  fireEvent.compositionEnd(field, { data: '測試，' });
  fireEvent.input(field, { inputType: 'insertText', data: '測試，' });
  expect(terminal.input.mock.calls.flat()).toEqual(['\x1b[D'.repeat(3), '測試，']);
  unmount();
  tap(2);
  expect(terminal.input).toHaveBeenCalledTimes(2);
});

test('rapid taps account for unacknowledged motion and clamp padded columns on desktop', () => {
  const { tap, terminal } = setup(['A中文 B'], 2, true, false);
  terminal.modes.applicationCursorKeysMode = true;
  tap(4.5);
  tap(5);
  tap(30);
  expect(terminal.input.mock.calls.flat()).toEqual(['\x1bOC'.repeat(2), '\x1bOC'.repeat(3)]);
});

test('navigate by visual row and grapheme without sending Home, Return or editing the draft', () => {
  const { tap, terminal } = setup(['第一行AB', '中文xyz']);
  tap(6, 2);
  tap(4, 3);
  expect(terminal.input.mock.calls.flat()).toEqual([
    '\x1b[D'.repeat(5) + '\x1b[A' + '\x1b[C'.repeat(2), '\x1b[D'.repeat(2) + '\x1b[B\x1b[C',
  ]);
});

test('skip a joined emoji as a single grapheme', () => {
  const { tap, terminal } = setup(['A👩‍💻B'], 7);
  tap(3);
  expect(terminal.input).toHaveBeenCalledExactlyOnceWith('\x1b[D\x1b[D');
});

test('placeholders only focus, while selections, menus, scrollback and native mouse mode receive no synthetic keys', () => {
  const { tap, terminal, buffer, field, lines } = setup(['Ask Codex to do anything'], 2);
  tap(12);
  expect(document.activeElement).toBe(field);
  lines[2] = '› demo';
  tap(5, 0);
  tap(5, 1);
  tap(5, 3);
  terminal.hasSelection.mockReturnValue(true);
  tap(5);
  terminal.hasSelection.mockReturnValue(false);
  terminal.modes.mouseTrackingMode = 'drag';
  tap(5);
  terminal.modes.mouseTrackingMode = 'none';
  buffer.type = 'alternate';
  tap(5);
  buffer.type = 'normal';
  buffer.viewportY--;
  tap(5);
  buffer.viewportY++;
  lines[2] = 'Do you want to proceed?';
  tap(5);
  expect(terminal.input).not.toHaveBeenCalled();
});

test('ordinary terminals keep their own click behavior', () => {
  const { tap, terminal } = setup(['A中文 B'], 9, false);
  tap(5);
  expect(terminal.input).not.toHaveBeenCalled();
});
