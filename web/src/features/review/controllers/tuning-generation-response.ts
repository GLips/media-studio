import { createServerOnlyFn } from '@tanstack/react-start';
import { projectLocationOfRef } from '#web/infrastructure/studio-engine.server.ts';
import { observeTuningGeneration } from './tuning-generation.server.ts';

export const observedProjectEpoch = createServerOnlyFn((project: string) =>
  new Response(observeTuningGeneration(projectLocationOfRef(project)), { headers: { 'Cache-Control': 'no-store' } }));
