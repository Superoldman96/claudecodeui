import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { IBuffer, Terminal } from '@xterm/xterm';
import { useTranslation } from 'react-i18next';

import { findCodexComposer } from '@/shared/utils';

// Keep work bounded while Codex is animating. Raw scrollback remains available at the top.
const HISTORY_ROWS = 600;
const TOOL = /^• (?:Ran\s+\S|Called(?: |$)|Failed |Interrupted |Explored$|Tool calls\b)/;
const SEARCH = /^• (?:Searched (?:for |page\b|the web\b)|Opened (?:https?:\/\/|page\b))/;
const CONTINUATION = /^  (?:│(?: |$)|… \d+ earlier lines hidden$)/;
const OUTPUT = /^  └(?: |$)/;

type Block = { row: number; text: string; details?: string; count?: number; failed?: boolean };
type History = { blocks: Block[]; truncated: boolean; height: number; fontSize: number };

// Read already parsed cells. Filtering ANSI writes would break cursor positioning,
// partial writes and resize replays. Only group completed, structured tool cells.
function groupTools(buffer: IBuffer, start: number, end: number) {
  const lines: { row: number; text: string }[] = [];
  for (let row = start; row < end; row++) {
    const line = buffer.getLine(row);
    if (!line) continue;
    const text = line.translateToString(true);
    // ConPTY can paint adjacent rows by filling the previous one with spaces.
    // Keep structural lines separate even when xterm reports that as a soft wrap.
    const previous = lines.at(-1);
    const boundary = /^(?:[•›] |  [└│…] |    )/.test(text) || previous?.text.endsWith('  ');
    if (line.isWrapped && previous && !boundary) previous.text += text;
    else lines.push({ row, text });
  }
  for (const line of lines) line.text = line.text.trimEnd();
  const blocks: Block[] = [];
  let plain = 0;
  const flush = (until: number) => {
    if (until > plain) {
      blocks.push({ row: lines[plain].row, text: lines.slice(plain, until).map(line => line.text).join('\n') });
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const { row, text } = lines[i];
    const search = SEARCH.test(text);
    if (!search && !TOOL.test(text)) continue;
    let next = i + 1;
    if (!search) {
      while (next < lines.length && CONTINUATION.test(lines[next].text)) next++;
      if (next === lines.length || !OUTPUT.test(lines[next].text)) continue;
      next++;
      while (next < lines.length && lines[next].text.startsWith('    ')) next++;
    }
    const details = lines.slice(i, next).map(line => line.text).join('\n');
    const bullet = buffer.getLine(row)?.getCell(0);
    const red = bullet?.isFgPalette() && [1, 9].includes(bullet.getFgColor());
    const failed = red || /^• (?:Failed|Interrupted) |^(?:  └ |    )(?:error|failed|fatal)\b|\bexit(?:ed with code)? [1-9]/im.test(details);
    const last = blocks.at(-1);
    // Keep failures visible by name. Blank spacing between successful calls is part of the group.
    if (last?.count && !last.failed && !failed && lines.slice(plain, i).every(line => !line.text.trim())) {
      last.count++;
      last.details += '\n'.repeat(i - plain + 1) + details;
    } else {
      flush(i);
      blocks.push({ row, text: text.slice(2), details, count: 1, failed });
    }
    plain = next;
    i = next - 1;
  }
  if (blocks.length === 0) return null;
  flush(lines.length);
  return blocks;
}

function readHistory(terminal: Terminal): History | null {
  const buffer = terminal.buffer.active;
  const composer = findCodexComposer(terminal);
  const screen = terminal.element?.querySelector<HTMLElement>('.xterm-screen');
  if (!composer || composer.top === buffer.baseY || !screen?.clientHeight) return null;
  const { top } = composer;
  const start = Math.max(0, top - HISTORY_ROWS);
  const blocks = groupTools(buffer, start, top);
  if (!blocks) return null;
  return {
    blocks, truncated: start > 0,
    height: (top - buffer.baseY) * screen.clientHeight / terminal.rows,
    fontSize: terminal.options.fontSize ?? 14,
  };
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
    if (!terminal) return;
    let frame = 0;
    let previous: History | null = null;
    let clearTimer: number | undefined;
    const publish = (next: History | null) => {
      if (sameHistory(previous, next)) return;
      previous = next;
      if (!next) follow.current = true;
      setHistory(next);
    };
    const refresh = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = readHistory(terminal);
        const buffer = terminal.buffer.active;
        // A split clear/redraw can leave a blank cursor row for one paint. Never wait on
        // a real prompt, user selection, scrollback, or a change of buffer.
        if (!next && previous && buffer.type === 'normal' && buffer.viewportY === buffer.baseY &&
            !terminal.hasSelection() && !buffer.getLine(buffer.baseY + buffer.cursorY)?.translateToString(true).trim()) {
          clearTimer ??= window.setTimeout(() => {
            clearTimer = undefined;
            publish(readHistory(terminal));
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
    const observer = new ResizeObserver(refresh);
    if (terminal.element) observer.observe(terminal.element);
    refresh();
    return () => {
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
      className="absolute inset-x-0 top-0 z-10 select-text overflow-y-auto overscroll-contain bg-card font-mono leading-snug text-foreground [overflow-wrap:anywhere] [-webkit-touch-callout:default]"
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
          key={`${block.row}:${block.text}`}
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
            {block.count && block.count > 1 ? t('shell.actions.toolCalls', { count: block.count }) : block.text}
          </summary>
          <div className="whitespace-pre-wrap border-t border-border p-2">{block.details}</div>
        </details>
      ) : (
        <div key={block.row} className="whitespace-pre-wrap">{block.text}</div>
      ))}
    </div>
  );
}
