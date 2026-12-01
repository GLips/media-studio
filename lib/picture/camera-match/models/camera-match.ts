// camera-match.ts: the camera that took a still picture, recovered from lines marked on it (fSpy-style camera
// matching), and the picture's ground in metres through that camera. A generated plate, a photo or a video's first
// frame becomes a set 3D content can stand in at the right place and size.
//
// The matched world is the shot camera's (shot-camera.ts): y up, the ground at y = 0, the camera straight above the
// origin. The marked forward lines run along −z and the across lines along x, so a ground position reads as metres
// across and metres ahead along the picture's own lines, not the camera's heading.
//
// The principal point is the frame's centre: a picture cropped off-centre (a lens shift) isn't recovered.

import { Vector3 } from 'three';
import type { FrameSize } from '#lib/picture/frame/models/frame.ts';
import type { Point } from '#lib/picture/frame/models/geometry.ts';
import { shotCameraFromAxes, shotCameraProject, shotCameraRay, type ShotCamera, type ShotPoint } from '#lib/picture/shot-camera/models/shot-camera.ts';

/** A straight edge marked on a picture, its two ends in the picture's px (x right, y down from the top left). */
export type PictureLine = readonly [Point, Point];

/**
 * Something upright of known height standing on the picture's ground: its `base` where it meets the ground and its
 * `top`, both px, and its `height` in metres. A door (≈ 2.1 m), a person (≈ 1.7 m), a kerb, a table (≈ 0.75 m).
 */
export type PictureReference = { readonly base: Point; readonly top: Point; readonly height: number };

/** What `matchPictureCamera` reads off a picture. */
export type PictureCameraMarks = {
  /** The picture's size in px, the space every mark is in. */
  readonly frame: FrameSize;
  /**
   * Two or more lines on or parallel to the ground that run one way, converging on a vanishing point: a street's
   * kerbs, a boardwalk's edge, a roofline. They become the world's −z, and they fix the horizon and the camera's tilt.
   */
  readonly forwardLines: readonly PictureLine[];
  /**
   * Two or more ground-level lines square to the forward ones (a doorstep, a building's front in two-point
   * perspective). With the forward lines they fix the field of view, unless `fov` is given.
   */
  readonly acrossLines?: readonly PictureLine[];
  /** Two or more plumb lines (door jambs, posts, wall corners). They fix roll, and the field of view when no across lines are. */
  readonly uprightLines?: readonly PictureLine[];
  /**
   * The vertical field of view in degrees, for a picture whose lines can't give it (one-point perspective with nothing
   * square marked). Given, it wins over what the lines imply, and `fit.squarenessDegrees` says how far they disagree.
   */
  readonly fov?: number;
  /** The one object of known size, which fixes the scale: the camera's height and every distance. */
  readonly reference: PictureReference;
  /** The camera's depth range in metres: 0.1 and 1000 unless given. */
  readonly near?: number;
  readonly far?: number;
};

/**
 * How well the marks agree, each 0 for a perfect picture. Generated images often bend perspective; these say by how
 * much rather than silently averaging it away.
 */
export type PictureCameraFit = {
  /**
   * For each group of lines, the worst line's miss of the group's vanishing point, in degrees: how far it would turn
   * to point at it. Two lines always meet, so a group shows a miss only from its third line on.
   */
  readonly lineMissDegrees: { readonly forward: number; readonly across?: number; readonly upright?: number };
  /**
   * The worst departure from square, in degrees, among the directions the marked groups recover. 0 when only the
   * groups the solve needed are marked; a third group, or `fov` beside across or upright lines, measures it.
   */
  readonly squarenessDegrees: number;
  /** How far the reference's marked top sits from straight above its base, in px. */
  readonly referenceLeanPx: number;
};

/** A matched picture: its `camera`, the camera's `height` above the ground in metres, and how well the marks agreed. */
export type PictureCameraMatch = { readonly camera: ShotCamera; readonly height: number; readonly fit: PictureCameraFit };

/** A spot on the matched ground, metres: `x` across, `z` along the forward lines (negative is ahead of the camera). */
export type PictureGroundPoint = { readonly x: number; readonly z: number };

const deg = (rad: number) => (rad * 180) / Math.PI;

