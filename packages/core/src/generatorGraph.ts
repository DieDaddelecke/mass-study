/**
 * Generator diagram (Soheyl 02.12.2026): the floor-plan generator as nodes and wires that act
 * on the project settings. Three kinds of things are live:
 * - parameters on the built-in nodes (the real settings: unit mix, façade rules, core sizes,
 *   generator weights),
 * - criteria (one weight each) plugged into the step they weigh in (cost of a plan, core
 *   placement, access side); an unplugged criterion counts 0 and keeps its weight for later,
 * - steps that can be bypassed (`Settings.generatorSteps`, plan library, flexible dwellings per
 *   core).
 * User nodes (numbers, sliders, calculations) can drive any parameter by a wire; a parameter can
 * also feed a calculation. The order of the steps themselves stays code: their wires are drawn
 * but cannot be rewired.
 * Pure data and functions; the web app writes the result into the project with one undoable
 * change and the layout (plan, 3D) follows from the settings.
 */
import { DEFAULT_GENERATOR_WEIGHTS, resolveGeneratorSteps } from './generatorWeights.js';
import { unitAreaTolerance } from './programme.js';
import { resolveUnitRules } from './unitRules.js';
import type {
  GeneratorGraph,
  GeneratorSteps,
  GeneratorWeights,
  GraphNode,
  GraphNodeKind,
  Settings,
  UnitRules,
} from './types.js';

export type GraphNodeRole = 'input' | 'step' | 'criterion' | 'output';

/** A built-in node of the diagram (labels come from the app's translations, by id). */
export interface BuiltinNode {
  id: string;
  role: GraphNodeRole;
  /** Default position on the canvas, px. */
  at: [number, number];
  /** Nodes feeding this one (the generator's order of steps: drawn, not rewirable). */
  inputs: string[];
  /** Criteria: the step they weigh in (pluggable wire). */
  consumer?: string;
  /** A step that can be bypassed. */
  toggle?: GraphToggle;
  /** Code reference shown in the node's details. */
  code: string;
}

export type GraphToggle =
  | { kind: 'step'; key: keyof GeneratorSteps }
  | { kind: 'rule'; key: 'planLibrary' | 'unitsPerCoreFlex' };

/** A number of the settings shown on a node; wires may set it or read it. */
export interface GraphParam {
  key: string;
  node: string;
  min: number;
  max: number;
  step: number;
  /** Unit shown after the value ('%' values are shown ×100 when `percent`). */
  unit?: string;
  /** Stored as 0..1, shown in %. */
  percent?: boolean;
  /** Label suffix (type label of the unit mix). */
  suffix?: string;
  get: (s: Settings) => number;
  set: (s: Settings, v: number) => void;
}

const COL = 236;
const x = (c: number) => 24 + c * COL;

const COST_CRITERIA: (keyof GeneratorWeights)[] = [
  'deadArea',
  'facadeFail',
  'orientationFail',
  'accessFail',
  'facadeRatioFail',
  'inMargin',
  'overLimit',
  'mixDeviation',
];
const PLACE_CRITERIA: (keyof GeneratorWeights)[] = ['coreEven', 'coreInnerCorner'];
const SIDE_CRITERIA: (keyof GeneratorWeights)[] = [
  'accessNorth',
  'accessCourtyard',
  'accessStreet',
  'accessBlind',
];

/** Id of the criterion node of a generator weight. */
export const criterionId = (k: keyof GeneratorWeights): string => `c_${k}`;

const crit = (k: keyof GeneratorWeights, consumer: string, at: [number, number]): BuiltinNode => ({
  id: criterionId(k),
  role: 'criterion',
  at,
  inputs: [],
  consumer,
  code: `Settings.generator.${k}`,
});

