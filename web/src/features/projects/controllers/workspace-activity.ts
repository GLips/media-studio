// workspace-activity.ts: the server's scan of what agents have made in their work/ worktrees that main doesn't hold
// (checkout-activity.ts). The engine caches it for 15 s whoever asks; workspace-worktrees.ts asks no faster.
import { createServerFn } from '@tanstack/react-start';
import { readWorkspaceActivity } from '#web/infrastructure/studio-engine.server.ts';

export type { CheckoutActivityFile, CheckoutProjectActivity, WorkspaceActivity } from '#web/infrastructure/studio-engine.server.ts';

export const fetchWorkspaceActivity = createServerFn({ method: 'GET' }).handler(() => readWorkspaceActivity());
