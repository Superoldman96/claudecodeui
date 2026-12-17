import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import FileTree from '@/modules/file-tree/FileTree';
import type { Project } from '@/shared/types';

const project: Project = { projectId: 'p1', displayName: 'repo', fullPath: '/repo', path: '/repo' };

function renderTree(refuse = false) {
  const items = [
    { type: 'file', name: 'note.txt', path: '/repo/note.txt' },
    { type: 'directory', name: 'test', path: '/repo/test', children: [
      { type: 'file', name: 'child.txt', path: '/repo/test/child.txt' },
    ] },
  ];
  const remove = vi.fn();
  const onFileOpen = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    if (url === '/api/file-tree/upload-limits') return Response.json({ maximumFileSizeMegabytes: 20, maximumFileCount: 5 });
    if (url.split('?')[0] !== '/api/file-tree/projects/p1/files') throw new Error('Unexpected request ' + url);
    if (options.method === 'DELETE') {
      remove(JSON.parse(String(options.body)));
      if (refuse) return Response.json({ error: 'Read only' }, { status: 403 });
      return Response.json({ success: true });
    }
    return Response.json(remove.mock.calls.length && !refuse ? [] : items);
  }));
  render(<FileTree selectedProject={project} onFileOpen={onFileOpen} />);
  return { remove, onFileOpen };
}

afterEach(() => vi.unstubAllGlobals());

test.each([['note.txt', 'file'], ['test', 'directory']])('the actions button deletes %s only after confirmation', async (name, type) => {
  const { remove, onFileOpen } = renderTree();
  const actions = await screen.findByRole('button', { name: 'Actions for ' + name });
  const openConfirmation = () => {
    fireEvent.click(actions);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(name)).toBeTruthy();
    expect(dialog.getByText(type === 'directory' ? /all its contents/ : /file will be permanently deleted/)).toBeTruthy();
    return dialog;
  };
  fireEvent.click(openConfirmation().getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('child.txt')).toBeNull();
  expect(onFileOpen).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(openConfirmation().getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith({ type, path: '/repo/' + name }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(screen.queryByText(name)).toBeNull());
});

test('right-click still opens the menu and a failed deletion leaves the item intact', async () => {
  const { remove } = renderTree(true);
  fireEvent.contextMenu(await screen.findByText('note.txt'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('Read only')).toBeTruthy();
  expect(remove).toHaveBeenCalledOnce();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('note.txt')).toBeTruthy();
});