/** The built-in nodes: inputs, the generator's steps in their order, criteria, the result. */
export const BUILTIN_NODES: readonly BuiltinNode[] = [
  // inputs
  { id: 'mix', role: 'input', at: [x(0), 20], inputs: [], code: 'Settings.unitMix' },
  { id: 'facade', role: 'input', at: [x(1), 20], inputs: [], code: 'Settings.unitRules' },
  {
    id: 'library',
    role: 'input',
    at: [x(0), 500],
    inputs: [],
    toggle: { kind: 'rule', key: 'planLibrary' },
    code: 'planLibrary.ts, unitRules.planLibrary',
  },
  { id: 'coresDim', role: 'input', at: [x(1), 270], inputs: [], code: 'Settings.cores' },
  {
    id: 'upc',
    role: 'input',
    at: [x(1), 520],
    inputs: [],
    toggle: { kind: 'rule', key: 'unitsPerCoreFlex' },
    code: 'unitRules.unitsPerCoreMin/Max/Flex',
  },
  { id: 'site', role: 'input', at: [x(2), 20], inputs: [], code: 'siteEdges, boundaryRules' },
  // geometry and cores
  { id: 'bars', role: 'step', at: [x(2), 110], inputs: [], code: 'solidBars' },
  crit('accessNorth', 'side', [x(2), 220]),
  crit('accessCourtyard', 'side', [x(2), 300]),
  crit('accessStreet', 'side', [x(2), 380]),
  crit('accessBlind', 'side', [x(2), 460]),
  { id: 'side', role: 'step', at: [x(3), 110], inputs: ['bars', 'site'], code: 'orientBars' },
  {
    id: 'ncores',
    role: 'step',
    at: [x(3), 480],
    inputs: ['mix', 'upc', 'coresDim'],
    code: 'distributeCores, requiredCores, mixCores',
  },
  crit('coreEven', 'place', [x(3), 300]),
  crit('coreInnerCorner', 'place', [x(3), 380]),
  {
    id: 'place',
    role: 'step',
    at: [x(4), 110],
    inputs: ['side', 'ncores'],
    code: 'placeCoresInBar, barJunctions',
  },
  // plan of the bars and the dwellings
  {
    id: 'plan',
    role: 'step',
    at: [x(4), 260],
    inputs: ['place', 'library', 'coresDim'],
    code: 'planBar, planSpaenner',
  },
  {
    id: 'rows',
    role: 'step',
    at: [x(4), 370],
    inputs: ['plan', 'mix', 'facade'],
    code: 'rowTypes, oneSided',
  },
  {
    id: 'fix',
    role: 'step',
    at: [x(4), 480],
    inputs: ['rows', 'facade'],
    code: 'layoutStorey 1–2',
  },
  {
    id: 'move',
    role: 'step',
    at: [x(5), 20],
    inputs: ['fix'],
    toggle: { kind: 'step', key: 'darkCornerCore' },
    code: 'layoutStorey 3',
  },
  {
    id: 'split',
    role: 'step',
    at: [x(5), 100],
    inputs: ['move', 'mix'],
    toggle: { kind: 'step', key: 'splitForMix' },
    code: 'layoutStorey 4, splitForMix',
  },
  {
    id: 'type',
    role: 'step',
    at: [x(5), 260],
    inputs: ['split', 'mix', 'facade'],
    code: 'typeByArea',
  },
  // building
  {
    id: 'ref',
    role: 'step',
    at: [x(6), 20],
    inputs: ['type'],
    code: 'massLayoutWith, StoreyFrame',
  },
  {
    id: 'bal',
    role: 'step',
    at: [x(6), 90],
    inputs: ['ref'],
    toggle: { kind: 'step', key: 'balanceProgramme' },
    code: 'balanceProgramme',
  },
  {
    id: 'stack',
    role: 'step',
    at: [x(6), 170],
    inputs: ['bal'],
    toggle: { kind: 'step', key: 'stackOutdoors' },
    code: 'stackOutdoors',
  },
  {
    id: 'var',
    role: 'step',
    at: [x(6), 250],
    inputs: ['stack', 'upc'],
    toggle: { kind: 'step', key: 'extraCores' },
    code: 'massLayout',
  },
  crit('deadArea', 'cost', [x(7), 20]),
  crit('facadeFail', 'cost', [x(7), 100]),
  crit('orientationFail', 'cost', [x(7), 180]),
  crit('accessFail', 'cost', [x(7), 260]),
  crit('facadeRatioFail', 'cost', [x(7), 340]),
  crit('inMargin', 'cost', [x(7), 420]),
  crit('overLimit', 'cost', [x(7), 500]),
  crit('mixDeviation', 'cost', [x(7), 580]),
  { id: 'cost', role: 'step', at: [x(8), 200], inputs: ['var'], code: 'massLayoutCost' },
  { id: 'out', role: 'output', at: [x(8), 330], inputs: ['cost'], code: 'MassLayout → plan, 3D' },
];

const NODE_BY_ID = new Map(BUILTIN_NODES.map((n) => [n.id, n]));
export const builtinNode = (id: string): BuiltinNode | undefined => NODE_BY_ID.get(id);

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

