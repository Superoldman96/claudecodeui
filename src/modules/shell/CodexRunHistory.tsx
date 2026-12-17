import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { IBuffer, Terminal } from '@xterm/xterm';
import { useTranslation } from 'react-i18next';

// Keep work bounded while Codex is animating. Raw scrollback remains available at the top.
const HISTORY_ROWS = 600;
const RUN = /^• Ran\s+\S/;
const CONTINUATION = /^  │(?: |$)/;
const OUTPUT = /^  └(?: |$)/;
const RULE = /^\s*─{6,}\s*$/;

type Block = { row: number; text: string; details?: string; failed?: boolean };
type History = { blocks: Block[]; truncated: boolean; height: number; fontSize: number };

// Read already parsed cells. Filtering ANSI writes would break cursor positioning,
// partial writes and resize replays. Only group completed, structured exec cells.
function groupRuns(buffer: IBuffer, start: number, end: number) {
  const lines: { row: number; text: string }[] = [];
  for (let row = start; row < end; row++) {
    const line = buffer.getLine(row);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1].text += text;
    else lines.push({ row, text });
  }
  const blocks: Block[] = [];
  let plain = 0;
  const flush = (until: number) => {
    if (until > plain) {
      blocks.push({ row: lines[plain].row, text: lines.slice(plain, until).map(line => line.text).join('\n') });
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const { row, text } = lines[i];
    if (!RUN.test(text)) continue;
    let next = i + 1;
    while (next < lines.length && CONTINUATION.test(lines[next].text)) next++;
    if (next === lines.length || !OUTPUT.test(lines[next].text)) continue;
    next++;
    while (next < lines.length && lines[next].text.startsWith('    ')) next++;
    flush(i);
    const details = lines.slice(i + 1, next).map(line => line.text).join('\n');
    // Codex marks failed commands with a red bullet. Preserve that cue in the summary.
    const bullet = buffer.getLine(row)?.getCell(0);
    const red = bullet?.isFgPalette() && [1, 9].includes(bullet.getFgColor());
    const failed = red || /^(?:  └ |    )(?:error|failed|fatal)\b|\bexit(?:ed with code)? [1-9]/im.test(details);
    blocks.push({ row, text: text.slice(2), details, failed });
    plain = next;
    i = next - 1;
  }
  if (blocks.length === 0) return null;
  flush(lines.length);
  return blocks;
}

function readHistory(terminal: Terminal): History | null {
  const buffer = terminal.buffer.active;
  // Full-screen Codex owns scrolling and activity groups. Inline Codex leaves
  // prior rows in xterm. Never paint over a pager, scrolled viewport or selection.
  if (buffer.type !== 'normal' || buffer.viewportY !== buffer.baseY || terminal.hasSelection()) return null;
  const screen = terminal.element?.querySelector<HTMLElement>('.xterm-screen');
  if (!screen?.clientHeight) return null;
  const cursor = buffer.baseY + buffer.cursorY;
  const textAt = (row: number) => buffer.getLine(row)?.translateToString(true) ?? '';
  // Both rules and the composer marker must still surround the live cursor.
  // When an approval/menu replaces the composer, give the entire pane back to xterm.
  let top = cursor - 1;
  while (top > buffer.baseY && !RULE.test(textAt(top))) top--;
  if (top <= buffer.baseY || !/^\s*›(?: |$)/.test(textAt(top + 1))) return null;
  let bottom = cursor + 1;
  while (bottom < buffer.length && !RULE.test(textAt(bottom))) bottom++;
  if (bottom === buffer.length) return null;
  const start = Math.max(0, top - HISTORY_ROWS);
  const blocks = groupRuns(buffer, start, top);
  if (!blocks) return null;
  return {
    blocks, truncated: start > 0,
    height: (top - buffer.baseY) * screen.clientHeight / terminal.rows,
    fontSize: terminal.options.fontSize ?? 14,
  };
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
    const refresh = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = readHistory(terminal);
        if (!next) follow.current = true;
        setHistory(next);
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
      for (const listener of listeners) listener.dispose();
    };
  }, [terminalRef]);

  const available = Boolean(history);
  useLayoutEffect(() => {
    onAvailable(available);
    return () => onAvailable(false);
  }, [available, onAvailable]);

  useLayoutEffect(() => {
    const pane = historyRef.current;
    if (pane && follow.current) pane.scrollTop = pane.scrollHeight;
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
            {block.text}
          </summary>
          <div className="whitespace-pre-wrap border-t border-border p-2">{block.text}{'\n'}{block.details}</div>
        </details>
      ) : (
        <div key={block.row} className="whitespace-pre-wrap">{block.text}</div>
      ))}
    </div>
  );
}
