import { renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { useVisualViewportKeyboardOffset } from '@/modules/project-workspace/hooks/useVisualViewportKeyboardOffset';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('fits the workspace to an already open keyboard and follows focus panning without counting it twice', () => {
  const viewport = Object.assign(new EventTarget(), { height: 480, offsetTop: 0 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 844);
  const { unmount } = renderHook(useVisualViewportKeyboardOffset);
  const style = document.documentElement.style;
  expect(style.getPropertyValue('--workspace-bottom')).toBe('364px');

  viewport.offsetTop = 87;
  viewport.dispatchEvent(new Event('scroll'));
  expect(style.getPropertyValue('--workspace-top')).toBe('87px');
  expect(style.getPropertyValue('--workspace-bottom')).toBe('277px');

  viewport.height = 182;
  viewport.dispatchEvent(new Event('resize'));
  expect(document.documentElement.hasAttribute('data-short-viewport')).toBe(true);

  viewport.height = 844;
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event('resize'));
  expect(style.getPropertyValue('--workspace-top')).toBe('0px');
  expect(style.getPropertyValue('--workspace-bottom')).toBe('0px');

  expect(document.documentElement.hasAttribute('data-short-viewport')).toBe(false);
  unmount();
  viewport.dispatchEvent(new Event('resize'));
  window.dispatchEvent(new Event('resize'));
  expect(style.getPropertyValue('--workspace-top')).toBe('');
  expect(style.getPropertyValue('--workspace-bottom')).toBe('');
});
