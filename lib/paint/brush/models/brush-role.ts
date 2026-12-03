// brush-role.ts: a brush role, the kind of mark a technique asks a paint kit's brush to make. A technique names the
// roles it needs; a kit maps roles to its brushes without knowing any technique; binding one to the other matches them
// by key. Roles are plain values, imported where they're used: the engine's few here, any other from whoever defines it
// (a technique's own role is exported beside the technique). There's no registry of them.

/** A role by its stable key (a kit's `roles` and a binding's override are keyed by it) and the mark it serves. */
export type BrushRole<Key extends string = string> = { readonly key: Key; readonly description: string };

/** A role named `key`, for a kit or a binding to supply a brush to; `description` says what mark it makes. */
export const defineBrushRole = <const Key extends string>(key: Key, description: string): BrushRole<Key> => ({ key, description });

/** An even line at a stated width: outlines, contours, hatching, lettering. Every standard kit supplies one. */
export const lineBrushRole = defineBrushRole('line', 'an even line at a stated width: outlines, contours, hatching, lettering');

/** A brush that covers an area: washes, blocks and flats. Every standard kit supplies one. */
export const fillBrushRole = defineBrushRole('fill', 'a brush that covers an area: washes, blocks and flats');

/** The roles every standard kit (one in work/paint-kits/) supplies, so it runs any technique that needs only these. */
export const STANDARD_BRUSH_ROLES = [lineBrushRole, fillBrushRole] as const;

/** The keys of the standard roles. */
export type StandardBrushRoleKey = (typeof STANDARD_BRUSH_ROLES)[number]['key'];
