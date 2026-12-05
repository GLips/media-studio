import { useStudioHotkeys, useStudioHotkeySequences } from './studio-keymap.ts';
import { useLocation, useNavigate, useParams } from '@tanstack/react-router';

/**
 * One level up from where the app is: a project's screens go to its page, its page to the dashboard; a library item
 * to the library.
 */
export type StudioUpTarget = { to: '/' } | { to: '/library' } | { to: '/projects/$project'; params: { project: string } };

/** Null on the index and the library: the sidebar's own pages, side by side, with nothing above either. */
export function studioUpOf(pathname: string, project: string | undefined): StudioUpTarget | null {
  if (/^\/library\/[^/]+/.test(pathname)) return { to: '/library' };
  if (project === undefined) return pathname === '/' || /^\/library\/?$/.test(pathname) ? null : { to: '/' };
  const projectPage = `/projects/${encodeURIComponent(project)}`;
  return pathname.replace(/\/$/, '') === projectPage ? { to: '/' } : { to: '/projects/$project', params: { project } };
}

/** Where `◂` and `Mod+ArrowUp` lead from the screen showing now. */
export function useStudioUp(): StudioUpTarget | null {
  const { pathname } = useLocation();
  const { project } = useParams({ strict: false });
  return studioUpOf(pathname, project);
}

type GlobalHotkeyActions = { readonly toggleCheatsheet: () => void; readonly openQuickOpen: () => void };

/**
 * The keys every screen has: the cheatsheet, quick-open, up a level, copy this page's link, and the `G` jumps. The
 * root registers them once (StudioOverlaysProvider); a screen's own global keys (`Mod+\`, copy notes, undo) register
 * with the screen.
 */
export function useGlobalHotkeys({ toggleCheatsheet, openQuickOpen }: GlobalHotkeyActions) {
  const navigate = useNavigate();
  const up = useStudioUp();
  const { project } = useParams({ strict: false });
  useStudioHotkeys([
    // Raw: the typed spellings leave out shifted punctuation. Matched by key code, so `?` on any layout's `/` key.
    { hotkey: { key: '/', shift: true }, callback: toggleCheatsheet, options: { meta: { group: 'global', name: 'Keys' } } },
    { hotkey: 'Mod+K', callback: openQuickOpen, options: { meta: { group: 'global', name: 'Open…' } } },
    // Left out, not disabled, where there's no level up: a disabled registration still holds its key.
    ...(up ? [{ hotkey: 'Mod+ArrowUp' as const, callback: () => void navigate(up), options: { meta: { group: 'global' as const, name: 'Up a level' } } }] : []),
    { hotkey: 'Mod+L', callback: () => void navigator.clipboard.writeText(window.location.href), options: { meta: { group: 'global', name: 'Copy link' } } },
  ]);
  useStudioHotkeySequences([
    { sequence: ['G', 'D'], callback: () => void navigate({ to: '/' }), options: { meta: { group: 'global', name: 'Dashboard' } } },
    { sequence: ['G', 'L'], callback: () => void navigate({ to: '/library' }), options: { meta: { group: 'global', name: 'Library' } } },
    ...(project === undefined ? [] : [
      { sequence: ['G', 'P'], callback: () => void navigate({ to: '/projects/$project', params: { project } }), options: { meta: { group: 'global', name: 'Project' } } },
      { sequence: ['G', 'S'], callback: () => void navigate({ to: '/projects/$project/plan', params: { project } }), options: { meta: { group: 'global', name: 'Plan' } } },
    ] satisfies Parameters<typeof useStudioHotkeySequences>[0]),
  ]);
}
