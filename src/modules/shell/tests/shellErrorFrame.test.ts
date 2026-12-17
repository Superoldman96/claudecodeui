import { act, renderHook } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useShellConnection } from '@/modules/shell/hooks/useShellConnection';
import type { Project, ProjectSession } from '@/shared/types';

// Only the URL builder is stubbed: it reads a stored auth token and would bail
// before a socket is ever constructed. `parseShellMessage` stays real, because
// what is under test is how a parsed frame is dispatched.
vi.mock('@/modules/shell/utils/socket', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getShellWebSocketUrl: () => 'ws://localhost/shell',
}));

class FakeSocket {
  static last: FakeSocket | null = null;

  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];

  constructor() {
    FakeSocket.last = this;
  }

  send(payload: string) {
    this.sent.push(payload);
  }

  close() {
    this.readyState = 3;
  }
}

const ref = <T,>(value: T): MutableRefObject<T> => ({ current: value });

function renderConnection(codex = false) {
  const write = vi.fn();
  const clearTerminalScreen = vi.fn();
  const closeSocket = vi.fn();
  const terminalRef = ref({ write, cols: 80, rows: 24 } as unknown as Terminal | null);

  const view = renderHook(() =>
    useShellConnection({
      wsRef: ref<WebSocket | null>(null),
      terminalRef,
      fitAddonRef: ref({ fit: vi.fn() } as unknown as FitAddon | null),
      selectedProjectRef: ref<Project | null | undefined>({
        fullPath: '/tmp/gone',
        path: '/tmp/gone',
      } as Project),
      selectedSessionRef: ref<ProjectSession | null | undefined>(codex ? { __provider: 'codex' } as ProjectSession : null),
      initialCommandRef: ref<string | null | undefined>(null),
      isPlainShellRef: ref(false),
      bypassPermissionsRef: ref(false),
      isDarkModeRef: ref(true),
      onProcessCompleteRef: ref<((exitCode: number) => void) | null | undefined>(null),
      isInitialized: true,
      autoConnect: false,
      closeSocket,
      clearTerminalScreen,
    }),
  );

  act(() => {
    view.result.current.connectToShell();
  });
  act(() => {
    FakeSocket.last?.onopen?.();
  });

  return { view, write, clearTerminalScreen, closeSocket, socket: FakeSocket.last! };
}

describe('shell socket error frames', () => {
  beforeEach(() => {
    FakeSocket.last = null;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('writes the server error into the terminal instead of dropping it', () => {
    const { write, socket } = renderConnection();

    act(() => {
      socket.onmessage?.({
        data: JSON.stringify({ type: 'error', message: 'Invalid project path' }),
      });
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0]).toContain('Invalid project path');
  });

  it('keeps the socket open so the message it just wrote is not cleared', () => {
    const { clearTerminalScreen, closeSocket, socket } = renderConnection();

    act(() => {
      socket.onmessage?.({
        data: JSON.stringify({ type: 'error', message: 'Invalid session ID' }),
      });
    });

    expect(clearTerminalScreen).not.toHaveBeenCalled();
    expect(closeSocket).not.toHaveBeenCalled();
    expect(socket.readyState).toBe(1);
  });

  it('falls back to a generic label when the frame carries no message', () => {
    const { write, socket } = renderConnection();

    act(() => {
      socket.onmessage?.({ data: JSON.stringify({ type: 'error' }) });
    });

    expect(write.mock.calls[0][0]).toContain('Shell error');
  });

  it('still writes plain output frames unchanged', () => {
    const { write, socket } = renderConnection();

    act(() => {
      socket.onmessage?.({ data: JSON.stringify({ type: 'output', data: 'hello' }) });
    });

    expect(write).toHaveBeenCalledWith('hello');
  });

  it('presents split synchronized updates atomically and preserves surrounding output', () => {
    vi.useFakeTimers();
    const { write, socket } = renderConnection();
    const output = (data: string) => socket.onmessage?.({ data: JSON.stringify({ type: 'output', data }) });
    const start = '\x1b[?2026h';
    const end = '\x1b[?2026l';
    output('before' + start.slice(0, 4));
    output(start.slice(4) + '\x1b[2J');
    output('畫面' + end.slice(0, 2));
    expect(write.mock.calls.flat()).toEqual(['before']);
    output(end.slice(2) + start + 'next' + end + 'after' + start + 'third');
    expect(write.mock.calls.flat()).toEqual(['before', `${start}\x1b[2J畫面${end}${start}next${end}after`]);
    output(end);
    vi.advanceTimersByTime(150);
    expect(write).toHaveBeenLastCalledWith(`${start}third${end}`);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('coalesces mobile Codex cursor jumps outside sync markers, including split hidden-cursor repaints', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { write, socket } = renderConnection(true);
    const output = (data: string) => socket.onmessage?.({ data: JSON.stringify({ type: 'output', data }) });
    const first = '\x1b[?2026h\x1b[?25l\x1b[11;1H\x1b[?25h\x1b[?2026l';
    const clear = '\x1b[?25l\r\x1b[2K';
    const last = '› 中文\x1b[15;7H\x1b[?25h';
    output(first);
    vi.advanceTimersByTime(14);
    output(clear);
    vi.advanceTimersByTime(40);
    expect(write).not.toHaveBeenCalled();
    output(last);
    vi.advanceTimersByTime(22);
    expect(write).toHaveBeenCalledExactlyOnceWith(first + clear + last);
    for (let i = 0; i < 10; i++) {
      output(first);
      vi.advanceTimersByTime(10);
    }
    expect(write).toHaveBeenLastCalledWith(first.repeat(10));
    output('ordinary');
    expect(write).toHaveBeenLastCalledWith('ordinary');
  });

  it('bounds unterminated frames, flushes before errors and drops pending data on disconnect', () => {
    vi.useFakeTimers();
    const { write, view, socket } = renderConnection();
    const start = '\x1b[?2026h';
    const output = (data: string) => socket.onmessage?.({ data: JSON.stringify({ type: 'output', data }) });
    output(start + 'partial');
    vi.advanceTimersByTime(70);
    output(' more');
    vi.advanceTimersByTime(35);
    expect(write).toHaveBeenLastCalledWith(start + 'partial more');
    const large = start + 'x'.repeat(256 * 1024);
    output(large);
    expect(write).toHaveBeenLastCalledWith(large);
    output(start + 'early');
    socket.onmessage?.({ data: JSON.stringify({ type: 'error', message: 'problem' }) });
    expect(write.mock.calls[2][0]).toBe(start + 'early');
    expect(write.mock.calls[3][0]).toContain('problem');
    output(start + 'stale');
    act(() => view.result.current.disconnectFromShell());
    vi.advanceTimersByTime(150);
    expect(write).toHaveBeenCalledTimes(4);
  });
});
