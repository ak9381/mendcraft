// The generic contract the shell (main.ts) drives, so the UI stays mode-
// agnostic. Each EditorMode supplies a ModeController (its document + engine +
// export + generate) and a ViewportHandle (its renderer + hit-testing + drag).
// main.ts never imports a concrete document type: it compiles a command, hands
// the result to the controller, asks the renderer to redraw, and lists items
// for the accessible panel.
//
// ─── 'ui' mode plugs in here too ──────────────────────────────────────────
// A future UI-design mode implements the SAME two interfaces: a UiController
// over a UiDoc (frames/stacks/text/buttons) returning StepResults, and a
// ViewportHandle rendering the frame tree with pick/drag, plus an HTML/CSS
// exporter behind export(). No shell change — just one more registerMode(...).

import type { Source } from '../ai/hybrid';
import type { DeixisTargetInfo } from '../ai/deixis';

/** One row in the accessible "Parts/Objects" panel (keyboard-selectable). */
export interface ListItem {
  id: string;
  label: string;
  selected: boolean;
}

export interface StepResult {
  ok: boolean;
  error?: string;
  /** Short confirmation spoken on success (e.g. "Wall is now 4.00 m."). */
  message?: string;
  /** Non-fatal hints for the panel (printability / fit). */
  warnings: string[];
  /** The op that was applied, for the intent verifier (absent for templates). */
  op?: unknown;
}

export interface GenerateOutcome {
  source: Source;
  step: StepResult;
  /** Set instead of `step` when the model needs a clarification. */
  clarify?: string;
}

/** Runtime engine+document for one mode. Opaque `snapshot()` is cast by the
 *  mode's own renderer; the shell treats it as unknown. */
export interface ModeController {
  /** Compact JSON scene summary for AI prompts. */
  summary(): string;
  selectedId(): string | null;
  listItems(): ListItem[];
  warnings(): string[];

  /** Apply an AI/rules compile result (op envelope, template, or generate
   *  directive). Re-validates untrusted input before touching the engine. */
  applyResult(result: Record<string, unknown>): StepResult;
  /** Apply a single raw op (undo/redo buttons, pinch drag). Re-validates. */
  applyOp(raw: unknown): StepResult;

  selectId(id: string): boolean;

  /** Does this utterance mean "generate a whole design" (cloud path)? */
  isDesignRequest(utterance: string): boolean;
  /** Cloud/rules "generate a whole design" and apply it atomically. */
  generate(utterance: string): Promise<GenerateOutcome>;
  /** Apply an ALREADY-COMPUTED generate result (plan ops / a ui Frame) as one
   *  undoable step. Used when a queued offline job runs on reconnect and the
   *  user accepts the preview. Re-validated like any other engine input. Omitted
   *  by modes with no "generate whole design" path. */
  applyGenerated?(payload: unknown): StepResult;

  /** Relative drag of the current selection by mm. Null if the mode has no
   *  mm-based drag (then the renderer's own world-space drag is used). */
  dragSelectedMm(dxMm: number, dyMm: number): StepResult | null;
  /** mm per normalized screen unit for the pinch-drag fallback above. */
  readonly dragRangeMm: number;

  /** Current properties of one element for the point-and-say op builder
   *  (ai/deixis.deixisToOp). Omitted by modes without deictic adjustments. */
  deixisInfo?(id: string): DeixisTargetInfo | null;

  /** Replace the document with an earlier snapshot() (change-log revert), as
   *  one undoable step. Omitted by modes without snapshots. */
  restoreSnapshot?(snapshot: unknown): StepResult;
  /** Drop the newest `n` redo entries (a live gesture's own rolled-back
   *  frames) so Redo can't replay a cancelled edit. */
  dropRedo?(n: number): void;

  /** Download the current document (STL for part; DXF + JSON for plan). */
  export(): void;

  /** Opaque document snapshot handed to this mode's renderer. */
  snapshot(): unknown;
}

/** A mode's renderer. Optional hooks let a mode add world-space drag, a
 *  secondary 3D view, or wheel/key zoom without the shell knowing the details. */
