import { describe, expect, it } from 'vitest';
import {
  analyzeMasses,
  applyGraph,
  canConnect,
  defaultSettings,
  evaluateGraph,
  graphParams,
  isUnplugged,
  massLayouts,
  placeCoresInBar,
  plugCriterion,
  resolveGenerator,
  resolveGeneratorSteps,
  ringCentroid,
  setToggle,
  toggleOn,
  unplugCriterion,
  BUILTIN_NODES,
  type GeneratorGraph,
  type GraphHost,
  type Mass,
  type Settings,
} from '../src/index.js';
import { mass } from './helpers.js';

const base = (): Settings => JSON.parse(JSON.stringify(defaultSettings('FR'))) as Settings;

// Soheyl 02.12.2026: the generator as a diagram that acts on the settings
describe('generator diagram', () => {
  it('a number wired through a calculation sets a parameter, clamped to its range', () => {
    const s = base();
    const g: GeneratorGraph = {
      nodes: [
        { id: 'n1', kind: 'number', value: 2 },
        { id: 'm1', kind: 'mul', value: 1.5 },
      ],
      wires: [
        { id: 'w1', from: 'n1', to: 'm1:a' },
        { id: 'w2', from: 'm1', to: 'param:generator.deadArea' },
        { id: 'w3', from: 'm1', to: 'param:generator.coreInnerCorner' },
        { id: 'w4', from: 'param:generator.deadArea', to: 'param:generator.accessCourtyard' },
      ],
    };
    const e = evaluateGraph(g, s);
    expect(e.nodes.get('m1')).toBe(3);
    expect(e.params.get('generator.deadArea')).toBe(3);
    expect(e.params.get('generator.accessCourtyard')).toBe(3);
    applyGraph(s, g);
    expect(resolveGenerator(s).deadArea).toBe(3);
    expect(resolveGenerator(s).coreInnerCorner).toBe(3);
    // the hall depth range is 0.9–3 m
    applyGraph(s, {
      nodes: [{ id: 'n', kind: 'number', value: 10 }],
      wires: [{ id: 'w', from: 'n', to: 'param:generator.hallDepth' }],
    });
    expect(resolveGenerator(s).hallDepth).toBe(3);
  });

  it('a parameter of the unit mix is wired in % (0..1) and by type', () => {
    const s = base();
    const t3 = s.unitMix.find((t) => t.id === 't3')!;
    applyGraph(s, {
      nodes: [{ id: 'n', kind: 'slider', value: 0.5 }],
      wires: [{ id: 'w', from: 'n', to: 'param:mix.t3.share' }],
    });
    expect(s.unitMix.find((t) => t.id === 't3')!.share).toBe(0.5);
    expect(t3.share).not.toBe(0.5);
    expect(graphParams(s).some((p) => p.key === 'mix.t5.areaMax')).toBe(true);
  });

  it('refuses loops and a second wire into one input', () => {
    const g: GeneratorGraph = {
      nodes: [
        { id: 'a', kind: 'add' },
        { id: 'b', kind: 'add' },
      ],
      wires: [{ id: 'w', from: 'a', to: 'b:a' }],
    };
    expect(canConnect(g, 'b', 'a:a')).toBe(false);
    expect(canConnect(g, 'a', 'b:a')).toBe(false);
    expect(canConnect(g, 'a', 'b:b')).toBe(true);
    expect(canConnect(g, 'a', 'a:a')).toBe(false);
  });

  it('an unplugged criterion counts 0 and gets its weight back when plugged in', () => {
    const p: GraphHost = { settings: base() };
    p.settings.generator = { deadArea: 4 };
    unplugCriterion(p, 'deadArea');
    expect(isUnplugged(p.generatorGraph, 'deadArea')).toBe(true);
    expect(resolveGenerator(p.settings).deadArea).toBe(0);
    p.settings.generator = { deadArea: 2 };
    applyGraph(p.settings, p.generatorGraph);
    expect(resolveGenerator(p.settings).deadArea).toBe(0);
    plugCriterion(p, 'deadArea');
    expect(resolveGenerator(p.settings).deadArea).toBe(4);
  });

  it('steps can be bypassed', () => {
    const s = base();
    const split = BUILTIN_NODES.find((n) => n.id === 'split')!.toggle!;
    expect(toggleOn(split, s)).toBe(true);
    setToggle(split, s, false);
    expect(resolveGeneratorSteps(s).splitForMix).toBe(false);
    const lib = BUILTIN_NODES.find((n) => n.id === 'library')!.toggle!;
    setToggle(lib, s, false);
    expect(toggleOn(lib, s)).toBe(false);
  });

  it('every criterion has a node and a consumer', () => {
    const ids = new Set(BUILTIN_NODES.map((n) => n.id));
    for (const n of BUILTIN_NODES) {
      for (const i of n.inputs) expect(ids.has(i)).toBe(true);
      if (n.consumer) expect(ids.has(n.consumer)).toBe(true);
    }
    for (const p of graphParams(base())) expect(ids.has(p.node)).toBe(true);
  });
});

describe('core placement as a weighted optimisation', () => {
  it('evenly spaced without the inner-corner weight', () => {
    expect(placeCoresInBar(40, 2, 5.5, [true, false], 1, 0)).toEqual([10, 30]);
  });

  it('pulled to a junction end, keeping room for dwellings between the cores', () => {
    const c = placeCoresInBar(40, 2, 5.5, [true, false], 1, 3);
    expect(c[0]).toBeLessThan(5);
    expect(c[1]! - c[0]!).toBeGreaterThanOrEqual(12.5 - 1e-9);
    const both = placeCoresInBar(40, 2, 5.5, [true, true], 1, 3);
    expect(both[0]).toBeLessThan(5);
    expect(both[1]).toBeGreaterThan(35);
  });

  // Soheyl 02.12.2026: in a 16 m U the cores belong in the inner corners, on the courtyard side
  const u: Mass = mass(
    {
      kind: 'freeLine',
      points: [
        [0, 40],
        [0, 0],
        [55, 0],
        [55, 40],
      ],
      closed: false,
      depth: 16,
      alignment: 'center',
    },
    {
      storeys: {
        ...mass({ kind: 'solitaer', length: 1, depth: 1 }).storeys,
        upper: { count: 1, height: 3 },
      },
    },
  );
  const coresOf = (s: Settings) =>
    massLayouts(analyzeMasses([u], s), s)[0]!.storeys[1]!.cores.map((c) =>
      ringCentroid(c.polygon.outer),
    );

  it('U with inner corner and courtyard weights: a core at each inner corner, courtyard side', () => {
    const s = { ...base(), generator: { coreInnerCorner: 3, accessCourtyard: 3 } };
    const cores = coresOf(s);
    // inner corners of the centred 16 m wings at (8, 8) and (47, 8)
    const near = (p: [number, number]) =>
      cores.some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 7);
    expect(near([8, 8])).toBe(true);
    expect(near([47, 8])).toBe(true);
    const l = massLayouts(analyzeMasses([u], s), s)[0]!;
    const before = massLayouts(analyzeMasses([u], base()), base())[0]!;
    // less dead area than the cores spaced by length only
    expect(l.storeys[1]!.summary.openArea).toBeLessThan(before.storeys[1]!.summary.openArea);
  });
});
