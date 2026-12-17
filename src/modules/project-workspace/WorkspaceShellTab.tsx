import { useEffect, useState } from 'react';

import { StandaloneShell } from '@/modules/standalone-shell';
import type { Project, ProjectSession } from '@/shared/types';

type WorkspaceShellTabProps = {
  project: Project;
  session: ProjectSession | null;
  active: boolean;
};

/** WorkspaceMain keys this tab by project and session to retain only the user's current shell. */
export default function WorkspaceShellTab({ project, session, active }: WorkspaceShellTabProps) {
  // Start the CLI on first visit, then keep the PTY, pending input and xterm scrollback together.
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);

  if (!active && !visited) return null;
  return (
    <div hidden={!active} className="h-full min-h-0 w-full overflow-hidden">
      <StandaloneShell
        project={project}
        session={session}
        showHeader={false}
        isActive={active}
        autoConnect={active}
      />
    </div>
  );
}
