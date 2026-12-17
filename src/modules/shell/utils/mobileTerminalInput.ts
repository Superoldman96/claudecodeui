import type { Terminal } from '@xterm/xterm';

// A non-empty helper lets keyboards which only emit input events backspace
// even when all preceding characters have already been sent to the PTY.
const ANCHOR = '\u200b';

/** Route mobile text through xterm's own textarea and preview composition at the PTY cursor. */
export function installMobileTerminalInput(terminal: Terminal, send: (text: string) => void) {
  const root = terminal.element;
  const field = terminal.textarea;
  if (!root || !field || !window.matchMedia?.('(pointer: coarse)').matches) return;

  const screen = root.querySelector<HTMLElement>('.xterm-screen');
  const preview = root.querySelector<HTMLElement>('.composition-view');
  const controller = new AbortController();
  const capture = { capture: true, signal: controller.signal };
  let composing = false;
  let committed: string | null = null;
  let resetTimer: number | undefined;

  const reset = () => {
    if (field.value !== ANCHOR) field.value = ANCHOR;
    if (field.selectionStart !== ANCHOR.length || field.selectionEnd !== ANCHOR.length) {
      field.setSelectionRange(ANCHOR.length, ANCHOR.length);
    }
  };
  const clearCommit = () => {
    window.clearTimeout(resetTimer);
    committed = null;
  };
  const hidePreview = () => {
    composing = false;
    preview?.classList.remove('active');
    if (preview) preview.textContent = '';
  };
  const positionPreview = () => {
    if (!composing || !preview) return;
    // xterm syncs the textarea on cursor movement. Recompute both origins on
    // a resize too, when the cell dimensions can change without a cursor event.
    if (screen && screen.clientWidth && screen.clientHeight) {
      const { cursorX, cursorY } = terminal.buffer.active;
      const height = screen.clientHeight / terminal.rows;
      const width = screen.clientWidth / terminal.cols;
      field.style.top = `${Math.min(cursorY, terminal.rows - 1) * height}px`;
      field.style.left = `${Math.min(cursorX, terminal.cols - 1) * width}px`;
      field.style.lineHeight = `${height}px`;
    }
    preview.style.top = field.style.top;
    preview.style.left = field.style.left;
    preview.style.lineHeight = field.style.lineHeight;
    preview.style.fontFamily = terminal.options.fontFamily ?? '';
    preview.style.fontSize = `${terminal.options.fontSize}px`;
  };
  const render = terminal.onRender(positionPreview);
  const focus = reset;
  field.addEventListener('focus', focus, capture);
  field.addEventListener('blur', () => {
    clearCommit();
    hidePreview();
    field.value = '';
  }, capture);
  if (document.activeElement === field) focus();

  // Capture before xterm's textarea listeners. Let WebKit edit the field,
  // including spaces and punctuation reported as keyCode 229. Leave physical
  // shortcuts, navigation keys, Backspace and Return to xterm.
  const onKey = (event: KeyboardEvent) => {
    if (event.target !== field) return;
    // A candidate confirmation can emit an unmarked Return in the same turn.
    if (committed !== null && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (composing || event.isComposing || event.keyCode === 229 ||
        (!event.ctrlKey && !event.altKey && !event.metaKey && event.key?.length === 1)) {
      event.stopPropagation();
    }
  };
  root.addEventListener('keydown', onKey, capture);
  root.addEventListener('keypress', onKey, capture);
  root.addEventListener('compositionstart', (event) => {
    if (event.target !== field) return;
    event.stopPropagation();
    clearCommit();
    composing = true;
    preview?.classList.add('active');
    const { viewportY, baseY } = terminal.buffer.active;
    if (viewportY < baseY) terminal.scrollToBottom();
    positionPreview();
  }, capture);
  root.addEventListener('compositionupdate', (event) => {
    if (event.target !== field) return;
    event.stopPropagation();
    if (preview) preview.textContent = event.data;
  }, capture);
  root.addEventListener('compositionend', (event) => {
    if (event.target !== field) return;
    event.stopPropagation();
    hidePreview();
    // Some keyboards follow compositionend with another input for the same
    // candidate. Only suppress that echo during this event turn.
    committed = event.data;
    if (committed) send(committed);
    resetTimer = window.setTimeout(() => {
      committed = null;
      if (!composing) reset();
    }, 0);
  }, capture);
  root.addEventListener('input', (event) => {
    if (event.target !== field) return;
    event.stopPropagation();
    const { data, inputType, isComposing } = event as InputEvent;
    if (composing || isComposing || inputType === 'insertCompositionText') return;
    const text = data ?? field.value.replace(/^\u200b/, '');
    const echo = committed !== null && (text === committed || inputType === 'insertFromComposition' ||
      inputType === 'insertLineBreak' || inputType === 'insertParagraph');
    clearCommit();
    reset();
    if (echo) return;
    if (inputType === 'deleteContentBackward') send('\x7f');
    else if (inputType === 'insertLineBreak' || inputType === 'insertParagraph') send('\r');
    else if (inputType === 'insertFromPaste') terminal.paste(text);
    else if (text && !inputType?.startsWith('delete')) send(text);
  }, capture);
  root.addEventListener('paste', (event) => {
    if (event.target !== field || !event.clipboardData) return;
    event.stopPropagation();
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (text && !composing) terminal.paste(text);
  }, capture);

  return {
    isComposing: () => composing,
    dispose() {
      controller.abort();
      render.dispose();
      clearCommit();
      hidePreview();
      field.value = '';
    },
  };
}
