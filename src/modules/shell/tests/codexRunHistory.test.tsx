import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Terminal } from '@xterm/xterm';
import { afterEach, expect, test, vi } from 'vitest';

import CodexRunHistory from '@/modules/shell/CodexRunHistory';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, options?: { count: number }) => options ? `${options.count} calls` : key }) }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(rows: string[], wrapped: number[] = []) {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => window.setTimeout(callback, 1));
  vi.stubGlobal('cancelAnimationFrame', window.clearTimeout);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const historyRef = { current: null as HTMLDivElement | null };
  const original = vi.fn();
  const lines = [...rows, '──────────────────', '› Ask Codex to do anything', '──────────────────', '  ? for shortcuts'];
  const buffer = {
    type: 'normal', viewportY: 0, baseY: 0, cursorY: rows.length + 1, length: lines.length,
    getLine: (index: number) => ({
      translateToString: () => lines[index], isWrapped: wrapped.includes(index),
      getCell: () => ({
        isFgPalette: () => ['• Ran another', '• custom.lookup'].includes(lines[index]),
        getFgColor: () => lines[index] === '• Ran another' ? 1 : 2,
      }),
    }),
  };
  const dispose = vi.fn();
  let redraw = () => {};
  const screenElement = document.createElement('div');
  Object.defineProperty(screenElement, 'clientHeight', { value: lines.length * 18 });
  const textarea = document.createElement('textarea');
  const terminal = {
    buffer: { active: buffer, onBufferChange: () => ({ dispose }) }, rows: lines.length, options: { fontSize: 14 },
    hasSelection: vi.fn().mockReturnValue(false), textarea, element: { querySelector: () => screenElement },
    onResize: () => ({ dispose }),
    onWriteParsed: (listener: () => void) => { redraw = listener; return { dispose }; },
    onSelectionChange: () => ({ dispose }), onScroll: () => ({ dispose }),
    input: vi.fn(), write: vi.fn(),
  };
  const available = vi.fn();
  const view = render(<CodexRunHistory onAvailable={available} terminalRef={{ current: terminal as unknown as Terminal }} historyRef={historyRef} onShowOriginal={original} />);
  const refresh = () => act(() => { redraw(); vi.advanceTimersByTime(1); });
  refresh();
  return { ...view, historyRef, screenElement, lines, terminal, buffer, original, refresh, dispose, available };
}

test('one collapsed summary per turn hides commands, errors and live results, preserving wrapped details', () => {
  const { container, historyRef, refresh, terminal, unmount, dispose, available } = setup([
    '• Ran npm run bu', 'ild', '  │ --production', '  └ first', '    second',
    '• Ran another', '  └ no permission', '• 完成測試', '• Running echo', '  └ not finished',
  ], [1]);
  const groups = container.querySelectorAll('details');
  expect(available).toHaveBeenLastCalledWith(true);
  expect(groups).toHaveLength(1);
  expect(groups[0].open).toBe(false);
  expect(groups[0].querySelector('summary')?.textContent).toBe('shell.actions.runError3 calls');
  expect(groups[0].textContent).toContain('Ran npm run build');
  expect(historyRef.current?.style.height).toBe('180px');
  expect(container.textContent).toContain('• 完成測試');
  expect(container.textContent).not.toContain('Ask Codex');
  fireEvent.click(groups[0].querySelector('summary')!);
  refresh();
  expect(container.querySelector('details')?.open).toBe(true);
  expect(groups[0].textContent).toContain('  │ --production\n  └ first\n    second');
  expect(groups[0].textContent).toContain('not finished');
  fireEvent.click(groups[0].querySelector('summary')!);
  expect(groups[0].open).toBe(false);
  expect(terminal.write).not.toHaveBeenCalled();
  expect(terminal.input).not.toHaveBeenCalled();
  unmount();
  expect(available).toHaveBeenLastCalledWith(false);
  expect(dispose).toHaveBeenCalledTimes(5);
});

test('ordinary replies and unstructured examples stay in xterm', () => {
  const { historyRef } = setup(['Ran echo', '  └ example', '• 完成測試', '  Ran hello', '• Proposed Plan', '• Created a new file.', '• Tooling notes']);
  expect(historyRef.current).toBeNull();
});

