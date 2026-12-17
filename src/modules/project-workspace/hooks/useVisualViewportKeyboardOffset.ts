import { useLayoutEffect } from 'react';

// Standalone iOS can report a status-bar-sized difference with the keyboard closed.
const MIN_KEYBOARD_HEIGHT = 96;

/** Keeps the fixed workspace shell above the virtual keyboard in iOS Safari. */
export function useVisualViewportKeyboardOffset() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const root = document.documentElement;
    const iosStandalone = 'standalone' in navigator &&
      (navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true);
    root.toggleAttribute('data-ios-standalone', iosStandalone);
    let lastHeight = viewport.height;
    let short = lastHeight < 320;
    let settleTimer: number | undefined;
    const updateViewport = () => {
      // Fixed elements use the layout viewport. On iOS its height can differ
      // from innerHeight by the status bar or home indicator after rotation.
      const layoutHeight = root.clientHeight || window.innerHeight;
      if (!layoutHeight || !viewport.height) return;
      const active = document.activeElement;
      const inShell = active?.classList.contains('xterm-helper-textarea');
      const editing = active instanceof HTMLElement &&
        (active.matches('textarea, input, select') || active.isContentEditable);
      // After dismissal or a restore WebKit may keep reporting the previous
      // keyboard's height and pan until the next interaction.
      const keyboardOpen = editing && layoutHeight - viewport.height >= MIN_KEYBOARD_HEIGHT;
      const height = iosStandalone && !keyboardOpen ? layoutHeight : Math.min(layoutHeight, viewport.height);
      // Ignore a few pixels of IME jitter, but always restore the last row on close.
      if (!inShell || height === layoutHeight || Math.abs(height - lastHeight) > 4) lastHeight = height;
      const occluded = Math.max(0, layoutHeight - lastHeight);
      const top = Math.min(occluded, Math.max(0, viewport.offsetTop));
      root.style.setProperty('--workspace-top', `${top}px`);
      root.style.setProperty('--workspace-bottom', `${occluded - top}px`);
      root.toggleAttribute('data-keyboard-open', keyboardOpen);
      short = lastHeight < (inShell && short ? 332 : 320);
      root.toggleAttribute('data-short-viewport', short);
    };
    const settle = () => {
      updateViewport();
      // The final keyboard/rotation animation frame doesn't always emit resize.
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(updateViewport, 350);
    };

    updateViewport();
    viewport.addEventListener('resize', settle);
    viewport.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', settle);
    window.addEventListener('orientationchange', settle);
    window.addEventListener('pageshow', settle);
    document.addEventListener('focusin', settle);
    document.addEventListener('focusout', settle);
    document.addEventListener('visibilitychange', settle);
    return () => {
      window.clearTimeout(settleTimer);
      viewport.removeEventListener('resize', settle);
      viewport.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', settle);
      window.removeEventListener('orientationchange', settle);
      window.removeEventListener('pageshow', settle);
      document.removeEventListener('focusin', settle);
      document.removeEventListener('focusout', settle);
      document.removeEventListener('visibilitychange', settle);
      root.style.removeProperty('--workspace-top');
      root.style.removeProperty('--workspace-bottom');
      root.removeAttribute('data-short-viewport');
      root.removeAttribute('data-keyboard-open');
      root.removeAttribute('data-ios-standalone');
    };
  }, []);
}
