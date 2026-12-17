import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Terminal } from '@xterm/xterm';
import { afterEach, expect, test, vi } from 'vitest';

import TerminalShortcutsPanel from '@/modules/shell/TerminalShortcutsPanel';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  document.querySelector('.xterm')?.remove();
  vi.unstubAllGlobals();
});

function renderPanel(coarse = true) {
  vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
  const element = document.createElement('div');
  element.className = 'xterm';
  const field = document.createElement('textarea');
  const preview = document.createElement('span');
  preview.className = 'composition-view';
  const grid = document.createElement('div');
  grid.className = 'xterm-screen';
  grid.append(field, preview);
  element.append(grid);
  let renderFrame = () => {};
  document.body.append(element);
  const terminal = {
    buffer: { active: { baseY: 10, viewportY: 10, cursorY: 5, cursorX: 2 } },
    element, textarea: field, cols: 40, rows: 12,
    modes: { applicationCursorKeysMode: false }, options: { fontSize: 14 },
    onRender: (render: () => void) => { renderFrame = render; return { dispose: vi.fn() }; },
    input: vi.fn(), paste: vi.fn(), scrollToBottom: vi.fn(), focus: () => field.focus(), blur: () => field.blur(),
  };
  const terminalRef = { current: terminal as unknown as Terminal };
  const { unmount } = render(<TerminalShortcutsPanel terminalRef={terminalRef} isConnected />);
  const button = (name: string) => screen.getByRole('button', { name: 'terminalShortcuts.' + name });
  return { terminal, field, preview, button, unmount, grid, renderFrame };
}

test('direct composition previews at the cursor and commits once without submitting', () => {
  const { terminal, field, preview, button } = renderPanel();
  expect(screen.getAllByRole('textbox')).toEqual([field]);
  fireEvent.click(button('showKeyboard'));
  expect(document.activeElement).toBe(field);
  const xtermInput = vi.fn();
  field.addEventListener('input', xtermInput, true);
  field.style.top = '50px';
  fireEvent.compositionStart(field);
  fireEvent.compositionUpdate(field, { data: 'zhong' });
  fireEvent.input(field, { data: 'zhong', isComposing: true, inputType: 'insertCompositionText' });
  expect(preview.textContent).toBe('zhong');
  expect(preview.style.top).toBe('50px');
  fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
  fireEvent.click(button('enter'));
  expect(terminal.input).not.toHaveBeenCalled();
  fireEvent.compositionEnd(field, { data: '中文' });
  expect(fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 })).toBe(false);
  fireEvent.input(field, { data: '中文', inputType: 'insertText' });
  expect(preview.textContent).toBe('');
  expect(terminal.input).toHaveBeenCalledExactlyOnceWith('中文');
  expect(xtermInput).not.toHaveBeenCalled();
  expect(terminal.paste).not.toHaveBeenCalled();
});

test('the native IME and composing text follow the same cell through CJK cursor moves and a refit', () => {
  const { field, grid, preview, terminal, renderFrame } = renderPanel();
  Object.defineProperties(grid, { clientWidth: { value: 340 }, clientHeight: { value: 192 } });
  field.focus();
  fireEvent.compositionStart(field);
  const origins = () => [field, preview].map(el => [el.style.left, el.style.top]);
  expect(origins()).toEqual([['17px', '80px'], ['17px', '80px']]);
  terminal.buffer.active.cursorX = 14;
  terminal.buffer.active.cursorY = 6;
  renderFrame();
  expect(origins()).toEqual([['119px', '96px'], ['119px', '96px']]);
  terminal.cols = 34;
  renderFrame();
  expect(origins()).toEqual([['140px', '96px'], ['140px', '96px']]);
  expect(document.activeElement).toBe(field);
});

test('repeated IME sessions avoid scrolling a live terminal and return from scrollback just once', () => {
  const { field, terminal } = renderPanel();
  for (const data of ['測', '試', '。']) {
    fireEvent.compositionStart(field);
    fireEvent.compositionEnd(field, { data });
  }
  expect(terminal.scrollToBottom).not.toHaveBeenCalled();
  terminal.buffer.active.viewportY = 3;
  fireEvent.compositionStart(field);
  expect(terminal.scrollToBottom).toHaveBeenCalledOnce();
});

test('cancellation, punctuation, repeated spaces, direct deletion and Return preserve order', () => {
  const { terminal, field } = renderPanel();
  fireEvent.compositionStart(field);
  fireEvent.compositionEnd(field, { data: '' });
  for (const data of ['，', ' ', ' ', '$', 'Ａ', 'a', '。']) {
    fireEvent.keyDown(field, { keyCode: 229 });
    fireEvent.input(field, { inputType: 'insertText', data });
  }
  fireEvent.input(field, { inputType: 'deleteContentBackward' });
  fireEvent.input(field, { inputType: 'insertLineBreak' });
  expect(terminal.input.mock.calls.flat().join('')).toBe('，  $Ａa。\x7f\r');
});

test('paste uses xterm paste without extra Return and the native paste event works after denial', async () => {
  const readText = vi.fn().mockResolvedValueOnce('  貼上\n第二行 ').mockRejectedValueOnce(new Error('denied'));
  vi.stubGlobal('navigator', { clipboard: { readText } });
  const { field, terminal, button } = renderPanel();
  fireEvent.click(button('paste'));
  await waitFor(() => expect(terminal.paste).toHaveBeenCalledExactlyOnceWith('  貼上\n第二行 '));
  fireEvent.click(button('paste'));
  expect((await screen.findByRole('status')).textContent).toBe('terminalShortcuts.pasteHint');
  expect(document.activeElement).toBe(field);
  expect(fireEvent.paste(field, { clipboardData: { getData: () => '中文' } })).toBe(false);
  expect(terminal.paste).toHaveBeenLastCalledWith('中文');
  expect(terminal.input).not.toHaveBeenCalled();
});

