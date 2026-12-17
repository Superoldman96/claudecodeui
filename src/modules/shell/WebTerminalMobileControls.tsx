import { useEffect, useState, type RefObject } from 'react';
import type { Terminal } from '@xterm/xterm';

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
  active: boolean;
  connected: boolean;
};

/** Used by the plugins module to give the bundled terminal the same touch controls as Shell. */
export default function WebTerminalMobileControls({ containerRef }: { containerRef: RefObject<HTMLDivElement> }) {
  // Keep each native draft mounted when the user changes terminal tabs.
  const [tabs, setTabs] = useState<TerminalTab[]>([]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !window.matchMedia('(pointer: coarse)').matches) return;

    const sync = () => {
      const state = (window as Window & {
        __wtState?: { sessions: Map<string, WebTerminalSession>; activeId: string | null };
      }).__wtState;
      if (!state?.sessions) return;
      const attached = [...state.sessions.values()].filter(session => container.contains(session.el));
      setTabs(attached.map(session => ({
        session, active: session.id === state.activeId, connected: session.status === 'connected',
      })));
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

  const active = tabs.find(tab => tab.active)?.session;
  useEffect(() => {
    if (!active) return;
    const selection = installMobileTerminalSelection(active.terminal, active.el, {
      maxFontSize: 32,
      onFontSizeChange: (size) => {
        active.terminal.options.fontSize = size;
        active.show(); // Refit the pane and report its new dimensions to the PTY.
      },
    });
    return () => {
      selection?.dispose();
      active.terminal.textarea?.removeAttribute('inert');
    };
  }, [active]);

  return tabs.map(({ session, active: visible, connected }) => (
    <div
      key={session.id}
      hidden={!visible}
      className="shrink-0"
      // The plugin calls xterm.focus() after a keyboard resize. Keep the
      // native editor focused through composition and restore xterm on blur.
      onFocus={() => session.terminal.textarea?.setAttribute('inert', '')}
      onBlur={() => session.terminal.textarea?.removeAttribute('inert')}
    >
      <TerminalShortcutsPanel terminalRef={{ current: session.terminal }} isConnected={visible && connected} />
    </div>
  ));
}