const WEIGHT_RANGES: Record<keyof GeneratorWeights, [number, number, number, string?]> = {
  deadArea: [0, 6, 0.1],
  facadeFail: [0, 5, 0.1],
  orientationFail: [0, 5, 0.1],
  accessFail: [0, 5, 0.1],
  facadeRatioFail: [0, 5, 0.1],
  inMargin: [0, 3, 0.1],
  overLimit: [0, 10, 0.5],
  coreStep: [0, 3, 0.1],
  extraCoresAbove: [1, 1.6, 0.01],
  splitGain: [0, 0.2, 0.01],
  hallDepth: [0.9, 3, 0.1, 'm'],
  mixDeviation: [0, 5, 0.1],
  coreEven: [0, 5, 0.1],
  coreInnerCorner: [0, 5, 0.1],
  accessNorth: [0, 5, 0.1],
  accessCourtyard: [0, 5, 0.1],
  accessStreet: [0, 5, 0.1],
  accessBlind: [0, 5, 0.1],
};

const WEIGHT_NODE: Partial<Record<keyof GeneratorWeights, string>> = {
  coreStep: 'var',
  extraCoresAbove: 'var',
  splitGain: 'split',
  hallDepth: 'split',
};

function weightParam(k: keyof GeneratorWeights): GraphParam {
  const [min, max, step, unit] = WEIGHT_RANGES[k];
  return {
    key: `generator.${k}`,
    node: WEIGHT_NODE[k] ?? criterionId(k),
    min,
    max,
    step,
    ...(unit ? { unit } : {}),
    get: (s) => s.generator?.[k] ?? DEFAULT_GENERATOR_WEIGHTS[k],
    set: (s, v) => {
      s.generator = { ...(s.generator ?? {}), [k]: v };
    },
  };
}

type RuleKey =
  | 'livingMinFacade'
  | 'pmrBedroomMinFacade'
  | 'bedroomMinFacade'
  | 'facadeAreaRatio'
  | 'facadeGrid'
  | 'libraryStretch'
  | 'libraryDepthTolerance'
  | 'unitsPerCoreMin'
  | 'unitsPerCoreMax';

function ruleParam(
  k: RuleKey,
  node: string,
  min: number,
  max: number,
  step: number,
  unit?: string,
  percent = false,
): GraphParam {
  return {
    key: `rules.${k}`,
    node,
    min,
    max,
    step,
    ...(unit ? { unit } : {}),
    ...(percent ? { percent } : {}),
    get: (s) => Number(resolveUnitRules(s)[k] ?? 0),
    set: (s, v) => {
      s.unitRules = { ...resolveUnitRules(s), [k]: v } as UnitRules;
    },
  };
}

type CoreKey = 'coreWidth' | 'coreDepth' | 'corridorWidth' | 'galleryWidth' | 'landingDepth';
const CORE_DEFAULTS: Record<CoreKey, number> = {
  coreWidth: 5.5,
  coreDepth: 6,
  corridorWidth: 1.8,
  galleryWidth: 1.6,
  landingDepth: 1.5,
};
function coreParam(k: CoreKey, min: number, max: number): GraphParam {
  return {
    key: `cores.${k}`,
    node: 'coresDim',
    min,
    max,
    step: 0.05,
    unit: 'm',
    get: (s) => s.cores[k] ?? CORE_DEFAULTS[k],
    set: (s, v) => {
      s.cores = { ...s.cores, [k]: v };
    },
  };
}

type MixKey = 'share' | 'areaMin' | 'areaTarget' | 'areaMax' | 'areaTolerance';
function mixParam(id: string, label: string, k: MixKey): GraphParam {
  const pct = k === 'share' || k === 'areaTolerance';
  return {
    key: `mix.${id}.${k}`,
    node: 'mix',
    min: 0,
    max: k === 'share' ? 1 : k === 'areaTolerance' ? 0.5 : 200,
    step: pct ? 0.01 : 1,
    unit: pct ? '%' : 'm²',
    ...(pct ? { percent: true } : {}),
    suffix: label,
    get: (s) => {
      const t = s.unitMix.find((u) => u.id === id);
      if (!t) return 0;
      return k === 'areaTolerance' ? unitAreaTolerance(t) : t[k];
    },
    set: (s, v) => {
      s.unitMix = s.unitMix.map((t) => (t.id === id ? { ...t, [k]: v } : t));
    },
  };
}

