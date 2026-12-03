// subject-three.ts: a subject projected from annotated three.js meshes, seen through a ShotCamera. Pure, plain Node:
// it reads the scene, writes nothing to it, and poses skinned and morphed meshes.
//
// Nothing is inferred. A binding annotates a mesh, or a group for all beneath it: a part's surface, a region
// feature lying on its owner (a decal: it occludes nothing), a path feature drawn along a given centreline, or
// unpainted (an outline hull). Every surface hides everything behind it, outlines included. A part that declares
// an `outline` gets a path feature tracing each of its meshes' edges where that mesh stands in front of another
// surface, as a toon's inverted hull draws; the hull against the background is the subject's silhouette.

import { BackSide, DoubleSide, Matrix4, Vector3 } from 'three';
import type { BufferGeometry, InstancedMesh, Material, Mesh, Object3D } from 'three';
import { shotCameraAxes, shotCameraFocalPx, shotCameraProject, type ShotCamera, type ShotPoint } from '#lib/picture/shot-camera/models/shot-camera.ts';
import { SubjectDiagnosticError, subjectError, subjectWarning, type SubjectDiagnostic, type SubjectDiagnosticCode, type SubjectResult } from './subject-diagnostic.ts';
import type { IlluminationEvidence, SubjectSampleLayout, SubjectVector3, SurfaceEvidence } from './subject-evidence.ts';
import { SUBJECT_HIDDEN, subjectAreaVisibility, subjectPathVisibility, subjectVisible, type SubjectPathRun } from './subject-geometry.ts';
import {
  nearestSubjectRaster, rasterSubjectUnit, subjectMaskSignedDistance, subjectRasterDepthAt, subjectSampleAt, subjectVisibleRuns,
  traceSubjectMaskEdgeRuns, traceSubjectMaskRings, type SubjectRasterTriangles,
} from './subject-three-raster.ts';
import { posedThreeVertices, restThreeVertices, type BoneWorld } from './subject-three-vertices.ts';
import { subjectThreeProjector, type SubjectTriangleMaterial, type SubjectTrianglePiece } from './subject-three-projector.ts';
import { subjectFrameStatusOf, type SubjectFrameBasis, type SubjectFrameStatus } from './subject-frame.ts';
import {
  checkSubject, type SubjectFeatureInput, type SubjectFrameInput, type SubjectInput, type SubjectLineKind, type SubjectMaterialInput, type Subject,
} from './subject.ts';

/** What a mesh's surface is: a part (occluding; `outline: false` keeps this mesh out of its part's outline), a decal, or nothing. */
export type SubjectThreeSurfaceAnnotation<P extends string = string, F extends string = string> =
  | { readonly kind: 'part'; readonly part: P; readonly outline?: boolean }
  | { readonly kind: 'region'; readonly feature: F }
  | { readonly kind: 'unpainted' };

/** A line in the annotated object's own space; it shows where no surface stands in front of it. */
export type SubjectThreeCenterline = { readonly points: readonly ShotPoint[]; readonly closed: boolean };

/**
 * What an object is in the subject, for it and everything beneath it until another annotation. `by-material`: one
 * per material slot of a multi-material mesh. `path`: the object draws a line, so its meshes are never surface.
 */
export type SubjectThreeAnnotation<P extends string = string, F extends string = string> =
  | SubjectThreeSurfaceAnnotation<P, F>
  | { readonly kind: 'by-material'; readonly slots: readonly SubjectThreeSurfaceAnnotation<P, F>[] }
  | { readonly kind: 'path'; readonly feature: F; readonly centerline: SubjectThreeCenterline };

/** A part as declared; `outline` names the path feature its meshes' edges trace into. */
export type SubjectThreePartInput<P extends string, M extends string, F extends string, T extends string> = {
  readonly id: P; readonly material: M; readonly tags?: readonly T[]; readonly outline?: F;
};

type FeatureCommon<F extends string, P extends string, G extends string, T extends string> = {
  readonly id: F; readonly owner: P; readonly groups?: readonly G[]; readonly tags?: readonly T[];
};

/** A feature as declared. Regions and paths take their geometry from annotated meshes; a landmark is a point on an object. */
export type SubjectThreeFeatureInput<F extends string, P extends string, M extends string, G extends string, T extends string> =
  | (FeatureCommon<F, P, G, T> & { readonly kind: 'region'; readonly material?: M })
  | (FeatureCommon<F, P, G, T> & { readonly kind: 'path'; readonly line: SubjectLineKind })
  | (FeatureCommon<F, P, G, T> & { readonly kind: 'landmark'; readonly at: { readonly object: Object3D; readonly point: ShotPoint } });

/**
 * A face's local square [-1,1]² spans its two half-axes in object space. Set x rightward and y downward as
 * seen from the front. The frame disappears edge-on, from behind or when its square reaches the camera plane.
 */
export type SubjectThreePlaneFrame = {
  readonly kind: 'plane'; readonly object: Object3D; readonly origin: ShotPoint; readonly xAxis: ShotPoint; readonly yAxis: ShotPoint;
};

