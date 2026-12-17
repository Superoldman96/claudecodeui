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
  el.append(overlay);
  return {
    id, el, overlay, status: 'connected',
    terminal: { input: vi.fn(), paste: vi.fn(), textarea: document.createElement('textarea') },
  };
}

test('terminal tab changes isolate drafts and disconnects disable sending until the pane reconnects', async () => {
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
  const draft = await screen.findByRole<HTMLTextAreaElement>('textbox');
  fireEvent.focus(draft);
  expect(first.terminal.textarea.hasAttribute('inert')).toBe(true);
  fireEvent.input(draft, { target: { value: '  中文， 草稿！' } });

  state.sessions.set(second.id, second);
  state.activeId = second.id;
  first.el.hidden = true;
  panes.append(second.el);
  await waitFor(() => expect(screen.getByRole('textbox')).not.toBe(draft));
  expect(first.terminal.textarea.hasAttribute('inert')).toBe(false);
  const other = screen.getByRole<HTMLTextAreaElement>('textbox');
  expect(other.value).toBe('');
  fireEvent.input(other, { target: { value: 'second' } });
  fireEvent.click(screen.getByRole('button', { name: 'terminalShortcuts.send' }));
  expect(second.terminal.paste).toHaveBeenCalledWith('second');
  expect(first.terminal.paste).not.toHaveBeenCalled();

  state.activeId = first.id;
  second.el.hidden = true;
  first.el.hidden = false;
  first.status = 'reconnecting';
  first.overlay.hidden = false;
  await waitFor(() => expect(screen.getByRole('textbox')).toBe(draft));
  expect(draft.value).toBe('  中文， 草稿！');
  expect(draft.disabled).toBe(true);
  first.status = 'connected';
  first.overlay.hidden = true;
  await waitFor(() => expect(draft.disabled).toBe(false));
  fireEvent.focus(draft);
  unmount();
  expect(first.terminal.textarea.hasAttribute('inert')).toBe(false);
});
