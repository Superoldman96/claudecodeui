import { renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { useVisualViewportKeyboardOffset } from '@/modules/project-workspace/hooks/useVisualViewportKeyboardOffset';

afterEach(() => {
  vi.useRealTimers();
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

test('standalone dismissal releases stale space and pan even without a final resize', () => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { standalone: true });
  vi.stubGlobal('innerHeight', 844);
  const viewport = Object.assign(new EventTarget(), { height: 782, offsetTop: 62 });
  vi.stubGlobal('visualViewport', viewport);
  const root = document.documentElement;
  const offsets = () => ['top', 'bottom'].map(side => root.style.getPropertyValue(`--workspace-${side}`));
  const field = document.body.appendChild(document.createElement('textarea'));
  field.className = 'xterm-helper-textarea';
  const { unmount } = renderHook(useVisualViewportKeyboardOffset);
  expect(root.hasAttribute('data-ios-standalone')).toBe(true);
  field.focus();
  expect(offsets()).toEqual(['0px', '0px']);
  viewport.height = 454;
  viewport.dispatchEvent(new Event('resize'));
  expect(offsets()).toEqual(['62px', '328px']);
  expect(root.hasAttribute('data-keyboard-open')).toBe(true);
  field.blur();
  expect(offsets()).toEqual(['0px', '0px']);
  expect(root.hasAttribute('data-keyboard-open')).toBe(false);
  field.focus();
  viewport.height = 844;
  vi.advanceTimersByTime(400);
  expect(offsets()).toEqual(['0px', '0px']);
  viewport.height = 285;
  viewport.offsetTop = 700;
  window.dispatchEvent(new Event('pageshow'));
  expect(offsets()).toEqual(['559px', '0px']);
  expect(root.hasAttribute('data-short-viewport')).toBe(true);
  vi.stubGlobal('innerHeight', 390);
  window.dispatchEvent(new Event('orientationchange'));
  viewport.height = 390;
  vi.advanceTimersByTime(400);
  expect(offsets()).toEqual(['0px', '0px']);
  expect(root.hasAttribute('data-short-viewport')).toBe(false);
  field.remove();
  unmount();
  vi.advanceTimersByTime(400);
  expect(offsets()).toEqual(['', '']);
  expect(root.hasAttribute('data-ios-standalone')).toBe(false);
});
