import { test } from 'node:test';
import { join } from 'node:path';
import { activeStudioProjects } from '#lib/platform/project/engine/frozen-project-record.ts';
import { STUDIO_PROJECTS_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { projectTuningAudit } from './project-tuning-audit.ts';

const selected = process.env.STUDIO_RETIME_PROJECTS;
// SAFETY: workspace-check passes the selected project names as a JSON array.
const projects = selected ? JSON.parse(selected) as string[] : activeStudioProjects();
for (const project of projects) {
  test(`${project} can pose every tuning control at its extremes`, async () => {
    await projectTuningAudit(join(STUDIO_PROJECTS_DIR, project));
  });
}