/**
 * The camera that took a picture, from lines marked on it: forward lines fix horizon and tilt, across or upright
 * lines (or `fov`) the field of view, upright lines (else a level horizon) the roll, the reference the scale. The
 * camera stands at (0, height, 0). Throws, saying why, when the marks can't make a camera.
 */
export function matchPictureCamera(marks: PictureCameraMarks): PictureCameraMatch {
  const { frame, reference, near = 0.1, far = 1000 } = marks;
  const forward = vanishingPoint('forward', marks.forwardLines, frame);
  const across = marks.acrossLines && vanishingPoint('across', marks.acrossLines, frame);
  const upright = marks.uprightLines && vanishingPoint('upright', marks.uprightLines, frame);
  const square = across ?? upright;
  // The focal length in frame heights.
  const focal = marks.fov !== undefined ? 1 / 2 / Math.tan((marks.fov * Math.PI) / 360) : square && focalFromSquarePair(forward.at, square.at);
  if (focal === undefined) throw new Error('camera match: the field of view needs across or upright lines, or a given fov');
  const toward = (at: Vector3) => new Vector3(at.x, -at.y, -focal * at.z).normalize();

  const ahead = toward(forward.at);
  if (ahead.z > 0) ahead.negate();
  // The world's axes in the camera's frame: ahead is −z; up is y, square to ahead, from the plumb lines, else square
  // to the across lines, else level with the picture's x (no roll).
  let up = new Vector3(1, 0, 0).cross(ahead);
  if (across) up = toward(across.at).cross(ahead);
  if (upright) up = toward(upright.at);
  if (up.y < 0) up.negate();
  up.addScaledVector(ahead, -up.dot(ahead)).normalize();
  const xAxis = ahead.clone().cross(up);

  const directions = [ahead, across && toward(across.at), upright && toward(upright.at)].filter((d) => d !== undefined);
  const squarenessDegrees = Math.max(0, ...directions.flatMap((a, i) => directions.slice(i + 1).map((b) => Math.abs(90 - deg(Math.acos(Math.abs(a.dot(b))))))));

  // xAxis, up and −ahead are the columns of the world-to-camera turn; the camera's axes in the world are its rows.
  const axes = (position: ShotPoint) => ({
    position,
    right: [xAxis.x, up.x, -ahead.x] as const,
    up: [xAxis.y, up.y, -ahead.y] as const,
    forward: [-xAxis.z, -up.z, ahead.z] as const,
  });
  const fov = deg(2 * Math.atan(1 / 2 / focal));
  const lens = { frame, fov, near, far };
  const unitCamera = shotCameraFromAxes(lens, axes([0, 1, 0]));
  const height = reference.height / referenceHeightAtUnitCamera(unitCamera, reference);
  const camera = shotCameraFromAxes(lens, axes([0, height, 0]));

  const base = pictureScreenToGround(camera, reference.base)!;
  const top = shotCameraProject(camera, [base.x, reference.height, base.z])!;
  return {
    camera,
    height,
    fit: {
      lineMissDegrees: { forward: forward.missDegrees, ...(across && { across: across.missDegrees }), ...(upright && { upright: upright.missDegrees }) },
      squarenessDegrees,
      referenceLeanPx: Math.hypot(top.x - reference.top.x, top.y - reference.top.y),
    },
  };
}

/** The focal length, frame heights, two square directions' vanishing points imply: about the centre, v·w = −f². */
function focalFromSquarePair(a: Vector3, b: Vector3): number {
  const f2 = -(a.x * b.x + a.y * b.y) / (a.z * b.z);
  if (!(f2 > 0 && Number.isFinite(f2))) {
    throw new Error(`camera match: these two line groups can't run square to each other through any lens (their vanishing points sit on one side of the picture's centre, or one is at infinity); check the marks, or give fov`);
  }
  return Math.sqrt(f2);
}

/**
 * Where a ground spot lands in a matched picture: frame px `x`, `y`; `depth` ahead of the camera, metres; `scale`,
 * px per metre there (an `h` m figure stands about `h · scale` px); `position`, where a 3D render (ThreeStage, with
 * the match's camera) places content. Null at or behind the camera.
 */
export function pictureGroundToScreen(camera: ShotCamera, ground: PictureGroundPoint): { x: number; y: number; depth: number; scale: number; position: ShotPoint } | null {
  const position: ShotPoint = [ground.x, 0, ground.z];
  const landed = shotCameraProject(camera, position);
  return landed && { ...landed, position };
}

