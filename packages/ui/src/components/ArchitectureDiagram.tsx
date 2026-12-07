import type { Architecture, ArchitectureKind } from "@aitrack/core";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n, type Key } from "../i18n.ts";

const NODE_W = 196;
const NODE_H = 60;
const COL_GAP = 96;
const ROW_GAP = 26;
const PAD = 18;
/** How far a wide system may shrink to fit before the box scrolls instead. */
const MIN_SCALE = 0.75;

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** Where a kind of component sits when nothing calls it: clients on the left, third parties on the right. */
const SIDE: Record<ArchitectureKind, "start" | "middle" | "end"> = {
  client: "start",
  edge: "middle",
  service: "middle",
  worker: "middle",
  database: "middle",
  cache: "middle",
  queue: "middle",
  storage: "middle",
  search: "middle",
  external: "end",
};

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
    case "external":
      return (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M1.5 8h13M8 1.5c2 2 2.8 4 2.8 6.5S10 12.5 8 14.5C6 12.5 5.2 10.5 5.2 8S6 3.5 8 1.5" />
        </>
      );
    default:
      return (
        <>
          <rect x="2" y="2" width="12" height="12" rx="2" />
          <path d="M5 6h6M5 9h6M5 12h3" />
        </>
      );
  }
}

type Point = { x: number; y: number };

/**
 * A link's path and where its label sits. A link to the next column is a plain curve; one that jumps
 * over columns runs along a gap free in all of them, so it never passes behind a box it has nothing
 * to do with (and looks like that box's link).
 */
