// Triangle addresses travel with their vertices. Screen bins are only for picking a new point at birth.
import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import type { SubjectSampleLayout, SubjectSurfaceAddress, SubjectSurfaceProjector } from './subject-evidence.ts';
import type { SubjectRasterTriangles } from './subject-three-raster.ts';

type Vector = [number, number, number];
/** For rebuilt single-material geometry, map a triangle contact into the producer's stable material space and back.
 * The corner is the triangle's offset in the index buffer, followed by the second and third vertex weights.
 */
export type SubjectTriangleMaterial = {
  readonly bind: (corner: number, b: number, c: number) => Pick<SubjectSurfaceAddress, 'rest' | 'extent' | 'coordinates'> | undefined;
  readonly locate: (address: SubjectSurfaceAddress) => readonly [number, number, number] | undefined;
};
export type SubjectTrianglePiece = {
  readonly id: string;
  readonly part: string;
  readonly triangles: SubjectRasterTriangles;
  readonly rest: Float32Array;
  readonly material?: SubjectTriangleMaterial;
};
type Face = { piece: SubjectTrianglePiece; corner: number; cross: number; side: 1 | -1 };
type Weights = { b: number; c: number; depth: number };
const BIN = 12;

function triangleHit({ piece: { triangles: { screen, depth, corners } }, corner, cross }: Face, x: number, y: number): Weights | undefined {
  const i = corners[corner], j = corners[corner + 1], k = corners[corner + 2];
  const dx = x - screen[2 * i], dy = y - screen[2 * i + 1];
  const b = (dx * (screen[2 * k + 1] - screen[2 * i + 1]) - dy * (screen[2 * k] - screen[2 * i])) / cross;
  const c = ((screen[2 * j] - screen[2 * i]) * dy - (screen[2 * j + 1] - screen[2 * i + 1]) * dx) / cross;
  if (b < 0 || c < 0 || 1 - b - c < 0) return undefined;
  const z = 1 / ((1 - b - c) / depth[i] + b / depth[j] + c / depth[k]);
  return { b: b * z / depth[j], c: c * z / depth[k], depth: z };
}

function restExtent(rest: Float32Array) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < rest.length; k++) {
    const axis = k % 3;
    lo[axis] = Math.min(lo[axis], rest[k]);
    hi[axis] = Math.max(hi[axis], rest[k]);
  }
  return Math.max(...hi.map((v, axis) => v - lo[axis]));
}

function faceOf(piece: SubjectTrianglePiece, corner: number): Face {
  const { screen, corners, frontSign } = piece.triangles, [i, j, k] = corners.subarray(corner, corner + 3);
  const cross = (screen[2 * j] - screen[2 * i]) * (screen[2 * k + 1] - screen[2 * i + 1])
    - (screen[2 * j + 1] - screen[2 * i + 1]) * (screen[2 * k] - screen[2 * i]);
  return { piece, corner, cross, side: cross * frontSign >= 0 ? 1 : -1 };
}

function faceBins(facesByIndex: readonly Face[], layout: SubjectSampleLayout) {
  const columns = Math.ceil(layout.columns * layout.cell / BIN), rows = Math.ceil(layout.rows * layout.cell / BIN);
  const bins = new Map<number, Face[]>();
  const column = (x: number) => Math.floor((x - layout.x0) / BIN);
  const row = (y: number) => Math.floor((y - layout.y0) / BIN);
  for (const face of facesByIndex) {
    const { corner: t, piece: { triangles: { screen, corners, faces } } } = face;
    if (!face.cross || !(face.side === 1 ? faces.front : faces.back)) continue;
    const i = 2 * corners[t], j = 2 * corners[t + 1], k = 2 * corners[t + 2];
    const left = Math.max(0, column(Math.min(screen[i], screen[j], screen[k]))), right = Math.min(columns - 1, column(Math.max(screen[i], screen[j], screen[k])));
    const top = Math.max(0, row(Math.min(screen[i + 1], screen[j + 1], screen[k + 1]))), bottom = Math.min(rows - 1, row(Math.max(screen[i + 1], screen[j + 1], screen[k + 1])));
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      const index = y * columns + x, bin = bins.get(index);
      if (bin) bin.push(face);
      else bins.set(index, [face]);
    }
  }
  return (p: StampPoint) => {
    const x = column(p.x), y = row(p.y);
    return x >= 0 && x < columns && y >= 0 && y < rows ? bins.get(y * columns + x) : undefined;
  };
}

