// SVG 2D plan renderer: grid, walls (with thickness), door swing arcs, window
// symbols, live dimension labels in metres, room names + areas, selection
// highlight, hit-testing (click / pinch-tap), drag-to-move with snap, and
// wheel/keyboard pan+zoom. An optional three.js overlay extrudes the walls to
// 3D as a *view* (not a second editor). Implements the generic ViewportHandle.

import { filterLayers, isLayerId, type LayerId } from '../cad/layers';
import type { MaterialPlan } from '../cad/materials';
import type { ExtrudeView, WalkStep } from './extrude3d';
import type { ModeController, ViewportHandle } from '../core/controller';
import { createToolController, type OverlayDraw, type ToolContext } from '../core/tools';
import { createFullscreenControl, createPalette, createTrash } from '../core/palette';
import {
  copySelected,
  createPlanTools,
  deleteSelected,
  duplicateSelected,
  flipSelected,
  nudgeSelected,
  paletteItems,
  pasteClipboard,
  rotateSelected,
} from './tools';
import { createPropsPanel } from './propsPanel';
import { fixtureHandlePoint, fixturePolygon, tempDims, tempDimEditOp, toggleSelection } from './editing';
import { pickPlan, DEFAULT_AIM_RADIUS_PX } from './hitTest';
import { fixtureSpec, fixtureSymbol, fixtureLocalToWorld } from './fixtures';
import { setPlanCursor } from './ruleParser';
import {
  pointAlong,
  roomCentroid,
  roomArea,
  wallLength,
  wallNormal,
  planBounds,
  mmToMetresLabel,
  mm2ToM2Label,
  type PlanDoc,
  type Point,
  type Wall,
} from './doc';
import { GRID_MM } from './snap';
import { roomLabelLayout } from './roomLabels';