test('a single live tool folds immediately and keeps its open state when results arrive', () => {
  const { historyRef, lines, refresh } = setup(['› request', '⠋ Running echo', '  │ hello', '']);
  const group = historyRef.current!.querySelector('details')!;
  expect(group.querySelector('summary')?.textContent).toBe('1 calls');
  expect(group.open).toBe(false);
  group.open = true;
  lines[1] = '• Ran echo';
  lines[3] = '  └ hello';
  refresh();
  expect(historyRef.current!.querySelector('details')).toBe(group);
  expect(group.open).toBe(true);
  expect(group.textContent).toContain('  └ hello');
});

test('yield to approval prompts, full-screen tools, local scrollback and terminal selection', () => {
  const { historyRef, lines, buffer, refresh, terminal } = setup(['• Ran demo', '  └ failed', '• response']);
  expect(historyRef.current).not.toBeNull();
  lines[4] = 'Do you want to proceed?';
  refresh();
  expect(historyRef.current).toBeNull();
  lines[4] = '› 草稿';
  buffer.type = 'alternate';
  refresh();
  expect(historyRef.current).toBeNull();
  buffer.type = 'normal';
  buffer.baseY = 1;
  refresh();
  expect(historyRef.current).toBeNull();
  buffer.baseY = 0;
  terminal.hasSelection.mockReturnValue(true);
  refresh();
  expect(historyRef.current).toBeNull();
  terminal.hasSelection.mockReturnValue(false);
  refresh();
  expect(historyRef.current).not.toBeNull();
});

test('long histories keep access to older lines through the original terminal', () => {
  const { original } = setup([...Array(605).fill('old'), '• Ran demo', '  └ output']);
  fireEvent.click(screen.getByRole('button', { name: 'shell.actions.olderRuns' }));
  expect(original).toHaveBeenCalledOnce();
});

test('combine activities across progress messages but start a new summary after each user prompt', () => {
  const { container } = setup([
    '› begin', '• Called', '  └ files.read({"path":"foo"})', '    first', '', '• Explored', '  └ List src',
    '• Searched the web for test', '• Ran build', '  └ done',
    '• 回答', '• Called server.tool(1)', '  └ ok', '• Failed download · 34ms', '  └ denied',
    '◦ Calling server.tool(2)', '  └ still working', '• Called unfinished', '• 結果',
    '› continue', '• Interrupted files.list', '  └ cancelled', '• 最後回覆',
  ]);
  const groups = container.querySelectorAll('details');
  expect(groups).toHaveLength(2);
  expect(groups[0].open).toBe(false);
  expect(groups[0].querySelector('summary')?.textContent).toBe('shell.actions.runError8 calls');
  expect(groups[0].textContent).toContain('files.read({"path":"foo"})\n    first\n\n• Explored');
  expect(groups[0].textContent).toContain('still working');
  expect(groups[1].querySelector('summary')?.textContent).toBe('shell.actions.runError1 calls');
  expect(groups[1].textContent).not.toContain('server.tool');
  for (const text of ['回答', '結果', '最後回覆', '› begin', '› continue']) {
    expect(screen.getByText(new RegExp(text)).closest('details')).toBeNull();
  }
});

test('folds a native tool list, structured custom tools, diffs, plans and failed patches', () => {
  const { container } = setup([
    'Tool calls (2)', '  ├ Read a.txt', '  └ Read b.txt', '• custom.lookup', '  └ details',
    '• Edited file.txt (+1 -1)', '    1 -old', '    1 +new', '', '• Updated Plan', '  └ ✔ verify',
    '✘ Failed to apply patch', '  └ diagnostics', '• 這是回覆', '  還有第二行',
  ]);
  expect(container.querySelector('summary')?.textContent).toBe('shell.actions.runError6 calls');
  for (const text of ['b.txt', 'details', '+new', 'verify', 'diagnostics']) {
    expect(screen.getByText(new RegExp(text.replace('+', '\\+'))).closest('details')).not.toBeNull();
  }
  expect(screen.getByText(/還有第二行/).closest('details')).toBeNull();
});