/** The forward map of the same triangle sets used by the surface raster. Build the birth-picking index on first use. */
export function subjectThreeProjector(subject: string, layout: SubjectSampleLayout, pieces: readonly SubjectTrianglePiece[], pxPerUnit: number, winners: Int32Array | undefined): SubjectSurfaceProjector {
  const byId = new Map(pieces.map(piece => [piece.id, piece]));
  const extents = new WeakMap<Float32Array, number>();
  const faces = pieces.flatMap(piece => Array.from({ length: Math.floor(piece.triangles.corners.length / 3) }, (_, i) => faceOf(piece, 3 * i)));
  let bins: ReturnType<typeof faceBins> | undefined;
  const addressAt = (page: StampPoint, part?: string): SubjectSurfaceAddress | undefined => {
    const column = (page.x - layout.x0) / layout.cell, row = (page.y - layout.y0) / layout.cell;
    const onGrid = part === undefined && winners && Number.isInteger(column) && Number.isInteger(row) && column >= 0 && row >= 0 && column < layout.columns && row < layout.rows;
    const winningFace = onGrid ? faces[winners[row * layout.columns + column]] : undefined;
    if (onGrid && !winningFace) return undefined;
    if (!onGrid) bins ??= faceBins(faces, layout);
    let nearest: { face: Face; hit: Weights } | undefined;
    for (const face of winningFace ? [winningFace] : bins?.(page) ?? []) {
      if (part !== undefined && face.piece.part !== part) continue;
      const hit = triangleHit(face, page.x, page.y);
      if (hit && (!nearest || hit.depth < nearest.hit.depth)) nearest = { face, hit };
    }
    if (!nearest) return undefined;
    const { face: { piece, corner, side }, hit: { b, c } } = nearest;
    if (piece.material) {
      const place = piece.material.bind(corner, b, c);
      return place && { subject, part: piece.part, piece: piece.id, side, ...place };
    }
    const [i, j, k] = piece.triangles.corners.subarray(corner, corner + 3), rest: Vector = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) rest[axis] = (1 - b - c) * piece.rest[3 * i + axis] + b * piece.rest[3 * j + axis] + c * piece.rest[3 * k + axis];
    const extent = extents.get(piece.rest) ?? restExtent(piece.rest);
    extents.set(piece.rest, extent);
    return { subject, part: piece.part, piece: piece.id, side, rest, extent, coordinates: [corner, b, c] };
  };
  // A material map rebinds addresses into its own space, so its vertices' rest positions aren't its addresses'.
  const restPieces = pieces.flatMap(piece => piece.material ? [] : [{ part: piece.part, piece: piece.id, positions: piece.rest, corners: piece.triangles.corners }]);
  return { addressAt, addressOnPart: addressAt, restSurface: () => restPieces, project: address => {
    const piece = byId.get(address.piece);
    if (!piece || address.subject !== subject || piece.part !== address.part) return undefined;
    const site = piece.material ? piece.material.locate(address) : address.coordinates;
    if (!site) return undefined;
    const [corner, b, c] = site, a = 1 - b - c, { screen, depth, corners } = piece.triangles;
    if (corner % 3 !== 0 || corner < 0 || corner + 2 >= corners.length || !Number.isFinite(a)) return undefined;
    const face = faceOf(piece, corner), i = corners[corner], j = corners[corner + 1], k = corners[corner + 2];
    const za = a * depth[i], zb = b * depth[j], zc = c * depth[k], z = za + zb + zc;
    // Multiplying by vertex depth undoes perspective division; divide only after interpolating the posed triangle.
    return { x: (za * screen[2 * i] + zb * screen[2 * j] + zc * screen[2 * k]) / z,
      y: (za * screen[2 * i + 1] + zb * screen[2 * j + 1] + zc * screen[2 * k + 1]) / z,
      depth: z * pxPerUnit, facing: Math.sign(face.cross * piece.triangles.frontSign) * address.side };
  } };
}
