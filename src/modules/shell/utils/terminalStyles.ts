import type { Terminal } from '@xterm/xterm';

const XTERM_STYLE_ELEMENT_ID = 'shell-xterm-focus-style';

const XTERM_FOCUS_STYLES = `
  .xterm .xterm-screen {
    outline: none !important;
  }
  .xterm:focus .xterm-screen {
    outline: none !important;
  }
  .xterm-screen:focus {
    outline: none !important;
  }
`;

export function ensureXtermFocusStyles(): void {
  if (typeof document === 'undefined') {
    return;
  }

  if (document.getElementById(XTERM_STYLE_ELEMENT_ID)) {
    return;
  }

  const styleSheet = document.createElement('style');
  styleSheet.id = XTERM_STYLE_ELEMENT_ID;
  styleSheet.type = 'text/css';
  styleSheet.innerText = XTERM_FOCUS_STYLES;
  document.head.appendChild(styleSheet);
}

/** Restore the visible grid and scrollbar together without changing which line is being read. */
export function repaintTerminal(terminal: Terminal): void {
  // xterm 5 can measure a zero-height viewport during hidden output. A
  // same-size fit skips its scroll-area sync, and refresh() only draws rows.
  // Keep the private compatibility call optional for other xterm versions.
  const core = (terminal as Terminal & {
    _core?: { viewport?: { syncScrollArea?: (immediate: boolean) => void } };
  })._core;
  core?.viewport?.syncScrollArea?.(true);
  terminal.refresh(0, terminal.rows - 1);
}