export interface ViewportHandle {
  /** Redraw from the controller's current snapshot. */
  render(): void;
  /** Zoom-to-fit the current content into the viewport (after generate / load /
   *  window resize). Optional — modes without a fittable 2D view omit it. */
  fit?(): void;
  /** Every room in view, even while hand edit holds a larger zoom. */
  fitWhole?(): void;
  /** Screen → object id under the given client (CSS px) coordinates. */
  pick(clientX: number, clientY: number): string | null;
  /** Magnet-aim: snap a pointer onto the nearest object within `radiusPx`. */
  aim?(clientX: number, clientY: number, radiusPx?: number): { clientX: number; clientY: number; id: string | null };
  /** Begin a world-space drag of the current selection; true if it grabbed. */
  beginDrag?(clientX: number, clientY: number, opts?: { additive?: boolean }): boolean;
  /** Continue a world-space drag (with snap); true if handled. */
  drag?(clientX: number, clientY: number): boolean;
  endDrag?(): void;
  /** A pinch-tap (click equivalent) routed to the mode's tool framework;
   *  true when a tool consumed it (then the shell skips its pick+select). */
  tap?(clientX: number, clientY: number): boolean;
  /** Shift+click twin for hands/touch: with the Select tool, add/remove the
   *  object under the point to/from the selection. True if it toggled. */
  toggleSelectAt?(clientX: number, clientY: number): boolean;
  /** Pointer travelling with no pinch held — tools draw ghost previews. */
  hover?(clientX: number, clientY: number): void;
  /** Toggle a secondary view (plan: extrude walls to 3D). */
  toggle3D?(on: boolean): boolean;
  /** Is the 3D view showing? */
  is3D?(): boolean;
  /** Zoom the 2D view: factor > 1 zooms in. */
  zoom?(factor: number): void;
  /** Anchored zoom about a client-space point (two-hand pinch midpoint). */
  zoomAt?(factor: number, clientX: number, clientY: number): void;
  /** Pan the 2D view by a screen-pixel delta (two-hand pinch translation). */
  panByPx?(dx: number, dy: number): void;
  /** Hold the auto-framing still while a live two-hand edit runs. */
  setLiveGesture?(on: boolean): void;
  /** Client (CSS px) → world coordinates, for the two-hand edit planner. */
  toWorld?(clientX: number, clientY: number): { x: number; y: number };
  /** Current px-per-world-unit of the 2D view (grab radius in mm = px/scale). */
  screenScale?(): number;
  /** Orbit the 3D view by a screen-px delta (two-hand pinch midpoint move). */
  orbit3D?(dx: number, dy: number): void;
  /** Orbit the 3D view by angles (radians): yaw about up, pitch. Eased. */
  turn3D?(dYaw: number, dPitch: number): void;
  /** Stop a 3D orbit at once (drop the easing still pending). */
  orbitStop3D?(): void;
  /** Dolly the 3D view: factor > 1 moves closer (two-hand pinch span ratio). */
  dolly3D?(factor: number): void;
  /** The 3D camera now (radians / mm), or null when 3D is not showing. */
  camera3D?(): { azimuth: number; elevation: number; distance: number } | null;
  /** Hide / show a drawing layer (view only; the plan is untouched). */
  setLayerHidden?(layer: string, hidden: boolean): void;
  hiddenLayers?(): string[];
  /** 3D: apply a material/lighting plan (cad/materials MaterialPlan). */
  setMaterials?(plan: unknown): Promise<void>;
  /** The materials/lighting currently on the 3D view, if any. */
  currentMaterials?(): unknown;
  /** Hand edit is on: fit for a hand (60–80 px per metre, tight insets) and
   *  stop re-framing after each edit. Off: the normal fit. */
  setHandFit?(on: boolean): void;
  /** The mode's own tool context + tool controller, for the hand editor
   *  (plan/handEdit.ts) — the same objects mouse events drive. */
  handHost?(): { ctx: import('./tools').ToolContext; tools: import('./tools').ToolController };
  /** Brief status hint on the canvas (auto-hides unless used for errors). */
  showHint?(text: string, opts?: { sticky?: boolean }): void;
  /** 3D first-person walkthrough. Turns the 3D view on if needed. */
  walk?(on: boolean, room?: string): Promise<boolean>;
  walkStep?(step: string): void;
  walking?(): boolean;
  dispose(): void;
}
