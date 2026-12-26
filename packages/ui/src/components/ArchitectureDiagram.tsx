import type { Architecture, ArchitectureKind, ArchitectureLinkType } from "@aitrack/core";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n, type Key } from "../i18n.ts";

/*
 * The system a plan builds, drawn the way architecture tools draw it: one band per layer (clients, edge,
 * entry, services in their domains, the event backbone, data), platform and third parties in a panel on
 * the side. Links are faint until a box is hovered or clicked, or a flow is picked; then what matters
 * lights up and the rest steps back.
 */

const PAD = 12;
const LABEL_W = 116; // the layer names, left
const CELL_W = 212;
const GAP = 24; // between columns
const NODE_H = 66;
const ROW_GAP = 12;
const LANE_PAD = 16;
const GROUP_HEAD = 26;
const GROUP_PAD = 8;
const SIDE_GAP = 24;
const SIDE_W = 236;
const SIDE_NODE_H = 48;
const SIDE_HEAD = 30;
const MAX_COLUMNS = 6;
/** How far the picture may shrink to fit before it scrolls instead. */
const MIN_SCALE = 0.62;

type LaneId = "client" | "edge" | "gateway" | "service" | "queue" | "data";
const LANES: Array<{ id: LaneId; kinds: ArchitectureKind[]; span?: boolean }> = [
  { id: "client", kinds: ["client"] },
  { id: "edge", kinds: ["edge"], span: true },
  { id: "gateway", kinds: ["gateway"] },
  { id: "service", kinds: ["service", "worker"] },
  { id: "queue", kinds: ["queue"], span: true },
  { id: "data", kinds: ["database", "cache", "storage", "search"] },
];
const SIDES: Array<{ id: "platform" | "external"; kinds: ArchitectureKind[] }> = [
  { id: "platform", kinds: ["platform"] },
  { id: "external", kinds: ["external"] },
];
const DASHED = new Set<ArchitectureKind>(["worker", "external"]);

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Index of its layer; -1 in the side panel. */
  lane: number;
}
interface Layout {
  boxes: Map<string, Box>;
  lanes: Array<{ id: LaneId; y: number; h: number }>;
  groups: Array<{ name: string; x: number; y: number; w: number; h: number }>;
  sides: Array<{ id: "platform" | "external"; x: number; y: number; w: number; h: number }>;
  mainRight: number;
  width: number;
  height: number;
}

const colX = (col: number) => LABEL_W + col * (CELL_W + GAP);

/**
 * Columns for a row of items, each as near as it can be to where it wants to be (the average column of
 * what it talks to), in order, without two in one column.
 */
function assign(items: Array<{ id: string; want: number }>, columns: number): Map<string, number> {
  const sorted = [...items].sort((a, b) => a.want - b.want);
  const out = new Map<string, number>();
  let prev = -1;
  sorted.forEach((item, i) => {
    const col = Math.min(Math.max(Math.round(item.want), prev + 1), columns - (sorted.length - i));
    out.set(item.id, col);
    prev = col;
  });
  return out;
}

