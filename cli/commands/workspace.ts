// studio workspace: work/, the git repository your own projects and brand kits live in. See lib/platform/project/engine/studio-workspace.ts.
import { defineCommand } from 'citty';
import { refuseOptionsBeforeSubcommand } from '../command-flags.ts';

const initWorkspaceCommand = defineCommand({
  meta: {
    name: 'init',
    description: "Make work/ your workspace, or complete it, keeping whatever is already there.",
    about: "Makes work/projects and work/brands, its own git repository (the studio's ignores it) whose commits run check:arch, lint, the typecheck and its projects' tests, its .gitignore, arch-baseline.json and hosts.json. In a worktree of the studio without a work/, makes work/ a sparse worktree of the main checkout's, as git does when it makes the worktree: no project until `studio workspace add` fetches one.",
  },
  async run() {
    const { initStudioWorkspace } = await import('#lib/platform/project/engine/studio-workspace.ts');
    const done = initStudioWorkspace();
    console.error(done.length ? done.map((line) => `workspace: ${line}`).join('\n') : 'workspace: work/ is already complete');
  },
});

const addWorkspaceCommand = defineCommand({
  meta: {
    name: 'add',
    description: "Fetch a project into this checkout's work/, with its made files and its library items' media.",
    about: "A worktree of the studio starts with a sparse work/: everything but projects. This brings one project in, as work/ holds it in git, then clones (APFS clones, one call per folder) its captures, music, audio and generated files from the main checkout, and the media of each library item its sources import. Brand kits, paint kits and techniques are there already. Run it before working on a project; in the main checkout, which holds every project, it does nothing. Prints the project's folder.",
  },
  args: {
    project: { type: 'positional', required: true, description: 'Project name, slug or a unique part of its name' },
  },
  async run({ args }) {
    const { join } = await import('node:path');
    const { STUDIO_PROJECTS_DIR, STUDIO_WORKSPACE_DIR, studioProjectNamesMatching } = await import('#lib/platform/project/engine/studio-project.ts');
    const { fetchWorkspaceProject, listWorkspaceProjectsInGit } = await import('#lib/platform/project/engine/workspace-worktree.ts');
    const { libraryItemsImportedBy } = await import('#lib/footage/library/models/library-uses.ts');
    const names = listWorkspaceProjectsInGit(STUDIO_WORKSPACE_DIR);
    const matches = studioProjectNamesMatching(args.project, names);
    if (matches.length !== 1) {
      throw new Error(matches.length ? `"${args.project}" matches more than one project:${matches.map((n) => `\n  ${n}`).join('')}` : `work/ holds no project matching "${args.project}" in git`);
    }
    const plan = fetchWorkspaceProject(STUDIO_WORKSPACE_DIR, matches[0], libraryItemsImportedBy);
    console.error(plan.clone.length ? `workspace: cloned ${plan.clone.join(', ')}` : `workspace: ${matches[0]} is here, with every made file the main checkout has`);
    console.log(join(STUDIO_PROJECTS_DIR, matches[0]));
  },
});

const seedWorkspaceCommand = defineCommand({
  meta: {
    name: 'seed',
    description: "Give this checkout's work/ worktree clones of the main workspace checkout's made, gitignored files.",
    about: "Clones (APFS clones, one call per folder, no disk until written) every gitignored path in the main work/ checkout that this worktree lacks beside what it holds: captures, music, audio, generated assets, brush packs, fonts. Render outputs (out/), gate candidates and tool caches stay behind, as does anything in a folder this worktree doesn't hold (a project it hasn't fetched) and the library's media, which `studio workspace add` brings with the project using it. Git runs it when it makes a work/ worktree; run it by hand after the main checkout re-captures.",
  },
  async run() {
    const { STUDIO_WORKSPACE_DIR } = await import('#lib/platform/project/engine/studio-project.ts');
    const { seedWorkspaceWorktree } = await import('#lib/platform/project/engine/workspace-worktree.ts');
    const plan = seedWorkspaceWorktree(STUDIO_WORKSPACE_DIR);
    if (!plan) return console.error('workspace: work/ is the main checkout; there is nothing to seed it from');
    console.error(plan.clone.length ? `workspace: cloned ${plan.clone.join(', ')}` : 'workspace: nothing to clone; this worktree has every made file the main checkout has');
  },
});

export default defineCommand({
  meta: {
    name: 'workspace',
    description: "Set up work/, the private git repository of your projects, brand kits, styles and hosts.",
  },
  setup: refuseOptionsBeforeSubcommand,
  subCommands: { init: initWorkspaceCommand, add: addWorkspaceCommand, seed: seedWorkspaceCommand },
});
