import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { ClipboardAddon, type IClipboardProvider } from '@xterm/addon-clipboard';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import type { ITerminalOptions } from '@xterm/xterm';

import { useTheme } from '@/shared/context/ThemeContext';
import type { MobileTerminalSelectionManager, Project } from '@/shared/types';
import { copyTextToClipboard } from '@/shared/utils';
import { installMobileTerminalSelection } from '@/modules/shell/utils/mobileTerminalSelection';
import { sendSocketMessage } from '@/modules/shell/utils/socket';
import { ensureXtermFocusStyles, repaintTerminal } from '@/modules/shell/utils/terminalStyles';

const TERMINAL_RESIZE_DELAY_MS = 50;

const TERMINAL_OPTIONS: ITerminalOptions = {
  cursorBlink: true,
  fontSize: 14,
  fontFamily: 'Menlo, Monaco, "Courier New", monospace',
  allowProposedApi: true,
  allowTransparency: false,
  convertEol: true,
  scrollback: 10000,
  tabStopWidth: 4,
  windowsMode: false,
  macOptionIsMeta: true,
  macOptionClickForcesSelection: true,
};

// The options that follow the app's light/dark theme. They are applied when the
// terminal is created and re-applied to the open terminal on every toggle, so the
// pty behind it keeps running. xterm answers OSC 10/11 colour queries from
// `theme`, which is what TUIs that probe the terminal at startup (Codex, Claude
// Code's "auto" theme) read to choose a light or dark look.
type TerminalColorOptions = Pick<ITerminalOptions, 'theme' | 'minimumContrastRatio'>;

const DARK_TERMINAL_COLORS: TerminalColorOptions = {
  // xterm's default: leave the colours programs ask for untouched.
  minimumContrastRatio: 1,
  // Keep the runtime theme keys used by the previous JSX implementation.
  theme: {
    background: '#1e1e1e',
    foreground: '#d4d4d4',
    cursor: '#ffffff',
    cursorAccent: '#1e1e1e',
    selectionBackground: '#264f78',
    selectionForeground: '#ffffff',
    black: '#000000',
    red: '#cd3131',
    green: '#0dbc79',
    yellow: '#e5e510',
    blue: '#2472c8',
    magenta: '#bc3fbc',
    cyan: '#11a8cd',
    white: '#e5e5e5',
    brightBlack: '#666666',
    brightRed: '#f14c4c',
    brightGreen: '#23d18b',
    brightYellow: '#f5f543',
    brightBlue: '#3b8eea',
    brightMagenta: '#d670d6',
    brightCyan: '#29b8db',
    brightWhite: '#ffffff',
    extendedAnsi: [
      '#000000',
      '#800000',
      '#008000',
      '#808000',
      '#000080',
      '#800080',
      '#008080',
      '#c0c0c0',
      '#808080',
      '#ff0000',
      '#00ff00',
      '#ffff00',
      '#0000ff',
      '#ff00ff',
      '#00ffff',
      '#ffffff',
    ],
  },
};

const LIGHT_TERMINAL_COLORS: TerminalColorOptions = {
  // Many CLIs hard-code truecolor accents picked for a dark background (bright
  // yellow, white, cyan). WCAG AA contrast (VS Code's terminal default) makes
  // xterm darken just those cells on white instead of leaving them unreadable.
  minimumContrastRatio: 4.5,
  // Based on GitHub's Primer light palette. The bright variants are darker than
  // Primer's, because xterm draws bold text in them: every colour except the two
  // whites keeps at least 4.5:1 against the white background.
  theme: {
    background: '#ffffff',
    foreground: '#1f2328',
    cursor: '#1f2328',
    cursorAccent: '#ffffff',
    selectionBackground: '#add6ff',
    selectionForeground: '#1f2328',
    black: '#24292f',
    red: '#cf222e',
    green: '#116329',
    yellow: '#9a6700',
    blue: '#0969da',
    magenta: '#8250df',
    cyan: '#1b7c83',
    white: '#6e7781',
    brightBlack: '#57606a',
    brightRed: '#a40e26',
    brightGreen: '#1a7f37',
    brightYellow: '#7d4e00',
    brightBlue: '#0550ae',
    brightMagenta: '#6639ba',
    brightCyan: '#0e6d73',
    brightWhite: '#8c959f',
  },
};

