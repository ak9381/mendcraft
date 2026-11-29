// The buttons she sees most (Talk, Tools, Read aloud, Edit, a board's Smaller /
// Bigger / Close board, Fit) are labelled by many modules, often again on every
// state change. Instead of threading the pack through each, this swaps a
// button's text node that reads exactly an English label for the pack's word,
// and back to English when the pack goes. It watches only while a pack is on,
// and only the nodes a mutation touched (no full rescans while she works).
import { EN_PACK, LANG_BUTTON_KEYS, type LangStringKey, type LanguagePack } from './languagePack';

/** Button labels translated by text (keys a pack may carry). */
export const RELABEL_KEYS = ['tools', ...LANG_BUTTON_KEYS] as const satisfies readonly LangStringKey[];

const BUTTONISH = 'button, [role="button"], .mc-btn';

export interface Relabeler { apply(pack: LanguagePack | null): void; stop(): void }

export function createRelabeler(root: Node, doc: Document = document): Relabeler {
  let pack: LanguagePack | null = null;
  /** Any label text we know → its key (English, and every pack applied this session). */
  const known = new Map<string, LangStringKey>();
  for (const k of RELABEL_KEYS) { const en = EN_PACK.strings[k]; if (en) known.set(en, k); }
  const target = (k: LangStringKey): string | undefined => (pack ? pack.strings[k] : undefined) ?? EN_PACK.strings[k];
  const fix = (t: Text): void => {
    const raw = t.data;
    const word = raw.trim();
    if (!word || word.length > 40) return;
    const k = known.get(word);
    if (!k) return;
    const el = t.parentElement;
    if (!el?.closest(BUTTONISH)) return;
    const want = target(k);
    if (!want || want === word) return;
    t.data = raw.replace(word, want);
  };
  const scan = (n: Node): void => {
    if (n.nodeType === 3) { fix(n as Text); return; }
    if (n.nodeType !== 1 && n.nodeType !== 11) return;
    const w = doc.createTreeWalker(n, 4 /* SHOW_TEXT */);
    for (let t = w.nextNode(); t; t = w.nextNode()) fix(t as Text);
  };
  let mo: MutationObserver | null = null;
  const watch = (): void => {
    if (mo || typeof MutationObserver === 'undefined') return;
    mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') fix(r.target as Text);
        else r.addedNodes.forEach(scan);
      }
    });
    mo.observe(root, { subtree: true, childList: true, characterData: true });
  };
  const unwatch = (): void => { mo?.disconnect(); mo = null; };
  return {
    apply(next) {
      pack = next;
      if (next) for (const k of RELABEL_KEYS) { const v = next.strings[k]; if (v) known.set(v, k); }
      scan(root);
      if (next) watch(); else unwatch();
    },
    stop: unwatch,
  };
}

/** A stored pack is reused only when it carries every button label shown here;
 *  an older, smaller pack is written fresh by Gemini (and reviewed). */
export const packCoversButtons = (p: LanguagePack): boolean => RELABEL_KEYS.every((k) => !!p.strings[k]);
