import { Matrix4, Vector3 } from 'three';
import type { Bone, BufferAttribute, BufferGeometry, InterleavedBufferAttribute, Mesh, SkinnedMesh } from 'three';

const isSkinned = (mesh: Mesh): mesh is SkinnedMesh => 'isSkinnedMesh' in mesh && mesh.isSkinnedMesh === true;

/** `geometry`'s normals, made smooth from its faces when it carries none. */
const normalsOf = (geometry: BufferGeometry) => {
  const own = geometry.getAttribute('normal');
  if (own) return own;
  const made = geometry.clone();
  made.computeVertexNormals();
  return made.getAttribute('normal');
};

/** Where a bone stands, in the frame the skinned mesh's world matrix is given in; undefined when it can't be placed. */
export type BoneWorld = (bone: Bone) => Matrix4 | undefined;

/** A skinned mesh's per-vertex skin matrix (mesh space at rest to mesh space posed), or the first bone `boneWorld` can't place. */
function threeSkinMatrices(mesh: SkinnedMesh, world: Matrix4, boneWorld: BoneWorld): ((vertex: number, into: Matrix4) => Matrix4) | { unplaced: Bone } {
  const { bones, boneInverses } = mesh.skeleton, offsets: Matrix4[] = [];
  for (const [b, bone] of bones.entries()) {
    const placed = boneWorld(bone);
    if (!placed) return { unplaced: bone };
    offsets.push(placed.clone().multiply(boneInverses[b]));
  }
  // Attached, the mesh's own world undoes the bind; three refreshes bindMatrixInverse from matrixWorld, which may be stale here.
  const unbind = mesh.bindMode === 'attached' ? world.clone().invert() : mesh.bindMatrixInverse;
  const index = mesh.geometry.getAttribute('skinIndex'), weight = mesh.geometry.getAttribute('skinWeight'), sum = Array.from({ length: 16 }, () => 0);
  return (vertex, into) => {
    sum.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = weight.getComponent(vertex, k);
      if (w === 0) continue;
      const m = offsets[index.getComponent(vertex, k)].elements;
      for (let e = 0; e < 16; e++) sum[e] += w * m[e];
    }
    return into.fromArray(sum).premultiply(unbind).multiply(mesh.bindMatrix);
  };
}

/** Vertex `i` of `rest` with `mesh`'s weighted morph targets of it added, into `out`, as three's vertex stage morphs. */
function morphedVertex(mesh: Mesh, rest: BufferAttribute | InterleavedBufferAttribute, targets: readonly (BufferAttribute | InterleavedBufferAttribute)[], i: number, out: Vector3, scratch: Vector3) {
  out.fromBufferAttribute(rest, i);
  const influences = mesh.morphTargetInfluences ?? [], relative = mesh.geometry.morphTargetsRelative;
  let dx = 0, dy = 0, dz = 0;
  targets.forEach((target, k) => {
    const influence = influences[k] ?? 0;
    if (influence === 0) return;
    scratch.fromBufferAttribute(target, i);
    if (!relative) scratch.sub(out);
    dx += influence * scratch.x; dy += influence * scratch.y; dz += influence * scratch.z;
  });
  return out.set(out.x + dx, out.y + dy, out.z + dz);
}

/**
 * `mesh`'s vertices and normals in its own space as three draws them: morph targets weighted in, then skinned to its
 * bones. Normals turn by the skin matrix itself, as three's skinning does. A bone `boneWorld` can't place comes back instead.
 */
type PosedThreeVertices = { positions: Float32Array; normals: Float32Array };
/** A resolver that places every bone poses every mesh; only one that can't place a bone may come back unplaced. */
export function posedThreeVertices(mesh: Mesh, world: Matrix4, boneWorld: (bone: Bone) => Matrix4): PosedThreeVertices;
export function posedThreeVertices(mesh: Mesh, world: Matrix4, boneWorld: BoneWorld): PosedThreeVertices | { unplaced: Bone };
export function posedThreeVertices(mesh: Mesh, world: Matrix4, boneWorld: BoneWorld): PosedThreeVertices | { unplaced: Bone } {
  const { geometry } = mesh, restPositions = geometry.getAttribute('position'), restNormals = normalsOf(geometry), count = restPositions.count;
  const skin = isSkinned(mesh) ? threeSkinMatrices(mesh, world, boneWorld) : undefined;
  if (skin && 'unplaced' in skin) return skin;
  const morphPositions = geometry.morphAttributes.position ?? [], morphNormals = geometry.morphAttributes.normal ?? [];
  const positions = new Float32Array(3 * count), normals = new Float32Array(3 * count);
  const p = new Vector3(), n = new Vector3(), scratch = new Vector3(), matrix = new Matrix4();
  for (let i = 0; i < count; i++) {
    morphedVertex(mesh, restPositions, morphPositions, i, p, scratch);
    morphedVertex(mesh, restNormals, morphNormals, i, n, scratch);
    if (skin) {
      skin(i, matrix);
      p.applyMatrix4(matrix);
      n.transformDirection(matrix);
    }
    p.toArray(positions, 3 * i);
    n.toArray(normals, 3 * i);
  }
  return { positions, normals };
}

/**
 * The geometry's own positions, before morphs and skin, carried by `frame` into its annotated object's space. A mesh
 * rebuilt for each pose (a hose swept along its posed curve) has no rest in `position`, nor a fixed place in its part:
 * it declares each vertex's rest in a `restPosition` attribute, taken as given, alike in every pose.
 */
export function restThreeVertices(geometry: BufferGeometry, frame: Matrix4) {
  const declared = geometry.getAttribute('restPosition');
  if (declared) return Float32Array.from({ length: 3 * declared.count }, (_, k) => declared.getComponent(Math.floor(k / 3), k % 3));
  const source = geometry.getAttribute('position'), rest = new Float32Array(3 * source.count), v = new Vector3();
  for (let i = 0; i < source.count; i++) v.fromBufferAttribute(source, i).applyMatrix4(frame).toArray(rest, 3 * i);
  return rest;
}