function layoutOf(arch: Architecture): Layout {
  const byId = new Map(arch.components.map((c) => [c.id, c]));
  const lanes = LANES.map((l) => ({ ...l, ids: arch.components.filter((c) => l.kinds.includes(c.kind)).map((c) => c.id) })).filter((l) => l.ids.length);
  const sides = SIDES.map((s) => ({ ...s, ids: arch.components.filter((c) => s.kinds.includes(c.kind)).map((c) => c.id) })).filter((s) => s.ids.length);
  const serviceLane = lanes.find((l) => l.id === "service");
  const grouped = Boolean(serviceLane?.ids.some((id) => byId.get(id)!.group));
  const groups: Array<{ name: string; ids: string[] }> = [];
  if (grouped) {
    for (const id of serviceLane!.ids) {
      const name = byId.get(id)!.group ?? "";
      const g = groups.find((x) => x.name === name);
      if (g) g.ids.push(id);
      else groups.push({ name, ids: [id] });
    }
  }
  const widest = Math.max(1, ...lanes.map((l) => (l.id === "service" && grouped ? groups.length : l.ids.length)));
  const columns = Math.max(2, Math.min(MAX_COLUMNS, widest));
  const mainW = columns * CELL_W + (columns - 1) * GAP;

  const near = new Map<string, string[]>();
  for (const l of arch.links) {
    near.set(l.from, [...(near.get(l.from) ?? []), l.to]);
    near.set(l.to, [...(near.get(l.to) ?? []), l.from]);
  }
  const laneIndex = new Map<string, number>();
  lanes.forEach((l, i) => l.ids.forEach((id) => laneIndex.set(id, i)));

  // Where each box is, in column units (its centre); refined over a few passes.
  const at = new Map<string, number>();
  const want = (id: string, fallback: number) => {
    const xs = (near.get(id) ?? []).filter((n) => laneIndex.has(n) && laneIndex.get(n) !== laneIndex.get(id) && at.has(n)).map((n) => at.get(n)!);
    return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : fallback;
  };
  const centred = (i: number, n: number) => (Math.min(n, columns) - 1) / -2 + (columns - 1) / 2 + (i % columns);
  const place = (ids: string[], first: boolean) => {
    // Several rows when a layer has more boxes than columns.
    const ordered = first ? ids : [...ids].sort((a, b) => want(a, 0) - want(b, 0));
    for (let r = 0; r * columns < ordered.length; r += 1) {
      const row = ordered.slice(r * columns, (r + 1) * columns);
      const cols = assign(
        row.map((id, i) => ({ id, want: first ? centred(i, row.length) : want(id, centred(i, row.length)) })),
        columns,
      );
      for (const id of row) at.set(id, cols.get(id)!);
    }
  };
  const groupCols = new Map<string, number>();
  const placeGroups = (first: boolean) => {
    const mean = (g: { ids: string[] }, i: number) => g.ids.reduce((s, id) => s + want(id, centred(i, groups.length)), 0) / g.ids.length;
    for (let r = 0; r * columns < groups.length; r += 1) {
      const row = groups.slice(r * columns, (r + 1) * columns);
      const cols = assign(
        row.map((g, i) => ({ id: g.name, want: first ? centred(i, row.length) : mean(g, i) })),
        columns,
      );
      for (const g of row) {
        groupCols.set(g.name, cols.get(g.name)!);
        for (const id of g.ids) at.set(id, cols.get(g.name)!);
      }
    }
  };
  const spanAt = (ids: string[]) => {
    // A layer of one or a few wide boxes (a CDN, an event bus): they share the width.
    const w = (mainW - (ids.length - 1) * GAP) / ids.length;
    ids.forEach((id, i) => at.set(id, (i * (w + GAP) + w / 2 - CELL_W / 2) / (CELL_W + GAP)));
  };
  const spans = (l: (typeof lanes)[number]) => Boolean(l.span) && l.ids.length <= columns;
  const sweep = (order: typeof lanes, first: boolean) => {
    for (const l of order) {
      if (spans(l)) {
        if (!first) l.ids.sort((a, b) => want(a, 0) - want(b, 0));
        spanAt(l.ids);
      } else if (l.id === "service" && grouped) placeGroups(first);
      else place(l.ids, first);
    }
  };
  sweep(lanes, true);
  for (let pass = 0; pass < 4; pass += 1) sweep(pass % 2 ? [...lanes].reverse() : lanes, false);

  const boxes = new Map<string, Box>();
  const outLanes: Layout["lanes"] = [];
  const outGroups: Layout["groups"] = [];
  let y = PAD;
  lanes.forEach((l, li) => {
    const top = y;
    let inner = y + LANE_PAD;
    if (spans(l)) {
      const w = (mainW - (l.ids.length - 1) * GAP) / l.ids.length;
      l.ids.forEach((id, i) => boxes.set(id, { x: LABEL_W + i * (w + GAP), y: inner, w, h: NODE_H, lane: li }));
      inner += NODE_H;
    } else if (l.id === "service" && grouped) {
      for (let r = 0; r * columns < groups.length; r += 1) {
        const row = groups.slice(r * columns, (r + 1) * columns);
        const tallest = Math.max(...row.map((g) => g.ids.length));
        const h = GROUP_HEAD + tallest * NODE_H + (tallest - 1) * ROW_GAP + GROUP_PAD;
        for (const g of row) {
          const x = colX(groupCols.get(g.name)!);
          outGroups.push({ name: g.name, x: x - GROUP_PAD, y: inner, w: CELL_W + GROUP_PAD * 2, h });
          g.ids.forEach((id, i) => boxes.set(id, { x, y: inner + GROUP_HEAD + i * (NODE_H + ROW_GAP), w: CELL_W, h: NODE_H, lane: li }));
        }
        inner += h + ROW_GAP;
      }
      inner -= ROW_GAP;
    } else {
      // Boxes keep the order the passes gave them; rows of `columns`.
      const ordered = [...l.ids].sort((a, b) => at.get(a)! - at.get(b)!);
      const rows: string[][] = [];
      for (const id of ordered) {
        const row = rows.find((r) => r.length < columns && !r.some((o) => at.get(o) === at.get(id)));
        if (row) row.push(id);
        else rows.push([id]);
      }
      rows.forEach((row, r) => row.forEach((id) => boxes.set(id, { x: colX(at.get(id)!), y: inner + r * (NODE_H + ROW_GAP), w: CELL_W, h: NODE_H, lane: li })));
      inner += rows.length * NODE_H + (rows.length - 1) * ROW_GAP;
    }
    y = inner + LANE_PAD;
    outLanes.push({ id: l.id, y: top, h: y - top });
  });

  const mainRight = LABEL_W + mainW;
  const sideX = mainRight + SIDE_GAP;
  const outSides: Layout["sides"] = [];
  let sy = PAD;
  for (const s of sides) {
    const h = SIDE_HEAD + s.ids.length * SIDE_NODE_H + (s.ids.length - 1) * 8 + 12;
    outSides.push({ id: s.id, x: sideX, y: sy, w: SIDE_W, h });
    s.ids.forEach((id, i) => boxes.set(id, { x: sideX + 10, y: sy + SIDE_HEAD + i * (SIDE_NODE_H + 8), w: SIDE_W - 20, h: SIDE_NODE_H, lane: -1 }));
    sy += h + 14;
  }
  const width = (sides.length ? sideX + SIDE_W : mainRight) + PAD;
  const height = Math.max(y, sy - 14 + PAD);
  return { boxes, lanes: outLanes, groups: outGroups, sides: outSides, mainRight, width, height };
}

