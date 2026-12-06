import { unwrapExpression } from '../project-declaration.ts';
import { childAt, childrenAt, isIdentifier, memberName, walkAst, type AstNode } from '../source-tree.ts';
import type { Finding, StructuralCheck } from '../check-context.ts';
import type { StudioPosition } from '../../policy/studio-tree.ts';

const ID = 'authored-motion';
const sceneRoles = new Set(['scene', 'scene-helper', 'model', 'shared', 'painting-source', 'video', 'stills', 'storyboard']);
const authoring = (p: StudioPosition) => p.kind === 'brand-kit' || p.kind === 'technique' ||
  (p.kind === 'project' && sceneRoles.has(p.role));
const interpolators = new Set(['interpolate', 'interpolateColors', 'spring', 'useSpring', 'useAnimate', 'useAnimation']);
const timeName = /^(?:t|f|at|frame|localFrame|liveFrame|seconds|elapsed|beat|time|sceneTime)$/;
function readsClock(node: AstNode) {
  let clock = false;
  walkAst(node, n => {
    if (isIdentifier(n) && timeName.test(n.name)) clock = true;
    if (n.type === 'MemberExpression' && memberName(n) === 't') clock = true;
  });
  return clock;
}

function timeFraction(node: AstNode | undefined) {
  const ratio = unwrapExpression(node);
  if (!ratio || ratio.type !== 'BinaryExpression' || ratio.operator !== '/') return false;
  const elapsed = unwrapExpression(childAt(ratio, 'left'));
  if (isIdentifier(elapsed) && timeName.test(elapsed.name)) {
    const duration = childAt(ratio, 'right');
    return /^(?:frame|localFrame|seconds|elapsed|time)$/.test(elapsed.name) ||
      (isIdentifier(duration) && /duration|seconds|frames|settled|fade|draw/i.test(duration.name));
  }
  if (!elapsed || elapsed.type !== 'BinaryExpression' || elapsed.operator !== '-') return false;
  const clock = unwrapExpression(childAt(elapsed, 'left'));
  return !!clock && (isIdentifier(clock) || clock.type === 'MemberExpression') && readsClock(clock);
}

function interpolatedClock(node: AstNode, fractions: ReadonlySet<string>) {
  if (node.type !== 'BinaryExpression' || node.operator !== '*') return false;
  const terms = [unwrapExpression(childAt(node, 'left')), unwrapExpression(childAt(node, 'right'))];
  const delta = terms.some(term => term?.type === 'BinaryExpression' && term.operator === '-');
  return delta && terms.some(term => timeFraction(term) || (isIdentifier(term) && fractions.has(term.name)));
}

export const authoredMotionCheck: StructuralCheck = {
  id: ID,
  run(context) {
    const findings: Finding[] = [];
    for (const file of context.tree.sources) {
      const position = context.positionOf(file.path);
      const project = authoring(position) || /^lib\/picture\/(?:kit|reel)\/studio\//.test(file.path);
      if (file.path.includes('.test.') || (!project && position.kind !== 'models' && position.kind !== 'studio')) continue;
      function report(name: string, at: number) {
        findings.push({check: ID, path: file.path, key: name, line: file.lineOf(at),
          message: name + ' authors a time curve. Put its goal, cue and duration in a move.'});
      }
      const namespaces = new Set<string>();
      for (const imp of file.imports) {
        if (imp.typeOnly || !['remotion', 'framer-motion', 'motion/react'].includes(imp.specifier)) continue;
        for (const {imported, local} of imp.bindings) {
          if (imported === '*') namespaces.add(local);
          if (interpolators.has(imported)) report(imported, imp.offset);
        }
      }
      walkAst(file.program, scope => {
        if (!project || !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(scope.type)) return;
        const fractions = new Set<string>();
        walkAst(scope, node => {
          if (node !== scope && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return false;
          const id = childAt(node, 'id');
          if (isIdentifier(id) && timeFraction(childAt(node, 'init'))) fractions.add(id.name);
          if (interpolatedClock(node, fractions)) report('Handwritten pose interpolation', node.start);
          return true;
        });
      });
      walkAst(file.program, node => {
        if (node.type !== 'CallExpression') return;
        const callee = childAt(node, 'callee');
        if (!callee) return;
        const name = isIdentifier(callee) ? callee.name : memberName(callee);
        const object = childAt(callee, 'object');
        if (name && interpolators.has(name) && isIdentifier(object) && namespaces.has(object.name)) report(name, node.start);
        if (!project) return;
        if (['find', 'findLast', 'findIndex', 'findLastIndex'].includes(name ?? '') && isIdentifier(object) &&
            /^(?:keys|keyframes|poses|waypoints)$/i.test(object.name) && readsClock(node)) report('Independent pose timeline', node.start);
        // Clamp is also used for colours, rig stops and geometry. Only a normalized stretch
        // of the scene clock is a separate interpolation mechanism.
        if (name === 'lerp' && timeFraction(childrenAt(node, 'arguments')[2])) report('Handwritten pose interpolation', node.start);
        if (!['clamp', 'clamp01', 'saturate', 'smoothstep', 'min', 'max'].includes(name ?? '')) return;
        const args = childrenAt(node, 'arguments');
        if ((name === 'min' || name === 'max') && !args.some(arg => arg.type === 'Literal' && (arg.value === 0 || arg.value === 1))) return;
        if (args.some(timeFraction)) report('Handwritten timing ramp', node.start);
      });
    }
    return findings;
  },
};
