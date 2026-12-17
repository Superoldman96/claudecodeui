import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { IBuffer, Terminal } from '@xterm/xterm';
import { useTranslation } from 'react-i18next';

import { findCodexComposer } from '@/shared/utils';

// Keep work bounded while Codex is animating. Raw scrollback remains available at the top.
const HISTORY_ROWS = 600;
// Active activities use an animated marker, completed ones use a coloured bullet.
const MARKER = /^[•·◦●○◉◌◐◓◑◒✗✘✔✓⠁-⣿] +/u;
const TOOL = /^(?:Ran|Running|Called|Calling|Explored|Exploring|Viewed image|Generated [Ii]mage|Image generation failed|Updated [Pp]lan|Applied patch|Failed to apply patch|Spawned agent|Sent input to|Closed agent)\b/;
const SEARCH = /^(?:Browsing the web|Search(?:ed|ing) (?:for|files in|page|the web)|Open(?:ed|ing) (?:https?:\/\/|page))/;
const FILE_ACTIVITY = /^(?:(?:Edited|Added|Deleted|Created|Reading|Read|Listed|Listing) (?:.*\(\+\d+ -\d+\)|\S*[./\\]\S+|\d+ files?\b)|(?:Interacted with|Waited for) `)/;
const TOOL_LIST = /^(?:[▸▾▶▼] +)?(?:(\d+) +)?tool calls?\b(?: *[(:·] *(\d+))?/i;
const DETAIL = /^(?:  [└├│┃╰…]|    )/;
const TURN = /^›(?: |$)/;

type Line = { row: number; text: string };
type Block = Line & { details?: string; count?: number; failed?: boolean };
type History = { blocks: Block[]; truncated: boolean; height: number; fontSize: number };

// Never strip bytes from the PTY stream. Group only the parsed cells above the editor.
function groupTools(buffer: IBuffer, start: number, end: number) {
  const lines: Line[] = [];
  for (let row = start; row < end; row++) {
    const line = buffer.getLine(row);
    if (!line) continue;
    const text = line.translateToString(true);
    // ConPTY pads to the right edge, so structural lines can appear soft-wrapped.
    const previous = lines.at(-1);
    const boundary = TURN.test(text) || MARKER.test(text) || DETAIL.test(text) || previous?.text.endsWith('  ');
    if (line.isWrapped && previous && !boundary) previous.text += text;
    else lines.push({ row, text });
  }
  for (const line of lines) line.text = line.text.trimEnd();

  const blocks: Block[] = [];
  let turn = start;
  let tools: Block | undefined;
  let plain: Line[] = [];
  const flush = () => {
    // A hidden activity often leaves a blank line on both sides of its old position.
    while (plain.length && !plain.at(-1)?.text) plain.pop();
    if (plain.length) blocks.push({ row: plain[0].row, text: plain.map(line => line.text).join('\n') });
    plain = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const { row, text } = lines[i];
    if (TURN.test(text)) {
      turn = row;
      tools = undefined;
    }
    const title = text.replace(MARKER, '');
    const list = title.trimStart().match(TOOL_LIST);
    const hasTree = /^  [└├│╰]/.test(lines[i + 1]?.text ?? '');
    const bullet = title !== text ? buffer.getLine(row)?.getCell(0) : undefined;
    // A compact MCP cell with its own title can omit both the verb and result.
    const color = bullet?.isFgPalette() ? bullet.getFgColor() : undefined;
    const red = color === 1 || color === 9;
    const failed = /^(?:Failed|Interrupted)\b/.test(title);
    const activity = title !== text && (TOOL.test(title) || SEARCH.test(title) || FILE_ACTIVITY.test(title) ||
      hasTree || color === 2 || color === 10 || (failed && (red || /^(?:Failed|Interrupted) \S+(?: · \d+ms)?$/.test(title))));
    const toolList = list && (title !== text || list[1] || list[2] || /tool calls?:?$/i.test(title.trim()));
    if (!activity && !toolList) {
      if (text || plain.at(-1)?.text) plain.push(lines[i]);
      continue;
    }

    let next = i + 1;
    // Calls need not have a result yet. Include multi-line commands, output, diff
    // hunks and indented native Tool calls lists, stopping at conversation text.
    while (next < lines.length) {
      const value = lines[next].text;
      if (DETAIL.test(value) || (list && /^  (?:[•◦-] |[A-Z]|\d+\.)/.test(value)) ||
          (!value && DETAIL.test(lines[next + 1]?.text ?? ''))) next++;
      else break;
    }
    const details = lines.slice(i, next).map(line => line.text).join('\n');
    if (!tools) {
      flush();
      // Use the turn as identity so Running -> Ran and new results keep disclosure state.
      tools = { row: turn, text: '', count: 0, details: '' };
      blocks.push(tools);
    }
    tools.count = (tools.count ?? 0) + (Number(list?.[1] ?? list?.[2]) || 1);
    tools.details += (tools.details ? '\n\n' : '') + details;
    tools.failed ||= red || failed || /^(?:✗|✘)|^(?:  └ |    )(?:error|failed|fatal)\b|\bexit(?:ed with code)? [1-9]/im.test(details);
    i = next - 1;
  }
  flush();
  return blocks.some(block => block.count) ? blocks : null;
}

// Keep the bottom rule in place as Codex repaints different numbers of rows above
// and below the draft. Reserve both status rows and never clip a completion menu.
function readLayout(terminal: Terminal, screen: HTMLElement) {
  const buffer = terminal.buffer.active;
  const composer = findCodexComposer(terminal);
  if (!composer || !screen.clientHeight) return null;
  const { top, bottom } = composer;
  const start = Math.max(0, top - HISTORY_ROWS);
  const blocks = groupTools(buffer, start, top);
  const rowHeight = screen.clientHeight / terminal.rows;
  const historyRows = top - buffer.baseY;
  let shift = 0;
  if (terminal.textarea === document.activeElement && window.matchMedia?.('(pointer: coarse)').matches) {
    const last = buffer.baseY + terminal.rows - 1;
    let target = last - 2;
    for (let row = last; row > bottom + 2; row--) {
      if (buffer.getLine(row)?.translateToString(true).trim()) {
        target = bottom + last - row;
        break;
      }
    }
    // Only the scrollable compact pane can recover rows shifted above the viewport.
    const minShift = blocks ? Math.min(0, 1 - historyRows) : 0;
    shift = Math.max(minShift, target - bottom);
  }
  const height = (historyRows + shift) * rowHeight;
  const history = blocks && height > 0 ? {
    blocks, truncated: start > 0, height, fontSize: terminal.options.fontSize ?? 14,
  } : null;
  return { history, shift: shift * rowHeight };
}

// A split ConPTY paint can temporarily put the cursor on a status line instead
// of inside the editor. Do not retain the overlay over a real interactive prompt.
function isPartialRedraw(terminal: Terminal) {
  const buffer = terminal.buffer.active;
  if (buffer.type !== 'normal' || buffer.viewportY !== buffer.baseY || terminal.hasSelection()) return false;
  const current = buffer.getLine(buffer.baseY + buffer.cursorY)?.translateToString(true).trim();
  let hasEditor = false;
  for (let row = buffer.baseY; row < buffer.length; row++) {
    const text = buffer.getLine(row)?.translateToString(true) ?? '';
    if (/esc to cancel|enter to select|do you want to proceed|would you like to|^\s*[›❯] \d+\./i.test(text)) return false;
    if (row > buffer.baseY && TURN.test(text) && /^─{6,}/.test(buffer.getLine(row - 1)?.translateToString(true) ?? '')) hasEditor = true;
  }
  return !current || hasEditor;
}

function sameHistory(previous: History | null, next: History | null) {
  if (!previous || !next) return previous === next;
  return previous.height === next.height && previous.fontSize === next.fontSize &&
    previous.truncated === next.truncated && previous.blocks.length === next.blocks.length &&
    previous.blocks.every((block, index) => {
      const other = next.blocks[index];
      return block.row === other.row && block.text === other.text && block.details === other.details &&
        block.count === other.count && block.failed === other.failed;
    });
}

type CodexRunHistoryProps = {
  terminalRef: RefObject<Terminal>;
  historyRef: RefObject<HTMLDivElement>;
  onShowOriginal: () => void;
  onAvailable: (available: boolean) => void;
};

/** Shell uses this selectable history above the live Codex composer on inline terminals. */
export default function CodexRunHistory({ terminalRef, historyRef, onShowOriginal, onAvailable }: CodexRunHistoryProps) {
  const { t } = useTranslation('chat');
  // Store a snapshot so React never reads a partially redrawn xterm frame during render.
  const [history, setHistory] = useState<History | null>(null);
  // Follow output only if the reader wasn't looking back at previous commands.
  const follow = useRef(true);

  useLayoutEffect(() => {
    const terminal = terminalRef.current;
    const screen = terminal?.element?.querySelector<HTMLElement>('.xterm-screen');
    if (!terminal || !screen) return;
    let shift = 0;
    let frame = 0;
    let previous: History | null = null;
    let clearTimer: number | undefined;
    const publish = (layout: ReturnType<typeof readLayout>) => {
      const next = layout?.history ?? null;
      if (shift !== (layout?.shift ?? 0)) {
        shift = layout?.shift ?? 0;
        if (shift) screen.style.setProperty('--codex-shift', `${shift}px`);
        else screen.style.removeProperty('--codex-shift');
      }
      if (sameHistory(previous, next)) return;
      previous = next;
      if (!next) follow.current = true;
      setHistory(next);
    };
    const refresh = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = readLayout(terminal, screen);
        if (!next && (previous || shift) && isPartialRedraw(terminal)) {
          clearTimer ??= window.setTimeout(() => {
            clearTimer = undefined;
            publish(readLayout(terminal, screen));
          }, 100);
          return;
        }
        window.clearTimeout(clearTimer);
        clearTimer = undefined;
        publish(next);
      });
    };
    // A cursor blink or typed character usually repaints only the composer.
    // Listen for parsed data, not paint events, to avoid scanning idle scrollback.
    const listeners = [
      terminal.onWriteParsed(refresh), terminal.onResize(refresh), terminal.onScroll(refresh),
      terminal.onSelectionChange(refresh), terminal.buffer.onBufferChange(refresh),
    ];
    terminal.textarea?.addEventListener('focus', refresh);
    terminal.textarea?.addEventListener('blur', refresh);
    const observer = new ResizeObserver(refresh);
    if (terminal.element) observer.observe(terminal.element);
    refresh();
    return () => {
      terminal.textarea?.removeEventListener('focus', refresh);
      terminal.textarea?.removeEventListener('blur', refresh);
      if (shift) screen.style.removeProperty('--codex-shift');
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(clearTimer);
      for (const listener of listeners) listener.dispose();
    };
  }, [terminalRef]);

  const available = Boolean(history);
  useLayoutEffect(() => {
    onAvailable(available);
  }, [available, onAvailable]);
  useLayoutEffect(() => () => onAvailable(false), [onAvailable]);

  useLayoutEffect(() => {
    const pane = historyRef.current;
    if (pane && follow.current && pane.scrollHeight - pane.clientHeight > pane.scrollTop) {
      pane.scrollTop = pane.scrollHeight;
    }
  }, [history, historyRef]);

  if (!history) return null;
  return (
    <div
      ref={historyRef}
      className="absolute inset-x-0 top-0 z-10 select-text overflow-y-auto overscroll-contain bg-card font-mono leading-snug text-foreground [-webkit-touch-callout:default] [overflow-anchor:none] [overflow-wrap:anywhere]"
      style={{ height: history.height, fontSize: history.fontSize }}
      onScroll={({ currentTarget: pane }) => {
        follow.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 4;
      }}
    >
      {history.truncated && (
        <button type="button" className="w-full py-2 text-xs text-primary" onClick={onShowOriginal}>
          {t('shell.actions.olderRuns')}
        </button>
      )}
      {history.blocks.map(block => block.details ? (
        <details
          key={`tools:${block.row}`}
          className="my-1 rounded-md border border-border bg-muted/50"
          onToggle={({ currentTarget: details }) => {
            const pane = historyRef.current;
            if (!pane || !details.open) return;
            // Reveal as much as fits without scrolling the summary out of reach.
            const box = details.getBoundingClientRect();
            const viewport = pane.getBoundingClientRect();
            if (box.bottom > viewport.bottom) {
              pane.scrollTop += Math.max(0, Math.min(box.top - viewport.top, box.bottom - viewport.bottom));
            }
            follow.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 4;
          }}
        >
          <summary
            className="cursor-pointer select-none truncate px-2 py-2 text-xs font-medium marker:text-primary"
            onMouseDown={event => event.preventDefault()}
          >
            {block.failed && <span className="mr-1 text-destructive">{t('shell.actions.runError')}</span>}
            {t('shell.actions.toolCalls', { count: block.count })}
          </summary>
          <div className="whitespace-pre-wrap border-t border-border p-2">{block.details}</div>
        </details>
      ) : (
        <div key={block.row} className="whitespace-pre-wrap">{block.text}</div>
      ))}
    </div>
  );
}
