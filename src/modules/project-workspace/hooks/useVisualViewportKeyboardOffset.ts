import { useEffect } from 'react';

/** Keeps the fixed workspace shell above the virtual keyboard in iOS Safari. */
export function useVisualViewportKeyboardOffset() {
  useEffect(() => {
    const visualViewport = window.visualViewport;
    if (!visualViewport) {
      return undefined;
    }

    const style = document.documentElement.style;
    let lastHeight = visualViewport.height;
    let short = lastHeight < 320;
    const updateViewport = () => {
      // iOS can pan the visual viewport as well as shrink it when focusing an input.
      const top = Math.max(0, visualViewport.offsetTop);
      // During IME input a few pixels of keyboard jitter can cross a terminal row
      // or header breakpoint, causing a remote PTY resize and a full redraw.
      const inShell = document.activeElement?.classList.contains('xterm-helper-textarea');
      if (!inShell || Math.abs(visualViewport.height - lastHeight) > 4) lastHeight = visualViewport.height;
      const bottom = Math.max(0, window.innerHeight - lastHeight - top);
      style.setProperty('--workspace-top', `${top}px`);
      style.setProperty('--workspace-bottom', `${bottom}px`);
      // In landscape an iPhone keyboard can leave less than two headers of room.
      short = lastHeight < (inShell && short ? 332 : 320);
      document.documentElement.toggleAttribute('data-short-viewport', short);
    };

    updateViewport();
    visualViewport.addEventListener('resize', updateViewport);
    visualViewport.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      visualViewport.removeEventListener('resize', updateViewport);
      visualViewport.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      style.removeProperty('--workspace-top');
      style.removeProperty('--workspace-bottom');
      document.documentElement.removeAttribute('data-short-viewport');
    };
  }, []);
}
