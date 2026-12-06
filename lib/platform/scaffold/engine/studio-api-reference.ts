// studio-api-reference.ts: what a project imports, read from the code by the TypeScript compiler, so the reference
// can't drift from it: #studio (lib/api.ts) for scenes, and the models modules storyboard.ts and a piece's tracks import,
// which stay off #studio so they load in plain Node. `studio api` prints it.
//
// Signatures are the declarations' own source text (with their inline property comments) where there is one, and
// the checker's type where a const is an expression.
import { globSync } from 'node:fs';
import { relative } from 'node:path';
import type { Node } from 'typescript/unstable/ast';
import { isArrowFunction, isFunctionDeclaration, isFunctionExpression, isInterfaceDeclaration, isTypeAliasDeclaration, isTypeReferenceNode, isVariableDeclaration } from 'typescript/unstable/ast/is';
import { API, SymbolFlags, type Checker, type Symbol as TsSymbol } from 'typescript/unstable/sync';
import { STUDIO_ROOT } from '#lib/platform/project/engine/studio-project.ts';

/** Each module the reference reads, by its path and by the specifier a project imports it with. */
const STUDIO_API_MODULES = [
  { path: 'lib/api.ts', importFrom: '#studio' },
  ...['lib/timing/storyboard/models/storyboard.ts', 'lib/timing/timeline/models/timeline.ts', 'lib/timing/timeline/models/bind-timeline.ts', 'lib/picture/measurement/models/piece-tracks.ts']
    .map((path) => ({ path, importFrom: `#${path}` })),
] as const;
const INDEX_WIDTH = 118;

export type StudioApiExport = {
  name: string;
  /** The specifier a project imports it by. */
  importFrom: string;
  /** Relative to the studio root. */
  file: string;
  kind: 'function' | 'const' | 'type' | 'class';
  /** One per declaration: overloads, or a type and a value that share the name. */
  signatures: string[];
  doc: string;
  tags: { name: string; text?: string }[];
};

/** The project index in file order. Named lookups also search reel models by their feature import. */
export function readStudioApiExports(scope: 'index' | 'lookup' = 'index'): StudioApiExport[] {
  const api = new API({ cwd: STUDIO_ROOT });
  try {
    const project = api.updateSnapshot({ openProjects: [`${STUDIO_ROOT}/tsconfig.json`] }).getProjects()[0];
    const modules = [...STUDIO_API_MODULES];
    if (scope === 'lookup') {
      const models = globSync('lib/picture/reel/models/*.ts', { cwd: STUDIO_ROOT, exclude: ['**/*.test.ts'] }).toSorted();
      modules.push(...models.map(path => ({ path, importFrom: `#${path}` })));
    }
    return modules.flatMap(({ path, importFrom }) => readStudioApiModule(project, path, importFrom));
  } finally {
    api.close();
  }
}

type StudioApiProject = ReturnType<ReturnType<API['updateSnapshot']>['getProjects']>[number];

function readStudioApiModule(project: StudioApiProject, path: string, importFrom: string): StudioApiExport[] {
  const { checker, program } = project;
  const sourceFile = program.getSourceFile(`${STUDIO_ROOT}/${path}`);
  if (!sourceFile) throw new Error(`${path} isn't in tsconfig.json's program`);
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
  if (!moduleSymbol) throw new Error(`${path} isn't a module`);

  const found = checker.getExportsOfModule(moduleSymbol).map((exported) => {
    const symbol = exported.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    const declarations = symbol.declarations.map((handle) => handle.resolve(project)).filter((node): node is Node => node !== undefined);
    const file = declarations[0]?.getSourceFile();
    return {
      position: [file?.fileName ?? '', declarations[0]?.getStart() ?? 0] as const,
      entry: {
        name: exported.name,
        importFrom,
        file: file ? relative(STUDIO_ROOT, file.fileName) : '?',
        kind: exportKind(symbol, declarations),
        signatures: declarations.flatMap((node) => [signatureText(node, symbol, checker)].concat(optionsTypeText(node, project))),
        doc: checker.getDocumentationCommentOfSymbol(symbol),
        tags: checker.getJsDocTagsOfSymbol(symbol).map(({ name, text }) => ({ name, text })),
      } satisfies StudioApiExport,
    };
  });
  found.sort((a, b) => a.position[0].localeCompare(b.position[0]) || a.position[1] - b.position[1]);
  return found.map((f) => f.entry);
}

/**
 * The declaration of the named type a function's first parameter takes, as written with its property comments: a
 * component's props or a function's options, which the signature only names. Empty when it takes none.
 */
