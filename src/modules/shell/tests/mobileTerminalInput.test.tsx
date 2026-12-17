import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Terminal } from '@xterm/xterm';
import { afterEach, expect, test, vi } from 'vitest';

import TerminalShortcutsPanel from '@/modules/shell/TerminalShortcutsPanel';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPanel() {
  const terminal = { input: vi.fn(), paste: vi.fn(), scrollToBottom: vi.fn(), blur: vi.fn() };
  const terminalRef = { current: terminal as unknown as Terminal };
  render(<TerminalShortcutsPanel terminalRef={terminalRef} isConnected />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox');
  const send = screen.getByRole('button', { name: 'terminalShortcuts.send' });
  const paste = screen.getByRole('button', { name: 'terminalShortcuts.paste' });
  return { terminal, field, send, paste };
}

test('IME candidates and Return stay local until Send, including punctuation, spaces and newlines', () => {
  const { field, send, terminal } = renderPanel();
  const text = '  中文， 測試！ $()\n第二行  ';
  fireEvent.compositionStart(field);
  fireEvent.input(field, { target: { value: 'zhong' }, isComposing: true });
  fireEvent.click(send);
  fireEvent.compositionEnd(field);
  fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
  fireEvent.input(field, { target: { value: text } });
  expect(terminal.paste).not.toHaveBeenCalled();
  expect(terminal.input).not.toHaveBeenCalled();
  fireEvent.click(send);
  expect(terminal.paste).toHaveBeenCalledExactlyOnceWith(text);
  expect(terminal.input).toHaveBeenCalledExactlyOnceWith('\r');
  expect(field.value).toBe('');
});

test('paste replaces the native selection for review and insert sends the draft without Enter', async () => {
  vi.stubGlobal('navigator', { clipboard: { readText: async () => ' A + B ' } });
  const { field, paste, terminal } = renderPanel();
  field.value = '前中後';
  field.setSelectionRange(1, 2);
  fireEvent.click(paste);
  await waitFor(() => expect(field.value).toBe('前 A + B 後'));
  expect(terminal.paste).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'terminalShortcuts.handle.openPanel' }));
  fireEvent.click(screen.getByRole('button', { name: 'terminalShortcuts.insert' }));
  expect(terminal.paste).toHaveBeenCalledExactlyOnceWith('前 A + B 後');
  expect(terminal.input).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Esc' }));
  expect(terminal.input).toHaveBeenCalledExactlyOnceWith('\x1b');
});

test('dismissing the keyboard keeps unsent text and closes the shortcut row', () => {
  const { field, terminal } = renderPanel();
  field.focus();
  field.value = '未傳送 ！';
  const toggle = screen.getByRole('button', { name: 'terminalShortcuts.handle.openPanel' });
  // WebKit dispatches a compatibility mousedown before the click on a touch tap.
  expect(fireEvent.mouseDown(toggle)).toBe(false);
  fireEvent.click(toggle);
  expect(document.activeElement).toBe(field);
  fireEvent.click(screen.getByRole('button', { name: 'terminalShortcuts.hideKeyboard' }));
  expect(document.activeElement).not.toBe(field);
  expect(terminal.blur).toHaveBeenCalledOnce();
  expect(field.value).toBe('未傳送 ！');
  expect(terminal.input).not.toHaveBeenCalled();
  expect(terminal.paste).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Esc' })).toBeNull();
});

test('blocked clipboard reads leave native paste available and do not change the draft', async () => {
  vi.stubGlobal('navigator', { clipboard: { readText: async () => { throw new Error('denied'); } } });
  const { field, paste, terminal } = renderPanel();
  field.value = 'draft';
  fireEvent.click(paste);
  expect((await screen.findByRole('status')).textContent).toBe('terminalShortcuts.pasteHint');
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('draft');
  expect(fireEvent.paste(field)).toBe(true);
  expect(terminal.input).not.toHaveBeenCalled();
});

test('interrupt is separated at the end of the optional keys and sends a single Ctrl+C', () => {
  const { terminal } = renderPanel();
  fireEvent.click(screen.getByRole('button', { name: 'terminalShortcuts.handle.openPanel' }));
  const interrupt = screen.getByRole('button', { name: 'Ctrl+C' });
  expect(screen.getByRole('group').lastElementChild).toBe(interrupt);
  fireEvent.click(interrupt);
  expect(terminal.input).toHaveBeenCalledExactlyOnceWith('\x03');
});