/** The parameters of the diagram for these settings (the unit mix's types vary). */
export function graphParams(settings: Pick<Settings, 'unitMix'>): GraphParam[] {
  return [
    ...settings.unitMix
      .filter((t) => !t.duplex)
      .flatMap((t) =>
        (['share', 'areaMin', 'areaTarget', 'areaMax', 'areaTolerance'] as const).map((k) =>
          mixParam(t.id, t.label, k),
        ),
      ),
    ruleParam('livingMinFacade', 'facade', 2.5, 6, 0.05, 'm'),
    ruleParam('pmrBedroomMinFacade', 'facade', 2.2, 4, 0.05, 'm'),
    ruleParam('bedroomMinFacade', 'facade', 2.2, 4, 0.05, 'm'),
    ruleParam('facadeAreaRatio', 'facade', 0, 0.25, 0.005, 'm/m²'),
    ruleParam('facadeGrid', 'facade', 0, 2.5, 0.05, 'm'),
    ruleParam('libraryStretch', 'library', 0, 0.3, 0.01, '%', true),
    ruleParam('libraryDepthTolerance', 'library', 0, 2, 0.05, 'm'),
    coreParam('coreWidth', 3, 9),
    coreParam('coreDepth', 3, 9),
    coreParam('corridorWidth', 1.2, 3),
    coreParam('galleryWidth', 1.2, 3),
    coreParam('landingDepth', 1.2, 3),
    ruleParam('unitsPerCoreMin', 'upc', 1, 10, 1),
    ruleParam('unitsPerCoreMax', 'upc', 1, 12, 1),
    ...(Object.keys(WEIGHT_RANGES) as (keyof GeneratorWeights)[]).map(weightParam),
  ];
}

/** Whether a parameter is a criterion (a weight plugged into a step). */
export function criterionOf(param: GraphParam): keyof GeneratorWeights | undefined {
  const k = param.key.startsWith('generator.')
    ? (param.key.slice(10) as keyof GeneratorWeights)
    : undefined;
  return k && [...COST_CRITERIA, ...PLACE_CRITERIA, ...SIDE_CRITERIA].includes(k) ? k : undefined;
}

/** Whether a toggle is on in these settings. */
export function toggleOn(t: GraphToggle, s: Settings): boolean {
  if (t.kind === 'step') return resolveGeneratorSteps(s)[t.key];
  return resolveUnitRules(s)[t.key] !== false;
}

/** Switches a toggle (mutates `s`, e.g. an immer draft). */
export function setToggle(t: GraphToggle, s: Settings, on: boolean): void {
  if (t.kind === 'step') s.generatorSteps = { ...(s.generatorSteps ?? {}), [t.key]: on };
  else s.unitRules = { ...resolveUnitRules(s), [t.key]: on } as UnitRules;
}

// ---------------------------------------------------------------------------
// Wires and evaluation
// ---------------------------------------------------------------------------

export const EMPTY_GRAPH: GeneratorGraph = { nodes: [], wires: [] };

/** Inputs of a user node kind. */
export const nodeInputs = (kind: GraphNodeKind): ('a' | 'b')[] =>
  kind === 'number' || kind === 'slider' || kind === 'note' ? [] : ['a', 'b'];
/** Whether a user node kind has an output. */
export const nodeHasOutput = (kind: GraphNodeKind): boolean => kind !== 'note';

/** Node of a wire end (`param:<key>` → the parameter's key, `<id>:a` → id). */
const endNode = (end: string): string =>
  end.startsWith('param:') ? end : end.replace(/:(a|b)$/, '');

/** Whether a wire from `from` to `to` would close a loop. */
export function wouldCycle(graph: GeneratorGraph, from: string, to: string): boolean {
  const target = endNode(to);
  const source = endNode(from);
  if (target === source) return true;
  const next = new Map<string, string[]>();
  for (const w of graph.wires) {
    const a = endNode(w.from);
    next.set(a, [...(next.get(a) ?? []), endNode(w.to)]);
  }
  // a loop when the source is reachable from the target
  const seen = new Set<string>();
  const stack = [target];
  while (stack.length) {
    const n = stack.pop()!;
    if (n === source) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...(next.get(n) ?? []));
  }
  return false;
}

/** Whether a wire may go to `to`: one wire per input, no loops. */
export function canConnect(graph: GeneratorGraph, from: string, to: string): boolean {
  if (graph.wires.some((w) => w.to === to)) return false;
  return !wouldCycle(graph, from, to);
}

const OPS: Record<string, (a: number, b: number) => number> = {
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => (Math.abs(b) < 1e-12 ? NaN : a / b),
  min: Math.min,
  max: Math.max,
};

export interface GraphEvaluation {
  /** Value of every user node output (NaN when an input is missing). */
  nodes: Map<string, number>;
  /** Parameters set by a wire, clamped to their range. */
  params: Map<string, number>;
}

/**
 * Values of the user nodes and of the wired parameters. A parameter read by a wire gives its
 * value in the settings (or the wired one when it is itself wired, in the order of the wires).
 */