/** A frame as declared: from landmarks or projected (subject.ts's), or on a face of an object. */
export type SubjectThreeFrameInput<R extends string, P extends string, F extends string> =
  | SubjectFrameInput<R, P, F>
  | { readonly id: R; readonly owner: P; readonly from: SubjectThreePlaneFrame };

/** A light by its world direction toward it (three's y up), turned into the evidence's view convention. */
export type SubjectThreeLight = { readonly direction: ShotPoint; readonly intensity?: number };

/**
 * What projectSubjectFromThree reads: the scene (`root`) seen through `camera`, sampled every `cellPx`, each mesh
 * annotated; the materials, parts (with an optional `outline` path feature), features and frames it declares; the
 * light in world space; `mirrorPairs` of parts, the deeper of each made far.
 */
export type SubjectThreeInput<P extends string, M extends string, F extends string, R extends string, G extends string, T extends string> = {
  readonly id: string;
  /** The top object; its own parent's transform is not read. */
  readonly root: Object3D;
  /** Stable piece IDs for rebuilt meshes. Ambiguous paths use the mesh object's lifetime and report that limit in the subject check. */
  readonly pieces?: ReadonlyMap<Object3D, string>;
  readonly camera: ShotCamera;
  /** Sample spacing on the page, px: what areas are traced and evidence sampled at. */
  readonly cellPx: number;
  readonly annotations: ReadonlyMap<Object3D, SubjectThreeAnnotation<NoInfer<P>, NoInfer<F>>>;
  readonly materials: readonly SubjectMaterialInput<M>[];
  readonly parts: readonly SubjectThreePartInput<P, NoInfer<M>, F, T>[];
  readonly features?: readonly SubjectThreeFeatureInput<F, NoInfer<P>, NoInfer<M>, G, T>[];
  readonly frames?: readonly SubjectThreeFrameInput<R, NoInfer<P>, NoInfer<F>>[];
  readonly illumination?: { readonly key: SubjectThreeLight; readonly fills?: readonly SubjectThreeLight[]; readonly terminator?: number };
  /**
   * How far, in scene units, a decal, line or landmark may sit behind the surface in front of it and still show:
   * what keeps a line laid on a surface from being hidden by it. Default 1% of the scene's size.
   */
  readonly surfaceTolerance?: number;
  /**
   * Parts that mirror each other, as a left and a right leg: of each pair, the one whose seen middle stands deeper by
   * more than 2% of the scene's size is on the far side. Every other part is near.
   */
  readonly mirrorPairs?: readonly (readonly [NoInfer<P>, NoInfer<P>])[];
};

export type SubjectThreeDiagnosticCode = SubjectDiagnosticCode | 'unannotated-mesh' | 'invalid-annotation' | 'behind-camera' | 'instanced-mesh' | 'unplaced-bone';
/**
 * A projection problem: any subject diagnostic, or a mesh left unannotated, an annotation that doesn't fit, a scene
 * behind the camera, an instanced mesh (one mesh drawn many times, which a subject doesn't project), or a skinned
 * mesh whose bones aren't beneath the subject's root, so their pose can't be read.
 */
export type SubjectThreeDiagnostic = SubjectDiagnostic<SubjectThreeDiagnosticCode>;

type SubjectThreeIds<P, M, F, R, G, T> = { readonly part: P; readonly material: M; readonly feature: F; readonly frame: R; readonly group: G; readonly tag: T };

/** One mesh's range drawn under one material, with what it is. */
type DrawUnit = { readonly piece: string; readonly mesh: number; readonly address: string; readonly annotation: SubjectThreeSurfaceAnnotation; readonly triangles: SubjectRasterTriangles };
type PathSource = { readonly feature: string; readonly world: Matrix4; readonly centerline: SubjectThreeCenterline };
/** `rest`: the mesh's own space into that of the object its annotation is on, where its rest positions are read. */
type WalkedMesh = { readonly mesh: Mesh; readonly world: Matrix4; readonly rest: Matrix4; readonly address: string; readonly piece: string; readonly annotation: Exclude<SubjectThreeAnnotation, { kind: 'path' }> };

const isThreeMesh = (object: Object3D): object is Mesh => 'isMesh' in object && object.isMesh === true;
const isInstanced = (mesh: Mesh): mesh is InstancedMesh => 'isInstancedMesh' in mesh && mesh.isInstancedMesh === true;

const instancedProblem = (mesh: InstancedMesh, address: string, what: string) =>
  subjectError('instanced-mesh', address, `the mesh annotated ${what} is instanced ${mesh.count} times, and a subject projects each mesh once`, 'make one Mesh per instance before projecting it');

/** What an annotation says a mesh is, for a diagnostic. */
const describeSubjectThreeAnnotation = (annotation: WalkedMesh['annotation']): string => {
  if (annotation.kind === 'part') return `part '${annotation.part}'`;
  if (annotation.kind === 'region') return `region '${annotation.feature}'`;
  if (annotation.kind === 'unpainted') return 'unpainted';
  return `by material (${annotation.slots.map(describeSubjectThreeAnnotation).join(', ')})`;
};
const localMatrixOf = (object: Object3D) =>
  (object.matrixAutoUpdate ? new Matrix4().compose(object.position, object.quaternion, object.scale) : object.matrix.clone());

