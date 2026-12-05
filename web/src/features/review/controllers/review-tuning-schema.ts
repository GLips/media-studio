import { Schema } from 'effect';

const id = Schema.NonEmptyString;
const frame = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const offsetFrames = Schema.optionalKey(Schema.Int);
const moment = Schema.Union([
  Schema.Struct({ scene: id, cue: id, offsetFrames }),
  Schema.Struct({ scene: id, edge: Schema.Literals(['start', 'end']), offsetFrames }),
]);
export const ReviewTuningKeySchema = Schema.Struct({ project: id, epoch: id, subject: Schema.Union([
  Schema.Struct({ kind: Schema.Literal('video'), composition: id }),
  Schema.Struct({ kind: Schema.Literal('blockout'), composition: id, scene: id }),
  Schema.Struct({ kind: Schema.Literal('frame'), composition: id, at: moment }),
  Schema.Struct({ kind: Schema.Literal('still'), design: id, preset: id, variant: Schema.String }),
]) });
const values = Schema.JsonObject;
const take = Schema.Struct({ key: id, label: id, values });
const seen = Schema.Struct({ frame, side: Schema.Literals(['A', 'B']), quality: Schema.Literals(['draft', 'proxy', 'checked']), imageHash: Schema.optionalKey(id) });
export const ReviewTuningContextSchema = Schema.Struct({
  snapshot: Schema.Struct({ round: ReviewTuningKeySchema, values, revision: frame }), seen, target: Schema.optionalKey(id),
});
export const ReviewTuningOperationFields = { operationId: id, expectedRevision: frame };
export const ReviewTuningWriteSchema = Schema.Struct({
  round: ReviewTuningKeySchema, ...ReviewTuningOperationFields, change: Schema.Union([
    Schema.Struct({ kind: Schema.Literal('land'), values }),
    Schema.Struct({ kind: Schema.Literal('keep'), take }),
    Schema.Struct({ kind: Schema.Literal('pair'), a: take, b: take, answer: Schema.Literals(['a', 'b', 'indistinguishable']) }),
    Schema.Struct({ kind: Schema.Literal('sign'), values, seen }),
  ]),
});
