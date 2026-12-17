import { fireEvent, render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import WorkspaceShellTab from '@/modules/project-workspace/WorkspaceShellTab';
import type { Project } from '@/shared/types';

vi.mock('@/modules/standalone-shell', () => ({
  StandaloneShell: ({ autoConnect }: { autoConnect: boolean }) => <input data-connect={autoConnect} />,
}));

test('visiting Files retains the same live shell without launching one for an unvisited session', () => {
  const project = { projectId: 'p', path: '/p' } as Project;
  const tab = (active: boolean, key = 'one') => (
    <WorkspaceShellTab key={key} active={active} project={project} session={null} />
  );
  const view = render(tab(false));
  expect(view.queryByRole('textbox')).toBeNull();
  view.rerender(tab(true));
  const input = view.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '繼續處理，測試 1' } });
  view.rerender(tab(false));
  expect(view.queryByRole('textbox')).toBeNull();
  expect(input.dataset.connect).toBe('false');
  view.rerender(tab(true));
  expect(view.getByRole('textbox')).toBe(input);
  expect(input.value).toBe('繼續處理，測試 1');
  view.rerender(tab(false, 'two'));
  expect(input.isConnected).toBe(false);
});
