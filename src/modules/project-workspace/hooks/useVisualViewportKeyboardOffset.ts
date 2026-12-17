import { useEffect } from 'react';

/** Keeps the fixed workspace shell above the virtual keyboard in iOS Safari. */
export function useVisualViewportKeyboardOffset() {
  useEffect(() => {
    const visualViewport = window.visualViewport;
    if (!visualViewport) {
      return undefined;
    }

    const style = document.documentElement.style;
    const updateViewport = () => {
      // iOS can pan the visual viewport as well as shrink it when focusing an input.
      const top = Math.max(0, visualViewport.offsetTop);
      const bottom = Math.max(0, window.innerHeight - visualViewport.height - top);
      style.setProperty('--workspace-top', `${top}px`);
      style.setProperty('--workspace-bottom', `${bottom}px`);
      // In landscape an iPhone keyboard can leave less than two headers of room.
      document.documentElement.toggleAttribute('data-short-viewport', visualViewport.height < 320);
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
