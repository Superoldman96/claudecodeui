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
      getCell: () => ({ isFgPalette: () => lines[index] === '• Ran another', getFgColor: () => 1 }),
    }),
  };
  const dispose = vi.fn();
  let redraw = () => {};
  const terminal = {
    buffer: { active: buffer, onBufferChange: () => ({ dispose }) }, rows: lines.length, options: { fontSize: 14 },
    hasSelection: vi.fn().mockReturnValue(false), element: { querySelector: () => ({ clientHeight: lines.length * 18 }) },
    onResize: () => ({ dispose }),
    onWriteParsed: (listener: () => void) => { redraw = listener; return { dispose }; },
    onSelectionChange: () => ({ dispose }), onScroll: () => ({ dispose }),
    input: vi.fn(), write: vi.fn(),
  };
  const available = vi.fn();
  const view = render(<CodexRunHistory onAvailable={available} terminalRef={{ current: terminal as unknown as Terminal }} historyRef={historyRef} onShowOriginal={original} />);
  const refresh = () => act(() => { redraw(); vi.advanceTimersByTime(1); });
  refresh();
  return { ...view, historyRef, lines, terminal, buffer, original, refresh, dispose, available };
}

test('only completed Ran cells fold, independently of wrapping, subsequent answers and errors', () => {
  const { container, historyRef, refresh, terminal, unmount, dispose, available } = setup([
    '• Ran npm run bu', 'ild', '  │ --production', '  └ first', '    second',
    '• Ran another', '  └ no permission', '• 完成測試', '• Running echo', '  └ not finished',
  ], [1]);
  const groups = container.querySelectorAll('details');
  expect(available).toHaveBeenLastCalledWith(true);
  expect(groups).toHaveLength(2);
  expect(groups[0].open).toBe(false);
  expect(groups[0].querySelector('summary')?.textContent).toBe('Ran npm run build');
  expect(groups[1].textContent).toContain('shell.actions.runError');
  expect(historyRef.current?.style.height).toBe('180px');
  expect(container.textContent).toContain('• 完成測試');
  expect(container.textContent).not.toContain('Ask Codex');
  fireEvent.click(groups[0].querySelector('summary')!);
  refresh();
  expect(container.querySelector('details')?.open).toBe(true);
  expect(groups[0].textContent).toContain('  │ --production\n  └ first\n    second');
  expect(groups[1].open).toBe(false);
  fireEvent.click(groups[0].querySelector('summary')!);
  expect(groups[0].open).toBe(false);
  expect(terminal.write).not.toHaveBeenCalled();
  expect(terminal.input).not.toHaveBeenCalled();
  unmount();
  expect(available).toHaveBeenLastCalledWith(false);
  expect(dispose).toHaveBeenCalledTimes(5);
});

test('leave an ordinary conversation, partial command and unstructured examples in xterm', () => {
  const { historyRef, lines, refresh } = setup(['Ran echo', '  └ example', '• Ran echo', '  │ hello', '  ']);
  expect(historyRef.current).toBeNull();
  lines[4] = '  └ (no output)';
  refresh();
  expect(historyRef.current?.querySelectorAll('details')).toHaveLength(1);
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

test('collapses adjacent completed calls across tools and blank lines, keeping failures and live activity visible', () => {
  const { container } = setup([
    '• Called', '  └ files.read({"path":"foo"})', '    first', '', '• Explored', '  └ List src',
    '• Searched the web for test', '• Ran build', '  └ done',
    '• 回答', '• Called server.tool(1)', '  └ ok', '• Failed download · 34ms', '  └ denied',
    '• Calling server.tool(2)', '  └ still working', '• Called unfinished',
  ]);
  const groups = container.querySelectorAll('details');
  expect(groups).toHaveLength(3);
  expect(groups[0].open).toBe(false);
  expect(groups[0].querySelector('summary')?.textContent).toBe('4 calls');
  expect(groups[0].textContent).toContain('files.read({"path":"foo"})\n    first\n\n• Explored');
  expect(groups[1].textContent).toContain('server.tool(1)');
  expect(groups[2].querySelector('summary')?.textContent).toContain('shell.actions.runError');
  for (const text of ['回答', 'still working', 'unfinished']) {
    expect(screen.getByText(new RegExp(text)).closest('details')).toBeNull();
  }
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