/** Every visible mesh with its world matrix and annotation, and every path an annotation draws, or why one isn't known. */
function walkSubjectThree(root: Object3D, annotations: ReadonlyMap<Object3D, SubjectThreeAnnotation>, problems: SubjectThreeDiagnostic[], pieces?: ReadonlyMap<Object3D, string>) {
  const meshes: WalkedMesh[] = [], paths: PathSource[] = [], diagnostics: SubjectDiagnostic[] = [];
  const visit = (object: Object3D, parent: Matrix4, inherited: SubjectThreeAnnotation | 'path-drawn' | undefined, annotated: Matrix4, address: string, piece: string | undefined) => {
    if (!object.visible) return;
    const world = parent.clone().multiply(localMatrixOf(object));
    const own = annotations.get(object), frame = own ? world : annotated;
    if (own?.kind === 'path') paths.push({ feature: own.feature, world, centerline: own.centerline });
    const annotation = own?.kind === 'path' ? 'path-drawn' : own ?? inherited;
    if (isThreeMesh(object) && annotation !== 'path-drawn') {
      if (annotation === undefined) problems.push(subjectError('unannotated-mesh', address, 'no annotation says what this mesh is', 'annotate it, or a group above it, as a part, a region, a path or unpainted'));
      else if (annotation.kind !== 'path') {
        if (!piece && annotation.kind === 'part') diagnostics.push(subjectWarning('invalid-evidence', address, 'the surface address lasts only for this mesh instance because its path has an unnamed or repeated name', 'name each sibling uniquely or provide a stable pieces entry'));
        meshes.push({ mesh: object, world, rest: frame.clone().invert().multiply(world), address, piece: piece ?? object.uuid, annotation });
      }
    }
    object.children.forEach((child, i) => {
      const stable = child.name && object.children.filter(sibling => sibling.name === child.name).length === 1;
      visit(child, world, annotation, frame, `${address}/${child.name || `[${i}]`}`, pieces?.get(child) ?? (piece && stable ? `${piece}/${encodeURIComponent(child.name)}` : undefined));
    });
  };
  visit(root, new Matrix4(), undefined, new Matrix4(), root.name || 'root', pieces?.get(root) ?? (root.name || 'root'));
  return { meshes, paths, diagnostics };
}

/** The camera's axes as view-convention readers: x right, y down, z toward the viewer. */
function viewReader(camera: ShotCamera) {
  const { right, up, forward } = shotCameraAxes(camera);
  return (v: Vector3): SubjectVector3 => ({ x: v.dot(right), y: -v.dot(up), z: -v.dot(forward) });
}

/** The material ranges of `mesh`, each with its slot: three draws groups only under an array of materials. */
function materialRanges(mesh: Mesh): { slot: number; material: Material; start: number; count: number }[] {
  const { geometry } = mesh, total = (geometry.index ?? geometry.getAttribute('position')).count;
  const drawStart = geometry.drawRange.start, drawEnd = Math.min(total, drawStart + geometry.drawRange.count);
  if (!Array.isArray(mesh.material)) return [{ slot: 0, material: mesh.material, start: drawStart, count: drawEnd - drawStart }];
  const slots: readonly Material[] = mesh.material;
  return geometry.groups.flatMap(({ start, count, materialIndex = 0 }) => {
    const material = slots[materialIndex], from = Math.max(start, drawStart), to = Math.min(start + count, drawEnd);
    return material && to > from ? [{ slot: materialIndex, material, start: from, count: to - from }] : [];
  });
}

/** A mesh projected: its units, and its posed vertices in the scene (x, y, z each) for the subject's size. */
type ProjectedMesh = { readonly units: DrawUnit[]; readonly scenePositions: Float32Array };

/**
 * A mesh's units, posed and projected; undefined with a diagnostic for a slot list that doesn't fit, an instanced
 * mesh, a bone that can't be placed or a vertex behind the camera, and when nothing of it is painted.
 */
