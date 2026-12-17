import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { Terminal } from '@xterm/xterm';

import { repaintTerminal } from '@/modules/shell/utils/terminalStyles';
import TerminalShortcutsPanel from '@/modules/shell/TerminalShortcutsPanel';
import { installMobileTerminalSelection } from '@/modules/shell/utils/mobileTerminalSelection';

// The pinned web-terminal v1.1 owns its live sessions across plugin remounts.
// Read only the sessions attached to this host, never a user-installed copy.
type WebTerminalSession = {
  id: string;
  el: HTMLElement;
  terminal: Terminal;
  status: string;
  show: () => void;
};

type TerminalTab = {
  session: WebTerminalSession;
  connected: boolean;
};

/** Used by the plugins module to give the bundled terminal the same touch controls as Shell. */
export default function WebTerminalMobileControls({ containerRef }: { containerRef: RefObject<HTMLDivElement> }) {
  // Only the visible session owns touch and input listeners.
  const [tab, setTab] = useState<TerminalTab | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !window.matchMedia('(pointer: coarse)').matches) return;

    const sync = () => {
      const state = (window as Window & {
        __wtState?: { sessions: Map<string, WebTerminalSession>; activeId: string | null };
      }).__wtState;
      const session = state?.activeId ? state.sessions.get(state.activeId) : undefined;
      setTab(session && container.contains(session.el)
        ? { session, connected: session.status === 'connected' }
        : null);
    };

    // Only observe pane additions, removals and visibility (including the
    // connection overlay). Never observe xterm's scrollback or text updates.
    const listObserver = new MutationObserver(sync);
    const visibilityObserver = new MutationObserver(sync);
    const attach = () => {
      listObserver.disconnect();
      visibilityObserver.disconnect();
      const panes = container.querySelector('.wt-panes');
      if (panes) {
        listObserver.observe(panes, { childList: true });
        visibilityObserver.observe(panes, { attributes: true, attributeFilter: ['hidden'], subtree: true });
      }
      sync();
    };
    const mountObserver = new MutationObserver(attach);
    mountObserver.observe(container, { childList: true });
    attach();
    return () => {
      mountObserver.disconnect();
      listObserver.disconnect();
      visibilityObserver.disconnect();
    };
  }, [containerRef]);

  const active = tab?.session;
  const terminalRef = useMemo(() => ({ current: active?.terminal ?? null }), [active]);
  useEffect(() => {
    if (!active) return;
    const selection = installMobileTerminalSelection(active.terminal, active.el, {
      maxFontSize: 32,
      onFontSizeChange: (size) => {
        active.terminal.options.fontSize = size;
        active.show(); // Refit the pane and report its new dimensions to the PTY.
      },
    });
    const restore = () => {
      if (!document.hidden && !active.el.hidden && active.el.clientHeight) repaintTerminal(active.terminal);
    };
    const frame = window.requestAnimationFrame(restore);
    document.addEventListener('visibilitychange', restore);
    window.addEventListener('pageshow', restore);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', restore);
      window.removeEventListener('pageshow', restore);
      selection?.dispose();
    };
  }, [active]);

  return tab ? (
    <TerminalShortcutsPanel
      key={tab.session.id}
      terminalRef={terminalRef}
      isConnected={tab.connected}
    />
  ) : null;
}
