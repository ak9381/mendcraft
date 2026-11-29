// iPhone → laptop for lamps the iPhone cannot reach itself. A board the
// laptop sent can show a lamp only the laptop drives (WiZ through its local
// bridge). On the iPhone such a lamp's state comes from the laptop
// ('deviceAsk' with no intent), and a press on it rides the relay to the
// laptop ('deviceAsk' with a lamp intent). The laptop runs it through its own
// device lane, so its tile and rows follow, and answers with the lamp's
// resulting state or the refusal ('deviceAnswer'). Only lamp intents cross;
// the gimbal never does (the iPhone drives it), and music has its own
// musicAsk path (music/iphoneMusic.ts).

import { DeviceError, type DeviceConnector, type DeviceIntent } from './deviceActions';
import type { DeviceState, SurfacePlan, TileSpec } from './surfacePlan';
import { deviceClassOf, NOT_CONNECTED_REFUSAL } from './controlSpec';
import type { DeviceAnswerMsg, DeviceAskMsg, LampIntentWire, LampStateWire } from '../relay/protocol';

export const LAMP_LINK_LINE = 'Connect the laptop to control this lamp. Nothing changed.';
export const LAMP_NO_ANSWER_LINE = "The laptop didn't answer. Check that Mendcraft is open on the laptop. Nothing changed.";
export const DEVICE_ANSWER_MS = 9000;

export type DeviceResult = Omit<DeviceAnswerMsg, 'id'>;

/** The lamp and speaker tiles on a plan (the gimbal and switches never cross). */
export function remoteLeaves(plan: SurfacePlan | undefined): { cls: 'lamp' | 'music'; deviceId: string }[] {
  const out: { cls: 'lamp' | 'music'; deviceId: string }[] = [];
  const walk = (tiles: TileSpec[]): void => {
    for (const t of tiles) {
      if (t.type === 'lamp' || t.type === 'music') { if (!out.some((o) => o.deviceId === t.deviceId)) out.push({ cls: t.type, deviceId: t.deviceId }); continue; }
      if (t.type === 'row' || t.type === 'grid' || t.type === 'card') walk(t.children);
      else if (t.type === 'tabs') t.tabs.forEach((tab) => walk(tab.children));
      else if (t.type === 'split') { walk(t.first); walk(t.second); }
    }
  };
  if (plan) walk(plan.tiles);
  return out;
}

/** The lamp part of an intent; null when it carries a music field or no lamp
 *  field at all (never relayed). `cur`: the brightness the device store
 *  copies onto every intent is dropped when it is not a change. */
export function lampIntentOf(intent: DeviceIntent, cur?: DeviceState): LampIntentWire | null {
  if (intent.playing !== undefined || intent.volume !== undefined || intent.next || intent.previous || intent.query !== undefined) return null;
  const out: LampIntentWire = {};
  if (intent.on !== undefined) out.on = intent.on;
  if (intent.temp !== undefined) out.temp = intent.temp;
  if (intent.rgb) out.rgb = { ...intent.rgb };
  if (intent.sceneId !== undefined) out.sceneId = intent.sceneId;
  if (intent.brightness !== undefined && !(Object.keys(out).length && cur && cur.brightness === intent.brightness)) out.brightness = intent.brightness;
  return Object.keys(out).length ? out : null;
}

/** The laptop's lamp as it goes on the wire. */
export function lampWire(s: DeviceState): LampStateWire {
  return {
    cls: 'lamp', on: !!s.on, brightness: Math.max(0, Math.min(100, Math.round(s.brightness ?? 0))),
    ...(s.temp ? { temp: s.temp } : {}), ...(s.color ? { color: s.color } : {}), ...(s.sceneId ? { sceneId: s.sceneId } : {}),
    ...(s.unreachable ? { unreachable: true } : {}), ...(s.sim ? { sim: true } : {}),
  };
}