// CLIs running inside the pty (e.g. `claude auth login`'s "press c to copy"
// device-flow prompt) write to the clipboard via an OSC 52 escape sequence,
// not a browser event — xterm.js ignores OSC 52 unless a clipboard addon is
// loaded. Routes writes through the same fallback-aware helper the terminal's
// own selection-copy shortcut uses, since `navigator.clipboard` is often
// unavailable on self-hosted, non-HTTPS deployments.
// `ClipboardSelectionType.SYSTEM` is `'c'` (vs. `'p'` for the X11 primary
// selection) — compared as a literal since the addon ships it as a const
// enum, which isolatedModules builds (esbuild/Vite) can't import as a value.
const oscClipboardProvider: IClipboardProvider = {
  readText: async (selection) => {
    if (selection !== 'c') {
      return '';
    }
    try {
      return (await navigator.clipboard?.readText?.()) || '';
    } catch {
      return '';
    }
  },
  writeText: async (selection, text) => {
    if (selection !== 'c') {
      return;
    }
    await copyTextToClipboard(text);
  },
};

// The addon's published typings declare a single `(provider?)` constructor
// param, but the shipped runtime actually takes `(base64?, provider?)` — see
// node_modules/@xterm/addon-clipboard/lib/addon-clipboard.js. Cast to call it
// the way it's really implemented.
const ClipboardAddonCtor = ClipboardAddon as unknown as new (
  base64?: unknown,
  provider?: IClipboardProvider,
) => ClipboardAddon;

type UseShellTerminalOptions = {
  terminalContainerRef: RefObject<HTMLDivElement>;
  terminalRef: MutableRefObject<Terminal | null>;
  fitAddonRef: MutableRefObject<FitAddon | null>;
  wsRef: MutableRefObject<WebSocket | null>;
  selectedProject: Project | null | undefined;
  minimal: boolean;
  isRestarting: boolean;
  closeSocket: () => void;
};

type UseShellTerminalResult = {
  isInitialized: boolean;
  clearTerminalScreen: () => void;
  disposeTerminal: () => void;
};

