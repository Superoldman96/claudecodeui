import { useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject, MouseEvent } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, Clipboard, Keyboard, KeyboardOff, List, CornerDownLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Terminal } from '@xterm/xterm';

import { installMobileTerminalInput } from '@/modules/shell/utils/mobileTerminalInput';

type Shortcut =
  | { type: 'key'; id: string; label: string; sequence: string }
  | { type: 'modifier'; id: string; label: string; modifier: 'ctrl' | 'alt' }
  | { type: 'arrow'; id: string; sequence: string; icon: 'up' | 'down' | 'left' | 'right' };

const MOBILE_KEYS: Shortcut[] = [
  { type: 'key', id: 'esc', label: 'Esc', sequence: '\x1b' },
  { type: 'key', id: 'tab', label: 'Tab', sequence: '\t' },
  { type: 'key', id: 'shift-tab', label: '\u21e7Tab', sequence: '\x1b[Z' },
  { type: 'modifier', id: 'ctrl', label: 'CTRL', modifier: 'ctrl' },
  { type: 'modifier', id: 'alt', label: 'ALT', modifier: 'alt' },
  { type: 'arrow', id: 'arrow-up', sequence: '\x1b[A', icon: 'up' },
  { type: 'arrow', id: 'arrow-down', sequence: '\x1b[B', icon: 'down' },
  { type: 'arrow', id: 'arrow-left', sequence: '\x1b[D', icon: 'left' },
  { type: 'arrow', id: 'arrow-right', sequence: '\x1b[C', icon: 'right' },
  { type: 'key', id: 'home', label: 'Home', sequence: '\x1b[H' },
  { type: 'key', id: 'end', label: 'End', sequence: '\x1b[F' },
  { type: 'key', id: 'pgup', label: 'PgUp', sequence: '\x1b[5~' },
  { type: 'key', id: 'pgdn', label: 'PgDn', sequence: '\x1b[6~' },
  { type: 'key', id: 'ctrl-d', label: 'Ctrl+D', sequence: '\x04' },
  { type: 'key', id: 'ctrl-z', label: 'Ctrl+Z', sequence: '\x1a' },
  ...['|', '~', '/', '-', '_'].map((key) => ({ type: 'key' as const, id: key, label: key, sequence: key })),
  { type: 'key', id: 'ctrl-c', label: 'Ctrl+C', sequence: '\x03' },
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
};

const KEY_BTN = 'inline-flex h-10 min-w-10 shrink-0 select-none items-center justify-center rounded-lg border border-border bg-muted px-2 text-sm font-medium text-foreground active:bg-accent aria-pressed:border-primary aria-pressed:text-primary disabled:opacity-40';
const ICON_BTN = 'inline-flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground active:bg-accent aria-expanded:bg-muted aria-expanded:text-primary disabled:opacity-40';

// WebKit moves focus on the compatibility mousedown even after pointerdown was canceled.
function preventFocusSteal(event: MouseEvent<HTMLButtonElement>) {
  event.preventDefault();
}

/** Used by Shell and the bundled Terminal to control the active xterm without a separate editor. */
export default function TerminalShortcutsPanel({ terminalRef, isConnected }: TerminalShortcutsPanelProps) {
  const { t } = useTranslation('settings');
  const inputRef = useRef<ReturnType<typeof installMobileTerminalInput>>();
  // Reflect focus changes from taps in the terminal as well as the keyboard toggle.
  const [focused, setFocused] = useState(false);
  // Keep optional keys out of the reading area until the user asks for them.
  const [expanded, setExpanded] = useState(false);
  // The soft keyboard has no modifier keys. Latch them for the next single key.
  const [ctrlActive, setCtrlActive] = useState(false);
  // Alt can be combined with Ctrl for the same key.
  const [altActive, setAltActive] = useState(false);
  // When clipboard reads are blocked, direct the user to iOS's native Paste menu.
  const [showPasteHint, setShowPasteHint] = useState(false);

  function sendKey(sequence: string) {
    const terminal = terminalRef.current;
    if (!isConnected || !terminal || inputRef.current?.isComposing()) return;
    setShowPasteHint(false);
    if (ctrlActive && /^[a-z]$/i.test(sequence)) {
      sequence = String.fromCharCode(sequence.toLowerCase().charCodeAt(0) - 96);
    }
    terminal.input(altActive ? '\x1b' + sequence : sequence);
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
    <div className="shell-controls shrink-0 border-t border-border bg-card px-1.5 py-1 md:hidden [@media(pointer:coarse)]:block">
      {expanded && (
        <div
          className="scrollbar-hide flex items-center gap-1 overflow-x-auto overscroll-x-contain pb-1"
          aria-label={t('terminalShortcuts.title')}
          role="group"
        >
          {MOBILE_KEYS.map((key) => {
            if (key.type === 'modifier') {
              const isCtrl = key.modifier === 'ctrl';
              const toggle = isCtrl ? setCtrlActive : setAltActive;
              return (
                <button
                  type="button"
                  key={key.id}
                  onMouseDown={preventFocusSteal}
                  onClick={() => toggle((active) => !active)}
                  disabled={!isConnected}
                  aria-pressed={isCtrl ? ctrlActive : altActive}
                  className={KEY_BTN}
                >
                  {key.label}
                </button>
              );
            }
            const Icon = key.type === 'arrow' ? ARROW_ICONS[key.icon].icon : null;
            return (
              <button
                type="button"
                key={key.id}
                onMouseDown={preventFocusSteal}
                onClick={() => sendKey(key.sequence)}
                disabled={!isConnected}
                aria-label={key.type === 'arrow' ? t(ARROW_ICONS[key.icon].label) : undefined}
                className={key.id === 'ctrl-c' ? `${KEY_BTN} ml-3 border-destructive/40 text-destructive` : KEY_BTN}
              >
                {Icon ? <Icon className="h-4 w-4" /> : key.type === 'key' && key.label}
              </button>
            );
          })}
        </div>
      )}
      {showPasteHint && (
        <p role="status" className="px-2 pb-1 text-xs text-muted-foreground">
          {t('terminalShortcuts.pasteHint')}
        </p>
      )}
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onMouseDown={preventFocusSteal}
          onClick={() => {
            setExpanded(!expanded);
            setCtrlActive(false);
            setAltActive(false);
          }}
          className={ICON_BTN}
          aria-expanded={expanded}
          aria-label={t(expanded ? 'terminalShortcuts.handle.closePanel' : 'terminalShortcuts.handle.openPanel')}
        >
          <List className="h-5 w-5" />
        </button>
        <button
          type="button"
          onMouseDown={preventFocusSteal}
          onClick={() => {
            if (focused) {
              terminalRef.current?.blur();
              setExpanded(false);
              setCtrlActive(false);
              setAltActive(false);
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
          onClick={() => terminalRef.current?.scrollToBottom()}
          className={ICON_BTN}
          aria-label={t('terminalShortcuts.scrollDown')}
        >
          <ArrowDownToLine className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