function projectMesh(walked: WalkedMesh, index: number, camera: ShotCamera, boneWorld: BoneWorld, problems: SubjectThreeDiagnostic[]): ProjectedMesh | undefined {
  const { mesh, world, address, annotation } = walked, { geometry } = mesh;
  const slotCount = Array.isArray(mesh.material) ? mesh.material.length : 1;
  if (annotation.kind === 'by-material' && annotation.slots.length !== slotCount) {
    problems.push(subjectError('invalid-annotation', address, `it annotates ${annotation.slots.length} material slots; the mesh has ${slotCount}`, 'give one annotation per material, in the mesh\'s order'));
    return undefined;
  }
  const ranges = materialRanges(mesh).flatMap((range) => {
    const surface = annotation.kind === 'by-material' ? annotation.slots[range.slot] : annotation;
    return surface.kind === 'unpainted' || !range.material.visible ? [] : [{ ...range, surface }];
  });
  if (!ranges.length) return undefined;
  if (isInstanced(mesh)) {
    problems.push(instancedProblem(mesh, address, describeSubjectThreeAnnotation(annotation)));
    return undefined;
  }
  const posed = posedThreeVertices(mesh, world, boneWorld);
  if ('unplaced' in posed) {
    problems.push(subjectError('unplaced-bone', address, `the skinned mesh annotated ${describeSubjectThreeAnnotation(annotation)} has bone '${posed.unplaced.name || posed.unplaced.uuid}' outside the subject's root, so its pose can't be read`, 'put the skeleton\'s bones beneath the root the subject projects'));
    return undefined;
  }
  const projected = projectThreeVertices(posed, world, camera);
  if (!projected) {
    problems.push(subjectError('behind-camera', address, 'the mesh reaches behind the camera', 'frame the subject wholly in front of the camera'));
    return undefined;
  }
  const { screen, depth, normals, frontSign, scenePositions } = projected;
  const rest = restThreeVertices(geometry, walked.rest);
  const units = ranges.map(({ start, count: length, material, surface }) => {
    const triangles = { screen, depth, frontSign, ...rangeTriangles(geometry, start, length, material), ...(surface.kind === 'part' && { normals, rest }) };
    return { mesh: index, address, piece: trianglePieceId(walked.piece, start, triangles.corners, geometry), annotation: surface, triangles };
  });
  return { units, scenePositions };
}

/** Retriangulating a rebuilt mesh invalidates addresses even when its vertex count stays the same. */
function trianglePieceId(name: string, start: number, corners: Uint32Array, geometry: BufferGeometry) {
  let hash = 2166136261;
  for (const index of corners) hash = Math.imul(hash ^ index, 16777619);
  return JSON.stringify([name, start, geometry.getAttribute('position').count, corners.length, hash]);
}

/** A material range's corners, and the faces its material draws. */
function rangeTriangles(geometry: BufferGeometry, start: number, length: number, material: Material) {
  const corners = new Uint32Array(length);
  for (let k = 0; k < length; k++) corners[k] = geometry.index ? geometry.index.getX(start + k) : start + k;
  return { corners, faces: { front: material.side !== BackSide, back: material.side === BackSide || material.side === DoubleSide } };
}

/**
 * Posed vertices through `camera` (page x, y and view depth), their place in the scene, view-space normals and front
 * winding; null when one is behind it.
 */
function projectThreeVertices(posed: { positions: Float32Array; normals: Float32Array }, world: Matrix4, camera: ShotCamera) {
  const count = posed.positions.length / 3;
  const screen = new Float64Array(2 * count), depth = new Float64Array(count), scenePositions = new Float32Array(3 * count), v = new Vector3();
  for (let i = 0; i < count; i++) {
    v.fromArray(posed.positions, 3 * i).applyMatrix4(world).toArray(scenePositions, 3 * i);
    const seen = shotCameraProject(camera, v);
    if (!seen) return null;
    screen[2 * i] = seen.x; screen[2 * i + 1] = seen.y; depth[i] = seen.depth;
  }
  // The inverse transpose's upper 3 × 3 turns normals; transformDirection reads only that and renormalises.
  const view = viewReader(camera), turn = world.clone().invert().transpose();
  const normals = new Float32Array(3 * count);
  for (let i = 0; i < count; i++) {
    const n = view(v.fromArray(posed.normals, 3 * i).transformDirection(turn));
    normals[3 * i] = n.x; normals[3 * i + 1] = n.y; normals[3 * i + 2] = n.z;
  }
  // three's front faces wind counter-clockwise with y up: clockwise on a y-down page, unless a mirror turns them.
  const mirrored = world.determinant() < 0 !== camera.shear.xx * camera.shear.yy - camera.shear.xy * camera.shear.yx < 0;
  const frontSign: 1 | -1 = mirrored ? 1 : -1;
  return { screen, depth, normals, frontSign, scenePositions };
}

/** Sample frontmost mesh index (−1 on paper), camera depth and view normal at each layout point.
 * Update world matrices before sampling skinned meshes. A registered subject also gets its surface and
 * depthPxPerUnit, the conversion from camera depth to evidence pixels.
 */
