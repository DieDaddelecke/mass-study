import {
  BUILTIN_NODES,
  applyGraph,
  builtinNode,
  canConnect,
  criterionOf,
  evaluateGraph,
  graphId,
  graphParams,
  isUnplugged,
  nodeHasOutput,
  nodeInputs,
  plugCriterion,
  setToggle,
  toggleOn,
  unplugCriterion,
  wouldCycle,
  type BuiltinNode,
  type GeneratorGraph,
  type GeneratorWeights,
  type GraphNode,
  type GraphNodeKind,
  type GraphParam,
  type MassLayout,
  type Project,
} from '@kubatur/core';
import type { Draft } from 'immer';
import { Link2, Maximize, Plus, RotateCcw, X } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../i18n';
import { useAnalysis } from '../store/useAnalysis';
import { useProjectStore } from '../store/projectStore';
import { useShellStore } from '../shell/shellStore';
import { IconButton, NumField } from '../shell/ui';
import './generator.css';

const EMPTY: GeneratorGraph = { nodes: [], wires: [] };
const NODE_W = 212;
const USER_KINDS: GraphNodeKind[] = [
  'number',
  'slider',
  'add',
  'sub',
  'mul',
  'div',
  'min',
  'max',
  'note',
];

/**
 * One undoable change of the project, after which the diagram's wires are written into the
 * settings again (so that plan and 3D follow).
 */
function change(recipe: (p: Draft<Project>) => void, apply = true): void {
  useProjectStore.getState().update((p) => {
    recipe(p);
    if (apply) applyGraph(p.settings as never, p.generatorGraph as never);
  });
}

/** Graph of the project for a change (created when missing). */
function graphOf(p: Draft<Project>): Draft<GeneratorGraph> {
  p.generatorGraph ??= { nodes: [], wires: [] };
  return p.generatorGraph;
}

type PortSide = 'in' | 'out';
interface PortPos {
  x: number;
  y: number;
}

/** Ends a wire may start from (outputs) and go to (inputs). */
const sourceOf = (port: string): string | undefined =>
  port.startsWith('pout:')
    ? `param:${port.slice(5)}`
    : port.startsWith('uout:')
      ? port.slice(5)
      : port.startsWith('plug:')
        ? port
        : undefined;

/**
 * The floor-plan generator as a node diagram, docked over the bottom of the view (Soheyl
 * 02.12.2026). Every value, wire, plug and switch is a change of the project: the analysis and
 * with it plan and 3D follow at once.
 */
