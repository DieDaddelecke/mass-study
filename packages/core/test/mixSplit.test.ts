import { describe, expect, it } from 'vitest';
import {
  analyzeMasses,
  DEFAULT_GENERATOR_WEIGHTS,
  defaultSettings,
  massLayouts,
  resolveGenerator,
  type Mass,
} from '../src/index.js';
import { mass } from './helpers.js';

// Soheyl 02.12.2026: no T3 / T4 in a U of deep wings – the gables and corners became one T5 of
// 126 m² each, all other dwellings are mono-oriented (T1 / T2)
const settings = defaultSettings('FR');
const layoutOf = (m: Mass) => massLayouts(analyzeMasses([m], settings), settings)[0]!;
const u = (depth: number): Mass =>
  mass(
    {
      kind: 'freeLine',
      points: [
        [0, 40],
        [0, 0],
        [55, 0],
        [55, 40],
      ],
      closed: false,
      depth,
      alignment: 'center',
    },
    {
      storeys: {
        ...mass({ kind: 'solitaer', length: 1, depth: 1 }).storeys,
        upper: { count: 1, height: 3 },
      },
    },
  );

describe('large dwellings split for the unit mix', () => {
  it('U of 16 m deep wings (corridor): the gables take two T3 instead of one oversized T5', () => {
    const l = layoutOf(u(16));
    expect(l.access).toBe('mittelflur');
    const st = l.storeys[1]!;
    const t3 = st.units.filter((x) => x.typeId === 't3');
    expect(t3.length).toBeGreaterThanOrEqual(4);
    // with the orientations a T3 needs, and a door to the corridor
    for (const x of t3) {
      expect(x.orientationOk).not.toBe(false);
      expect(x.accessOk).not.toBe(false);
    }
    const t5 = st.units.filter((x) => x.typeId === 't5');
    expect(t5.length).toBeLessThan(8);
  });

  it('a Zeile of Dreispänner sections takes more stair cores than tronçons for its T3 / T4', () => {
    const m = mass(
      { kind: 'zeile', length: 60, depth: 13, sections: 2, sectionOffset: 0 },
      { access: 'dreispaenner' },
    );
    const l = layoutOf(m);
    expect(l.coresAdded?.given).toBe(2);
    const st = l.storeys[1]!;
    expect(st.cores.length).toBe(l.coresAdded!.chosen);
    expect(st.units.some((x) => x.typeId === 't3' || x.typeId === 't4')).toBe(true);
    expect(st.units.some((x) => x.typeId === 't5')).toBe(false);
  });
});

describe('generator weights', () => {
  it('defaults, and only valid values override them', () => {
    expect(resolveGenerator({})).toEqual(DEFAULT_GENERATOR_WEIGHTS);
    const g = resolveGenerator({ generator: { deadArea: 4, coreStep: -1, splitGain: Number.NaN } });
    expect(g.deadArea).toBe(4);
    expect(g.coreStep).toBe(DEFAULT_GENERATOR_WEIGHTS.coreStep);
    expect(g.splitGain).toBe(DEFAULT_GENERATOR_WEIGHTS.splitGain);
  });
});