export function rasterThreeMeshes(meshes: readonly { readonly mesh: Mesh; readonly world: Matrix4; readonly piece?: string; readonly part?: string; readonly materialMap?: SubjectTriangleMaterial }[],
  camera: ShotCamera, layout: SubjectSampleLayout, subject?: { readonly id: string; readonly parts: readonly string[] }) {
  const pieces: SubjectTrianglePiece[] = [];
  let nextFace = 0;
  const nearest = nearestSubjectRaster(layout, meshes.map(({ mesh, world, piece, part, materialMap }) => {
    if (isInstanced(mesh)) throw new Error(`${mesh.name || 'a mesh'} is instanced ${mesh.count} times, and the raster draws each mesh once`);
    const posed = posedThreeVertices(mesh, world, (bone) => bone.matrixWorld);
    const projected = projectThreeVertices(posed, world, camera);
    if (!projected) throw new Error(`${mesh.name || 'a mesh'} reaches behind the camera`);
    const ranges = materialRanges(mesh).filter(({ material }) => material.visible);
    const rest = subject && restThreeVertices(mesh.geometry, new Matrix4());
    const stable = piece ?? mesh.name;
    if (part !== undefined && subject?.parts.includes(part) && (!stable || meshes.some(m => m.mesh !== mesh && (m.piece ?? m.mesh.name) === stable))) {
      throw new SubjectDiagnosticError('surface projection', [subjectError('invalid-evidence', part, 'the mesh has no unique stable piece ID', 'give each registered mesh a distinct piece ID')]);
    }
    return rasterSubjectUnit(layout, ranges.map(({ start, count, material }) => {
      const triangles = Object.assign(rangeTriangles(mesh.geometry, start, count, material), projected, { rest, firstFace: subject && nextFace });
      nextFace += Math.floor(count / 3);
      if (materialMap && (ranges.length !== 1 || start !== 0)) throw new Error('a material map addresses an entire mesh from its first triangle');
      if (subject && rest) pieces.push({ id: materialMap ? stable : trianglePieceId(stable, start, triangles.corners, mesh.geometry), part: part ?? '', rest, triangles, material: materialMap });
      return triangles;
    }));
  }));
  if (!subject) return { ...nearest, surface: undefined, depthPxPerUnit: undefined };
  const covered = Uint8Array.from(nearest.unit, u => Number(u >= 0)), scale = shotCameraFocalPx(camera) / (medianCoveredDepth(nearest.depth, covered) ?? 1);
  const partIndex = new Map(subject.parts.map((name, i) => [name, i]));
  const part = Int16Array.from(nearest.unit, u => partIndex.get(meshes[u]?.part ?? '') ?? -1);
  const meshProjector = subjectThreeProjector(subject.id, layout, pieces, scale, nearest.face);
  for (let k = 0; k < part.length; k++) {
    if (!meshes[nearest.unit[k]]?.materialMap) continue;
    const address = meshProjector.addressAt({ x: layout.x0 + k % layout.columns * layout.cell, y: layout.y0 + Math.floor(k / layout.columns) * layout.cell });
    if (address) nearest.rest.set(address.rest, 3 * k);
    else part[k] = -1;
  }
  const surface: SurfaceEvidence = { convention: 'view-x-right-y-down-z-toward-viewer', layout, coverage: subjectMaskSignedDistance(layout, covered),
    normals: nearest.normals, restPosition: nearest.rest, part, depth: Float32Array.from(nearest.depth, z => Number.isFinite(z) ? z * scale : 0),
    projector: { project: meshProjector.project, restSurface: () => meshProjector.restSurface?.().filter(piece => partIndex.has(piece.part)) ?? [], addressOnPart: (p, owner) => partIndex.has(owner) ? meshProjector.addressOnPart?.(p, owner) : undefined, addressAt: p => {
      const hit = meshProjector.addressAt(p);
      return hit && partIndex.has(hit.part) ? hit : undefined;
    } } };
  return { ...nearest, surface, depthPxPerUnit: scale };
}

/** Points along a projected polyline no further apart than a cell, split in the scene so perspective holds. */
function projectedCenterline(source: PathSource, camera: ShotCamera, cell: number) {
  const points = source.centerline.points.map((p) => new Vector3(...p).applyMatrix4(source.world));
  const loop = source.centerline.closed ? [...points, points[0]] : points;
  const out: { x: number; y: number; depth: number }[] = [];
  for (let k = 0; k + 1 < loop.length; k++) {
    const a = shotCameraProject(camera, loop[k]), b = shotCameraProject(camera, loop[k + 1]);
    if (!a || !b) return undefined;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / cell));
    for (let s = 0; s < steps; s++) {
      const seen = s === 0 ? a : shotCameraProject(camera, loop[k].clone().lerp(loop[k + 1], s / steps));
      if (!seen) return undefined;
      out.push(seen);
    }
  }
  if (!source.centerline.closed && loop.length) {
    const last = shotCameraProject(camera, loop[loop.length - 1]);
    if (!last) return undefined;
    out.push(last);
  }
  return out;
}

/** The diagonal of the box round the given meshes' posed vertices in the scene: the subject's size, in scene units. */
function sceneSize(meshes: readonly ProjectedMesh[]) {
  const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity), v = new Vector3();
  for (const { scenePositions } of meshes) {
    for (let i = 0; i < scenePositions.length; i += 3) {
      v.fromArray(scenePositions, i);
      min.min(v); max.max(v);
    }
  }
  return Math.max(max.distanceTo(min), Number.EPSILON);
}

/**
 * The subject `input`'s annotated scene shows from its camera, with surface and illumination evidence, or every
 * problem found. A successful result reports warnings on diagnostics, including mesh paths that need stable piece IDs.
 */
export function projectSubjectFromThree<
  const P extends string, const M extends string, const F extends string = never, const R extends string = never, const G extends string = never, const T extends string = never,
