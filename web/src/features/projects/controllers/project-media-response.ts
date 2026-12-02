import { createServerOnlyFn } from '@tanstack/react-start';
import { fileResponse } from '#web/infrastructure/media-response.server.ts';
import { homeProjectLocation, ProjectMediaGone, projectMediaTypeOf, ProjectMediaNotFound, reviewedVersionOf, STUDIO_ROOT } from '#web/infrastructure/studio-engine.server.ts';

/**
 * A project's media file, `?path=<path in the project>`: in the query, since Vite's dev server keeps a URL ending in a
 * media extension for itself. `?render=<hash>` pins those bytes, from out/.history/ once the file is replaced, so a
 * review never splices two renders; a 410 once no copy is kept.
 */
export const respondWithProjectMedia = createServerOnlyFn((request: Request, project: string): Response => {
  const query = new URL(request.url).searchParams;
  let file: string;
  try {
    file = reviewedVersionOf(homeProjectLocation(project), query.get('path') ?? '', query.get('render') || undefined);
  } catch (error) {
    if (error instanceof ProjectMediaNotFound) return new Response(error.message, { status: error instanceof ProjectMediaGone ? 410 : 404 });
    throw error;
  }
  return fileResponse(request, file, projectMediaTypeOf(file).type);
});

/**
 * Which checkout this server is: `studio review` opens a server already on its port only when it answers with
 * its own repo root, so a second worktree never talks to the first one's files.
 */
export const respondWithStudioCheckout = createServerOnlyFn((): Response => Response.json({ app: 'studio', root: STUDIO_ROOT }));