type Pt = [number, number];
interface Curve {
  p0: Pt;
  p1: Pt;
  p2: Pt;
  p3: Pt;
}
type Side = "top" | "bottom" | "left" | "right";
const DIR: Record<Side, Pt> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

/**
 * Which sides of the two boxes a link leaves and enters by. A box with another one under it in its
 * domain is left and entered by the side, so the link does not seem to come out of that other box.
 */
function ports(a: Box, b: Box, all: Box[]): [Side, Side] {
  if (a.lane < 0 && b.lane < 0) return ["left", "left"];
  if (b.lane < 0) return ["right", "left"];
  if (a.lane < 0) return ["left", "right"];
  if (a.lane === b.lane && Math.abs(a.x - b.x) < 1) return ["right", "right"]; // one above the other in a domain
  const stacked = (x: Box, under: boolean) => all.some((o) => o !== x && o.lane === x.lane && Math.abs(o.x - x.x) < 1 && (under ? o.y > x.y : o.y < x.y));
  const toward = (from: Box, to: Box): Side => (to.x + to.w / 2 >= from.x + from.w / 2 ? "right" : "left");
  if (b.y >= a.y + a.h - 1) return [stacked(a, true) ? toward(a, b) : "bottom", stacked(b, false) ? toward(b, a) : "top"];
  if (b.y + b.h <= a.y + 1) return [stacked(a, false) ? toward(a, b) : "top", stacked(b, true) ? toward(b, a) : "bottom"];
  return b.x > a.x ? ["right", "left"] : ["left", "right"];
}

function port(box: Box, side: Side, offset: number): Pt {
  switch (side) {
    case "top":
      return [box.x + box.w / 2 + offset, box.y];
    case "bottom":
      return [box.x + box.w / 2 + offset, box.y + box.h];
    case "left":
      return [box.x, box.y + box.h / 2 + offset];
    default:
      return [box.x + box.w, box.y + box.h / 2 + offset];
  }
}

