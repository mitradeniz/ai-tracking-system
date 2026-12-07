import { useMemo, useState } from "react";
import { useI18n } from "../i18n.ts";

/** A planned task, as the diagram draws it. */
export interface DiagramTask {
  id: string;
  title: string;
  agent: string;
  dependsOn: string[];
  estimateDays?: number;
  /** Added from a suggestion the person picked. */
  suggestion?: boolean;
}

export interface DiagramChat {
  id: string;
  name: string;
  tool?: string | null;
}

const NODE_W = 176;
const NODE_H = 46;
const COL_GAP = 46;
const ROW_GAP = 10;
const LANE_PAD = 12;
const LABEL_W = 128;

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/**
 * The plan as a picture before it is saved: one lane per chat, tasks from left to right in the
 * order they can start (a task stands right of everything it waits for), arrows for what waits for
 * what. Tasks added from suggestions are dashed. Hovering a task lights up what it waits for and
 * what waits for it.
 */
export function PlanDiagram({ chats, tasks }: { chats: DiagramChat[]; tasks: DiagramTask[] }) {
  const { t } = useI18n();
  const [hover, setHover] = useState<string | null>(null);

  const layout = useMemo(() => {
    const byId = new Map(tasks.map((x) => [x.id, x]));
    // How far right a task stands: one step after the furthest task it waits for.
    const layer = new Map<string, number>();
    const depth = (id: string, seen: Set<string>): number => {
      const known = layer.get(id);
      if (known !== undefined) return known;
      if (seen.has(id)) return 0;
      seen.add(id);
      const deps = (byId.get(id)?.dependsOn ?? []).filter((d) => byId.has(d));
      const n = deps.length ? Math.max(...deps.map((d) => depth(d, seen))) + 1 : 0;
      layer.set(id, n);
      return n;
    };
    for (const x of tasks) depth(x.id, new Set());
    // Lanes: the chats in order, then any chat a task names that is not in the list.
    const laneIds = [...chats.map((c) => c.id), ...new Set(tasks.map((x) => x.agent).filter((a) => !chats.some((c) => c.id === a)))];
    const cells = new Map<string, DiagramTask[]>();
    for (const x of tasks) {
      const k = `${x.agent}\u0000${layer.get(x.id) ?? 0}`;
      cells.set(k, [...(cells.get(k) ?? []), x]);
    }
    const columns = Math.max(1, ...[...layer.values()].map((n) => n + 1));
    const pos = new Map<string, { x: number; y: number }>();
    const lanes: Array<{ id: string; y: number; h: number }> = [];
    let y = 0;
    for (const lane of laneIds) {
      let rows = 1;
      for (let c = 0; c < columns; c += 1) rows = Math.max(rows, cells.get(`${lane}\u0000${c}`)?.length ?? 0);
      const h = rows * NODE_H + (rows - 1) * ROW_GAP + LANE_PAD * 2;
      for (let c = 0; c < columns; c += 1) {
        (cells.get(`${lane}\u0000${c}`) ?? []).forEach((x, i) => {
          pos.set(x.id, { x: LABEL_W + c * (NODE_W + COL_GAP), y: y + LANE_PAD + i * (NODE_H + ROW_GAP) });
        });
      }
      lanes.push({ id: lane, y, h });
      y += h;
    }
    const width = LABEL_W + columns * (NODE_W + COL_GAP);
    return { pos, lanes, width, height: Math.max(y, 60), columns };
  }, [chats, tasks]);

  const related = useMemo(() => {
    if (!hover) return null;
    const out = new Set<string>([hover]);
    for (const x of tasks) {
      if (x.id === hover) for (const d of x.dependsOn) out.add(d);
      if (x.dependsOn.includes(hover)) out.add(x.id);
    }
    return out;
  }, [hover, tasks]);

  if (!tasks.length) return null;
  const chatOf = new Map(chats.map((c) => [c.id, c]));
  const edges = tasks.flatMap((x) => x.dependsOn.filter((d) => layout.pos.has(d)).map((d) => ({ from: d, to: x.id })));

  return (
    <div className="plan-diagram" role="img" aria-label={t("np_diagram")}>
      <svg width={layout.width} height={layout.height + 8} viewBox={`0 0 ${layout.width} ${layout.height + 8}`}>
        <defs>
          <marker id="plan-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" className="plan-arrow-head" />
          </marker>
        </defs>
        {layout.lanes.map((lane, i) => (
          <g key={lane.id}>
            <rect x={0} y={lane.y} width={layout.width} height={lane.h} className={`plan-lane ${i % 2 ? "odd" : ""}`} />
            <text x={10} y={lane.y + 22} className="plan-lane-name">
              {clip(chatOf.get(lane.id)?.name ?? lane.id, 16)}
            </text>
            {chatOf.get(lane.id)?.tool && (
              <text x={10} y={lane.y + 38} className="plan-lane-tool">
                {chatOf.get(lane.id)!.tool}
              </text>
            )}
          </g>
        ))}
        {edges.map(({ from, to }) => {
          const a = layout.pos.get(from)!;
          const b = layout.pos.get(to)!;
          const x1 = a.x + NODE_W;
          const y1 = a.y + NODE_H / 2;
          const x2 = b.x - 2;
          const y2 = b.y + NODE_H / 2;
          const mid = Math.max(24, (x2 - x1) / 2);
          const lit = related ? related.has(from) && related.has(to) && (from === hover || to === hover) : false;
          return (
            <path
              key={`${from}>${to}`}
              d={`M${x1} ${y1} C${x1 + mid} ${y1} ${x2 - mid} ${y2} ${x2} ${y2}`}
              className={`plan-edge ${lit ? "lit" : related ? "dim" : ""}`}
              markerEnd="url(#plan-arrow)"
            />
          );
        })}
        {tasks.map((x) => {
          const p = layout.pos.get(x.id);
          if (!p) return null;
          const dim = related && !related.has(x.id);
          return (
            <g
              key={x.id}
              className={`plan-node ${x.suggestion ? "suggested" : ""} ${hover === x.id ? "hover" : ""} ${dim ? "dim" : ""}`}
              transform={`translate(${p.x} ${p.y})`}
              onMouseEnter={() => setHover(x.id)}
              onMouseLeave={() => setHover(null)}
            >
              <title>{`${x.id} · ${x.title}${x.dependsOn.length ? `\n${t("dependsOn")}: ${x.dependsOn.join(", ")}` : ""}${x.estimateDays ? `\n≈ ${x.estimateDays} ${t("np_days")}` : ""}`}</title>
              <rect width={NODE_W} height={NODE_H} rx={7} />
              <text x={9} y={17} className="plan-node-id">
                {clip(x.id, 22)}
                {x.estimateDays ? ` · ${x.estimateDays}${t("np_daysShort")}` : ""}
              </text>
              <text x={9} y={34} className="plan-node-title">
                {clip(x.title, 27)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