function optionsTypeText(node: Node, project: StudioApiProject): string[] {
  const typed = isFunctionDeclaration(node) ? node.parameters[0]?.type : undefined;
  if (!typed || !isTypeReferenceNode(typed)) return [];
  const symbol = project.checker.getSymbolAtLocation(typed.typeName);
  const declaration = symbol?.declarations.map((handle) => handle.resolve(project)).find((d) => d && (isTypeAliasDeclaration(d) || isInterfaceDeclaration(d)));
  if (!declaration) return [];
  return [declaration.getSourceFile().text.slice(declaration.getStart(declaration.getSourceFile()), declaration.end).trim().replace(/^export\s+/, '')];
}

function exportKind(symbol: TsSymbol, declarations: readonly Node[]): StudioApiExport['kind'] {
  if (symbol.flags & SymbolFlags.Class) return 'class';
  if (symbol.flags & SymbolFlags.Function) return 'function';
  if (symbol.flags & SymbolFlags.Variable) {
    const init = declarations.find(isVariableDeclaration)?.initializer;
    return init && (isArrowFunction(init) || isFunctionExpression(init)) ? 'function' : 'const';
  }
  return 'type';
}

function signatureText(node: Node, symbol: TsSymbol, checker: Checker): string {
  const source = node.getSourceFile();
  const text = (from: number, to: number) => source.text.slice(from, to).trim().replace(/^export\s+(declare\s+)?/, '');
  if (isFunctionDeclaration(node)) return text(node.getStart(source), node.body ? node.body.pos : node.end);
  if (isVariableDeclaration(node)) {
    const keyword = source.text.slice(node.parent.getStart(source)).match(/^(const|let|var)\b/)?.[1] ?? 'const';
    if (node.type) return `${keyword} ${text(node.getStart(source), node.type.end)}`;
    const init = node.initializer;
    if (init && (isArrowFunction(init) || isFunctionExpression(init))) {
      return `${keyword} ${text(node.getStart(source), node.name.end)} = ${text(init.getStart(source), init.body.pos).replace(/\s*=>$/, '')} => …`;
    }
    const type = checker.getTypeOfSymbol(symbol);
    return `${keyword} ${text(node.getStart(source), node.name.end)}: ${type ? checker.typeToString(type) : '?'}`;
  }
  return text(node.getStart(source), node.end);
}

/** The first sentence of a doc comment, on one line. */
const summaryOf = (doc: string) => {
  const flat = doc.replace(/\s+/g, ' ').trim();
  return flat.match(/^.*?(?<!\be\.g|\bi\.e)[.:;](?=\s|$)/)?.[0] ?? flat;
};

/** Every export, one line each under what it's imported from and its file, with its doc comment's first sentence. */
export function formatStudioApiIndex(exports: readonly StudioApiExport[]): string {
  const byFile = new Map<string, StudioApiExport[]>();
  for (const e of exports) {
    const heading = e.importFrom === `#${e.file}` ? e.importFrom : `${e.importFrom}  ${e.file}`;
    byFile.set(heading, [...(byFile.get(heading) ?? []), e]);
  }
  const width = Math.max(...exports.map((e) => e.name.length + (e.kind === 'type' ? 5 : 0)));
  const out = [`${exports.length} exports a project imports, under the specifier it imports them by; \`studio api <name>\` for one's signature and doc.`];
  for (const [heading, entries] of byFile) {
    out.push('', heading);
    for (const e of entries) {
      const label = (e.kind === 'type' ? `type ${e.name}` : e.name).padEnd(width);
      const line = `  ${label}  ${summaryOf(e.doc)}`.trimEnd();
      out.push(line.length > INDEX_WIDTH ? `${line.slice(0, INDEX_WIDTH - 1)}…` : line);
    }
  }
  return out.join('\n');
}

/** One export's signatures, doc and tags. */
export function formatStudioApiExport(entry: StudioApiExport): string {
  const tags = entry.tags.map((t) => `@${t.name}${t.text ? ` ${t.text}` : ''}`);
  const from = `import ${entry.kind === 'type' ? 'type ' : ''}{ ${entry.name} } from '${entry.importFrom}';`;
  return [entry.importFrom === `#${entry.file}` ? from : `${from}  // ${entry.file}`, '', ...entry.signatures.flatMap((s) => [s, '']), entry.doc, ...(tags.length ? ['', ...tags] : [])].join('\n').trimEnd();
}

/** The export called `name`; failing that, a message naming the closest ones. */
export function findStudioApiExport(exports: readonly StudioApiExport[], name: string): StudioApiExport {
  const exact = exports.find((e) => e.name === name) ?? exports.filter((e) => e.name.toLowerCase() === name.toLowerCase()).at(0);
  if (exact) return exact;
  const near = exports.filter((e) => e.name.toLowerCase().includes(name.toLowerCase())).map((e) => e.name);
  throw new Error(`no module \`studio api\` reads exports ${name}${near.length ? `; did you mean ${near.join(', ')}?` : '; `studio api` lists the project index'}`);
}