>(input: SubjectThreeInput<P, M, F, R, G, T>): SubjectResult<Subject<SubjectThreeIds<P, M, F, R, G, T>>, SubjectThreeDiagnostic> {
  const problems: SubjectThreeDiagnostic[] = [];
  const { camera, cellPx: cell } = input, featureInputs = input.features ?? [];
  const { meshes, paths, diagnostics } = walkSubjectThree(input.root, input.annotations, problems, input.pieces);
  const partIds = new Set<string>(input.parts.map(({ id }) => id));
  const featureKinds = new Map<string, string>(featureInputs.map(({ id, kind }) => [id, kind]));
  const knownAs = (address: string, kind: 'part' | 'region' | 'path', id: string) => {
    const isPart = partIds.has(id);
    const found = kind === 'part' && isPart ? 'part' : featureKinds.get(id) ?? (isPart ? 'part' : undefined);
    if (found === kind) return true;
    problems.push(subjectError(found ? 'invalid-annotation' : 'unknown-ref', address, found ? `'${id}' is a ${found}, not a ${kind}` : `no ${kind} '${id}' is declared`, `declare a ${kind} '${id}', or annotate with one that is`));
    return false;
  };
  for (const { feature } of paths) knownAs(`path:${feature}`, 'path', feature);

  const layout: SubjectSampleLayout = { x0: 0, y0: 0, cell, columns: Math.ceil(camera.frame.width / cell) + 1, rows: Math.ceil(camera.frame.height / cell) + 1 };
  // Bones are placed by composing down from the root, as every mesh is: their matrixWorld may be stale.
  const boneWorld: BoneWorld = (bone) => worldMatrixOf(bone, input.root);
  const projected = meshes.map((walked, m) => projectMesh(walked, m, camera, boneWorld, problems));
  const units = projected.flatMap((one) => one?.units ?? [])
    .filter(({ annotation, address }) => annotation.kind === 'unpainted' || knownAs(address, annotation.kind, annotation.kind === 'part' ? annotation.part : annotation.feature));
  if (problems.length) return { ok: false, diagnostics: [...problems, ...diagnostics] };

  const drawn = projected.filter((one) => one !== undefined);
  const surfaceMeshes = drawn.filter(({ units: own }) => own.some((unit) => unit.annotation.kind === 'part'));
  const size = sceneSize(surfaceMeshes.length ? surfaceMeshes : drawn);
  const tolerance = input.surfaceTolerance ?? 0.01 * size;
  let nextFace = 0;
  const rasters = units.map(({ triangles, annotation }) => {
    if (annotation.kind !== 'part') return rasterSubjectUnit(layout, [triangles]);
    const firstFace = nextFace;
    nextFace += Math.floor(triangles.corners.length / 3);
    return rasterSubjectUnit(layout, [{ ...triangles, firstFace }]);
  });
  const partUnits = units.map((unit) => unit.annotation.kind === 'part');
  const nearest = nearestSubjectRaster(layout, rasters.map((raster, u) => (partUnits[u] ? raster : undefined)));
  const partOf = (u: number) => (u >= 0 && units[u].annotation.kind === 'part' ? units[u].annotation : undefined);
  const sampleCount = layout.columns * layout.rows;
  /** Whether mesh `m` covers sample `k` at all, in front or behind. */
  const meshCovers = (m: number, k: number) => units.some((unit, u) => unit.mesh === m && partUnits[u] && rasters[u] !== undefined && subjectRasterDepthAt(layout, rasters[u], k) < Infinity);
  // A decal's Infinity where it misses must not pass against the background's Infinity.
  const showsAt = (k: number, depth: number) => k >= 0 && Number.isFinite(depth) && depth <= nearest.depth[k] + tolerance;
  const covered = new Uint8Array(sampleCount);
  for (let k = 0; k < sampleCount; k++) covered[k] = nearest.unit[k] >= 0 ? 1 : 0;
  const subjectDepth = medianCoveredDepth(nearest.depth, covered);

  const areaOf = (inside: (k: number) => boolean) => subjectAreaVisibility(traceSubjectMaskRings(layout, inside));
  const farParts = farMirroredParts(input.mirrorPairs ?? [], seenPartDepths(nearest, (u) => partOf(u)?.part), units, 0.02 * size);
  const parts = input.parts.map((part) => {
    const visibility = areaOf((k) => partOf(nearest.unit[k])?.part === part.id);
    return { id: part.id, material: part.material, ...(part.tags && { tags: part.tags }), side: farParts.has(part.id) ? 'far' as const : 'near' as const, visibility };
  });
  const partShows = new Map<string, boolean>(parts.map(({ id, visibility }) => [id, visibility.kind === 'visible']));

  const regionRasters = (feature: string) => units.flatMap((unit, u) => (unit.annotation.kind === 'region' && unit.annotation.feature === feature && rasters[u] ? [rasters[u]] : []));
  const pathRuns = (feature: string): SubjectPathRun[] => paths.filter((path) => path.feature === feature).flatMap((path) => {
    const points = projectedCenterline(path, camera, cell);
    if (!points) return [];
    const shows = points.map((p) => showsAt(subjectSampleAt(layout, p), p.depth));
    return subjectVisibleRuns(layout, points, shows, path.centerline.closed);
  });
  const features: SubjectFeatureInput<F, P, M, G, T>[] = [];
  for (const feature of featureInputs) {
    const ownerShows = partShows.get(feature.owner) === true;
    if (feature.kind === 'region') {
      const covering = regionRasters(feature.id);
      const visibility = ownerShows ? areaOf((k) => covering.some((raster) => showsAt(k, subjectRasterDepthAt(layout, raster, k)))) : SUBJECT_HIDDEN;
      features.push({ ...feature, visibility });
    } else if (feature.kind === 'path') {
      features.push({ ...feature, visibility: ownerShows ? subjectPathVisibility(pathRuns(feature.id)) : SUBJECT_HIDDEN });
    } else {
      const { at, ...landmark } = feature;
      const world = worldMatrixOf(at.object, input.root);
      const seen = world ? shotCameraProject(camera, new Vector3(...at.point).applyMatrix4(world)) : null;
      const k = seen ? subjectSampleAt(layout, seen) : -1;
      features.push({ ...landmark, visibility: ownerShows && seen && showsAt(k, seen.depth) ? subjectVisible({ at: { x: seen.x, y: seen.y } }) : SUBJECT_HIDDEN });
    }
  }

  const outlines: SubjectFeatureInput<F, P, M, G, T>[] = input.parts.flatMap((part) => {
    if (part.outline === undefined) return [];
    const outlinedMeshes = [...new Set(units.filter((unit) => unit.annotation.kind === 'part' && unit.annotation.part === part.id && unit.annotation.outline !== false).map(({ mesh }) => mesh))];
    const runs = outlinedMeshes.flatMap((m) => traceSubjectMaskEdgeRuns(
      layout, (k) => nearest.unit[k] >= 0 && units[nearest.unit[k]].mesh === m,
      // An inverted hull shows where what lies past the mesh's edge continues behind it. Against the background it is
      // the silhouette, which the subject holds once, not as each part's outline.
      (inner, outer) => outer >= 0 && nearest.unit[outer] >= 0 && meshCovers(units[nearest.unit[outer]].mesh, inner),
    ));
    return [{ kind: 'path', id: part.outline, owner: part.id, line: 'occluding-edge', visibility: subjectPathVisibility(runs) }];
  });

  const silhouette = areaOf((k) => covered[k] === 1);
  // Depth in px as x and y are at the subject's own distance: a unit there spans pxPerUnit across and as deep.
  const pxPerUnit = shotCameraFocalPx(camera) / (subjectDepth ?? 1);
  const depthPx = new Float32Array(sampleCount);
  for (let k = 0; k < sampleCount; k++) depthPx[k] = covered[k] ? nearest.depth[k] * pxPerUnit : 0;
  const partIndex = new Map<string, number>(input.parts.map(({ id }, index) => [id, index]));
  const part = Int16Array.from(nearest.unit, (u) => partIndex.get(partOf(u)?.part ?? '') ?? -1);
  const pieces = units.flatMap(({ annotation, piece, triangles }) => annotation.kind === 'part' && triangles.rest
    ? [{ id: piece, part: annotation.part, triangles, rest: triangles.rest }] : []);
  const projector = subjectThreeProjector(input.id, layout, pieces, pxPerUnit, nearest.face);
  const surface: SurfaceEvidence = { projector: { ...projector, diagnostics }, convention: 'view-x-right-y-down-z-toward-viewer', layout, coverage: subjectMaskSignedDistance(layout, covered), normals: nearest.normals, depth: depthPx, part, restPosition: nearest.rest };

  const subjectInput: SubjectInput<P, M, F, R, G, T> = {
    id: input.id, materials: input.materials, parts, features: [...features, ...outlines], silhouette, surface,
    ...(input.frames && { frames: input.frames.map((frame): SubjectFrameInput<R, P, F> => (frame.from.kind === 'plane'
      ? { id: frame.id, owner: frame.owner, from: { kind: 'projected', status: projectedPlaneFrame(frame.from, input.root, camera) } }
      : { ...frame, from: frame.from })) }),
    ...(input.illumination && { illumination: illuminationOf(input.illumination, camera) }),
  };
  return checkSubject(subjectInput);
}

