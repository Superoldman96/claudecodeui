import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Terminal } from '@xterm/xterm';
import { afterEach, expect, test, vi } from 'vitest';

import CodexRunHistory from '@/modules/shell/CodexRunHistory';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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
      getCell: () => ({ isFgPalette: () => index === 5, getFgColor: () => 1 }),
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
