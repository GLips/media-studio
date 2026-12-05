import { createServerFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { drawTuningFrame, projectLocationOfRef } from '#web/infrastructure/studio-engine.server.ts';
import { tuningFrameJobs } from './tuning-frame-jobs.server.ts';

const offsetFrames = Schema.optionalKey(Schema.Int);
const moment = Schema.Union([
  Schema.Struct({ scene: Schema.String, cue: Schema.String, offsetFrames }),
  Schema.Struct({ scene: Schema.String, edge: Schema.Literals(['start', 'end']), offsetFrames }),
]);
const composition = Schema.String;
const subject = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('video'), composition }),
  Schema.Struct({ kind: Schema.Literal('frame'), composition, at: moment }),
  Schema.Struct({ kind: Schema.Literal('blockout'), composition, scene: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('still'), design: Schema.String, preset: Schema.String, variant: Schema.String }),
]);
const input = Schema.Struct({
  round: Schema.Struct({ project: Schema.String, subject, epoch: Schema.String }),
  values: Schema.JsonObject, frame: Schema.Int,
});

export const requestFrameFn = createServerFn({ method: 'POST' }).validator(Schema.toStandardSchemaV1(input))
  .handler(({ data }) => tuningFrameJobs.requestFrame(projectLocationOfRef(data.round.project).dir, data, drawTuningFrame));

export const frameJobFn = createServerFn({ method: 'GET' }).validator(Schema.toStandardSchemaV1(Schema.String))
  .handler(({ data }) => tuningFrameJobs.frameJob(data));