export function useShellTerminal({
  terminalContainerRef,
  terminalRef,
  fitAddonRef,
  wsRef,
  selectedProject,
  minimal,
  isRestarting,
  closeSocket,
}: UseShellTerminalOptions): UseShellTerminalResult {
  const { isDarkMode } = useTheme();
  const [isInitialized, setIsInitialized] = useState(false);
  // Read through a ref when the terminal is created: with the theme in that
  // effect's dependencies, a toggle would dispose the terminal and close the
  // socket instead of repainting the session that is running.
  const isDarkModeRef = useRef(isDarkMode);
  const mobileSelectionRef = useRef<MobileTerminalSelectionManager | null>(null);
  const selectedProjectKey = selectedProject?.fullPath || selectedProject?.path || '';
  const hasSelectedProject = Boolean(selectedProject);

  useEffect(() => {
    ensureXtermFocusStyles();
  }, []);

  const clearTerminalScreen = useCallback(() => {
    if (!terminalRef.current) {
      return;
    }

    terminalRef.current.clear();
    terminalRef.current.write('\x1b[2J\x1b[H');
  }, [terminalRef]);

  const disposeTerminal = useCallback(() => {
    if (mobileSelectionRef.current) {
      mobileSelectionRef.current.dispose();
      mobileSelectionRef.current = null;
    }

    if (terminalRef.current) {
      terminalRef.current.dispose();
      terminalRef.current = null;
    }

    fitAddonRef.current = null;
    setIsInitialized(false);
  }, [fitAddonRef, terminalRef]);

  useEffect(() => {
    const terminalContainer = terminalContainerRef.current;
    if (!terminalContainer || !hasSelectedProject || isRestarting || terminalRef.current) {
      return;
    }

    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    const nextTerminal = new Terminal({
      ...TERMINAL_OPTIONS,
      cursorStyle: touch ? 'bar' : 'block',
      ...(isDarkModeRef.current ? DARK_TERMINAL_COLORS : LIGHT_TERMINAL_COLORS),
    });
    terminalRef.current = nextTerminal;

    // Match the CLI's two-cell width for emoji before parsing the first frame.
    nextTerminal.loadAddon(new Unicode11Addon());
    nextTerminal.unicode.activeVersion = '11';

    const nextFitAddon = new FitAddon();
    fitAddonRef.current = nextFitAddon;
    nextTerminal.loadAddon(nextFitAddon);

    nextTerminal.loadAddon(new ClipboardAddonCtor(undefined, oscClipboardProvider));

    // Avoid wrapped partial links in compact login flows.
    if (!minimal) {
      nextTerminal.loadAddon(new WebLinksAddon());
    }

    nextTerminal.open(terminalContainer);
    // WebKit can evict the canvas while the PWA is suspended. Use xterm's
    // DOM renderer on phones and fall back to it after a desktop context loss.
    if (!touch) {
      try {
        const renderer = new WebglAddon();
        renderer.onContextLoss(() => {
          renderer.dispose();
          repaintTerminal(nextTerminal);
        });
        nextTerminal.loadAddon(renderer);
      } catch {
        console.warn('[Shell] WebGL renderer unavailable, using DOM fallback');
      }
    }

    let needsRestore = false;
    const hidden = () => document.hidden || !terminalContainer.clientWidth || !terminalContainer.clientHeight;
    const fitVisibleTerminal = () => {
      if (hidden()) {
        needsRestore = true;
        return;
      }
      const { cols, rows } = nextTerminal;
      nextFitAddon.fit();
      if (cols !== nextTerminal.cols || rows !== nextTerminal.rows) {
        sendSocketMessage(wsRef.current, {
          type: 'resize', cols: nextTerminal.cols, rows: nextTerminal.rows,
        });
      }
      // FitAddon already redraws a changed grid. Only a restored pane needs an
      // extra scroll-area sync, including when its old grid still fits exactly.
      if (needsRestore) repaintTerminal(nextTerminal);
      needsRestore = false;
    };
    let fitTimer: number | undefined;
    const scheduleFit = () => {
      window.clearTimeout(fitTimer);
      // Record a short hide even if the pane is back before the debounce expires.
      if (hidden()) {
        needsRestore = true;
        return;
      }
      fitTimer = window.setTimeout(fitVisibleTerminal, TERMINAL_RESIZE_DELAY_MS);
    };
    const restore = () => {
      needsRestore = true;
      scheduleFit();
    };
    fitVisibleTerminal();
    mobileSelectionRef.current = installMobileTerminalSelection(
      nextTerminal,
      terminalContainer,
      {
        onFontSizeChange: (fontSize) => {
          nextTerminal.options.fontSize = fontSize;

          scheduleFit();
        },
      },
    );

    const copyTerminalSelection = async () => {
      const selection = nextTerminal.getSelection();
      if (!selection) {
        return false;
      }

      return copyTextToClipboard(selection);
    };

    const handleTerminalCopy = (event: ClipboardEvent) => {
      // Let the system copy a sub-selection from the manual copy field.
      if (event.target instanceof HTMLTextAreaElement && event.target !== nextTerminal.textarea) {
        return;
      }
      if (!nextTerminal.hasSelection()) {
        return;
      }

      const selection = nextTerminal.getSelection();
      if (!selection) {
        return;
      }

      event.preventDefault();

      if (event.clipboardData) {
        event.clipboardData.setData('text/plain', selection);
        return;
      }

      void copyTextToClipboard(selection);
    };

    terminalContainer.addEventListener('copy', handleTerminalCopy);

    nextTerminal.attachCustomKeyEventHandler((event) => {
      if (
        event.type === 'keydown' &&
        (event.ctrlKey || event.metaKey) &&
        event.key?.toLowerCase() === 'c' &&
        nextTerminal.hasSelection()
      ) {
        event.preventDefault();
        event.stopPropagation();
        void copyTerminalSelection();
        return false;
      }

      if (
        event.type === 'keydown' &&
        (event.ctrlKey || event.metaKey) &&
        event.key?.toLowerCase() === 'v'
      ) {
        // Let the browser dispatch paste to xterm. This also works when the
        // async Clipboard API is unavailable or its read permission is denied.
        return false;
      }

      return true;
    });

    setIsInitialized(true);

    const dataSubscription = nextTerminal.onData((data) => {
      sendSocketMessage(wsRef.current, {
        type: 'input',
        data,
      });
    });

    const resizeObserver = new ResizeObserver(scheduleFit);
    resizeObserver.observe(terminalContainer);
    document.addEventListener('visibilitychange', restore);
    window.addEventListener('pageshow', restore);
    window.visualViewport?.addEventListener('resize', scheduleFit);

    return () => {
      terminalContainer.removeEventListener('copy', handleTerminalCopy);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', restore);
      window.removeEventListener('pageshow', restore);
      window.visualViewport?.removeEventListener('resize', scheduleFit);
      window.clearTimeout(fitTimer);
      dataSubscription.dispose();
      closeSocket();
      disposeTerminal();
    };
  }, [
    closeSocket,
    disposeTerminal,
    fitAddonRef,
    isRestarting,
    hasSelectedProject,
    minimal,
    selectedProjectKey,
    terminalContainerRef,
    terminalRef,
    wsRef,
  ]);

  useEffect(() => {
    isDarkModeRef.current = isDarkMode;

    const currentTerminal = terminalRef.current;
    if (!currentTerminal) {
      return;
    }

    const colors = isDarkMode ? DARK_TERMINAL_COLORS : LIGHT_TERMINAL_COLORS;
    currentTerminal.options.theme = colors.theme;
    currentTerminal.options.minimumContrastRatio = colors.minimumContrastRatio;
  }, [isDarkMode, terminalRef]);

  return {
    isInitialized,
    clearTerminalScreen,
    disposeTerminal,
  };
}
