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

test('terminal IME jitter keeps the same grid and headers while real panning and keyboard closing still apply', () => {
  const viewport = Object.assign(new EventTarget(), { height: 319, offsetTop: 0 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 844);
  const field = document.body.appendChild(document.createElement('textarea'));
  field.className = 'xterm-helper-textarea';
  field.focus();
  const { unmount } = renderHook(useVisualViewportKeyboardOffset);
  const root = document.documentElement;
  for (const height of [320, 318, 322, 319]) {
    viewport.height = height;
    viewport.dispatchEvent(new Event('resize'));
    expect(root.style.getPropertyValue('--workspace-bottom')).toBe('525px');
    expect(root.hasAttribute('data-short-viewport')).toBe(true);
  }
  viewport.height = 328;
  viewport.offsetTop = 42;
  viewport.dispatchEvent(new Event('scroll'));
  expect(root.style.getPropertyValue('--workspace-bottom')).toBe('474px');
  expect(root.hasAttribute('data-short-viewport')).toBe(true);
  viewport.height = 844;
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event('resize'));
  expect(root.style.getPropertyValue('--workspace-bottom')).toBe('0px');
  expect(root.hasAttribute('data-short-viewport')).toBe(false);
  unmount();
  field.remove();
});