function curve(a: Box, b: Box, sides: [Side, Side], offA: number, offB: number): Curve {
  const p0 = port(a, sides[0], offA);
  const end = port(b, sides[1], offB);
  const d1 = DIR[sides[1]];
  const p3: Pt = [end[0] + d1[0] * 2, end[1] + d1[1] * 2];
  const reach = (side: Side) =>
    sides[0] === sides[1] ? 44 : side === "top" || side === "bottom" ? Math.max(18, Math.abs(p3[1] - p0[1]) / 2) : Math.max(30, Math.abs(p3[0] - p0[0]) / 2);
  const d0 = DIR[sides[0]];
  const k0 = reach(sides[0]);
  const k1 = reach(sides[1]);
  return { p0, p1: [p0[0] + d0[0] * k0, p0[1] + d0[1] * k0], p2: [p3[0] + d1[0] * k1, p3[1] + d1[1] * k1], p3 };
}

const r = (n: number) => Math.round(n * 10) / 10;
const pathOf = (c: Curve) => `M${r(c.p0[0])} ${r(c.p0[1])} C${r(c.p1[0])} ${r(c.p1[1])} ${r(c.p2[0])} ${r(c.p2[1])} ${r(c.p3[0])} ${r(c.p3[1])}`;
function pointOn(c: Curve, t: number): Pt {
  const u = 1 - t;
  const f = (i: 0 | 1) => u * u * u * c.p0[i] + 3 * u * u * t * c.p1[i] + 3 * u * t * t * c.p2[i] + t * t * t * c.p3[i];
  return [f(0), f(1)];
}

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, Math.max(1, n - 1))}…` : text);

/** A small picture of each kind, drawn in a 16×16 box. */
function KindIcon({ kind }: { kind: ArchitectureKind }) {
  switch (kind) {
    case "client":
      return (
        <>
          <rect x="1" y="2" width="14" height="10" rx="1.5" />
          <path d="M5 15h6M8 12v3" />
        </>
      );
    case "edge":
      return (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M1.5 8h13M8 1.5c2 2 2.8 4 2.8 6.5S10 12.5 8 14.5C6 12.5 5.2 10.5 5.2 8S6 3.5 8 1.5" />
        </>
      );
    case "gateway":
      return <path d="M8 1 14 4v4c0 3.5-2.6 6-6 7-3.4-1-6-3.5-6-7V4z" />;
    case "database":
      return (
        <>
          <ellipse cx="8" cy="3.5" rx="6" ry="2.5" />
          <path d="M2 3.5v9c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-9M2 8c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5" />
        </>
      );
    case "cache":
      return <path d="M9 1 3 9h5l-1 6 6-8H8z" />;
    case "queue":
      return (
        <>
          <rect x="1" y="5" width="4" height="6" rx="1" />
          <rect x="6" y="5" width="4" height="6" rx="1" />
          <rect x="11" y="5" width="4" height="6" rx="1" />
        </>
      );
    case "storage":
      return (
        <>
          <path d="M2 4h12v10H2z" />
          <path d="M2 4l2-3h8l2 3" />
        </>
      );
    case "search":
      return (
        <>
          <circle cx="7" cy="7" r="5" />
          <path d="m11 11 4 4" />
        </>
      );
    case "worker":
      return (
        <>
          <circle cx="8" cy="8" r="3" />
          <path d="M8 1v3M8 12v3M1 8h3M12 8h3M3 3l2 2M11 11l2 2M3 13l2-2M11 5l2-2" />
        </>
      );
    case "platform":
      return <path d="M8 1 15 4.5 8 8 1 4.5zM1 8l7 3.5L15 8M1 11.5 8 15l7-3.5" />;
    case "external":
      return <path d="M9 2h5v5M14 2 7 9M12 10v4H2V4h4" />;
    default:
      return (
        <>
          <rect x="2" y="2" width="12" height="12" rx="2" />
          <path d="M5 6h6M5 9h6M5 12h3" />
        </>
      );
  }
}

/** The line a link type is drawn with, for the legend. */
function LinkSample({ type }: { type: ArchitectureLinkType }) {
  return (
    <svg width="34" height="10" aria-hidden="true">
      <path d="M1 5H33" className={`arch-link t-${type}`} />
    </svg>
  );
}

export function ArchitectureDiagram({ architecture, marks }: { architecture: Architecture; marks?: Map<string, string[]> }) {
  const { t } = useI18n();
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [flowId, setFlowId] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const flows = architecture.flows ?? [];
  const flow = flows.find((f) => f.id === flowId) ?? null;

  // Esc closes the enlarged picture only, not the dialog under it.
  useEffect(() => {
    setHover(null); // the mouse left one picture without a leave event
    if (!big) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setBig(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [big]);

  const layout = useMemo(() => layoutOf(architecture), [architecture]);

  // Each link's curve; links leaving or entering one side of a box are spread along it.
  const curves = useMemo(() => {
    const all = [...layout.boxes.values()];
    const sides = architecture.links.map((l) => {
      const a = layout.boxes.get(l.from)!;
      const b = layout.boxes.get(l.to)!;
      return { l, a, b, s: ports(a, b, all) };
    });
    const slots = new Map<string, Array<{ i: number; key: number }>>();
    sides.forEach(({ a, b, s, l }, i) => {
      const add = (id: string, side: Side, other: Box) => {
        const k = `${id}:${side}`;
        const key = side === "top" || side === "bottom" ? other.x + other.w / 2 : other.y + other.h / 2;
        slots.set(k, [...(slots.get(k) ?? []), { i, key }]);
      };
      add(l.from, s[0], b);
      add(l.to, s[1], a);
    });
    const offset = new Map<string, number>();
    for (const [k, list] of slots) {
      const side = k.slice(k.lastIndexOf(":") + 1) as Side;
      const box = layout.boxes.get(k.slice(0, k.lastIndexOf(":")))!;
      const length = side === "top" || side === "bottom" ? box.w : box.h;
      const step = list.length > 1 ? Math.min(16, (length * 0.6) / (list.length - 1)) : 0;
      list.sort((p, q) => p.key - q.key);
      list.forEach((e, n) => offset.set(`${e.i}:${k}`, (n - (list.length - 1) / 2) * step));
    }
    return sides.map(({ l, a, b, s }, i) => ({
      l,
      c: curve(a, b, s, offset.get(`${i}:${l.from}:${s[0]}`) ?? 0, offset.get(`${i}:${l.to}:${s[1]}`) ?? 0),
      side: a.lane < 0 || b.lane < 0,
    }));
  }, [architecture, layout]);

  const focus = hover ?? pinned;
  const lit = useMemo(() => {
    if (focus) {
      const ids = new Set([focus]);
      for (const l of architecture.links) {
        if (l.from === focus) ids.add(l.to);
        if (l.to === focus) ids.add(l.from);
      }
      return ids;
    }
    if (flow) return new Set(flow.steps.flatMap((s) => [s.from, s.to]));
    return null;
  }, [focus, flow, architecture]);

  // The steps of the picked flow, over the links they follow (or their own curve).
  const steps = useMemo(() => {
    if (!flow) return [];
    const seen = new Map<string, number>();
    return flow.steps.map((st, i) => {
      const same = curves.find(({ l }) => l.from === st.from && l.to === st.to);
      const back = same ? null : curves.find(({ l }) => l.from === st.to && l.to === st.from);
      let c: Curve;
      if (same) c = same.c;
      else if (back) c = { p0: back.c.p3, p1: back.c.p2, p2: back.c.p1, p3: back.c.p0 };
      else {
        const a = layout.boxes.get(st.from)!;
        const b = layout.boxes.get(st.to)!;
        c = curve(a, b, ports(a, b, [...layout.boxes.values()]), 0, 0);
      }
      const pair = [st.from, st.to].sort().join(">");
      const nth = seen.get(pair) ?? 0;
      seen.set(pair, nth + 1);
      return { n: i + 1, c, at: pointOn(c, Math.min(0.8, 0.5 + nth * 0.18)), label: st.label };
    });
  }, [flow, curves, layout]);

  const byId = new Map(architecture.components.map((c) => [c.id, c]));
  const types = [...new Set(architecture.links.map((l) => l.type))];
  const showLabels = (on: boolean) => on || (!lit && architecture.links.length <= 16);
  const toggleFlow = (id: string | null) => {
    setPinned(null);
    setFlowId(id);
  };

  const draw = (fit: boolean, arrow: string) => (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      style={
        fit
          ? { width: "100%", minWidth: Math.round(layout.width * MIN_SCALE), maxWidth: layout.width, height: "auto" }
          : {
              // Enlarged: the whole system on the screen, a little bigger when small; scrolls only when it is huge.
              width: "100%",
              height: "100%",
              minWidth: Math.round(layout.width * 0.6),
              minHeight: Math.round(layout.height * 0.6),
              maxWidth: Math.round(layout.width * 1.4),
              maxHeight: Math.round(layout.height * 1.4),
            }
      }
      onClick={() => setPinned(null)}
    >
      <defs>
        <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" className="arch-arrow-head" />
        </marker>
        <marker id={`${arrow}-flow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" className="arch-flow-head" />
        </marker>
      </defs>

      {layout.lanes.map((l, i) => (
        <g key={l.id} className="arch-lane">
          {i > 0 && <line x1={0} x2={layout.mainRight + GAP / 2} y1={l.y} y2={l.y} />}
          <text x={PAD + 4} y={l.y + l.h / 2 + 4}>
            {t(`np_lane_${l.id}` as Key)}
          </text>
        </g>
      ))}
      {layout.groups.map((g) => (
        <g key={`${g.name}@${g.x},${g.y}`} className="arch-group">
          <rect x={g.x} y={g.y} width={g.w} height={g.h} rx={10} />
          <text x={g.x + 10} y={g.y + 17}>
            {clip(g.name || t("np_archOther"), 30)}
          </text>
        </g>
      ))}
      {layout.sides.map((s) => (
        <g key={s.id} className="arch-group arch-side">
          <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={10} />
          <text x={s.x + 12} y={s.y + 20}>
            {t(`np_side_${s.id}` as Key)}
          </text>
        </g>
      ))}

      {curves.map(({ l, c, side }) => {
        const on = Boolean(focus && (l.from === focus || l.to === focus));
        const off = Boolean(lit && !on);
        const mid = pointOn(c, 0.5);
        return (
          <g key={`${l.from}>${l.to}`} className={`arch-edge ${on ? "lit" : ""} ${off ? "dim" : ""} ${side && !on ? "far" : ""}`}>
            <path d={pathOf(c)} className={`arch-link t-${l.type}`} markerEnd={`url(#${arrow})`} />
            {l.label && showLabels(on) && !side && (
              <g transform={`translate(${r(mid[0])} ${r(mid[1])})`} className="arch-label">
                <rect x={-(l.label.length * 3.1 + 6)} y={-8} width={l.label.length * 6.2 + 12} height={16} rx={8} />
                <text textAnchor="middle" y={3.5}>
                  {l.label}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {architecture.components.map((c) => {
        const b = layout.boxes.get(c.id);
        if (!b) return null;
        const mark = marks?.get(c.id);
        const small = b.lane < 0;
        const nameChars = Math.floor((b.w - 40) / 7.4);
        const techChars = Math.floor((b.w - 22) / 6.2);
        const cls = [
          "arch-node",
          `k-${c.kind}`,
          DASHED.has(c.kind) ? "dashed" : "",
          mark ? "marked" : "",
          focus === c.id ? "focus" : "",
          pinned === c.id ? "pinned" : "",
          lit && !lit.has(c.id) ? "dim" : "",
          flow && lit?.has(c.id) && !focus ? "in-flow" : "",
        ].join(" ");
        return (
          <g
            key={c.id}
            transform={`translate(${r(b.x)} ${r(b.y)})`}
            className={cls}
            onMouseEnter={() => setHover(c.id)}
            onMouseLeave={() => setHover(null)}
            onClick={(e) => {
              e.stopPropagation();
              setPinned(pinned === c.id ? null : c.id);
            }}
          >
            <title>
              {[`${c.name} · ${t(`np_arch_${c.kind}` as Key)}`, c.tech, c.scale, c.note, mark ? `${t("np_archSuggested")}: ${mark.join(", ")}` : ""]
                .filter(Boolean)
                .join("\n")}
            </title>
            <rect width={b.w} height={b.h} rx={8} className="arch-box" />
            <g transform={`translate(${b.w - 24} ${small ? 8 : 9}) scale(0.8)`} className="arch-icon">
              <KindIcon kind={c.kind} />
            </g>
            <text x={12} y={small ? 20 : 22} className="arch-name">
              {clip(c.name, nameChars)}
            </text>
            {c.tech && (
              <text x={12} y={small ? 36 : 39} className="arch-tech">
                {clip(c.tech, techChars)}
              </text>
            )}
            {c.scale && !small && (
              <text x={12} y={56} className="arch-scale">
                {clip(c.scale, techChars)}
              </text>
            )}
            {mark && (
              <g transform={`translate(${b.w - 8} -8)`}>
                <rect x={-mark.join(", ").length * 6 - 12} y={0} width={mark.join(", ").length * 6 + 16} height={16} rx={8} className="arch-mark" />
                <text x={-4} y={12} textAnchor="end" className="arch-mark-text">
                  + {mark.join(", ")}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* The picked flow on top: its steps in order. */}
      {!focus &&
        steps.map((s) => (
          <g key={s.n} className="arch-flow">
            <path d={pathOf(s.c)} markerEnd={`url(#${arrow}-flow)`} />
            <g transform={`translate(${r(s.at[0])} ${r(s.at[1])})`}>
              <circle r={9.5} />
              <text textAnchor="middle" y={3.6}>
                {s.n}
              </text>
            </g>
          </g>
        ))}
    </svg>
  );

  const bar = (
    <div className="row wrap arch-bar">
      <span className="small muted">{t("np_archCount", { n: architecture.components.length, links: architecture.links.length })}</span>
      {flows.length > 0 && (
        <div className="segmented small-seg arch-flows" role="radiogroup" aria-label={t("np_archFlows")}>
          <span className="small muted">{t("np_archFlows")}:</span>
          <button role="radio" aria-checked={!flow} onClick={() => toggleFlow(null)}>
            {t("np_archNoFlow")}
          </button>
          {flows.map((f) => (
            <button key={f.id} role="radio" aria-checked={flow?.id === f.id} onClick={() => toggleFlow(flow?.id === f.id ? null : f.id)}>
              {f.name}
            </button>
          ))}
        </div>
      )}
      <span className="spacer" />
      {!big && (
        <button type="button" className="btn small ghost" onClick={() => setBig(true)}>
          ⤢ {t("np_archEnlarge")}
        </button>
      )}
    </div>
  );

  const below = (
    <>
      {flow && (
        <ol className="arch-steps small">
          {flow.steps.map((s, i) => (
            <li key={i}>
              <span className="arch-step-n">{i + 1}</span>
              <span>
                <strong>{byId.get(s.from)?.name}</strong> → <strong>{byId.get(s.to)?.name}</strong>
                {s.label && <span className="muted"> · {s.label}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="row wrap arch-legend small muted">
        {types.map((type) => (
          <span key={type}>
            <LinkSample type={type} /> {t(`np_link_${type}` as Key)}
          </span>
        ))}
        {architecture.components.some((c) => DASHED.has(c.kind)) && (
          <span>
            <span className="arch-dashed-sample" /> {t("np_archDashed")}
          </span>
        )}
        {architecture.components.some((c) => c.scale) && <span className="arch-scale-legend">{t("np_archScaleLegend")}</span>}
      </div>
    </>
  );

  return (
    <div className="arch-wrap">
      {bar}
      <div className="arch-diagram" role="img" aria-label={t("np_architecture")}>
        {draw(true, `arch-arrow-${uid}`)}
      </div>
      {below}
      {big &&
        createPortal(
          <div className="arch-full" onClick={() => setBig(false)}>
            <div className="arch-full-box" role="dialog" aria-modal="true" aria-label={t("np_architecture")} onClick={(e) => e.stopPropagation()}>
              <div className="row">
                <h3>{t("np_architecture")}</h3>
                <span className="spacer" />
                <button className="icon-btn" onClick={() => setBig(false)} aria-label={t("close")}>
                  ✕
                </button>
              </div>
              {bar}
              <div className="arch-diagram big">{draw(false, `arch-arrow-big-${uid}`)}</div>
              {below}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
