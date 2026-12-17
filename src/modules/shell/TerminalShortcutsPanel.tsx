import { useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject, MouseEvent, RefObject } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, Clipboard, Keyboard, KeyboardOff, Grid2X2, ChevronDown, CornerDownLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Terminal } from '@xterm/xterm';

import { installCodexCursor } from '@/modules/shell/utils/codexCursor';
import { installMobileTerminalInput } from '@/modules/shell/utils/mobileTerminalInput';

type Shortcut = {
  label: string;
  sequence: string;
  arrow?: keyof typeof ARROW_ICONS;
  wide?: boolean;
} | { label: 'CTRL' | 'ALT'; modifier: 'ctrl' | 'alt' };

const NAVIGATION: Shortcut[] = [
  { label: 'Esc', sequence: '\x1b' },
  { label: 'Tab', sequence: '\t' },
  { label: '⇧Tab', sequence: '\x1b[Z' },
  { label: 'CTRL', modifier: 'ctrl' },
  { label: 'ALT', modifier: 'alt' },
  { label: '⌫', sequence: '\x7f' },
  { label: 'Home', sequence: '\x1b[H' },
  { label: '↑', sequence: '\x1b[A', arrow: 'up' },
  { label: 'End', sequence: '\x1b[F' },
  { label: 'PgUp', sequence: '\x1b[5~' },
  { label: 'Ins', sequence: '\x1b[2~' },
  { label: 'Del', sequence: '\x1b[3~' },
  { label: '←', sequence: '\x1b[D', arrow: 'left' },
  { label: '↓', sequence: '\x1b[B', arrow: 'down' },
  { label: '→', sequence: '\x1b[C', arrow: 'right' },
  { label: 'PgDn', sequence: '\x1b[6~' },
  { label: 'Space', sequence: ' ', wide: true },
];

// Keep interrupt off the default page and last on the control page.
const CONTROL = ['A', 'E', 'L', 'R', 'U', 'W', 'K', 'T', 'O', 'Z', 'D', 'C'].map(letter => ({
  label: `Ctrl+${letter}`, sequence: String.fromCharCode(letter.charCodeAt(0) - 64),
}));
const SYMBOLS = Array.from('|~/-_\\`\'"$&;()[]{}<>*?!#@%^+=:,.', label => ({ label, sequence: label }));
const FUNCTION_KEYS = ['OP', 'OQ', 'OR', 'OS', '[15~', '[17~', '[18~', '[19~', '[20~', '[21~', '[23~', '[24~']
  .map((code, index) => ({ label: `F${index + 1}`, sequence: `\x1b${code}` }));
type KeyPage = { id: string; label: string; keys: Shortcut[]; columns: string };

const KEY_PAGES: KeyPage[] = [
  { id: 'navigation', label: 'terminalShortcuts.sectionNavigation', keys: NAVIGATION, columns: 'grid-cols-6' },
  { id: 'symbols', label: 'terminalShortcuts.sectionSymbols', keys: SYMBOLS, columns: 'grid-cols-6' },
  { id: 'control', label: 'Ctrl', keys: CONTROL, columns: 'grid-cols-4' },
  { id: 'function', label: 'F1–12', keys: FUNCTION_KEYS, columns: 'grid-cols-4' },
];

const ARROW_ICONS = {
  up: { icon: ArrowUp, label: 'terminalShortcuts.arrowUp' },
  down: { icon: ArrowDown, label: 'terminalShortcuts.arrowDown' },
  left: { icon: ArrowLeft, label: 'terminalShortcuts.arrowLeft' },
  right: { icon: ArrowRight, label: 'terminalShortcuts.arrowRight' },
} as const;

type TerminalShortcutsPanelProps = {
  terminalRef: MutableRefObject<Terminal | null>;
  isConnected: boolean;
  historyRef?: RefObject<HTMLDivElement>;
  codexEditor?: boolean;
};

const KEY_BTN = 'inline-flex h-10 min-w-0 select-none items-center justify-center rounded-lg border border-border bg-muted px-0.5 text-xs font-medium text-foreground active:bg-accent aria-pressed:border-primary aria-pressed:text-primary disabled:opacity-40';
const ICON_BTN = 'inline-flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground active:bg-accent aria-expanded:bg-muted aria-expanded:text-primary disabled:opacity-40';