const SVG = 'http://www.w3.org/2000/svg';
const WALL_HEIGHT_MM = 2500;

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export function createPlanRenderer(
  container: HTMLElement,
  controller: ModeController,
  onSelect: (id: string | null) => void,
): ViewportHandle {
  const svg = el('svg', { width: '100%', height: '100%', class: 'plan-svg', 'aria-hidden': 'true' });
  svg.style.display = 'block';
  svg.style.touchAction = 'none';
  container.appendChild(svg);

  // View transform: screen = (origin + world * [scale, -scale]). px per mm.
  let scale = 0.08;
  let originX = 0;
  let originY = 0;
  let fitted = false;
  // Bounds signature captured at the last fit, so a geometry edit that changes
  // the overall size re-fits automatically (see render()).
  let fitSig: string | null = null;

  const hidden = new Set<LayerId>();
  const doc = (): PlanDoc => filterLayers(controller.snapshot() as PlanDoc, hidden);
  const toScreen = (p: Point) => ({ x: originX + p.x * scale, y: originY - p.y * scale });
  function toWorld(clientX: number, clientY: number): Point {
    const rect = svg.getBoundingClientRect();
    return { x: (clientX - rect.left - originX) / scale, y: -(clientY - rect.top - originY) / scale };
  }

  /** Signature of the current plan bounds (rounded), for change detection. */
  function boundsSig(): string {
    const b = planBounds(doc());
    if (!b) return 'none';
    const r = (n: number) => Math.round(n / 10);
    return `${r(b.min.x)},${r(b.min.y)},${r(b.max.x)},${r(b.max.y)}`;
  }

  // Hand edit: a comfortable fist stroke (150–250 px) should be 2–3 m, so the
  // plan is held between 60 and 80 px per metre, with only the palette and
  // the hand banner / bar kept clear. Larger plans overflow and are panned.
  let handFit = false;
  /** The view was zoomed / panned by hand while hand fit was on. */
  let handView = false;
  const HAND_SCALE = { min: 0.06, max: 0.08 };
  function handInsets(): { left: number; top: number; right: number; bottom: number } {
    const host = container.getBoundingClientRect();
    const pal = (container.querySelector('.mc-palette') as HTMLElement | null)?.getBoundingClientRect();
    return { left: pal && pal.width > 8 ? pal.right - host.left + 12 : 16, top: 16, right: 16, bottom: 44 };
  }

  /** On-screen px per drawing px: the canvas camera scales the board (an
   *  overview, a reload while zoomed out), the drawing is laid out at 1:1. */
  function screenPerLayout(rect: DOMRect): number {
    const w = svg.clientWidth;
    const k = w > 0 && rect.width > 0 ? rect.width / w : 1;
    return Number.isFinite(k) && k > 0.01 ? k : 1;
  }

  function fitView(o: { whole?: boolean } = {}): void {
    fitSig = boundsSig();
    const b = planBounds(doc());
    const rect = svg.getBoundingClientRect();
    // Fit in the drawing's own px (not the camera-scaled screen px): a fit
    // made while the canvas is zoomed out stays right once it is focused.
    const k = screenPerLayout(rect);
    const raw = handFit ? handInsets() : overlayInsets();
    const inset = { left: raw.left / k, top: raw.top / k, right: raw.right / k, bottom: raw.bottom / k };
    const W = Math.max(120, ((rect.width / k) || 800) - inset.left - inset.right);
    const H = Math.max(120, ((rect.height / k) || 600) - inset.top - inset.bottom);
    if (!b) {
      scale = 0.08;
      originX = inset.left + W / 2;
      originY = inset.top + H / 2;
      return;
    }
    // Fit the plan PLUS the drawn annotations: the overall outer dimensions sit
    // OUT (900 mm) beyond the min.x / min.y edges with a label beyond that, so
    // reserve that band (+label headroom) on those two sides and a little
    // breathing room on the others — otherwise the bottom "8.00 m" dimension and
    // its label clip at the viewport edge after zoom-to-fit.
    const pad = handFit ? 400 : 700; // breathing room (mm)
    const band = 900; // outer-dimension offset (matches OUT in render())
    const label = handFit ? 350 : 650; // headroom for the dimension text at fit scale (mm)
    const minX = b.min.x - band - label;
    const minY = b.min.y - band - label;
    const maxX = b.max.x + pad;
    const maxY = b.max.y + pad;
    const w = maxX - minX;
    const h = maxY - minY;
    scale = Math.min(W / w, H / h, 0.3);
    const fitScale = scale;
    // Hand edit holds walls big enough to point at; a whole-plan fit (after a
    // spoken edit) shows every room instead.
    if (handFit && !o.whole) scale = Math.max(HAND_SCALE.min, Math.min(HAND_SCALE.max, scale));
    // Held above the fit (the plan overflows): centre the walls themselves,
    // not the outer-dimension band around them.
    const tight = handFit && scale > fitScale;
    const cx = tight ? (b.min.x + b.max.x) / 2 : (minX + maxX) / 2;
    const cy = tight ? (b.min.y + b.max.y) / 2 : (minY + maxY) / 2;
    originX = inset.left + W / 2 - cx * scale;
    originY = inset.top + H / 2 + cy * scale;
  }

  /** Keep the plan in the visible hole, not under the brand island or docks. */
  function overlayInsets(): { left: number; top: number; right: number; bottom: number } {
    const host = container.getBoundingClientRect();
    const cover = (sel: string): DOMRect | null => {
      const e = (container.querySelector(sel) || document.querySelector(sel)) as HTMLElement | null;
      if (!e || e.hidden || e.classList.contains('is-collapsed')) return null;
      const r = e.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return null;
      if (r.right < host.left + 8 || r.left > host.right - 8 || r.bottom < host.top + 8 || r.top > host.bottom - 8) return null;
      return r;
    };
    let left = 16, top = 16, right = 16, bottom = 16;
    const bump = (r: DOMRect | null) => {
      if (!r) return;
      const toLeft = r.right - host.left;
      const toRight = host.right - r.left;
      const toTop = r.bottom - host.top;
      const toBottom = host.bottom - r.top;
      const xs = [toLeft, toRight], ys = [toTop, toBottom];
      // Grow the nearest edge so the room sits in the remaining hole.
      if (Math.min(...xs) <= Math.min(...ys)) {
        if (toLeft <= toRight) left = Math.max(left, toLeft + 12);
        else right = Math.max(right, toRight + 12);
      } else {
        if (toTop <= toBottom) top = Math.max(top, toTop + 12);
        else bottom = Math.max(bottom, toBottom + 12);
      }
    };
    bump(cover('#statusbar'));
    bump(cover('#topbar'));
    bump(cover('.mc-palette'));
    bump(cover('#zoom-island'));
    bump(cover('#btn-panel-chip'));
    bump(cover('#panel'));
    bump(cover('.mc-copilot'));
    bump(cover('.mc-props.is-expanded'));
    bump(cover('.mc-trash'));
    // Floor so docks never leave a sliver even if query fails mid-layout.
    // The phone shell has no docks over the board: fit the plan to the board.
    if (container.closest('.mc-phone-simple')) return { left, top, right, bottom };
    top = Math.max(top, 72);
    bottom = Math.max(bottom, 148);
    return { left, top, right, bottom };
  }

  // ---- hit-testing (doors/windows, fixture slack, optional magnet radius) ----
  let hoveredId: string | null = null;

  function aimAt(clientX: number, clientY: number, radiusPx = 0) {
    const hit = pickPlan(doc(), toWorld(clientX, clientY), scale, radiusPx / Math.max(scale, 1e-6));
    if (!hit) return { clientX, clientY, id: null as string | null };
    const s = toScreen(hit.point);
    const rect = svg.getBoundingClientRect();
    return { clientX: rect.left + s.x, clientY: rect.top + s.y, id: hit.id as string | null };
  }

  function pick(clientX: number, clientY: number): string | null {
    return aimAt(clientX, clientY, 0).id;
  }

  function setHovered(id: string | null): void {
    if (id === hoveredId) return;
    hoveredId = id;
    render();
  }

  function dedupeLoop(wallIds: string[], d: PlanDoc): Point[] {
    // Rough polygon for hit-testing: unique endpoints in loop order.
    const pts: Point[] = [];
    const push = (p: Point) => {
      if (!pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1)) pts.push(p);
    };
    for (const id of wallIds) {
      const w = d.walls.find((x) => x.id === id);
      if (w) {
        push(w.a);
        push(w.b);
      }
    }
    return pts;
  }

  // ---- shared tool framework (palette, trash, fullscreen, props) ----
  // All mutations route through ctx.apply → controller.applyOp (validated,
  // undoable). Mouse events and pinch-derived ViewportHandle calls converge on
  // the same ToolController, so every tool works hands-free.
  let overlayDraw: ((ov: OverlayDraw) => void) | null = null;

  const status = document.createElement('div');
  status.className = 'mc-status';
  status.setAttribute('role', 'status');
  container.appendChild(status);
  let hintHide: ReturnType<typeof setTimeout> | undefined;
  let hintFade: ReturnType<typeof setTimeout> | undefined;
  function showHint(text: string, opts: { sticky?: boolean } = {}): void {
    status.textContent = text;
    status.classList.remove('is-fading');
    if (hintHide) clearTimeout(hintHide);
    if (hintFade) clearTimeout(hintFade);
    if (!text || opts.sticky) return;
    hintHide = setTimeout(() => {
      status.classList.add('is-fading');
      hintFade = setTimeout(() => {
        status.textContent = '';
        status.classList.remove('is-fading');
      }, 500);
    }, 2600);
  }

  const trash = createTrash(container);

  const ctx: ToolContext = {
    apply(op) {
      const r = controller.applyOp(op);
      if (r.ok) {
        onSelect(controller.selectedId());
        render();
      } else if (r.error) {
        showHint(r.error, { sticky: true });
      }
      return r;
    },
    toWorld: (x, y) => toWorld(x, y),
    toScreen(p) {
      const rect = svg.getBoundingClientRect();
      const s = toScreen(p);
      return { x: s.x + rect.left, y: s.y + rect.top };
    },
    scale: () => scale,
    pick,
    select(id) {
      if (id) {
        controller.selectId(id);
        onSelect(id);
      }
    },
    selectedId: () => controller.selectedId(),
    snapshot: () => doc(),
    render: () => render(),
    setOverlay(draw) {
      overlayDraw = draw;
      render();
    },
    setStatus(text) {
      showHint(text);
    },
    overTrash: (x, y) => trash.isOver(x, y),
    setTrashHover: (on) => trash.setHover(on),
  };

  const tools = createPlanTools(ctx);
  const toolCtl = createToolController(tools, {
    defaultId: 'select',
    onToolChange(id) {
      palette.setActive(id);
      showHint(tools.find((t) => t.id === id)?.hint ?? '');
    },
  });
  const palette = createPalette(container, paletteItems(tools), {
    onArm: (id) => toolCtl.activate(id),
    onPlaceStart: (id, x, y) => toolCtl.beginPlace(id, { x, y, source: 'mouse' }),
  });
  const fsCtl = createFullscreenControl(container, container, (hint) => {
    showHint(hint);
  });
  const propsPanel = createPropsPanel(container, {
    apply: (op) => ctx.apply(op),
    snapshot: () => doc(),
    selectedId: () => controller.selectedId(),
    actions: {
      rotate: () => rotateSelected(ctx),
      duplicate: () => duplicateSelected(ctx),
      remove: () => deleteSelected(ctx),
    },
  });
  palette.setActive('select');
  showHint(tools[0].hint ?? '');

  /** Overlay helpers for the active tool (client px → svg-local px). */
  function makeOverlay(g: SVGGElement): OverlayDraw {
    const rect = svg.getBoundingClientRect();
    const lx = (v: number) => v - rect.left;
    const ly = (v: number) => v - rect.top;
    return {
      line(a, b, color = '#2563eb', width = 2, dash) {
        const ln = el('line', { x1: lx(a.x), y1: ly(a.y), x2: lx(b.x), y2: ly(b.y), stroke: color, 'stroke-width': width, 'stroke-linecap': 'round' });
        if (dash) ln.setAttribute('stroke-dasharray', dash);
        g.appendChild(ln);
      },
      dot(p, color = '#2563eb', r = 4) {
        g.appendChild(el('circle', { cx: lx(p.x), cy: ly(p.y), r, fill: color, stroke: '#ffffff', 'stroke-width': 1.5 }));
      },
      label(p, text, color = '#1f2937') {
        const t = textNode(lx(p.x), ly(p.y), text, 12, color, 'middle');
        t.setAttribute('paint-order', 'stroke');
        t.setAttribute('stroke', '#ffffff');
        t.setAttribute('stroke-width', '3');
        g.appendChild(t);
      },
      rect(a, b, stroke = '#2563eb', fill = 'none') {
        g.appendChild(el('rect', {
          x: Math.min(lx(a.x), lx(b.x)),
          y: Math.min(ly(a.y), ly(b.y)),
          width: Math.abs(a.x - b.x),
          height: Math.abs(a.y - b.y),
          stroke, fill, 'stroke-width': 1.5, 'stroke-dasharray': '6 4',
        }));
      },
    };
  }

  // ---- inline numeric editor for temporary dimensions ----
  let dimEditor: HTMLInputElement | null = null;
  function openInlineEditor(clientX: number, clientY: number, initialMm: number, commit: (v: number) => void): void {
    dimEditor?.remove();
    const rect = container.getBoundingClientRect();
    const inp = document.createElement('input');
    dimEditor = inp;
    inp.type = 'number';
    inp.className = 'mc-dim-edit';
    inp.value = String(Math.round(initialMm));
    inp.title = 'mm — Enter applies, Esc cancels';
    inp.style.cssText =
      `position:absolute;left:${clientX - rect.left - 44}px;top:${clientY - rect.top - 14}px;` +
      'width:88px;z-index:40;font-size:12px;padding:2px 4px;border:1px solid #2563eb;border-radius:4px;';
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      inp.remove();
      if (dimEditor === inp) dimEditor = null;
      container.focus({ preventScroll: true });
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const v = Number(inp.value);
        close();
        if (Number.isFinite(v)) commit(v);
      } else if (e.key === 'Escape') close();
    });
    inp.addEventListener('blur', close);
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    container.appendChild(inp);
    inp.focus();
    inp.select();
  }

  // ---- inline TEXT editor (Text tool place + double-click edit) ----
  let textEditor: HTMLInputElement | null = null;
  function openTextEditor(clientX: number, clientY: number, initial: string, commit: (text: string) => void): void {
    textEditor?.remove();
    const rect = container.getBoundingClientRect();
    const inp = document.createElement('input');
    textEditor = inp;
    inp.type = 'text';
    inp.className = 'mc-text-edit';
    inp.value = initial;
    inp.placeholder = 'Label…';
    inp.title = 'Enter applies, Esc cancels';
    inp.style.cssText =
      `position:absolute;left:${clientX - rect.left - 60}px;top:${clientY - rect.top - 12}px;` +
      'width:140px;z-index:40;font-size:13px;padding:2px 4px;border:1px solid #2563eb;border-radius:4px;';
    let done = false;
    const close = (apply: boolean) => {
      if (done) return;
      done = true;
      const v = inp.value;
      inp.remove();
      if (textEditor === inp) textEditor = null;
      container.focus({ preventScroll: true });
      if (apply) commit(v);
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') close(true);
      else if (e.key === 'Escape') close(false);
    });
    inp.addEventListener('blur', () => close(true));
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    container.appendChild(inp);
    inp.focus();
    inp.select();
  }
  ctx.editText = openTextEditor;

  // ---- rendering ----
  /** B-028: a wall chain mid-way must not be reframed under the next click
   *  (the add_wall of each segment changes the bounds). toolCtl is created
   *  above, but guard the very first renders anyway. */
  function toolChainBusy(): boolean {
    try { return toolCtl.active().busy?.() ?? false; } catch { return false; }
  }
  function render(): void {
    if (!fitted) {
      fitView();
      fitted = true;
    } else if (!handFit && !toolBusy && !liveGesture && !panning && !toolChainBusy() && boundsSig() !== fitSig) {
      // A discrete edit (voice/text/keyboard) changed the overall size — reframe
      // so the result stays fully visible (e.g. stretching the shared wall to
      // 4 m makes the plan taller). Guarded against in-progress drag/pan so a
      // live gesture is never yanked out from under the user.
      fitView();
    }
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const d = doc();
    const rect = svg.getBoundingClientRect();
    const W = rect.width || 800;
    const H = rect.height || 600;

    drawGrid(W, H);

    const isSel = (id: string): boolean =>
      d.selectedIds?.length ? d.selectedIds.includes(id) : id === d.selectedId;
    const isHover = (id: string): boolean => !!hoveredId && id === hoveredId && !isSel(id);

    // Room fills + labels.
    for (const room of d.rooms) {
      const pts = dedupeLoop(room.wallIds, d);
      if (pts.length >= 3) {
        const poly = el('polygon', {
          points: pts.map((p) => { const s = toScreen(p); return `${s.x},${s.y}`; }).join(' '),
          fill: isSel(room.id) ? '#dbeafe' : isHover(room.id) ? '#fef3c7' : '#f1f5f9',
          stroke: 'none',
        });
        svg.appendChild(poly);
      }
      const c = roomCentroid(room, d);
      if (c) {
        const sc = toScreen(c);
        // Sized to the room on screen: a small room gets a smaller name and
        // no area line, so neighbours' labels never run together.
        const sp = pts.length >= 3 ? pts.map(toScreen) : [];
        const bw = sp.length ? Math.max(...sp.map((p) => p.x)) - Math.min(...sp.map((p) => p.x)) : Infinity;
        const bh = sp.length ? Math.max(...sp.map((p) => p.y)) - Math.min(...sp.map((p) => p.y)) : Infinity;
        const area = mm2ToM2Label(roomArea(room, d));
        const L = roomLabelLayout(room.name, area, bw, bh);
        if (L.showName) svg.appendChild(textNode(sc.x, sc.y + L.nameDy, room.name, L.nameSize, '#334155', 'middle'));
        if (L.showArea) svg.appendChild(textNode(sc.x, sc.y + L.areaDy, area, L.areaSize, '#64748b', 'middle'));
      }
    }

    // Walls (no per-wall length labels — they clutter the drawing and sit on
    // door arcs; dimensions are shown separately for the selection + explicit
    // dims + overall outer size below).
    for (const w of d.walls) {
      const a = toScreen(w.a);
      const b = toScreen(w.b);
      const selected = isSel(w.id);
      const hover = isHover(w.id);
      svg.appendChild(el('line', {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        stroke: selected ? '#2563eb' : hover ? '#f59e0b' : '#1f2937',
        'stroke-width': Math.max(2, w.thickness * scale) + (hover ? 2 : 0),
        'stroke-linecap': 'round',
      }));
    }

    // Openings.
    for (const o of d.openings) {
      const wall = d.walls.find((x) => x.id === o.wallId);
      if (!wall) continue;
      const start = pointAlong(wall, o.offset);
      const end = pointAlong(wall, o.offset + o.width);
      const sa = toScreen(start);
      const sb = toScreen(end);
      // White gap over the wall.
      svg.appendChild(el('line', {
        x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y,
        stroke: '#ffffff', 'stroke-width': Math.max(2, wall.thickness * scale + 1),
      }));
      if (o.kind === 'door') {
        const hinge = o.swing === 'right' ? end : start;
        const leafFar = o.swing === 'right' ? start : end;
        const n = wallNormal(wall);
        const open = { x: hinge.x + n.x * o.width, y: hinge.y + n.y * o.width };
        const sh = toScreen(hinge);
        const sOpen = toScreen(open);
        svg.appendChild(el('line', { x1: sh.x, y1: sh.y, x2: sOpen.x, y2: sOpen.y, stroke: '#2563eb', 'stroke-width': 1.5 }));
        const r = o.width * scale;
        const far = toScreen(leafFar);
        svg.appendChild(el('path', {
          d: `M ${sOpen.x} ${sOpen.y} A ${r} ${r} 0 0 1 ${far.x} ${far.y}`,
          fill: 'none', stroke: '#93c5fd', 'stroke-width': 1,
        }));
      } else if (o.kind === 'window') {
        svg.appendChild(el('line', { x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y, stroke: '#0ea5e9', 'stroke-width': 2 }));
      } else {
        // Plain opening: thin jamb ticks at either end of the gap.
        svg.appendChild(el('line', { x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y, stroke: '#f59e0b', 'stroke-width': 1, 'stroke-dasharray': '4 3' }));
      }
      if (isSel(o.id) || isHover(o.id)) {
        svg.appendChild(el('line', {
          x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y,
          stroke: isSel(o.id) ? '#2563eb' : '#f59e0b',
          'stroke-width': Math.max(4, wall.thickness * scale + 4),
          'stroke-opacity': 0.35, 'stroke-linecap': 'round',
        }));
      }
    }

    // Components (stairs, columns, furniture, sanitary): footprint + the proper
    // 2D architectural symbol from the catalogue; the single selected one gets a
    // rotate handle (drag snaps to 15°).
    for (const f of d.fixtures) {
      const spec = fixtureSpec(f.kind);
      const selected = isSel(f.id);
      const hover = isHover(f.id);
      const stroke = selected ? '#2563eb' : hover ? '#f59e0b' : '#b45309';
      const fill = selected ? 'rgba(37,99,235,0.12)' : hover ? 'rgba(245,158,11,0.16)' : 'rgba(180,83,9,0.07)';
      if (spec.outline === 'round') {
        const c0 = toScreen({ x: f.x, y: f.y });
        svg.appendChild(el('circle', { cx: c0.x, cy: c0.y, r: (Math.min(f.w, f.d) / 2) * scale, fill, stroke, 'stroke-width': selected ? 2 : 1.2 }));
      } else {
        const pts = fixturePolygon(f).map((p) => toScreen(p));
        svg.appendChild(el('polygon', {
          points: pts.map((p) => `${p.x},${p.y}`).join(' '), fill, stroke, 'stroke-width': selected ? 2 : 1.2,
        }));
      }
      // Interior symbol detail (mm → world → screen).
      const sym = selected ? '#1d4ed8' : '#b45309';
      for (const prim of fixtureSymbol(f)) {
        if (prim.t === 'line') {
          const a = toScreen(fixtureLocalToWorld(f, prim.a));
          const b = toScreen(fixtureLocalToWorld(f, prim.b));
          svg.appendChild(el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: sym, 'stroke-width': 1 }));
        } else if (prim.t === 'circle') {
          const cc = toScreen(fixtureLocalToWorld(f, prim.c));
          svg.appendChild(el('circle', { cx: cc.x, cy: cc.y, r: prim.r * scale, fill: 'none', stroke: sym, 'stroke-width': 1 }));
        } else {
          const wp = prim.pts.map((p) => toScreen(fixtureLocalToWorld(f, p)));
          const n = prim.close === false ? wp.length - 1 : wp.length;
          for (let i = 0; i < n; i++) {
            const a = wp[i];
            const b = wp[(i + 1) % wp.length];
            svg.appendChild(el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: sym, 'stroke-width': 1 }));
          }
        }
      }
      const c = toScreen({ x: f.x, y: f.y });
      if (selected && d.selectedIds.length === 1) {
        const h = toScreen(fixtureHandlePoint(f, 30 / scale));
        svg.appendChild(el('line', { x1: c.x, y1: c.y, x2: h.x, y2: h.y, stroke: '#2563eb', 'stroke-width': 1, 'stroke-dasharray': '3 3' }));
        svg.appendChild(el('circle', { cx: h.x, cy: h.y, r: 6, fill: '#ffffff', stroke: '#2563eb', 'stroke-width': 2 }));
      }
    }

    // Text annotations.
    for (const t of d.texts) {
      const c = toScreen({ x: t.x, y: t.y });
      const selected = isSel(t.id);
      const hover = isHover(t.id);
      const node = textNode(c.x, c.y, t.text, Math.max(9, t.size * scale), selected ? '#1d4ed8' : hover ? '#d97706' : '#334155', 'middle');
      node.setAttribute('data-text-id', t.id);
      node.style.cursor = 'text';
      svg.appendChild(node);
      if (selected) {
        node.setAttribute('paint-order', 'stroke');
        node.setAttribute('stroke', 'rgba(37,99,235,0.18)');
        node.setAttribute('stroke-width', '4');
      }
    }

    // Endpoint handles on the selected wall (drag with the Select tool).
    const selWall = d.selectedIds.length <= 1 ? d.walls.find((w) => w.id === d.selectedId) : undefined;
    if (selWall) {
      for (const endPt of [selWall.a, selWall.b]) {
        const s = toScreen(endPt);
        svg.appendChild(el('rect', {
          x: s.x - 5, y: s.y - 5, width: 10, height: 10,
          fill: '#ffffff', stroke: '#2563eb', 'stroke-width': 2,
        }));
      }
    }

    // Dimensions. We deliberately do NOT label every wall: only the explicit
    // dims (d.dims), the current selection, and the overall outer size. Each dim
    // offsets OUTSIDE the wall (away from the plan centre) with witness lines, so
    // the label never sits on the wall or a door arc.
    const bounds = planBounds(d);
    const centre = bounds
      ? { x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2 }
      : { x: 0, y: 0 };

    /** Aligned dimension between two world points, offset to the side of the
     *  segment facing away from the plan centre. `onEdit` makes the label a
     *  click target that opens the inline value editor (temporary dims). */
    function drawSegDim(
      pa: Point,
      pb: Point,
      gap: number,
      valueMm: number,
      color: string,
      labelColor: string,
      onEdit?: (clientX: number, clientY: number) => void,
    ): void {
      const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      if (len < 1) return;
      const dir = { x: (pb.x - pa.x) / len, y: (pb.y - pa.y) / len };
      let n = { x: -dir.y, y: dir.x };
      const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
      if ((mid.x - centre.x) * n.x + (mid.y - centre.y) * n.y < 0) n = { x: -n.x, y: -n.y };
      const a = { x: pa.x + n.x * gap, y: pa.y + n.y * gap };
      const b = { x: pb.x + n.x * gap, y: pb.y + n.y * gap };
      const sa = toScreen(a);
      const sb = toScreen(b);
      const wa = toScreen(pa);
      const wb = toScreen(pb);
      svg.appendChild(el('line', { x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y, stroke: color, 'stroke-width': 1 }));
      svg.appendChild(el('line', { x1: wa.x, y1: wa.y, x2: sa.x, y2: sa.y, stroke: color, 'stroke-width': 0.75 }));
      svg.appendChild(el('line', { x1: wb.x, y1: wb.y, x2: sb.x, y2: sb.y, stroke: color, 'stroke-width': 0.75 }));
      const m = { x: (sa.x + sb.x) / 2, y: (sa.y + sb.y) / 2 };
      const ns = { x: n.x * scale, y: -n.y * scale };
      const label = textNode(m.x + ns.x * 10, m.y - ns.y * 10 - 2, mmToMetresLabel(valueMm), 12, labelColor, 'middle');
      if (onEdit) {
        label.setAttribute('text-decoration', 'underline');
        label.setAttribute('pointer-events', 'all');
        label.style.cursor = 'pointer';
        label.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onEdit(e.clientX, e.clientY);
        });
      }
      svg.appendChild(label);
    }

    const drawWallDim = (wall: Wall, color: string, labelColor: string, onEdit?: (x: number, y: number) => void): void =>
      drawSegDim(wall.a, wall.b, wall.thickness / 2 + 350, wallLength(wall), color, labelColor, onEdit);

    const dimmed = new Set(d.dims.map((dm) => dm.wallId).filter(Boolean));
    for (const dim of d.dims) {
      const wall = d.walls.find((x) => x.id === dim.wallId);
      if (wall) drawWallDim(wall, '#16a34a', '#15803d');
      else if (dim.a && dim.b)
        drawSegDim(dim.a, dim.b, 250, Math.hypot(dim.b.x - dim.a.x, dim.b.y - dim.a.y), '#16a34a', '#15803d');
    }

    // Revit-style temporary dimensions for the (single) selection: a wall shows
    // its editable length; a door/window shows editable distances from both
    // wall ends. Clicking the underlined value opens an inline editor.
    if (d.selectedId && d.selectedIds.length <= 1) {
      for (const td of tempDims(d, d.selectedId)) {
        if (td.kind === 'wall-length' && dimmed.has(td.targetId)) continue;
        const host = td.kind === 'wall-length'
          ? d.walls.find((w) => w.id === td.targetId)
          : d.walls.find((w) => w.id === d.openings.find((o) => o.id === td.targetId)?.wallId);
        const gap = (host ? host.thickness / 2 : 50) + (td.kind === 'wall-length' ? 350 : 650);
        drawSegDim(td.a, td.b, gap, td.value, '#2563eb', '#1d4ed8', (cx, cy) => {
          openInlineEditor(cx, cy, td.value, (v) => {
            const env = tempDimEditOp(doc(), { kind: td.kind, targetId: td.targetId }, v);
            if (env) ctx.apply(env);
          });
        });
      }
    }

    // Overall outer dimensions (bounding box width + height), drawn outside.
    if (bounds) {
      const OUT = 900; // mm beyond the plan
      const { min, max } = bounds;
      const widthMm = max.x - min.x;
      const heightMm = max.y - min.y;
      if (widthMm > 1) {
        const y = min.y - OUT;
        const sa = toScreen({ x: min.x, y });
        const sb = toScreen({ x: max.x, y });
        svg.appendChild(el('line', { x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y, stroke: '#94a3b8', 'stroke-width': 1 }));
        svg.appendChild(el('line', { x1: toScreen({ x: min.x, y: min.y }).x, y1: toScreen({ x: min.x, y: min.y }).y, x2: sa.x, y2: sa.y, stroke: '#cbd5e1', 'stroke-width': 0.75 }));
        svg.appendChild(el('line', { x1: toScreen({ x: max.x, y: min.y }).x, y1: toScreen({ x: max.x, y: min.y }).y, x2: sb.x, y2: sb.y, stroke: '#cbd5e1', 'stroke-width': 0.75 }));
        svg.appendChild(textNode((sa.x + sb.x) / 2, sa.y + 16, mmToMetresLabel(widthMm), 12, '#64748b', 'middle'));
      }
      if (heightMm > 1) {
        const x = min.x - OUT;
        const sa = toScreen({ x, y: min.y });
        const sb = toScreen({ x, y: max.y });
        svg.appendChild(el('line', { x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y, stroke: '#94a3b8', 'stroke-width': 1 }));
        svg.appendChild(el('line', { x1: toScreen({ x: min.x, y: min.y }).x, y1: toScreen({ x: min.x, y: min.y }).y, x2: sa.x, y2: sa.y, stroke: '#cbd5e1', 'stroke-width': 0.75 }));
        svg.appendChild(el('line', { x1: toScreen({ x: min.x, y: max.y }).x, y1: toScreen({ x: min.x, y: max.y }).y, x2: sb.x, y2: sb.y, stroke: '#cbd5e1', 'stroke-width': 0.75 }));
        const m = { x: (sa.x + sb.x) / 2, y: (sa.y + sb.y) / 2 };
        const t = textNode(m.x - 8, m.y, mmToMetresLabel(heightMm), 12, '#64748b', 'middle');
        t.setAttribute('transform', `rotate(-90 ${m.x - 8} ${m.y})`);
        svg.appendChild(t);
      }
    }

    // Active-tool transient overlay (ghost previews, live readouts) on top.
    if (overlayDraw) {
      const g = el('g', { class: 'mc-overlay' });
      svg.appendChild(g);
      overlayDraw(makeOverlay(g));
    }
    propsPanel?.update();

    if (view3d) view3d.update();
  }

  /** Zoom-to-fit the current plan into the viewport, then redraw. Called after
   *  generate / template load and on window resize so the drawing stays centred
   *  in the (panel-free) viewport rather than running under the side panel. */
  function fit(): void {
    fitView();
    fitted = true;
    render();
  }
  /** Every room in view, even in hand edit (after a spoken or typed edit). */
  function fitWhole(): void {
    fitView({ whole: true });
    fitted = true;
    render();
  }

  function drawGrid(W: number, H: number): void {
    // Draw grid lines at GRID_MM spacing across the visible world rect.
    const topLeft = toWorld(svg.getBoundingClientRect().left, svg.getBoundingClientRect().top);
    const botRight = toWorld(svg.getBoundingClientRect().left + W, svg.getBoundingClientRect().top + H);
    const minX = Math.floor(Math.min(topLeft.x, botRight.x) / GRID_MM) * GRID_MM;
    const maxX = Math.ceil(Math.max(topLeft.x, botRight.x) / GRID_MM) * GRID_MM;
    const minY = Math.floor(Math.min(topLeft.y, botRight.y) / GRID_MM) * GRID_MM;
    const maxY = Math.ceil(Math.max(topLeft.y, botRight.y) / GRID_MM) * GRID_MM;
    if ((maxX - minX) / GRID_MM > 400 || (maxY - minY) / GRID_MM > 400) return; // too zoomed out
    for (let x = minX; x <= maxX; x += GRID_MM) {
      const s1 = toScreen({ x, y: minY });
      const s2 = toScreen({ x, y: maxY });
      svg.appendChild(el('line', { x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y, stroke: '#eef2f7', 'stroke-width': 1 }));
    }
    for (let y = minY; y <= maxY; y += GRID_MM) {
      const s1 = toScreen({ x: minX, y });
      const s2 = toScreen({ x: maxX, y });
      svg.appendChild(el('line', { x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y, stroke: '#eef2f7', 'stroke-width': 1 }));
    }
  }

  function textNode(x: number, y: number, s: string, size: number, fill: string, anchor: string): SVGTextElement {
    const t = el('text', { x, y, 'font-size': size, fill, 'text-anchor': anchor, 'font-family': 'system-ui, sans-serif' });
    t.classList.add('mc-num');
    t.style.fontVariantNumeric = 'tabular-nums';
    t.textContent = s;
    return t;
  }

  // ---- native mouse / wheel / keyboard ----
  let panning: { x: number; y: number } | null = null;
  // A tool gesture (drag/draw) is in flight — suppress auto re-fit meanwhile.
  let toolBusy = false;
  /** A two-hand edit is live (canvas plan board): hold the framing still. */
  let liveGesture = false;

  svg.addEventListener('mousedown', (e) => {
    // SVG isn't focusable, so a canvas click's default action blurs to <body>
    // and kills the keyboard shortcuts — suppress it and keep the viewport
    // container focused instead.
    e.preventDefault();
    container.focus({ preventScroll: true });
    if (toolCtl.down({ x: e.clientX, y: e.clientY, source: 'mouse', shift: e.shiftKey })) {
      toolBusy = true;
      return;
    }
    panning = { x: e.clientX, y: e.clientY };
  });
  svg.addEventListener('dblclick', (e) => {
    // Double-click a text label to edit it inline.
    const id = pick(e.clientX, e.clientY);
    const t = id ? doc().texts.find((x) => x.id === id) : undefined;
    if (t) {
      controller.selectId(t.id);
      openTextEditor(e.clientX, e.clientY, t.text, (text) => {
        ctx.apply(text.trim() ? { op: 'set_text', target: t.id, text: text.trim() } : { op: 'delete', target: t.id });
      });
      return;
    }
    toolCtl.handleKey(new KeyboardEvent('keydown', { key: 'Enter' }));
  });
  window.addEventListener('mousemove', onMouseMove);
  function onMouseMove(e: MouseEvent): void {
    setPlanCursor(toWorld(e.clientX, e.clientY));
    if (panning) {
      originX += e.clientX - panning.x;
      originY += e.clientY - panning.y;
      panning = { x: e.clientX, y: e.clientY };
      render();
      return;
    }
    const p = { x: e.clientX, y: e.clientY, source: 'mouse' as const };
    if (e.buttons === 0 && !toolCtl.placing()) toolCtl.hover(p);
    else toolCtl.move(p);
  }
  window.addEventListener('mouseup', onMouseUp);
  function onMouseUp(e: MouseEvent): void {
    if (!panning) toolCtl.up({ x: e.clientX, y: e.clientY, source: 'mouse' });
    panning = null;
    toolBusy = false;
  }

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const before = toWorld(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    scale = Math.max(0.005, Math.min(2, scale * factor));
    const after = toWorld(e.clientX, e.clientY);
    originX += (after.x - before.x) * scale;
    originY -= (after.y - before.y) * scale;
    render();
  }, { passive: false });

  function onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    // Global editing chords (work in any tool).
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      const did = k === 'd' ? duplicateSelected(ctx) : k === 'c' ? copySelected(ctx) : k === 'v' ? pasteClipboard(ctx) : k === 'r' ? rotateSelected(ctx) : false;
      if (did) {
        e.preventDefault();
        return;
      }
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if ((e.key === 'Delete' || e.key === 'Backspace') && deleteSelected(ctx)) {
        e.preventDefault();
        return;
      }
      if (e.key.toLowerCase() === 'x' && flipSelected(ctx)) {
        e.preventDefault();
        return;
      }
      if (e.key.toLowerCase() === 'f' && !e.shiftKey) {
        void fsCtl.toggle();
        e.preventDefault();
        return;
      }
    }
    // Tool shortcuts (V/W/R/D/N/O/T/M, Shift+M) + active-tool keys (Enter, Esc).
    if (toolCtl.handleKey(e)) {
      e.preventDefault();
      render();
      return;
    }
    // Arrows nudge the selection by one grid cell; with nothing selected they pan.
    if (controller.selectedId() && e.key.startsWith('Arrow')) {
      const g = GRID_MM;
      const d: Record<string, [number, number]> = {
        ArrowLeft: [-g, 0], ArrowRight: [g, 0], ArrowUp: [0, g], ArrowDown: [0, -g],
      };
      const n = d[e.key];
      if (n && nudgeSelected(ctx, n[0], n[1])) {
        e.preventDefault();
        return;
      }
    }
    const step = 40;
    if (e.key === 'ArrowLeft') originX += step;
    else if (e.key === 'ArrowRight') originX -= step;
    else if (e.key === 'ArrowUp') originY += step;
    else if (e.key === 'ArrowDown') originY -= step;
    else if (e.key === '+' || e.key === '=') scale *= 1.1;
    else if (e.key === '-' || e.key === '_') scale /= 1.1;
    else return;
    e.preventDefault();
    render();
  }
  container.addEventListener('keydown', onKey);

  // Re-fit on container/window resize so the plan never ends up partly under the
  // panel; while the 3D view is active the SVG is hidden, so just redraw.
  const resize = new ResizeObserver(() => (view3d ? render() : fit()));
  resize.observe(container);

  // ---- optional 3D extrude view ----
  let view3d: ExtrudeView | null = null;
  let loading3d: Promise<ExtrudeView> | null = null;
  let pendingMaterials: MaterialPlan | null = null;
  function ensure3D(): Promise<ExtrudeView> {
    if (view3d) return Promise.resolve(view3d);
    loading3d ??= import('./extrude3d').then(({ createExtrudeView }) => {
      view3d = createExtrudeView(container, () => doc(), WALL_HEIGHT_MM);
      svg.style.display = 'none';
      if (pendingMaterials) view3d.setMaterials(pendingMaterials);
      view3d.update();
      loading3d = null;
      return view3d;
    });
    return loading3d;
  }
  function toggle3D(on: boolean): boolean {
    if (on && !view3d) {
      void ensure3D();
      return true;
    }
    if (!on && view3d) {
      view3d.dispose();
      view3d = null;
      svg.style.display = 'block';
      render();
      return false;
    }
    return !!view3d;
  }

  render();

  // Pinch events arrive via these ViewportHandle hooks (main.ts converts hand
  // coords to client px) and feed the SAME ToolController as the mouse.
  let pinchActive = false;
  let lastPinch = { x: 0, y: 0 };

  return {
    render,
    fit,
    fitWhole,
    pick,
    beginDrag(clientX, clientY, opts) {
      lastPinch = { x: clientX, y: clientY };
      // additive (hand pinch-hold on empty floor, then drag) = Shift+drag: an
      // additive marquee. Only the Select tool reads it.
      const shift = !!opts?.additive && toolCtl.activeId() === 'select';
      const item = palette.itemAt(clientX, clientY);
      if (item) {
        toolCtl.beginPlace(item.toolId, { x: clientX, y: clientY, source: 'pinch' });
        pinchActive = true;
        return true;
      }
      pinchActive = toolCtl.down({ x: clientX, y: clientY, source: 'pinch', ...(shift ? { shift } : {}) });
      toolBusy = pinchActive;
      return pinchActive;
    },
    drag(clientX, clientY) {
      lastPinch = { x: clientX, y: clientY };
      if (toolCtl.placing() || pinchActive) {
        toolCtl.move({ x: clientX, y: clientY, source: 'pinch' });
        return true;
      }
      return false;
    },
    endDrag() {
      if (toolCtl.placing() || pinchActive) toolCtl.up({ x: lastPinch.x, y: lastPinch.y, source: 'pinch' });
      pinchActive = false;
      toolBusy = false;
    },
    tap(clientX, clientY) {
      const item = palette.itemAt(clientX, clientY);
      if (item) {
        toolCtl.activate(item.toolId);
        return true;
      }
      const p = { x: clientX, y: clientY, source: 'pinch' as const };
      const handled = toolCtl.down(p);
      toolCtl.up(p);
      return handled;
    },
    toggleSelectAt(clientX, clientY) {
      if (toolCtl.activeId() !== 'select' || toolCtl.placing()) return false;
      // A tight magnet (12px): a hold just off an object starts an additive
      // marquee instead of grabbing the nearest wall.
      const hit = aimAt(clientX, clientY, 12);
      if (!hit.id) return false;
      // Toggle directly (not via the Select tool's down): a pinch's generous
      // handle radius would grab a selected wall's endpoint instead.
      const d = doc();
      const cur = d.selectedIds?.length ? [...d.selectedIds] : controller.selectedId() ? [controller.selectedId()!] : [];
      return ctx.apply({ op: 'select_set', ids: toggleSelection(cur, hit.id) }).ok;
    },
    hover(clientX, clientY) {
      setPlanCursor(toWorld(clientX, clientY));
      toolCtl.hover({ x: clientX, y: clientY, source: 'pinch' });
      setHovered(aimAt(clientX, clientY, DEFAULT_AIM_RADIUS_PX).id);
    },
    aim(clientX, clientY, radiusPx = DEFAULT_AIM_RADIUS_PX) {
      return aimAt(clientX, clientY, radiusPx);
    },
    handHost: () => ({ ctx, tools: toolCtl }),
    setHandFit(on) {
      if (on === handFit) return;
      handFit = on;
      // The user's own zoom / pan (two fists, a fist on empty floor) survives
      // hand edit going off and on again (3D, the Hand edit switch, tile
      // Edit): only a view nobody has touched is re-fitted.
      if (!handView) { fitView(); fitted = true; }
      render();
    },
    toggle3D,
    is3D: () => !!view3d || !!loading3d,
    zoom(factor) {
      const rect = svg.getBoundingClientRect();
      const cx = (rect.width || 800) / 2;
      const cy = (rect.height || 600) / 2;
      const f = Math.min(4, Math.max(0.25, factor));
      originX = cx - (cx - originX) * f;
      originY = cy - (cy - originY) * f;
      scale *= f;
      fitted = true;
      render();
    },
    // Anchored zoom about a client-space point — the two-hand pinch zooms about
    // the pinch midpoint so the plan tracks the fingers (not the view centre).
    zoomAt(factor, clientX, clientY) {
      const rect = svg.getBoundingClientRect();
      const cx = clientX - rect.left;
      const cy = clientY - rect.top;
      if (handFit) handView = true;
      // Never past 10–400 px per metre: a runaway two-hand zoom stays usable.
      const f = Math.min(4, Math.max(0.25, factor, 0.01 / scale), 0.4 / scale);
      originX = cx - (cx - originX) * f;
      originY = cy - (cy - originY) * f;
      scale *= f;
      fitted = true;
      render();
    },
    // A two-hand edit is live: like a tool drag, never reframe under the hands
    // (the hands' world points would drift and the edit would run away).
    setLiveGesture(on) { liveGesture = on; if (!on) render(); },
    // Pan by a screen-pixel delta — the translation leg of the two-hand pinch.
    panByPx(dx, dy) {
      if (handFit) handView = true;
      originX += dx;
      originY += dy;
      fitted = true;
      render();
    },
    // Client px → world mm and the current px-per-mm, for the two-hand edit
    // planner (src/plan/twoHandEdit.ts), which reasons in world space.
    toWorld: (clientX, clientY) => toWorld(clientX, clientY),
    screenScale: () => scale,
    orbit3D(dx, dy) { view3d?.orbit(dx, dy); },
    turn3D(dYaw, dPitch) { view3d?.turn(dYaw, dPitch); },
    orbitStop3D() { view3d?.stopTurn(); },
    dolly3D(factor) { view3d?.dolly(factor); },
    camera3D: () => view3d?.cameraAngles() ?? null,
    setLayerHidden(layer, isHidden) {
      if (!isLayerId(layer)) return;
      if (isHidden) hidden.add(layer); else hidden.delete(layer);
      render();
      view3d?.update();
    },
    hiddenLayers: () => [...hidden],
    async setMaterials(plan) {
      pendingMaterials = plan as MaterialPlan;
      // Apply immediately when 3D is already up — `await ensure3D()` would
      // yield a microtask even if the view exists, and accept+renderAll
      // could run before colours land on the meshes.
      if (view3d) {
        view3d.setMaterials(pendingMaterials);
        return;
      }
      const v = await ensure3D();
      v.setMaterials(pendingMaterials);
    },
    currentMaterials: () => pendingMaterials,
    async walk(on, room) {
      if (!on) {
        if (view3d) view3d.walk(false);
        return false;
      }
      const v = await ensure3D();
      return v.walk(true, room);
    },
    walkStep(step) {
      view3d?.walkStep(step as WalkStep);
    },
    walking: () => !!view3d?.walking(),
    showHint,
    dispose() {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      container.removeEventListener('keydown', onKey);
      resize.disconnect();
      view3d?.dispose();
      palette.dispose();
      trash.dispose();
      fsCtl.dispose();
      propsPanel.dispose();
      dimEditor?.remove();
      status.remove();
      svg.remove();
    },
  };
}