test('shortcut taps retain keyboard focus and apply a modifier only to the next character', () => {
  const { field, terminal, button } = renderPanel();
  fireEvent.click(button('showKeyboard'));
  const toggle = button('handle.openPanel');
  expect(fireEvent.mouseDown(toggle)).toBe(false);
  fireEvent.click(toggle);
  expect(document.activeElement).toBe(field);
  fireEvent.click(screen.getByRole('button', { name: 'CTRL' }));
  fireEvent.input(field, { data: 'a', inputType: 'insertText' });
  fireEvent.input(field, { data: 'a', inputType: 'insertText' });
  fireEvent.click(button('enter'));
  expect(terminal.input.mock.calls.flat()).toEqual(['\x01', 'a', '\r']);
  fireEvent.click(button('hideKeyboard'));
  expect(document.activeElement).not.toBe(field);
  expect(screen.queryByRole('button', { name: 'Esc' })).toBeNull();
});

test('a pending clipboard request cannot paste into a closed terminal', async () => {
  const { terminal, button, unmount } = renderPanel();
  let resolve!: (value: string) => void;
  const request = new Promise<string>(done => { resolve = done; });
  vi.stubGlobal('navigator', { clipboard: { readText: () => request } });
  fireEvent.click(button('paste'));
  unmount();
  resolve('stale');
  await request;
  expect(terminal.paste).not.toHaveBeenCalled();
});

test('desktop text events stay with xterm', () => {
  const { field, terminal } = renderPanel(false);
  const listener = vi.fn();
  field.addEventListener('input', listener);
  fireEvent.input(field, { data: 'a', inputType: 'insertText' });
  expect(listener).toHaveBeenCalledOnce();
  expect(terminal.input).not.toHaveBeenCalled();
});

test('interrupt is separated at the end of the optional keys and sends a single Ctrl+C', () => {
  const { terminal } = renderPanel();
  fireEvent.click(screen.getByRole('button', { name: 'terminalShortcuts.handle.openPanel' }));
  expect(screen.queryByRole('button', { name: 'Ctrl+C' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ctrl' }));
  const interrupt = screen.getByRole('button', { name: 'Ctrl+C' });
  expect(screen.getByRole('group').lastElementChild).toBe(interrupt);
  fireEvent.click(interrupt);
  expect(terminal.input).toHaveBeenCalledExactlyOnceWith('\x03');
});

test('special keyboard sends editing, symbol, control and VT function keys directly to the active pane', () => {
  const { field, terminal, button } = renderPanel();
  const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  fireEvent.click(button('showKeyboard'));
  fireEvent.click(button('handle.openPanel'));
  for (const name of ['Backspace', 'Ins', 'Del', 'terminalShortcuts.space', '⇧Tab']) tap(name);
  tap('terminalShortcuts.sectionSymbols');
  for (const symbol of ['|', '\\', '`', '$', '"', '{', '}']) tap(symbol);
  tap('Ctrl');
  tap('Ctrl+R');
  tap('F1–12');
  tap('F1');
  tap('F5');
  tap('F12');
  expect(terminal.input.mock.calls.flat()).toEqual([
    '\x7f', '\x1b[2~', '\x1b[3~', ' ', '\x1b[Z', '|', '\\', '`', '$', '"', '{', '}', '\x12', '\x1bOP', '\x1b[15~', '\x1b[24~',
  ]);
  expect(document.activeElement).toBe(field);
  fireEvent.click(button('handle.closePanel'));
  fireEvent.click(button('handle.openPanel'));
  expect(screen.getByRole('button', { name: 'Esc' })).toBeTruthy();
});

test('navigation respects cursor mode and consumes each latched modifier only once', () => {
  const { terminal, button } = renderPanel();
  fireEvent.click(button('handle.openPanel'));
  fireEvent.click(button('arrowUp'));
  terminal.modes.applicationCursorKeysMode = true;
  fireEvent.click(button('arrowUp'));
  fireEvent.click(screen.getByRole('button', { name: 'CTRL' }));
  fireEvent.click(button('arrowLeft'));
  fireEvent.click(button('arrowLeft'));
  expect(terminal.input.mock.calls.flat()).toEqual(['\x1b[A', '\x1bOA', '\x1b[1;5D', '\x1bOD']);
});

test('switching special-key pages leaves an active IME composition intact', () => {
  const { field, terminal, button } = renderPanel();
  fireEvent.click(button('showKeyboard'));
  fireEvent.compositionStart(field);
  fireEvent.click(button('handle.openPanel'));
  fireEvent.click(button('sectionSymbols'));
  const dollar = screen.getByRole('button', { name: '$' });
  expect(fireEvent.mouseDown(dollar)).toBe(false);
  fireEvent.click(dollar);
  expect(terminal.input).not.toHaveBeenCalled();
  fireEvent.compositionEnd(field, { data: '確認' });
  fireEvent.click(dollar);
  expect(terminal.input.mock.calls.flat()).toEqual(['確認', '$']);
});