export function evaluateGraph(graph: GeneratorGraph, settings: Settings): GraphEvaluation {
  const params = new Map(graphParams(settings).map((p) => [p.key, p]));
  const into = new Map(graph.wires.map((w) => [w.to, w.from]));
  const nodes = new Map<string, number>();
  const paramOut = new Map<string, number>();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const visiting = new Set<string>();
  const valueOf = (end: string): number => {
    if (end.startsWith('param:')) {
      const key = end.slice(6);
      if (paramOut.has(key)) return paramOut.get(key)!;
      const p = params.get(key);
      if (!p) return NaN;
      const src = into.get(end);
      const v = src && !visiting.has(end) ? wired(end, src, p) : p.get(settings);
      return v;
    }
    const n = byId.get(end);
    if (!n) return NaN;
    if (nodes.has(n.id)) return nodes.get(n.id)!;
    if (visiting.has(n.id)) return NaN;
    visiting.add(n.id);
    const v = nodeValue(n);
    visiting.delete(n.id);
    nodes.set(n.id, v);
    return v;
  };
  const wired = (end: string, src: string, p: GraphParam): number => {
    visiting.add(end);
    const raw = valueOf(src);
    visiting.delete(end);
    const v = Number.isFinite(raw) ? Math.min(p.max, Math.max(p.min, raw)) : p.get(settings);
    paramOut.set(p.key, v);
    return v;
  };
  const input = (n: GraphNode, port: 'a' | 'b'): number => {
    const src = into.get(`${n.id}:${port}`);
    if (src) return valueOf(src);
    return port === 'b' ? (n.value ?? NaN) : NaN;
  };
  const nodeValue = (n: GraphNode): number => {
    if (n.kind === 'number' || n.kind === 'slider') return n.value ?? 0;
    const op = OPS[n.kind];
    if (!op) return NaN;
    const a = input(n, 'a');
    const b = input(n, 'b');
    return Number.isFinite(a) && Number.isFinite(b) ? op(a, b) : NaN;
  };
  for (const n of graph.nodes) valueOf(n.id);
  for (const w of graph.wires)
    if (w.to.startsWith('param:')) {
      const p = params.get(w.to.slice(6));
      if (p && !paramOut.has(p.key)) wired(w.to, w.from, p);
    }
  return { nodes, params: paramOut };
}

/**
 * Writes the diagram into the settings (mutates `s`, e.g. an immer draft): wired parameters
 * take their wire's value, unplugged criteria count 0.
 */
export function applyGraph(s: Settings, graph: GeneratorGraph | undefined): void {
  if (!graph) return;
  const { params } = evaluateGraph(graph, s);
  const byKey = new Map(graphParams(s).map((p) => [p.key, p]));
  for (const [k, v] of params) {
    const p = byKey.get(k);
    if (p && Math.abs(p.get(s) - v) > 1e-9) p.set(s, v);
  }
  for (const k of Object.keys(graph.unplugged ?? {}))
    if (k in DEFAULT_GENERATOR_WEIGHTS && (s.generator?.[k as keyof GeneratorWeights] ?? -1) !== 0)
      s.generator = { ...(s.generator ?? {}), [k]: 0 };
}

/** The part of a project the diagram acts on. */
export interface GraphHost {
  settings: Settings;
  generatorGraph?: GeneratorGraph;
}

/** Unplugs a criterion from its step: the weight is kept in the graph and counts 0. */
export function unplugCriterion(p: GraphHost, k: keyof GeneratorWeights): void {
  const g = p.generatorGraph ?? { nodes: [], wires: [] };
  const current = p.settings.generator?.[k] ?? DEFAULT_GENERATOR_WEIGHTS[k];
  p.generatorGraph = { ...g, unplugged: { ...(g.unplugged ?? {}), [k]: current } };
  p.settings.generator = { ...(p.settings.generator ?? {}), [k]: 0 };
}

/** Plugs a criterion back in with the weight it had. */
export function plugCriterion(p: GraphHost, k: keyof GeneratorWeights): void {
  const g = p.generatorGraph;
  const held = g?.unplugged?.[k];
  if (!g || held === undefined) return;
  const rest = { ...g.unplugged };
  delete rest[k];
  p.generatorGraph = { ...g, unplugged: rest };
  p.settings.generator = { ...(p.settings.generator ?? {}), [k]: held };
}

/** Whether a criterion is unplugged. */
export const isUnplugged = (g: GeneratorGraph | undefined, k: keyof GeneratorWeights): boolean =>
  g?.unplugged?.[k] !== undefined;

/** A new id for a user node or wire. */
export function graphId(graph: GeneratorGraph, prefix: string): string {
  const used = new Set([...graph.nodes.map((n) => n.id), ...graph.wires.map((w) => w.id)]);
  let i = 1;
  while (used.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}
