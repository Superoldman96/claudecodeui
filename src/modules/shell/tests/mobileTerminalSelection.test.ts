import type { Terminal } from '@xterm/xterm';
import { afterEach, expect, test, vi } from 'vitest';

import { installMobileTerminalSelection } from '@/modules/shell/utils/mobileTerminalSelection';
import { copyTextToClipboard } from '@/shared/utils';

vi.mock('@/shared/utils', () => ({ copyTextToClipboard: vi.fn() }));
vi.mock('@/modules/i18n', () => ({ i18n: { t: (key: string) => key } }));

function setupTerminal() {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { maxTouchPoints: 1 });
  const container = document.createElement('div');
  const element = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: 300 });
  container.append(element);
  document.body.append(container);
  element.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200);
  const cells = ['中', '', '文', '', ' ', 'A', ' '];
  const line = {
    length: cells.length,
    getCell: (col: number) => ({
      getChars: () => cells[col],
      getWidth: () => [0, 2].includes(col) ? 2 : cells[col] ? 1 : 0,
    }),
  };
  const active = { type: 'normal', viewportY: 5, baseY: 10, getLine: () => line };
  const subscribe = () => ({ dispose: vi.fn() });
  const terminal = {
    element, rows: 10, cols: 30, buffer: { active }, modes: { mouseTrackingMode: 'none' },
    scrollLines: vi.fn(), select: vi.fn(), getSelection: () => '中文', clearSelection: vi.fn(),
    onSelectionChange: subscribe, onResize: subscribe, onScroll: subscribe,
  };
  const manager = installMobileTerminalSelection(terminal as unknown as Terminal, container)!;
  const touch = (type: string, y?: number, x = 32) => {
    const touches = y === undefined ? [] : [{ clientX: x, clientY: y }];
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches });
    element.dispatchEvent(event);
    return event;
  };
  return { container, terminal, touch, manager };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test('a drag scrolls both ways by display rows without duplicate movement, selection or keyboard taps', () => {
  const { touch, manager, terminal } = setupTerminal();
  const xtermMove = vi.fn();
  terminal.element.addEventListener('touchmove', xtermMove);
  touch('touchstart', 100);
  expect(touch('touchmove', 145).defaultPrevented).toBe(true);
  touch('touchmove', 160);
  touch('touchmove', 120);
  expect(terminal.scrollLines.mock.calls).toEqual([[-2], [-1], [2]]);
  expect(xtermMove).not.toHaveBeenCalled();
  expect(touch('touchend').defaultPrevented).toBe(true);
  vi.advanceTimersByTime(650);
  expect(terminal.select).not.toHaveBeenCalled();
  touch('touchstart', 70);
  expect(touch('touchend').defaultPrevented).toBe(false);
  manager.dispose();
  touch('touchmove', 0);
  expect(xtermMove).toHaveBeenCalledOnce();
});

test('full-screen CLIs receive wheel movements at the finger position instead of local scrollback', () => {
  const { touch, manager, terminal } = setupTerminal();
  terminal.buffer.active.type = 'alternate';
  const wheel = vi.fn();
  terminal.element.addEventListener('wheel', wheel);
  touch('touchstart', 100);
  touch('touchmove', 60);
  touch('touchend');
  expect(terminal.scrollLines).not.toHaveBeenCalled();
  expect(wheel).toHaveBeenCalledTimes(2);
  expect(wheel.mock.calls[0][0]).toMatchObject({ deltaY: 1, clientY: 60, clientX: 32 });
  manager.dispose();
});

test('a single-cell selection has two distinct drag targets', () => {
  const { container, touch, manager } = setupTerminal();
  touch('touchstart', 50, 55);
  vi.advanceTimersByTime(550);
  const start = container.querySelector<HTMLElement>('[data-handle-type="start"]')!;
  const end = container.querySelector<HTMLElement>('[data-handle-type="end"]')!;
  expect(parseFloat(end.style.left) - parseFloat(start.style.left)).toBeGreaterThan(parseFloat(start.style.width));
  manager.dispose();
});

test('long press on a wide continuation cell selects the whole Chinese word and offers manual copy when blocked', async () => {
  const { container, touch, terminal, manager } = setupTerminal();
  vi.mocked(copyTextToClipboard).mockResolvedValue(false);
  touch('touchstart', 50);
  vi.advanceTimersByTime(650);
  expect(terminal.select).toHaveBeenCalledWith(0, 7, 4);
  expect(touch('touchend').defaultPrevented).toBe(true);
  container.querySelector('button')!.click();
  await Promise.resolve();
  expect(copyTextToClipboard).toHaveBeenCalledWith('中文');
  const field = container.querySelector('textarea')!;
  expect(field.value).toBe('中文');
  expect(field.selectionEnd).toBe(2);
  touch('touchstart', 100);
  touch('touchmove', 140);
  expect(terminal.clearSelection).toHaveBeenCalledOnce();
  expect(terminal.scrollLines).toHaveBeenCalledWith(-2);
  manager.dispose();
});

test('inline TUIs with mouse reporting still scroll through terminal history locally', () => {
  const { touch, manager, terminal } = setupTerminal();
  terminal.modes.mouseTrackingMode = 'any';
  const wheel = vi.fn();
  terminal.element.addEventListener('wheel', wheel);
  touch('touchstart', 100);
  touch('touchmove', 160);
  touch('touchend');
  expect(terminal.scrollLines).toHaveBeenCalledWith(-3);
  expect(wheel).not.toHaveBeenCalled();
  terminal.buffer.active.baseY = 0;
  touch('touchstart', 100);
  touch('touchmove', 140);
  expect(wheel).toHaveBeenCalledTimes(2);
  manager.dispose();
});

test('a pane that finishes layout during a gesture can scroll immediately', () => {
  const { touch, manager, terminal } = setupTerminal();
  const measure = terminal.element.getBoundingClientRect;
  terminal.element.getBoundingClientRect = () => new DOMRect();
  touch('touchstart', 100);
  terminal.element.getBoundingClientRect = measure;
  touch('touchmove', 160);
  expect(terminal.scrollLines).toHaveBeenCalledWith(-3);
  manager.dispose();
});