export function GeneratorPanel() {
  const { t, i18n } = useTranslation('generator');
  const project = useProjectStore((s) => s.project);
  const analysis = useAnalysis();
  const settings = project?.settings;
  const graph = project?.generatorGraph ?? EMPTY;
  const params = useMemo(() => (settings ? graphParams(settings) : []), [settings]);
  const evaluation = useMemo(
    () => (settings ? evaluateGraph(graph, settings) : undefined),
    [graph, settings],
  );
  const [view, setView] = useState({ x: 0, y: 0, k: 0.8 });
  const [selected, setSelected] = useState<string | null>(null);
  const [selWire, setSelWire] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<{ from: string; x: number; y: number } | null>(null);
  const [ports, setPorts] = useState<Record<string, PortPos>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const lng = i18n.language;
  const fmt = useCallback(
    (v: number, p?: GraphParam) => {
      if (!Number.isFinite(v)) return '–';
      const shown = p?.percent ? v * 100 : v;
      const step = p ? (p.percent ? p.step * 100 : p.step) : 0.01;
      const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
      return (
        formatNumber(shown, p ? digits : Math.abs(v) >= 100 ? 0 : 2, lng) +
        (p?.unit ? ` ${p.unit}` : '')
      );
    },
    [lng],
  );

  const positionOf = useCallback(
    (id: string): [number, number] => {
      if (drag?.id === id) return [drag.x, drag.y];
      const p = graph.positions?.[id];
      if (p) return p;
      const b = builtinNode(id);
      if (b) return b.at;
      const i = graph.nodes.findIndex((n) => n.id === id);
      return [24 + (i % 4) * 236, 1040 + Math.floor(i / 4) * 170];
    },
    [drag, graph],
  );

  // port positions from the DOM, after every render (nodes change height with their content)
  useLayoutEffect(() => {
    const host = inner.current;
    if (!host) return;
    const r0 = host.getBoundingClientRect();
    const k = viewRef.current.k;
    const next: Record<string, PortPos> = {};
    host.querySelectorAll<HTMLElement>('[data-port]').forEach((el) => {
      const r = el.getBoundingClientRect();
      next[el.dataset.port!] = {
        x: (r.left + r.width / 2 - r0.left) / k,
        y: (r.top + r.height / 2 - r0.top) / k,
      };
    });
    const same =
      Object.keys(next).length === Object.keys(ports).length &&
      Object.entries(next).every(
        ([key, p]) =>
          ports[key] && Math.abs(ports[key].x - p.x) < 0.5 && Math.abs(ports[key].y - p.y) < 0.5,
      );
    if (!same) setPorts(next);
  });

  // wheel zoom around the pointer (non-passive listener)
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const v = viewRef.current;
      const k = Math.min(1.6, Math.max(0.3, v.k * Math.exp(-e.deltaY * 0.0015)));
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      setView({ k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toCanvas = (cx: number, cy: number): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [(cx - r.left - v.x) / v.k, (cy - r.top - v.y) / v.k];
  };

  const allIds = useMemo(
    () => [...BUILTIN_NODES.map((n) => n.id), ...graph.nodes.map((n) => n.id)],
    [graph.nodes],
  );
  const fit = useCallback(() => {
    const el = canvas.current;
    if (!el) return;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const id of allIds) {
      const [x, y] = positionOf(id);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + NODE_W);
      y1 = Math.max(y1, y + 160);
    }
    const r = el.getBoundingClientRect();
    const k = Math.min(
      1,
      Math.max(0.3, Math.min(r.width / (x1 - x0 + 40), r.height / (y1 - y0 + 40))),
    );
    setView({ k, x: 20 - x0 * k, y: 12 - y0 * k });
  }, [allIds, positionOf]);
  const fitted = useRef(false);
  useEffect(() => {
    if (!fitted.current && canvas.current) {
      fitted.current = true;
      fit();
    }
  }, [fit]);

  if (!project || !settings || !evaluation) return null;

  // ------------------------------------------------------------ interaction
  const startPan = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    setSelected(null);
    setSelWire(null);
    setMenu(false);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const v0 = viewRef.current;
    const move = (ev: PointerEvent) =>
      setView({ ...v0, x: v0.x + ev.clientX - x0, y: v0.y + ev.clientY - y0 });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startNodeDrag = (id: string, e: RPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setSelected(id);
    setSelWire(null);
    const [px, py] = toCanvas(e.clientX, e.clientY);
    const [nx, ny] = positionOf(id);
    let last: [number, number] = [nx, ny];
    let moved = false;
    const move = (ev: PointerEvent) => {
      const [cx, cy] = toCanvas(ev.clientX, ev.clientY);
      last = [Math.round(nx + cx - px), Math.round(ny + cy - py)];
      moved = moved || Math.hypot(cx - px, cy - py) > 3;
      if (moved) setDrag({ id, x: last[0], y: last[1] });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      // positions only: the settings stay, nothing is laid out again
      if (moved)
        change((p) => {
          const g = graphOf(p);
          g.positions = { ...(g.positions ?? {}), [id]: last };
        }, false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startWire = (port: string, e: RPointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const from = sourceOf(port);
    if (!from) return;
    const [x, y] = toCanvas(e.clientX, e.clientY);
    setDraft({ from: port, x, y });
    const move = (ev: PointerEvent) => {
      const [cx, cy] = toCanvas(ev.clientX, ev.clientY);
      setDraft({ from: port, x: cx, y: cy });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDraft(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const target = el?.closest<HTMLElement>('[data-port]')?.dataset.port;
      if (target) connect(port, target);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const flash = (m: string) => {
    setMessage(m);
    window.setTimeout(() => setMessage((x) => (x === m ? null : x)), 2600);
  };

  const connect = (port: string, target: string) => {
    // a criterion plugged into the step it weighs in
    if (port.startsWith('plug:')) {
      const k = port.slice(7) as keyof GeneratorWeights;
      const consumer = builtinNode(port.slice(5))?.consumer;
      if (target === `sock:${consumer}` && isUnplugged(graph, k))
        change((p) => plugCriterion(p as never, k));
      return;
    }
    const from = sourceOf(port)!;
    const to = target.startsWith('param:') || /:(a|b)$/.test(target) ? target : undefined;
    if (!to || to.startsWith('pout:')) return;
    if (graph.wires.some((w) => w.to === to)) return flash(t('taken'));
    if (wouldCycle(graph, from, to) || !canConnect(graph, from, to)) return flash(t('cycle'));
    change((p) => {
      const g = graphOf(p);
      g.wires.push({ id: graphId(g as GeneratorGraph, 'w'), from, to });
    });
  };

  const removeWire = (id: string) => {
    change((p) => {
      const g = graphOf(p);
      g.wires = g.wires.filter((w) => w.id !== id);
    });
    setSelWire(null);
  };
  const unplug = (k: keyof GeneratorWeights) => change((p) => unplugCriterion(p as never, k));

  const addNode = (kind: GraphNodeKind) => {
    setMenu(false);
    const el = canvas.current!.getBoundingClientRect();
    const [cx, cy] = toCanvas(el.left + el.width / 2 - 100, el.top + el.height / 2 - 60);
    change((p) => {
      const g = graphOf(p);
      const id = graphId(g as GeneratorGraph, 'n');
      const node: GraphNode = { id, kind };
      if (kind === 'number') node.value = 1;
      if (kind === 'slider') Object.assign(node, { value: 1, min: 0, max: 5, step: 0.1 });
      if (kind === 'mul' || kind === 'div') node.value = 1;
      if (kind === 'add' || kind === 'sub') node.value = 0;
      if (kind === 'note') node.text = '';
      g.nodes.push(node);
      g.positions = { ...(g.positions ?? {}), [id]: [Math.round(cx), Math.round(cy)] };
    }, false);
  };

  const removeNode = (id: string) => {
    change((p) => {
      const g = graphOf(p);
      g.nodes = g.nodes.filter((n) => n.id !== id);
      g.wires = g.wires.filter((w) => w.from !== id && !w.to.startsWith(`${id}:`));
      if (g.positions) delete g.positions[id];
    });
    setSelected(null);
  };

  const setParam = (p: GraphParam, v: number) => {
    const k = criterionOf(p);
    change((d) => {
      if (k && isUnplugged(d.generatorGraph as GeneratorGraph | undefined, k)) {
        const g = graphOf(d);
        g.unplugged = { ...(g.unplugged ?? {}), [k]: v };
      } else p.set(d.settings as never, v);
    });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      !(e.target as HTMLElement).closest('input,textarea')
    ) {
      e.stopPropagation();
      e.preventDefault();
      if (selWire) removeWire(selWire);
      else if (selected && graph.nodes.some((n) => n.id === selected)) removeNode(selected);
    }
  };

  // ------------------------------------------------------------ wires
  const curve = (a: PortPos, b: PortPos) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };
  const wires: ReactNode[] = [];
  for (const n of BUILTIN_NODES)
    for (const i of n.inputs) {
      const a = ports[`out:${i}`];
      const b = ports[`in:${n.id}`];
      if (a && b) wires.push(<path key={`f-${i}-${n.id}`} className="gw-flow" d={curve(a, b)} />);
    }
  for (const n of BUILTIN_NODES) {
    if (!n.consumer) continue;
    const k = n.id.slice(2) as keyof GeneratorWeights;
    const a = ports[`plug:${n.id}`];
    const b = ports[`sock:${n.consumer}`];
    if (!a || !b) continue;
    if (isUnplugged(graph, k)) {
      wires.push(<path key={`c-${n.id}`} className="gw-crit off" d={`M${a.x},${a.y} h22`} />);
      continue;
    }
    const d = curve(a, b);
    wires.push(
      <g key={`c-${n.id}`} className="gw-hit" onClick={() => unplug(k)}>
        <title>{t('unplug')}</title>
        <path className="gw-crit" d={d} />
        <path className="gw-wide" d={d} />
      </g>,
    );
  }
  for (const w of graph.wires) {
    const a = ports[w.from.startsWith('param:') ? `pout:${w.from.slice(6)}` : `uout:${w.from}`];
    const b = ports[w.to];
    if (!a || !b) continue;
    const d = curve(a, b);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    wires.push(
      <g
        key={w.id}
        className={`gw-hit${selWire === w.id ? ' sel' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          setSelWire(w.id);
          setSelected(null);
        }}
      >
        <path className="gw-user" d={d} />
        <path className="gw-wide" d={d} />
        {selWire === w.id && (
          <g
            className="gw-del"
            transform={`translate(${mid.x},${mid.y})`}
            onClick={(e) => {
              e.stopPropagation();
              removeWire(w.id);
            }}
          >
            <title>{t('removeWire')}</title>
            <circle r="10" />
            <path d="M-4,-4 L4,4 M4,-4 L-4,4" />
          </g>
        )}
      </g>,
    );
  }
  if (draft) {
    const a = ports[draft.from];
    if (a)
      wires.push(
        <path key="draft" className="gw-user draft" d={curve(a, { x: draft.x, y: draft.y })} />,
      );
  }

  const wiredInto = new Set(graph.wires.map((w) => w.to));
  const wiredFrom = new Set(graph.wires.map((w) => w.from));
  const ctx: NodeCtx = {
    t: (k: string) => t(k),
    fmt,
    settings,
    graph,
    evaluation,
    params,
    wiredInto,
    wiredFrom,
    startWire,
    setParam,
    layouts: analysis?.layouts ?? [],
  };
  const sel = selected ? builtinNode(selected) : undefined;
  const selUser = selected ? graph.nodes.find((n) => n.id === selected) : undefined;

  return (
    <section className="gw glass" aria-label={t('title')} onKeyDown={onKey} tabIndex={-1}>
      <header className="gw-bar">
        <strong>{t('title')}</strong>
        <div className="gw-add">
          <button type="button" className="pill" onClick={() => setMenu((m) => !m)}>
            <Plus size={14} /> {t('addNode')}
          </button>
          {menu && (
            <div className="gw-menu glass" role="menu">
              {USER_KINDS.map((k) => (
                <button key={k} type="button" role="menuitem" onClick={() => addNode(k)}>
                  {t(`kind.${k}`)}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="gw-msg">{message ?? t('hint')}</span>
        <IconButton icon={Maximize} label={t('fit')} onClick={fit} size={16} />
        <IconButton
          icon={RotateCcw}
          label={t('resetWeights')}
          size={16}
          onClick={() =>
            change((p) => {
              delete p.settings.generator;
              delete p.settings.generatorSteps;
              if (p.generatorGraph) delete p.generatorGraph.unplugged;
            })
          }
        />
        <button
          type="button"
          className="pill"
          onClick={() =>
            change((p) => {
              if (p.generatorGraph) delete p.generatorGraph.positions;
            }, false)
          }
        >
          {t('resetLayout')}
        </button>
        <IconButton
          icon={X}
          label={t('close')}
          size={16}
          onClick={() => useShellStore.getState().setGeneratorOpen(false)}
        />
      </header>
      <div className="gw-body">
        <div className="gw-canvas" ref={canvas} onPointerDown={startPan}>
          <div
            className="gw-inner"
            ref={inner}
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
          >
            <svg className="gw-wires" width="4000" height="3000">
              {wires}
            </svg>
            {BUILTIN_NODES.map((n) => (
              <Positioned
                key={n.id}
                at={positionOf(n.id)}
                selected={selected === n.id}
                onDown={(e) => startNodeDrag(n.id, e)}
              >
                <BuiltinCard node={n} ctx={ctx} />
              </Positioned>
            ))}
            {graph.nodes.map((n) => (
              <Positioned
                key={n.id}
                at={positionOf(n.id)}
                selected={selected === n.id}
                onDown={(e) => startNodeDrag(n.id, e)}
              >
                <UserCard node={n} ctx={ctx} />
              </Positioned>
            ))}
          </div>
        </div>
        <aside className="gw-side">
          {sel ? (
            <>
              <span className={`gw-role r-${sel.role}`}>{t(`role.${sel.role}`)}</span>
              <h3>{titleOf(sel, ctx)}</h3>
              {sel.role !== 'criterion' && <p>{t(`node.${sel.id}.desc`)}</p>}
              <p className="gw-code">
                {t('code')}: <code>{sel.code}</code>
              </p>
              <NoteField
                id={sel.id}
                graph={graph}
                label={t('note')}
                placeholder={t('notePlaceholder')}
              />
            </>
          ) : selUser ? (
            <>
              <h3>{t(`kind.${selUser.kind}`)}</h3>
              <button type="button" className="pill" onClick={() => removeNode(selUser.id)}>
                {t('removeNode')}
              </button>
            </>
          ) : (
            <>
              <p className="gw-muted">{t('select')}</p>
              <h3>{t('liveTitle')}</h3>
              <p>{t('live')}</p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

function NoteField(props: {
  id: string;
  graph: GeneratorGraph;
  label: string;
  placeholder: string;
}) {
  const stored = props.graph.notes?.[props.id] ?? '';
  const [text, setText] = useState(stored);
  useEffect(() => setText(stored), [stored, props.id]);
  return (
    <label className="gw-note">
      <span>{props.label}</span>
      <textarea
        value={text}
        placeholder={props.placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text === stored) return;
          change((p) => {
            const g = graphOf(p);
            g.notes = { ...(g.notes ?? {}), [props.id]: text };
          }, false);
        }}
      />
    </label>
  );
}

const Positioned = memo(function Positioned(props: {
  at: [number, number];
  selected: boolean;
  onDown: (e: RPointerEvent) => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`gw-node${props.selected ? ' sel' : ''}`}
      style={{ left: props.at[0], top: props.at[1], width: NODE_W }}
      onPointerDown={props.onDown}
    >
      {props.children}
    </div>
  );
});

interface NodeCtx {
  t: (k: string) => string;
  fmt: (v: number, p?: GraphParam) => string;
  settings: Project['settings'];
  graph: GeneratorGraph;
  evaluation: ReturnType<typeof evaluateGraph>;
  params: GraphParam[];
  wiredInto: Set<string>;
  wiredFrom: Set<string>;
  startWire: (port: string, e: RPointerEvent) => void;
  setParam: (p: GraphParam, v: number) => void;
  layouts: MassLayout[];
}

const titleOf = (n: BuiltinNode, ctx: NodeCtx) =>
  n.role === 'criterion' ? ctx.t(`param.generator_${n.id.slice(2)}`) : ctx.t(`node.${n.id}.title`);

/** A port: drag from an output, drop on an input. */
function Port(props: { id: string; side: PortSide; kind?: string; ctx: NodeCtx; title?: string }) {
  const out = props.side === 'out';
  return (
    <span
      className={`gw-port ${props.side}${props.kind ? ` ${props.kind}` : ''}`}
      data-port={props.id}
      title={props.title}
      onPointerDown={out ? (e) => props.ctx.startWire(props.id, e) : (e) => e.stopPropagation()}
    />
  );
}

function BuiltinCard({ node: n, ctx }: { node: BuiltinNode; ctx: NodeCtx }) {
  const { t } = ctx;
  const [more, setMore] = useState(false);
  const own = ctx.params.filter((p) => p.node === n.id);
  const on = n.toggle ? toggleOn(n.toggle, ctx.settings) : true;
  const isSocket = BUILTIN_NODES.some((c) => c.consumer === n.id);
  if (n.role === 'criterion') {
    const p = own[0]!;
    const k = n.id.slice(2) as keyof GeneratorWeights;
    const off = isUnplugged(ctx.graph, k);
    return (
      <div className={`gw-card r-criterion${off ? ' off' : ''}`}>
        <div className="gw-crit-head">
          <span>{titleOf(n, ctx)}</span>
          <span
            className="gw-port out plug"
            data-port={`plug:${n.id}`}
            title={off ? t('plug') : t('unplug')}
            onPointerDown={(e) => ctx.startWire(`plug:${n.id}`, e)}
          />
        </div>
        <ParamRow p={p} ctx={ctx} held={off ? ctx.graph.unplugged?.[k] : undefined} />
        {off && <div className="gw-off">{t('unplugged')}</div>}
      </div>
    );
  }
  const visible =
    n.id === 'mix' && !more ? own.filter((p) => /\.(share|areaTarget)$/.test(p.key)) : own;
  return (
    <div className={`gw-card r-${n.role}${on ? '' : ' bypassed'}`}>
      <div className="gw-head">
        {n.inputs.length > 0 && <Port id={`in:${n.id}`} side="in" kind="flow" ctx={ctx} />}
        <span className="gw-title">{t(`node.${n.id}.title`)}</span>
        {n.toggle && (
          <button
            type="button"
            className={`gw-switch${on ? ' on' : ''}`}
            role="switch"
            aria-checked={on}
            title={on ? t('on') : t('off')}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => change((p) => setToggle(n.toggle!, p.settings as never, !on))}
          />
        )}
        {n.role !== 'output' && <Port id={`out:${n.id}`} side="out" kind="flow" ctx={ctx} />}
      </div>
      {isSocket && (
        <div className="gw-socket">
          <span className="gw-port in sock" data-port={`sock:${n.id}`} />
          <span>{t('criteria')}</span>
        </div>
      )}
      {!on && <div className="gw-off">{t('off')}</div>}
      {visible.map((p) => (
        <ParamRow key={p.key} p={p} ctx={ctx} />
      ))}
      {n.id === 'mix' && (
        <button
          type="button"
          className="gw-more"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setMore((m) => !m)}
        >
          {more ? t('less') : t('more')}
        </button>
      )}
      {n.id === 'out' && <Results ctx={ctx} />}
    </div>
  );
}

function Results({ ctx }: { ctx: NodeCtx }) {
  const { t } = ctx;
  const res = ctx.layouts.filter((l) => l.totals.units > 0);
  if (!res.length) return <div className="gw-muted gw-pad">{t('noLayout')}</div>;
  let dead = 0;
  let cores = 0;
  let off = 0;
  for (const l of res)
    for (const st of l.storeys) {
      if (st.usage !== 'wohnen') continue;
      dead += st.summary.openArea;
      cores = Math.max(cores, st.cores.length);
      off += st.units.filter((u) => u.outOfRange).length;
    }
  const units = res.reduce((s, l) => s + l.totals.units, 0);
  const byType = new Map<string, number>();
  for (const l of res)
    for (const b of l.totals.byType) byType.set(b.label, (byType.get(b.label) ?? 0) + b.count);
  return (
    <div className="gw-results">
      <div>
        <b>{units}</b> {t('units')}
      </div>
      <div className="gw-mix">
        {[...byType.entries()].map(([k, v]) => (
          <span key={k}>
            {k} <b>{v}</b>
          </span>
        ))}
      </div>
      <div>
        {t('dead')} <b>{ctx.fmt(dead)} m²</b>
      </div>
      <div>
        {t('cores')} <b>{cores}</b> · {t('offRange')} <b>{off}</b>
      </div>
    </div>
  );
}

/** A parameter: input port, label, slider and value, output port. */
function ParamRow({ p, ctx, held }: { p: GraphParam; ctx: NodeCtx; held?: number | undefined }) {
  const { t } = ctx;
  const wired = ctx.wiredInto.has(`param:${p.key}`);
  const current =
    held ??
    (wired ? (ctx.evaluation.params.get(p.key) ?? p.get(ctx.settings)) : p.get(ctx.settings));
  const [local, setLocal] = useState<number | null>(null);
  const value = local ?? current;
  const commit = () => {
    if (local !== null && Math.abs(local - current) > 1e-9) ctx.setParam(p, local);
    setLocal(null);
  };
  const label = p.key.startsWith('mix.')
    ? `${p.suffix} ${t(`param.mix_${p.key.split('.')[2]}`)}`
    : t(`param.${p.key.replace(/\./g, '_')}`);
  const isCrit = p.node.startsWith('c_');
  return (
    <div className={`gw-param${wired ? ' wired' : ''}`}>
      <Port id={`param:${p.key}`} side="in" ctx={ctx} />
      <div className="gw-pbody">
        <div className="gw-plabel">
          {!isCrit && <span>{label}</span>}
          <output>
            {wired && <Link2 size={11} aria-label={t('wired')} />} {ctx.fmt(value, p)}
          </output>
        </div>
        <input
          type="range"
          min={p.min}
          max={p.max}
          step={p.step}
          value={Math.min(p.max, Math.max(p.min, value))}
          disabled={wired}
          aria-label={label}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => setLocal(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
        />
      </div>
      <Port id={`pout:${p.key}`} side="out" ctx={ctx} />
    </div>
  );
}

function UserCard({ node: n, ctx }: { node: GraphNode; ctx: NodeCtx }) {
  const { t } = ctx;
  const value = ctx.evaluation.nodes.get(n.id);
  const set = (recipe: (x: Draft<GraphNode>) => void) =>
    change((p) => {
      const x = graphOf(p).nodes.find((m) => m.id === n.id);
      if (x) recipe(x);
    });
  const stop = (e: RPointerEvent) => e.stopPropagation();
  const [local, setLocal] = useState<number | null>(null);
  const [text, setText] = useState(n.text ?? '');
  useEffect(() => setText(n.text ?? ''), [n.text]);
  return (
    <div className={`gw-card r-user k-${n.kind}`}>
      <div className="gw-head">
        <span className="gw-title">{n.label ?? t(`kind.${n.kind}`)}</span>
        {nodeHasOutput(n.kind) && (
          <>
            <output className="gw-val">{value === undefined ? '–' : ctx.fmt(value)}</output>
            <Port id={`uout:${n.id}`} side="out" ctx={ctx} />
          </>
        )}
      </div>
      {n.kind === 'number' && (
        <div className="gw-pad" onPointerDown={stop}>
          <NumField
            value={n.value ?? 0}
            digits={3}
            onCommit={(v) => set((x) => void (x.value = v))}
          />
        </div>
      )}
      {n.kind === 'slider' && (
        <div className="gw-pad" onPointerDown={stop}>
          <input
            type="range"
            min={n.min ?? 0}
            max={n.max ?? 1}
            step={n.step ?? 0.01}
            value={local ?? n.value ?? 0}
            aria-label={t('value')}
            onChange={(e) => setLocal(Number(e.target.value))}
            onPointerUp={() => {
              if (local !== null) set((x) => void (x.value = local));
              setLocal(null);
            }}
            onKeyUp={() => {
              if (local !== null) set((x) => void (x.value = local));
              setLocal(null);
            }}
          />
          <div className="gw-range">
            <span>{t('range')}</span>
            <NumField
              value={n.min ?? 0}
              digits={2}
              onCommit={(v) => set((x) => void (x.min = v))}
            />
            <NumField
              value={n.max ?? 1}
              digits={2}
              onCommit={(v) => set((x) => void (x.max = v))}
            />
          </div>
        </div>
      )}
      {nodeInputs(n.kind).map((port) => {
        const id = `${n.id}:${port}`;
        const wired = ctx.wiredInto.has(id);
        return (
          <div key={port} className={`gw-param${wired ? ' wired' : ''}`}>
            <Port id={id} side="in" ctx={ctx} />
            <div className="gw-pbody gw-inline" onPointerDown={stop}>
              <span>{t(port)}</span>
              {port === 'b' && !wired ? (
                <NumField
                  value={n.value ?? 0}
                  digits={3}
                  onCommit={(v) => set((x) => void (x.value = v))}
                />
              ) : (
                <span className="gw-muted">{wired ? t('wired') : '–'}</span>
              )}
            </div>
          </div>
        );
      })}
      {n.kind === 'note' && (
        <div className="gw-pad" onPointerDown={stop}>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => text !== (n.text ?? '') && set((x) => void (x.text = text))}
          />
        </div>
      )}
    </div>
  );
}