function route(a: Point, b: Point, boxes: Point[]): { d: string; mx: number; my: number } {
  const y1 = a.y + NODE_H / 2;
  const y2 = b.y + NODE_H / 2;
  if (a.x === b.x) {
    const x = a.x + NODE_W;
    return { d: `M${x} ${y1} C${x + 48} ${y1} ${x + 50} ${y2} ${x + 2} ${y2}`, mx: x + 36, my: (y1 + y2) / 2 };
  }
  const dir = b.x > a.x ? 1 : -1;
  const x1 = dir > 0 ? a.x + NODE_W : a.x;
  const x2 = dir > 0 ? b.x - 2 : b.x + NODE_W + 2;
  const lo = Math.min(a.x, b.x);
  const hi = Math.max(a.x, b.x);
  const between = boxes.filter((p) => p.x > lo && p.x < hi);
  if (!between.length) {
    const bend = Math.max(30, Math.abs(x2 - x1) / 2);
    return { d: `M${x1} ${y1} C${x1 + dir * bend} ${y1} ${x2 - dir * bend} ${y2} ${x2} ${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
  }
  const blocked = (y: number) => between.some((p) => y > p.y - 6 && y < p.y + NODE_H + 6);
  const lanes = [y1, y2, ...between.flatMap((p) => [p.y - ROW_GAP / 2, p.y + NODE_H + ROW_GAP / 2])].filter((y) => !blocked(y));
  const lane = lanes.sort((p, q) => Math.abs(p - y1) + Math.abs(p - y2) - (Math.abs(q - y1) + Math.abs(q - y2)))[0] ?? y1;
  const r = COL_GAP / 2;
  return {
    d: `M${x1} ${y1} C${x1 + dir * r} ${y1} ${x1 + dir * r} ${lane} ${x1 + dir * 2 * r} ${lane} L${x2 - dir * 2 * r} ${lane} C${x2 - dir * r} ${lane} ${x2 - dir * r} ${y2} ${x2} ${y2}`,
    mx: (x1 + x2) / 2,
    my: lane,
  };
}

/**
 * The system a plan builds, as boxes and arrows: clients on the left, what they call to the right of
 * them, data stores after the services that use them, third parties last. Hovering a box lights up
 * what it talks to. Components a picked suggestion is about are marked.
 */
export function ArchitectureDiagram({ architecture, marks }: { architecture: Architecture; marks?: Map<string, string[]> }) {
  const { t } = useI18n();
  const [hover, setHover] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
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

  const layout = useMemo(() => {
    const { components, links } = architecture;
    const kind = new Map(components.map((c) => [c.id, c.kind]));
    // Columns: one step right of everything that calls it (cycles stop after a few rounds).
    const rank = new Map(components.map((c) => [c.id, 0]));
    for (let round = 0; round < components.length; round += 1) {
      let changed = false;
      for (const l of links) {
        if (kind.get(l.to) === "client") continue;
        const next = Math.min((rank.get(l.from) ?? 0) + 1, 12);
        if (next > (rank.get(l.to) ?? 0)) {
          rank.set(l.to, next);
          changed = true;
        }
      }
      if (!changed) break;
    }
    for (const c of components) if (SIDE[c.kind] === "start") rank.set(c.id, 0);
    const middleMax = Math.max(0, ...components.filter((c) => SIDE[c.kind] !== "end").map((c) => rank.get(c.id) ?? 0));
    // Third parties in a column of their own, at the end.
    for (const c of components) if (SIDE[c.kind] === "end") rank.set(c.id, middleMax + 1);
    // Columns without boxes go.
    const used = [...new Set(components.map((c) => rank.get(c.id) ?? 0))].sort((a, b) => a - b);
    const column = new Map(components.map((c) => [c.id, used.indexOf(rank.get(c.id) ?? 0)]));
    const columns: string[][] = used.map(() => []);
    for (const c of components) columns[column.get(c.id)!]!.push(c.id);
    // In a column, boxes near the ones that call them (two sweeps).
    const row = new Map<string, number>();
    columns.forEach((col) => col.forEach((id, i) => row.set(id, i)));
    for (let sweep = 0; sweep < 2; sweep += 1) {
      for (const col of columns) {
        const centre = (id: string) => {
          const near = links
            .filter((l) => l.to === id || l.from === id)
            .map((l) => (l.to === id ? l.from : l.to))
            .filter((n) => column.get(n) !== column.get(id));
          return near.length ? near.reduce((s, n) => s + (row.get(n) ?? 0), 0) / near.length : (row.get(id) ?? 0);
        };
        const order = [...col].sort((a, b) => centre(a) - centre(b));
        col.splice(0, col.length, ...order);
        col.forEach((id, i) => row.set(id, i));
      }
    }
    const tallest = Math.max(1, ...columns.map((c) => c.length));
    const height = PAD * 2 + tallest * NODE_H + (tallest - 1) * ROW_GAP;
    const pos = new Map<string, { x: number; y: number }>();
    columns.forEach((col, ci) => {
      const own = col.length * NODE_H + (col.length - 1) * ROW_GAP;
      const top = PAD + (height - PAD * 2 - own) / 2;
      col.forEach((id, ri) =>
        pos.set(id, {
          x: PAD + ci * (NODE_W + COL_GAP),
          y: top + ri * (NODE_H + ROW_GAP),
        }),
      );
    });
    const width = PAD * 2 + columns.length * NODE_W + (columns.length - 1) * COL_GAP;
    return { pos, width, height };
  }, [architecture]);

  const near = useMemo(() => {
    if (!hover) return null;
    const out = new Set([hover]);
    for (const l of architecture.links) {
      if (l.from === hover) out.add(l.to);
      if (l.to === hover) out.add(l.from);
    }
    return out;
  }, [hover, architecture]);

  const boxes = [...layout.pos.values()];
  const draw = (fit: boolean, arrow: string) => (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      // Fits the box it is in; a wide system shrinks a little, then scrolls sideways.
      style={
        fit
          ? {
              width: "100%",
              minWidth: Math.round(layout.width * MIN_SCALE),
              maxWidth: layout.width,
              height: "auto",
            }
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
    >
      <defs>
        <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" className="arch-arrow-head" />
        </marker>
      </defs>
      {architecture.links.map((l) => {
        const a = layout.pos.get(l.from);
        const b = layout.pos.get(l.to);
        if (!a || !b) return null;
        const { d, mx, my } = route(a, b, boxes);
        const lit = near ? near.has(l.from) && near.has(l.to) && (l.from === hover || l.to === hover) : false;
        return (
          <g key={`${l.from}>${l.to}`} className={`arch-link ${lit ? "lit" : near ? "dim" : ""}`}>
            <path d={d} markerEnd={`url(#${arrow})`} />
            {l.label && (
              <g transform={`translate(${mx} ${my})`}>
                <rect x={-(l.label.length * 3.3 + 6)} y={-8} width={l.label.length * 6.6 + 12} height={16} rx={8} className="arch-label-bg" />
                <text textAnchor="middle" y={4} className="arch-label">
                  {l.label}
                </text>
              </g>
            )}
          </g>
        );
      })}
      {architecture.components.map((c) => {
        const p = layout.pos.get(c.id);
        if (!p) return null;
        const mark = marks?.get(c.id);
        return (
          <g
            key={c.id}
            transform={`translate(${p.x} ${p.y})`}
            className={`arch-node k-${c.kind} ${mark ? "marked" : ""} ${hover === c.id ? "hover" : ""} ${near && !near.has(c.id) ? "dim" : ""}`}
            onMouseEnter={() => setHover(c.id)}
            onMouseLeave={() => setHover(null)}
          >
            <title>{[c.name, c.tech, c.note, mark ? `${t("np_archSuggested")}: ${mark.join(", ")}` : ""].filter(Boolean).join("\n")}</title>
            <rect width={NODE_W} height={NODE_H} rx={9} className="arch-box" />
            <rect width={4} height={NODE_H - 16} x={0} y={8} rx={2} className="arch-strip" />
            <g transform="translate(12 9)" className="arch-icon">
              <KindIcon kind={c.kind} />
            </g>
            <text x={34} y={21} className="arch-kind">
              {t(`np_arch_${c.kind}` as Key)}
            </text>
            <text x={12} y={39} className="arch-name">
              {clip(c.name, 24)}
            </text>
            {c.tech && (
              <text x={12} y={53} className="arch-tech">
                {clip(c.tech, 30)}
              </text>
            )}
            {mark && (
              <g transform={`translate(${NODE_W - 10} -8)`}>
                <rect x={-mark.join(", ").length * 6 - 10} y={0} width={mark.join(", ").length * 6 + 14} height={16} rx={8} className="arch-mark" />
                <text x={-3} y={12} textAnchor="end" className="arch-mark-text">
                  + {mark.join(", ")}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );

  return (
    <div className="arch-wrap">
      <div className="row arch-bar">
        <span className="small muted">{t("np_archCount", { n: architecture.components.length, links: architecture.links.length })}</span>
        <span className="spacer" />
        <button type="button" className="btn small ghost" onClick={() => setBig(true)}>
          ⤢ {t("np_archEnlarge")}
        </button>
      </div>
      <div className="arch-diagram" role="img" aria-label={t("np_architecture")}>
        {draw(true, `arch-arrow-${uid}`)}
      </div>
      {big &&
        createPortal(
          <div className="arch-full" onClick={() => setBig(false)}>
            <div className="arch-full-box" role="dialog" aria-modal="true" aria-label={t("np_architecture")} onClick={(e) => e.stopPropagation()}>
              <div className="row">
                <h3>{t("np_architecture")}</h3>
                <span className="small muted">
                  {t("np_archCount", {
                    n: architecture.components.length,
                    links: architecture.links.length,
                  })}
                </span>
                <span className="spacer" />
                <button className="icon-btn" onClick={() => setBig(false)} aria-label="close">
                  ✕
                </button>
              </div>
              <div className="arch-diagram big">{draw(false, `arch-arrow-big-${uid}`)}</div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
