import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import WebTerminalMobileControls from '@/modules/shell/WebTerminalMobileControls';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/modules/shell/utils/mobileTerminalSelection', () => ({
  installMobileTerminalSelection: () => ({ dispose: vi.fn() }),
}));

afterEach(() => vi.unstubAllGlobals());

function session(id: string) {
  const el = document.createElement('div');
  const overlay = document.createElement('div');
  overlay.hidden = true;
  const textarea = document.createElement('textarea');
  el.append(overlay, textarea);
  return {
    id, el, overlay, status: 'connected',
    terminal: { input: vi.fn(), paste: vi.fn(), textarea, element: el, onRender: () => ({ dispose: vi.fn() }) },
  };
}

test('terminal input follows the active pane, detaches while disconnected and resumes on reconnect', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const container = document.createElement('div');
  const panes = document.createElement('div');
  panes.className = 'wt-panes';
  const first = session('one');
  const second = session('two');
  const state = { activeId: first.id, sessions: new Map([[first.id, first]]) };
  vi.stubGlobal('__wtState', state);
  const { unmount } = render(<WebTerminalMobileControls containerRef={{ current: container }} />);
  panes.append(first.el);
  container.append(panes);
  const enter = () => screen.getByRole<HTMLButtonElement>('button', { name: 'terminalShortcuts.enter' });
  await waitFor(() => expect(enter().disabled).toBe(false));
  expect(screen.queryByRole('textbox')).toBeNull();
  const type = (pane: typeof first, data: string) => fireEvent.input(pane.terminal.textarea, { data, inputType: 'insertText' });
  type(first, '中文');
  expect(first.terminal.input).toHaveBeenCalledExactlyOnceWith('中文');

  const firstButton = enter();
  state.sessions.set(second.id, second);
  state.activeId = second.id;
  first.el.hidden = true;
  panes.append(second.el);
  await waitFor(() => expect(enter()).not.toBe(firstButton));
  type(first, 'hidden');
  type(second, ' test ');
  expect(first.terminal.input).toHaveBeenCalledTimes(1);
  expect(second.terminal.input).toHaveBeenCalledExactlyOnceWith(' test ');

  state.activeId = first.id;
  second.el.hidden = true;
  first.el.hidden = false;
  first.status = 'reconnecting';
  first.overlay.hidden = false;
  await waitFor(() => expect(enter().disabled).toBe(true));
  type(first, 'offline');
  expect(first.terminal.input).toHaveBeenCalledTimes(1);
  first.status = 'connected';
  first.overlay.hidden = true;
  await waitFor(() => expect(enter().disabled).toBe(false));
  type(first, '！');
  expect(first.terminal.input).toHaveBeenLastCalledWith('！');
  unmount();
  type(first, 'detached');
  expect(first.terminal.input).toHaveBeenCalledTimes(2);
});