/** The subject `input` projects to, or a SubjectDiagnosticError listing every problem. */
export function defineSubjectFromThree<
  const P extends string, const M extends string, const F extends string = never, const R extends string = never, const G extends string = never, const T extends string = never,
>(input: SubjectThreeInput<P, M, F, R, G, T>): Subject<SubjectThreeIds<P, M, F, R, G, T>> {
  const result = projectSubjectFromThree(input);
  if (!result.ok) throw new SubjectDiagnosticError(`subject '${input.id}' doesn't project from its scene`, result.diagnostics);
  return result.value;
}

/** The median depth of what the eye sees of the subject: where it stands, undefined when none of it shows. */
function medianCoveredDepth(depth: Float32Array, covered: Uint8Array): number | undefined {
  const seen = depth.filter((_, k) => covered[k] === 1).toSorted();
  return seen.length ? seen[seen.length >> 1] : undefined;
}

/** Each part's mean depth over the samples it shows at: where the eye finds it, its hidden back left out. */
function seenPartDepths(nearest: { unit: Int32Array; depth: Float32Array }, partAt: (unit: number) => string | undefined) {
  const sums = new Map<string, { depth: number; count: number }>();
  nearest.unit.forEach((unit, k) => {
    const part = partAt(unit);
    if (part === undefined) return;
    const sum = sums.get(part) ?? { depth: 0, count: 0 };
    sums.set(part, { depth: sum.depth + nearest.depth[k], count: sum.count + 1 });
  });
  return new Map([...sums].map(([part, { depth, count }]) => [part, depth / count]));
}