// WebKit moves focus on the compatibility mousedown even after pointerdown was canceled.
function preventFocusSteal(event: MouseEvent<HTMLButtonElement>) {
  event.preventDefault();
}

/** Used by Shell and the bundled Terminal to control the active xterm without a separate editor. */
export default function TerminalShortcutsPanel({ terminalRef, isConnected, historyRef, codexEditor }: TerminalShortcutsPanelProps) {
  const { t } = useTranslation('settings');
  // Keep the active IME guard available to key taps and async paste.
  const inputRef = useRef<ReturnType<typeof installMobileTerminalInput>>();
  // Reflect focus changes from taps in the terminal as well as the keyboard toggle.
  const [focused, setFocused] = useState(false);
  // Keep optional keys out of the reading area until the user asks for them.
  const [page, setPage] = useState<KeyPage | null>(null);
  // The soft keyboard has no modifier keys. Latch them for the next single key.
  const [ctrlActive, setCtrlActive] = useState(false);
  // Alt can be combined with Ctrl for the same key.
  const [altActive, setAltActive] = useState(false);
  // When clipboard reads are blocked, direct the user to iOS's native Paste menu.
  const [showPasteHint, setShowPasteHint] = useState(false);

  function selectPage(next: KeyPage | null) {
    setPage(next);
    setCtrlActive(false);
    setAltActive(false);
  }

  function sendKey(sequence: string) {
    const terminal = terminalRef.current;
    if (!isConnected || !terminal || inputRef.current?.isComposing()) return;
    setShowPasteHint(false);
    if (ctrlActive && /^[a-z]$/i.test(sequence)) {
      sequence = String.fromCharCode(sequence.toLowerCase().charCodeAt(0) - 96);
    }
    // Match xterm's DECCKM mode and CSI modifier encoding for cursor keys.
    if (/^\x1b\[[ABCDHF]$/.test(sequence)) {
      const modifier = 1 + (altActive ? 2 : 0) + (ctrlActive ? 4 : 0);
      const prefix = modifier > 1 ? `\x1b[1;${modifier}` : terminal.modes?.applicationCursorKeysMode ? '\x1bO' : '\x1b[';
      terminal.input(prefix + sequence.at(-1));
    } else {
      terminal.input(altActive ? '\x1b' + sequence : sequence);
    }
    setCtrlActive(false);
    setAltActive(false);
  }

  // Updating a modifier must not tear down the IME mid-composition.
  const sendRef = useRef(sendKey);
  useLayoutEffect(() => { sendRef.current = sendKey; });
  // Install before a newly connected tab can receive its first keystroke.
  useLayoutEffect(() => {
    const terminal = isConnected ? terminalRef.current : null;
    const field = terminal?.textarea;
    if (!terminal || !field) return;
    const syncFocus = () => setFocused(document.activeElement === field);
    syncFocus();
    field.addEventListener('focus', syncFocus);
    field.addEventListener('blur', syncFocus);
    const input = installMobileTerminalInput(terminal, text => sendRef.current(text));
    inputRef.current = input;
    return () => {
      field.removeEventListener('focus', syncFocus);
      field.removeEventListener('blur', syncFocus);
      input?.dispose();
      inputRef.current = undefined;
    };
  }, [isConnected, terminalRef]);

  useLayoutEffect(() => {
    const terminal = terminalRef.current;
    if (!isConnected || !codexEditor || !terminal) return;
    return installCodexCursor(terminal, () => inputRef.current?.isComposing() ?? false);
  }, [codexEditor, isConnected, terminalRef]);

  async function pasteFromClipboard() {
    const terminal = terminalRef.current;
    if (!isConnected || !terminal || inputRef.current?.isComposing()) return;
    terminal.focus();
    const input = inputRef.current;
    try {
      const text = await navigator.clipboard.readText();
      // Permission prompts can outlive a session or tab switch.
      if (!text || input !== inputRef.current || input?.isComposing()) return;
      terminal.paste(text);
      setShowPasteHint(false);
    } catch {
      setShowPasteHint(true);
    }
  }

  return (
    <div className="shell-controls flex max-h-[max(8.5rem,50%)] shrink-0 flex-col border-t border-border bg-card px-1.5 py-1 md:hidden [@media(pointer:coarse)]:flex">
      {page && (
        <div className="shell-special-keys flex min-h-0 flex-col gap-1 pb-1" onMouseDown={event => event.preventDefault()}>
          <div className="grid shrink-0 grid-cols-4 gap-1 rounded-lg bg-muted p-0.5">
            {KEY_PAGES.map(option => (
              <button
                type="button"
                key={option.id}
                aria-pressed={page === option}
                className="h-9 rounded-md text-xs font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
                onClick={() => selectPage(option)}
              >
                {option.label.startsWith('terminalShortcuts.') ? t(option.label) : option.label}
              </button>
            ))}
          </div>
          <div key={page.id} className={`grid min-h-0 gap-1 overflow-y-auto overscroll-contain ${page.columns}`} aria-label={t('terminalShortcuts.title')} role="group">
            {page.keys.map((key) => {
              if ('modifier' in key) {
                const isCtrl = key.modifier === 'ctrl';
                const toggle = isCtrl ? setCtrlActive : setAltActive;
                return (
                  <button
                    type="button"
                    key={key.label}
                    onClick={() => toggle(active => !active)}
                    disabled={!isConnected}
                    aria-pressed={isCtrl ? ctrlActive : altActive}
                    className={KEY_BTN}
                  >
                    {key.label}
                  </button>
                );
              }
              const arrow = key.arrow && ARROW_ICONS[key.arrow];
              const label = key.wide ? t('terminalShortcuts.space') : key.label;
              return (
                <button
                  type="button"
                  key={key.label}
                  onClick={() => sendKey(key.sequence)}
                  disabled={!isConnected}
                  aria-label={arrow ? t(arrow.label) : key.label === '⌫' ? 'Backspace' : undefined}
                  className={`${KEY_BTN} ${key.wide ? 'col-span-2' : ''} ${page.id === 'symbols' ? 'font-mono !text-base' : ''} ${key.label === 'Ctrl+C' ? 'border-destructive/40 !text-destructive' : ''}`}
                >
                  {arrow ? <arrow.icon className="h-4 w-4" /> : label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {showPasteHint && (
        <p role="status" className="px-2 pb-1 text-xs text-muted-foreground">
          {t('terminalShortcuts.pasteHint')}
        </p>
      )}
      <div className="flex shrink-0 items-center justify-between gap-1">
        <button
          type="button"
          onMouseDown={preventFocusSteal}
          onClick={() => selectPage(page ? null : KEY_PAGES[0])}
          className={ICON_BTN}
          aria-expanded={Boolean(page)}
          aria-label={t(page ? 'terminalShortcuts.handle.closePanel' : 'terminalShortcuts.handle.openPanel')}
        >
          {page ? <ChevronDown className="h-5 w-5" /> : <Grid2X2 className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onMouseDown={preventFocusSteal}
          onClick={() => {
            if (focused) {
              terminalRef.current?.blur();
              selectPage(null);
            } else {
              terminalRef.current?.focus();
            }
          }}
          disabled={!isConnected}
          className={ICON_BTN}
          aria-label={t(focused ? 'terminalShortcuts.hideKeyboard' : 'terminalShortcuts.showKeyboard')}
        >
          {focused ? <KeyboardOff className="h-5 w-5" /> : <Keyboard className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onMouseDown={preventFocusSteal}
          onClick={() => void pasteFromClipboard()}
          disabled={!isConnected}
          className={ICON_BTN}
          aria-label={t('terminalShortcuts.paste')}
        >
          <Clipboard className="h-5 w-5" />
        </button>
        <button
          type="button"
          onMouseDown={preventFocusSteal}
          onClick={() => sendKey('\r')}
          disabled={!isConnected}
          className={ICON_BTN}
          aria-label={t('terminalShortcuts.enter')}
        >
          <CornerDownLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          onMouseDown={preventFocusSteal}
          onClick={() => {
            terminalRef.current?.scrollToBottom();
            const pane = historyRef?.current;
            if (pane) pane.scrollTop = pane.scrollHeight;
          }}
          className={ICON_BTN}
          aria-label={t('terminalShortcuts.scrollDown')}
        >
          <ArrowDownToLine className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