/** The iPhone's copy of the laptop's lamp (any older refusal cleared). */
export function lampPatch(s: LampStateWire): DeviceState {
  return { cls: 'lamp', on: s.on, brightness: s.brightness, temp: s.temp ?? 0, color: s.color ?? '', sceneId: s.sceneId ?? 0, unreachable: !!s.unreachable, sim: !!s.sim, error: '' };
}

export interface RemoteDeviceDeps {
  inner: DeviceConnector;
  /** The laptop drives this device (its state came from the laptop). */
  isRemote(deviceId: string): boolean;
  ask(deviceId: string, intent: LampIntentWire): Promise<DeviceResult>;
  current?(deviceId: string): DeviceState | undefined;
  say(text: string): void;
}

/** iPhone: presses on the laptop's lamps go to the laptop; everything else → inner. */
export function createRemoteDeviceConnector(deps: RemoteDeviceDeps): DeviceConnector {
  return {
    async run(intent) {
      if (!deps.isRemote(intent.deviceId)) return deps.inner.run(intent);
      const li = lampIntentOf(intent, deps.current?.(intent.deviceId));
      if (!li) return deps.inner.run(intent);
      const r = await deps.ask(intent.deviceId, li);
      if (!r.ok || !r.state) {
        const line = r.line || LAMP_NO_ANSWER_LINE;
        deps.say(line);
        throw new DeviceError(line);
      }
      return lampPatch(r.state);
    },
  };
}

export interface DeviceAskClientDeps {
  /** Publish the ask (the sender stamps its session); false = no link. */
  send(ask: Omit<DeviceAskMsg, 'sid'>): Promise<boolean>;
  newId(): string;
  timeoutMs?: number;
}

/** iPhone: asks out, the laptop's answers matched back by id. */
export function createDeviceAskClient(deps: DeviceAskClientDeps) {
  const pending = new Map<string, { resolve(r: DeviceResult): void; timer: ReturnType<typeof setTimeout> }>();
  const done = (id: string, r: DeviceResult): void => {
    const w = pending.get(id);
    if (!w) return;
    clearTimeout(w.timer);
    pending.delete(id);
    w.resolve(r);
  };
  return {
    request(deviceId: string, intent?: LampIntentWire): Promise<DeviceResult> {
      const id = deps.newId();
      return new Promise<DeviceResult>((resolve) => {
        const timer = setTimeout(() => done(id, { ok: false, line: LAMP_NO_ANSWER_LINE }), deps.timeoutMs ?? DEVICE_ANSWER_MS);
        pending.set(id, { resolve, timer });
        deps.send({ id, deviceId, ...(intent ? { intent } : {}) }).then(
          (sent) => { if (!sent) done(id, { ok: false, line: LAMP_LINK_LINE }); },
          () => done(id, { ok: false, line: LAMP_LINK_LINE }),
        );
      });
    },
    handleAnswer(a: DeviceAnswerMsg): boolean {
      if (!pending.has(a.id)) return false;
      const { id, ...rest } = a;
      done(id, rest);
      return true;
    },
    pendingCount: () => pending.size,
  };
}

export interface AnswerDeviceDeps {
  get(deviceId: string): DeviceState | undefined;
  /** The laptop's own device lane (actQueue.act). */
  act(intent: DeviceIntent): Promise<DeviceState>;
}

/** Laptop: one iPhone ask on its own lamp (lamps only). */
export async function answerDeviceAsk(ask: Omit<DeviceAskMsg, 'sid'>, deps: AnswerDeviceDeps): Promise<DeviceResult> {
  const cur = deps.get(ask.deviceId);
  if (!cur || deviceClassOf(ask.deviceId, cur) !== 'lamp') return { ok: false, line: NOT_CONNECTED_REFUSAL };
  if (!ask.intent) return { ok: true, state: lampWire(cur) };
  let st: DeviceState;
  try { st = await deps.act({ deviceId: ask.deviceId, ...ask.intent }); } catch { return { ok: false, line: LAMP_NO_ANSWER_LINE, state: lampWire(cur) }; }
  return st.error ? { ok: false, state: lampWire(st), line: st.error } : { ok: true, state: lampWire(st) };
}