/** The ground spot under frame px `at` in a matched picture, metres; null at or above the horizon. */
export function pictureScreenToGround(camera: ShotCamera, at: Point): PictureGroundPoint | null {
  const { origin, direction } = shotCameraRay(camera, at);
  if (!(direction.y < 0)) return null;
  const t = -origin.y / direction.y;
  return { x: origin.x + t * direction.x, z: origin.z + t * direction.z };
}

/** The reference's height, metres, were the camera 1 m up: where its top ray passes closest to the plumb line over its base. */
function referenceHeightAtUnitCamera(camera: ShotCamera, { base, top }: PictureReference): number {
  const foot = pictureScreenToGround(camera, base);
  if (!foot) throw new Error(`camera match: the reference's base (${base.x}, ${base.y}) sits above the horizon, so it can't stand on the ground`);
  const { origin, direction } = shotCameraRay(camera, top);
  // Closest approach of the plumb line foot + s·y and the ray origin + t·direction, solved for s.
  const w = new Vector3(foot.x, 0, foot.z).sub(origin);
  const b = direction.y, e = direction.dot(w);
  const s = (b * e - w.y) / (1 - b * b);
  if (!(s > 0)) throw new Error('camera match: the reference\'s top must sit above its base in the picture');
  return s;
}

/**
 * The point a group of lines converge on, homogeneous in frame heights about the centre (y down): z = 0 when they
 * run parallel in the picture. Least squares over the lines, so three or more that disagree meet where they best can,
 * and `missDegrees` says how far the worst one is off.
 */
function vanishingPoint(group: string, lines: readonly PictureLine[], frame: FrameSize): { at: Vector3; missDegrees: number } {
  if (lines.length < 2) throw new Error(`camera match: ${group} lines need two or more, not ${lines.length}`);
  const centred = ({ x, y }: Point) => new Vector3((x - frame.width / 2) / frame.height, (y - frame.height / 2) / frame.height, 1);
  const homogeneous = lines.map(([a, b]) => {
    const line = centred(a).cross(centred(b));
    return line.divideScalar(Math.hypot(line.x, line.y));
  });
  const at = smallestEigenvector(homogeneous);
  const missDegrees = Math.max(...lines.map(([a, b]) => {
    const mid = centred({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const toward = Math.abs(at.z) < 1e-12 ? { x: at.x, y: at.y } : { x: at.x / at.z - mid.x, y: at.y / at.z - mid.y };
    const along = { x: b.x - a.x, y: b.y - a.y };
    const angle = Math.abs(Math.atan2(along.x * toward.y - along.y * toward.x, along.x * toward.x + along.y * toward.y));
    return deg(Math.min(angle, Math.PI - angle));
  }));
  if (![at.x, at.y, at.z].every(Number.isFinite)) throw new Error(`camera match: the ${group} lines meet nowhere; mark lines of some length`);
  return { at, missDegrees };
}

/** The unit vector v minimising Σ (row · v)²: the smallest eigenvector of Σ row rowᵀ, by Jacobi rotations. */
function smallestEigenvector(rows: readonly Vector3[]): Vector3 {
  const m = [0, 1, 2].map((i) => [0, 1, 2].map((j) => rows.reduce((sum, r) => sum + r.getComponent(i) * r.getComponent(j), 0)));
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      off += m[p][q] ** 2;
      if (m[p][q] === 0) continue;
      const theta = (m[q][q] - m[p][p]) / (2 * m[p][q]);
      const t = (theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (const k of [0, 1, 2]) [m[k][p], m[k][q]] = [c * m[k][p] - s * m[k][q], s * m[k][p] + c * m[k][q]];
      for (const k of [0, 1, 2]) [m[p][k], m[q][k]] = [c * m[p][k] - s * m[q][k], s * m[p][k] + c * m[q][k]];
      for (const k of [0, 1, 2]) [v[k][p], v[k][q]] = [c * v[k][p] - s * v[k][q], s * v[k][p] + c * v[k][q]];
    }
    if (off < 1e-30) break;
  }
  const i = [0, 1, 2].reduce((best, j) => (m[j][j] < m[best][best] ? j : best), 0);
  return new Vector3(v[0][i], v[1][i], v[2][i]);
}