test('compact calls without a result or verb and native tool headings stay behind the same summary', () => {
  const { container } = setup([
    '• custom.lookup', '• Failed download', '• Interrupted fetch', '▾ Tool calls', '  Read note.txt',
    '  └ result', '  這是後續說明', '• Created a new file.',
  ]);
  expect(container.querySelector('summary')?.textContent).toBe('shell.actions.runError4 calls');
  expect(container.querySelector('details')?.textContent).toContain('Read note.txt');
  expect(screen.getByText(/這是後續說明/).closest('details')).toBeNull();
  expect(screen.getByText(/Created a new file/).closest('details')).toBeNull();
});

test('a redraw keeps expanded groups and avoids scrolling on composer-only writes', () => {
  const { container, lines, buffer, refresh, historyRef, available } = setup(['• Called db.query()', '  └ result']);
  const group = container.querySelector('details')!;
  group.open = true;
  const scroll = vi.fn();
  Object.defineProperties(historyRef.current!, { scrollTop: { get: () => 0, set: scroll }, scrollHeight: { value: 500 } });
  lines[buffer.cursorY] = '› 中文';
  refresh();
  lines[buffer.cursorY] = '';
  refresh();
  lines[buffer.cursorY] = '› 中文，';
  refresh();
  act(() => { vi.advanceTimersByTime(120); });
  expect(scroll).not.toHaveBeenCalled();
  expect(container.querySelector('details')).toBe(group);
  expect(group.open).toBe(true);
  expect(available.mock.calls).toEqual([[false], [true]]);
  lines[buffer.cursorY] = '';
  refresh();
  act(() => { vi.advanceTimersByTime(120); });
  expect(historyRef.current).toBeNull();
});

test('ConPTY space-padded rows preserve tool boundaries, omission notices and the following reply', () => {
  const { container } = setup([
    '• Explored', '  └ List src', '• Called fetch · 20ms', '  … 17 earlier lines hidden',
    '  └ output', '• Searched the web for test', '  後續說明',
  ].map(text => text.padEnd(40)), [1, 2, 3, 4, 5, 6]);
  const group = container.querySelector('details')!;
  expect(group.querySelector('summary')?.textContent).toBe('3 calls');
  expect(group.textContent).toContain('  … 17 earlier lines hidden\n  └ output');
  expect(screen.getByText('後續說明').closest('details')).toBeNull();
});

test('docks the mobile draft using only trailing empty rows and keeps live status and menu rows visible', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { screenElement, lines, buffer, terminal, historyRef, refresh, unmount } = setup([
    '› test', '• Running cmd', '', '', '', '', '', '',
  ]);
  const shift = () => screenElement.style.getPropertyValue('--codex-shift');
  const draft = lines.slice(8);
  const moveTo = (row: number) => {
    lines.fill('', 3);
    lines.splice(row, draft.length, ...draft);
    buffer.cursorY = row + 1;
    refresh();
  };
  document.body.append(terminal.textarea);
  terminal.textarea.focus();
  refresh();
  expect(shift()).toBe('');
  expect(historyRef.current?.style.height).toBe('144px');
  const pane = historyRef.current;
  lines[1] = '• Ran cmd';
  lines[2] = '  └ result';
  moveTo(4);
  expect(shift()).toBe('72px');
  expect(historyRef.current?.style.height).toBe('144px');
  buffer.cursorY = 1;
  refresh();
  expect(historyRef.current).toBe(pane);
  expect(shift()).toBe('72px');
  moveTo(7);
  expect(shift()).toBe('18px');
  expect(historyRef.current?.style.height).toBe('144px');
  lines[11] = '  second status';
  refresh();
  expect(shift()).toBe('');
  expect(historyRef.current?.style.height).toBe('126px');
  moveTo(4);
  lines[11] = '  /status';
  refresh();
  expect(shift()).toBe('');
  moveTo(4);
  terminal.textarea.blur();
  refresh();
  expect(shift()).toBe('');
  terminal.textarea.focus();
  refresh();
  unmount();
  expect(shift()).toBe('');
  terminal.textarea.remove();
});

test('focus never displaces a raw grid without folded history', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { screenElement, lines, buffer, terminal, refresh } = setup(['• answer', '', '', '', '']);
  lines.splice(1, 8, ...lines.slice(5), '', '', '', '');
  buffer.cursorY = 2;
  document.body.append(terminal.textarea);
  terminal.textarea.focus();
  refresh();
  expect(screenElement.style.getPropertyValue('--codex-shift')).toBe('');
  terminal.textarea.remove();
});
