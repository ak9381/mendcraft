// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createRelabeler, packCoversButtons, RELABEL_KEYS } from '../../src/canvas/packRelabel';
import { EN_PACK, coerceLanguagePack, type LanguagePack } from '../../src/canvas/languagePack';

const KN: LanguagePack = {
  lang: 'kn', phrases: {},
  strings: { ...EN_PACK.strings, talk: 'ಮಾತನಾಡಿ', tools: 'ಉಪಕರಣಗಳು', readAloudOn: 'ಓದಿ ಹೇಳು: ಆನ್', readAloudOff: 'ಓದಿ ಹೇಳು: ಆಫ್', edit: 'ಸಂಪಾದಿಸು', smaller: 'ಚಿಕ್ಕದು', bigger: 'ದೊಡ್ಡದು', closeBoard: 'ಬೋರ್ಡ್ ಮುಚ್ಚು', fit: 'ಹೊಂದಿಸು' },
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('packRelabel', () => {
  it('swaps button labels for the pack, keeps badges, and puts English back', async () => {
    document.body.innerHTML = '<div id="r"><button class="mc-fab-mic"><span class="badge">L</span><span>Talk</span></button><button>Tools</button><p>Talk</p></div>';
    const root = document.getElementById('r')!;
    const rl = createRelabeler(root);
    rl.apply(KN);
    const [talk, tools] = root.querySelectorAll('button');
    expect(talk.textContent).toBe('Lಮಾತನಾಡಿ');
    expect(tools.textContent).toBe('ಉಪಕರಣಗಳು');
    expect(root.querySelector('p')!.textContent).toBe('Talk'); // not a button: left alone
    // A module sets the English label again (state change): it is swapped back.
    const ra = document.createElement('button'); ra.textContent = 'Read aloud: On'; root.append(ra);
    await tick();
    expect(ra.textContent).toBe('ಓದಿ ಹೇಳು: ಆನ್');
    ra.firstChild!.textContent = 'Read aloud: Off';
    await tick();
    expect(ra.textContent).toBe('ಓದಿ ಹೇಳು: ಆಫ್');
    rl.apply(null);
    expect(tools.textContent).toBe('Tools');
    expect(ra.textContent).toBe('Read aloud: Off');
    // English: no watching (a new English label stays as it is).
    const b = document.createElement('button'); b.textContent = 'Edit'; root.append(b);
    await tick();
    expect(b.textContent).toBe('Edit');
  });

  it('a stored pack is reused only when it carries every button label', () => {
    expect(packCoversButtons(KN)).toBe(true);
    const old = { ...KN, strings: { ...KN.strings } };
    delete (old.strings as Record<string, string>).talk;
    expect(packCoversButtons(old)).toBe(false);
  });

  it('the new keys are optional: a pack without them still validates', () => {
    const strings = Object.fromEntries(Object.entries(KN.strings).filter(([k]) => !(RELABEL_KEYS as readonly string[]).includes(k)).map(([k]) => [k, 'ಉಳಿಸು']));
    expect(coerceLanguagePack({ lang: 'kn', strings, phrases: {} }).ok).toBe(true);
  });
});
