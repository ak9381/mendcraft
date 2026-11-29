// The connector a live Gemini writes names the lamp its own way ("WiZ Smart
// Wi-Fi Bulb", an id "wiz-lamp" of its own, or no kind at all). Mendcraft
// files it under the key of the device it ASKED about, never the model's
// naming, and the stored artifact must survive its own re-check (it did not:
// Approve said "the connector id does not match its device"). A connector
// for another device is still refused, at the reply and at the artifact.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildConnectorArtifact, connectorArtifactId, lampConnectorKey, parseConnectorReply, WIZ_LAMP_IDENTITY } from '../../src/canvas/connectorTurn';
import { coerceArtifact } from '../../src/artifacts/artifact';
import { extractJson } from '../../src/ai/cloudJson';
import type { ApprovedConnector } from '../../src/canvas/wizDevices';

const LIVE = (JSON.parse(readFileSync(join(__dirname, '../fixtures/connector/gemini.connector.live-shape.json'), 'utf8')) as { reply: string }).reply;
const liveJson = () => extractJson(LIVE) as { connector: Record<string, unknown>; intents: unknown; code: string };
/** The live reply with its connector's naming changed. */
function variant(change: (c: Record<string, unknown>) => void): string {
  const j = liveJson();
  change(j.connector);
  return `\`\`\`json\n${JSON.stringify(j)}\n\`\`\``;
}

/** Parse, then keep it exactly as Approve does. */
function approve(text: string) {
  const r = parseConnectorReply(text, WIZ_LAMP_IDENTITY);
  if (!r.ok) return { stage: 'reply' as const, error: r.error };
  const a = buildConnectorArtifact(lampConnectorKey(), r.value, { by: 'gemini', at: 1 });
  if (!a.ok) return { stage: 'artifact' as const, error: a.error };
  return { stage: 'kept' as const, art: a.value };
}

describe('a live-shaped connector reply is kept under the asked lamp', () => {
  const variants: [string, string][] = [
    ['the live reply as it came', LIVE],
    ['id "wiz-lamp"', variant((c) => { c.id = 'wiz-lamp'; })],
    ['id "WiZ Lamp"', variant((c) => { c.id = 'WiZ Lamp'; c.key = 'WiZ Lamp'; })],
    ['no id, kind "WiZ Lamp"', variant((c) => { delete c.id; delete c.name; c.deviceKind = 'WiZ Lamp'; })],
    ['kind "Wi-Fi bulb"', variant((c) => { c.deviceKind = 'Wi-Fi bulb'; })],
    ['kind "smart light bulb", brand "WiZ Connected"', variant((c) => { c.deviceKind = 'smart light bulb'; c.brand = 'WiZ Connected'; })],
    ['kind missing', variant((c) => { delete c.deviceKind; delete c.id; })],
  ];
  for (const [name, text] of variants) {
    it(name, () => {
      const r = approve(text);
      expect(r.stage === 'kept' ? 'kept' : `${r.stage}: ${r.error}`).toBe('kept');
      if (r.stage !== 'kept') return;
      expect(r.art.id).toBe(connectorArtifactId(lampConnectorKey()));
      const c = (r.art.data as unknown as ApprovedConnector).connector;
      expect(c.key).toBe(lampConnectorKey());
      expect((r.art.data as unknown as ApprovedConnector).code).toBeTruthy();
      // A reload re-checks the stored artifact the same way: still this lamp.
      const again = coerceArtifact(JSON.parse(JSON.stringify(r.art)));
      expect(again.ok ? 'ok' : again.error).toBe('ok');
      if (again.ok) expect((again.value.data as unknown as ApprovedConnector).connector.key).toBe(lampConnectorKey());
    });
  }
});

describe('a connector for one device is never applied to another', () => {
  it('a reply written for another brand is refused when the WiZ lamp was asked about', () => {
    const r = parseConnectorReply(variant((c) => { c.brand = 'Govee'; c.deviceKind = 'smart bulb'; c.id = 'wiz-lamp'; }), WIZ_LAMP_IDENTITY);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Govee/);
  });

  it('a reply for another kind of WiZ device is refused', () => {
    expect(parseConnectorReply(variant((c) => { c.deviceKind = 'smart plug'; }), WIZ_LAMP_IDENTITY).ok).toBe(false);
  });

  it('a connector parsed for device A is not kept under device B', () => {
    const r = parseConnectorReply(LIVE, WIZ_LAMP_IDENTITY);
    if (!r.ok) throw new Error(r.error);
    const b = buildConnectorArtifact('govee|smart-bulb', r.value, { by: 'gemini', at: 1 });
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.error).toMatch(/not .*this device|does not match/);
  });

  it('a stored artifact filed under device B but holding device A is refused on load', () => {
    const r = parseConnectorReply(LIVE, WIZ_LAMP_IDENTITY);
    if (!r.ok) throw new Error(r.error);
    const a = coerceArtifact({ id: 'connector-govee-smart-bulb', kind: 'connector', v: 1, title: 'WiZ smart-bulb', by: 'gemini', at: 1, status: 'approved', data: { ...r.value } });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.error).toMatch(/does not match its device/);
  });
});
