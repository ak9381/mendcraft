// A generated-style WiZ connector (cloud source) and its intent map, for tests.
import { coerceConnector, type Connector } from '../../src/devices/connector';

export const RAW_WIZ = {
  deviceKind: 'smart-bulb', brand: 'WiZ', protocol: 'WiZ JSON over UDP 38899',
  discovery: { method: 'wiz-udp-broadcast', port: 38899 },
  actions: [
    { id: 'power-on', label: 'Turn on', params: [], request: { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { state: true } } } },
    { id: 'power-off', label: 'Turn off', params: [], request: { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { state: false } } } },
    { id: 'set-brightness', label: 'Brightness', params: [{ name: 'dimming', type: 'number', min: 10, max: 100, default: 80 }],
      request: { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { dimming: '{{dimming}}' } } } },
    { id: 'set-white', label: 'White', params: [{ name: 'kelvin', type: 'number', min: 2200, max: 6500, default: 2700 }],
      request: { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { temp: '{{kelvin}}' } } } },
  ],
  test: { action: 'power-on', prepare: 'power-off' },
};

export const WIZ_INTENTS = {
  on: { action: 'power-on' },
  off: { action: 'power-off' },
  brightness: { action: 'set-brightness', params: { dimming: 'brightness' } },
  temp: { action: 'set-white', params: { kelvin: 'temp' } },
};

export function wizConnector(): Connector {
  const c = coerceConnector(RAW_WIZ, 'cloud', 1);
  if (!c) throw new Error('sample connector failed');
  return c;
}

/** Connector code as Gemini writes it for a WiZ bulb: one pure handler that
 *  returns UDP 38899 setPilot requests (never a host, never I/O). */
export const WIZ_CODE = `// WiZ local control: JSON over UDP 38899.
const PORT = 38899;
function pilot(params) {
  return { transport: 'udp', port: PORT, payload: { method: 'setPilot', params: params } };
}
export function on(intent, params) {
  if (intent === 'on') return pilot({ state: true });
  if (intent === 'off') return pilot({ state: false });
  if (intent === 'brightness') return pilot({ dimming: Math.round(params.brightness) });
  if (intent === 'temp') return pilot({ temp: Math.round(params.temp) });
  if (intent === 'rgb') return pilot({ r: params.r, g: params.g, b: params.b });
  if (intent === 'sceneId') return pilot({ sceneId: params.sceneId });
  return null;
}
`;