/** The deeper of each mirrored pair, where it stands deeper than `margin`. */
function farMirroredParts(pairs: readonly (readonly [string, string])[], seen: ReadonlyMap<string, number>, units: readonly DrawUnit[], margin: number): Set<string> {
  const depthOf = (part: string) => seen.get(part) ?? partCentreDepth(units, part);
  return new Set(pairs.flatMap(([a, b]) => {
    const da = depthOf(a), db = depthOf(b);
    if (da === undefined || db === undefined || Math.abs(da - db) <= margin) return [];
    return [da > db ? a : b];
  }));
}

/** A hidden part's middle depth: midway between its nearest and farthest vertex. */
function partCentreDepth(units: readonly DrawUnit[], part: string) {
  let near = Infinity, far = -Infinity;
  for (const { annotation, triangles: { depth, corners } } of units) {
    if (annotation.kind !== 'part' || annotation.part !== part) continue;
    for (const k of corners) { near = Math.min(near, depth[k]); far = Math.max(far, depth[k]); }
  }
  return near <= far ? (near + far) / 2 : undefined;
}

/**
 * A plane frame as the camera sees it. Each page coordinate times depth is linear in local (x, y), and so is depth:
 * three projected points give both, and their ratio is the frame's exact homography.
 */
function projectedPlaneFrame(plane: SubjectThreePlaneFrame, root: Object3D, camera: ShotCamera): SubjectFrameStatus {
  const world = worldMatrixOf(plane.object, root);
  if (!world) return { kind: 'unavailable', reason: 'its object isn\'t in the subject\'s scene' };
  const origin = new Vector3(...plane.origin).applyMatrix4(world);
  const direction = (axis: ShotPoint) => new Vector3(...plane.origin).add(new Vector3(...axis)).applyMatrix4(world).sub(origin);
  const xAxis = direction(plane.xAxis), yAxis = direction(plane.yAxis);
  const normal = new Vector3().crossVectors(yAxis, xAxis).normalize();
  const towardCamera = new Vector3(...camera.position).sub(origin).normalize();
  const facing = normal.dot(towardCamera);
  if (Math.abs(facing) < 1e-8) return { kind: 'unavailable', reason: 'the view is edge-on to its plane' };
  if (facing < 0) return { kind: 'unavailable', reason: 'its face is turned away from the camera' };
  const at = (x: number, y: number) => shotCameraProject(camera, origin.clone().addScaledVector(xAxis, x).addScaledVector(yAxis, y));
  // The camera sees the whole square only if each corner is in front of it; depth is linear, so then every point is.
  if ([[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([x, y]) => !at(x, y))) return { kind: 'unavailable', reason: 'it reaches behind the camera' };
  const [o, u, v] = [at(0, 0)!, at(1, 0)!, at(0, 1)!];
  const axis = (p: typeof o) => ({ x: (p.x * p.depth - o.x * o.depth) / o.depth, y: (p.y * p.depth - o.y * o.depth) / o.depth });
  const basis: SubjectFrameBasis = {
    origin: { x: o.x, y: o.y }, xAxis: axis(u), yAxis: axis(v), perspective: { x: (u.depth - o.depth) / o.depth, y: (v.depth - o.depth) / o.depth },
  };
  return subjectFrameStatusOf(basis);
}

/** `object`'s world matrix, composed down from `root`; undefined when it isn't beneath it. */
function worldMatrixOf(object: Object3D, root: Object3D): Matrix4 | undefined {
  const chain: Object3D[] = [];
  for (let at: Object3D | null = object; at; at = at.parent) {
    chain.unshift(at);
    if (at === root) return chain.reduce((world, link) => world.multiply(localMatrixOf(link)), new Matrix4());
  }
  return undefined;
}

function illuminationOf(light: NonNullable<SubjectThreeInput<string, string, string, string, string, string>['illumination']>, camera: ShotCamera): IlluminationEvidence {
  const view = viewReader(camera);
  const of = ({ direction, intensity = 1 }: SubjectThreeLight) => ({ direction: view(new Vector3(...direction).normalize()), intensity });
  return {
    convention: 'view-x-right-y-down-z-toward-viewer', key: of(light.key), fills: (light.fills ?? []).map(of),
    ...(light.terminator !== undefined && { terminator: light.terminator }),
  };
}
