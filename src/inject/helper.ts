// The helper (docs/DESIGN.md §4.3, §4.4; D13, D32, D33): our code in the page's tab, in a world of its
// own the page can't see into. It answers the panel over a port the panel opened, finds the page's
// images (F10), and reads those that only exist inside the page. It makes no request. What it changes
// on the page — the layer to choose on, the scroll position — is on its undo list, and is put back
// when it is done, when the page goes away, and when the panel does, whose port then closes.
import { INLINE_IMAGE_MAX_BYTES, SCROLL_SETTLE_MS, SELECTOR_MAX } from '../shared/limits';
import { HELPER_PORT, PROTOCOL_VERSION } from '../shared/protocol';
import {
  areaNow,
  hideFixed,
  ignorePointer,
  PageFrames,
  settled,
  type AreaNow,
  type StepNow,
  type StepOrder,
} from './frames';
import { Overlay, type Choice, type OverlayWords } from './overlay';
import { matching, nameOf, type Box } from './places';
import { isHidden, scanPage, type ScanCoverage, type ScannedImage, type ScanWithin } from './scan';
import { onUserInput, pause, scrollPage, type ScrollEnd } from './scroll';
import { UndoList } from './undo';
import { drawn, titleNow, viewNow, type ViewNow } from './view';

/** What part of the page is wanted (F10 "Modes"). */
export type Within =
  | { by: 'page' }
  | { by: 'selector'; selector: string }
  /** Chosen on the page itself. */
  | { by: 'element' | 'area'; words: OverlayWords };

export interface ScanRequest {
  type: 'scan';
  id: number;
  within?: Within;
  /** Scrolls through the page first, so that it loads what it keeps for later. */
  scroll?: boolean;
}

/** What the panel asks. */
export type HelperRequest =
  | ScanRequest
  | { type: 'blob'; id: number; url: string }
  /** Whether each selector matches anything on the page (F10 "URL rules"). */
  | { type: 'matches'; id: number; selectors: string[] }
  /** A key pressed in the panel while the user chooses on the page. */
  | { type: 'key'; key: string }
  /** Enough scrolled: what is there now is read. */
  | { type: 'enough' }
  /** The user is to choose what a picture will be of (F12): the port's next ones are of that. */
  | { type: 'choose'; id: number; by: 'element' | 'area'; words: OverlayWords }
  /**
   * Before a picture of the page (F12): nothing of ours may be on it, and how large is it? `loaded`: it
   * was laid out anew just now, and may still be loading what goes with that (§10.5).
   */
  | { type: 'view'; id: number; hideFixed?: boolean; loaded?: boolean }
  /** One screen of a picture of the whole page (F12): scrolls there, and says where that is. */
  | ({ type: 'step'; id: number } & StepOrder)
  /** After the picture: is the page still where it was? */
  | { type: 'still'; id: number }
  | { type: 'stop' };

/** What was read, as it was chosen: an element's name, or how many parts a selector matched. */
export interface ReadWithin {
  by: Within['by'];
  name?: string;
  matched?: number;
}

export type HelperAnswer =
  /** The layer is on the page: the user may choose. */
  | { type: 'choosing'; id: number }
  | { type: 'cancelled'; id: number }
  | { type: 'bad-selector'; id: number }
  | { type: 'scrolling'; id: number; screens: number; waiting: boolean }
  | { type: 'scrolled'; id: number; ended: ScrollEnd; screens: number }
  | { type: 'page'; id: number; url: string; title: string; within: ReadWithin }
  | { type: 'matches'; id: number; found: boolean[] }
  | { type: 'images'; id: number; images: ScannedImage[] }
  | { type: 'done'; id: number; coverage: ScanCoverage }
  /** `data`: the image as a `data:` address, which a port can carry. */
  | { type: 'blob'; id: number; data: string }
  | { type: 'no-blob'; id: number; why: 'gone' | 'too-large' }
  /** `name`: of the element, as the page calls it. */
  | { type: 'chosen'; id: number; name: string }
  | ({ type: 'view'; id: number } & ViewNow & Partial<AreaNow>)
  | ({ type: 'step'; id: number } & StepNow)
  | { type: 'still'; id: number; top: number }
  /** What was chosen isn't there any more, or can't be seen. */
  | { type: 'gone'; id: number }
  /** The page's tab isn't shown: the step goes on once it is. */
  | { type: 'waiting'; id: number }
  /** The user used the page while it was photographed: it is put back already. */
  | { type: 'input' }
  /** The page showed another address of its own without loading anew. */
  | { type: 'moved' };

interface Helper {
  build: string;
  /** Still part of the extension that put it here: after an update an old one is cut off (D33). */
  alive(): boolean;
  standDown(): void;
}

/** In the helper's own world: the page never sees it. */
const KEY = '__storeScanHelper';
const world = globalThis as { [KEY]?: Partial<Helper> };
/** Not in TypeScript's own list of what a page has yet. */
const { navigation } = globalThis as unknown as { navigation: EventTarget };

const asText = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'));
    reader.readAsDataURL(blob);
  });

async function readBlob(id: number, url: string): Promise<HelperAnswer> {
  try {
    const blob = await (await fetch(url)).blob();
    return blob.size > INLINE_IMAGE_MAX_BYTES
      ? { type: 'no-blob', id, why: 'too-large' }
      : { type: 'blob', id, data: await asText(blob) };
  } catch {
    // Let go of by the page, or never one of its own.
    return { type: 'no-blob', id, why: 'gone' };
  }
}

/** The page's address without the part that only names a place on it. */
const addressNow = (): string => location.href.replace(/#.*$/s, '');

/** The layers to choose on, of every panel: none may be in a screenshot. */
const layers = new Set<Overlay>();

const matchesOf = (selector: string): Element[] | null =>
  selector.length > SELECTOR_MAX ? null : matching(selector);

function serve(port: chrome.runtime.Port, stop: AbortSignal): void {
  let scanning = new AbortController();
  let enough = new AbortController();
  /** The address of the page as the panel's list shows it, and the one the user chooses on. */
  let scanned: string | null = null;
  let overlay: { layer: Overlay; on: string } | null = null;
  let picked: Choice | null = null;
  let shooting: { frames: PageFrames; stop: AbortController } | null = null;
  const undo = new UndoList();
  const answer = (message: HelperAnswer): void => {
    if (!stop.aborted) port.postMessage({ v: PROTOCOL_VERSION, ...message });
  };
  const end = (): void => {
    scanning.abort();
    shooting?.stop.abort();
    shooting = null;
    picked = null;
    undo.all();
  };

  const point = async (id: number, layer: Overlay): Promise<Choice | null> => {
    overlay = { layer, on: addressNow() };
    layers.add(layer);
    answer({ type: 'choosing', id });
    const choice = await layer.chosen;
    layers.delete(layer);
    if (overlay?.layer === layer) overlay = null;
    return choice;
  };

  /** The part of the page to read; null when there is nothing to read after all. */
  const choose = async (
    id: number,
    by: 'element' | 'area',
    words: OverlayWords,
    signal: AbortSignal,
  ): Promise<{ where: ScanWithin; within: ReadWithin } | null> => {
    const frames = Array.from(document.querySelectorAll('iframe, frame')).some(
      (frame) => !isHidden(frame),
    );
    for (const layer of layers) layer.cancel();
    const choice = await point(id, new Overlay(by, words, frames, undo));
    // Stopped by the panel, which knows.
    if (signal.aborted) return null;
    if (choice === null) {
      answer({ type: 'cancelled', id });
      return null;
    }
    return choice.by === 'area'
      ? { where: { area: choice.area }, within: { by } }
      : { where: { roots: [choice.element] }, within: { by, name: nameOf(choice.element) } };
  };

  const scan = async ({ id, within = { by: 'page' }, scroll }: ScanRequest): Promise<void> => {
    end();
    scanning = new AbortController();
    enough = new AbortController();
    const { signal } = scanning;
    let where: ScanWithin = {};
    let read: ReadWithin = { by: within.by };
    if (within.by === 'element' || within.by === 'area') {
      const chosen = await choose(id, within.by, within.words, signal);
      if (chosen === null) return;
      ({ where, within: read } = chosen);
    } else {
      // Said before the page is scrolled for it.
      if (within.by === 'selector' && matchesOf(within.selector) === null) {
        answer({ type: 'bad-selector', id });
        return;
      }
      if (scroll === true) {
        const { ended, screens } = await scrollPage({
          say: (progress) => {
            if (!signal.aborted) answer({ type: 'scrolling', id, ...progress });
          },
          stop: signal,
          enough: enough.signal,
          undo,
        });
        await pause(SCROLL_SETTLE_MS, signal);
        if (signal.aborted) return;
        answer({ type: 'scrolled', id, ended, screens });
      }
      if (within.by === 'selector') {
        const roots = matchesOf(within.selector) ?? [];
        where = { roots };
        read = { by: 'selector', matched: roots.length };
      }
    }
    scanned = addressNow();
    answer({ type: 'page', id, url: location.href, title: titleNow(), within: read });
    const coverage = await scanPage(
      (images) => {
        if (!signal.aborted) answer({ type: 'images', id, images });
      },
      signal,
      {},
      where,
    );
    if (!signal.aborted) answer({ type: 'done', id, coverage });
  };

  /** The same layer as for images (F12 "Element mode", "Area mode"), for whatever is under the pointer. */
  const pick = async (id: number, by: 'element' | 'area', words: OverlayWords): Promise<void> => {
    end();
    for (const layer of layers) layer.cancel();
    const choice = await point(id, new Overlay(by, words, false, undo, undefined, 'anything'));
    if (choice === null) {
      answer({ type: 'cancelled', id });
      return;
    }
    picked = choice;
    const name = choice.by === 'element' ? nameOf(choice.element) : '';
    answer({ type: 'chosen', id, name });
  };

  const step = async (id: number, order: StepOrder): Promise<void> => {
    for (const layer of layers) layer.cancel();
    if (shooting === null) {
      // The page was put back in between: only a new beginning can go on from there.
      if (!order.first) return;
      const part = picked?.by === 'element' ? picked.element : null;
      const begun = { frames: new PageFrames(undo, part), stop: new AbortController() };
      shooting = begun;
      onUserInput(begun.stop.signal, () => {
        end();
        answer({ type: 'input' });
      });
    }
    const { frames, stop: over } = shooting;
    const now = await frames.step(order, over.signal, () => answer({ type: 'waiting', id }));
    if (now === 'gone') answer({ type: 'gone', id });
    else if (now !== null) answer({ type: 'step', id, ...now });
  };

  const view = async (id: number, alone: boolean, loaded: boolean): Promise<void> => {
    for (const layer of layers) layer.cancel();
    if (loaded && !document.hidden) await settled(stop);
    if (alone) hideFixed(undo);
    const area: Box | null = picked?.by === 'area' ? picked.area : null;
    if (area !== null) ignorePointer(undo);
    await drawn();
    const now = area === null ? {} : areaNow(area);
    if (now === null) answer({ type: 'gone', id });
    else answer({ type: 'view', id, ...viewNow(), ...now });
  };

  port.onMessage.addListener((message: { v?: unknown } & HelperRequest) => {
    if (message.v !== PROTOCOL_VERSION) return;
    switch (message.type) {
      case 'scan':
        void scan(message);
        return;
      case 'blob':
        void readBlob(message.id, message.url).then(answer);
        return;
      case 'matches':
        answer({
          type: 'matches',
          id: message.id,
          found: message.selectors.map((one) => (matchesOf(one)?.length ?? 0) > 0),
        });
        return;
      case 'key':
        overlay?.layer.press(message.key);
        return;
      case 'enough':
        enough.abort();
        return;
      case 'view':
        void view(message.id, message.hideFixed === true, message.loaded === true);
        return;
      case 'step':
        void step(message.id, message);
        return;
      case 'still':
        // Not when the user stepped in: that was said already.
        if (shooting !== null) {
          const { top } = shooting.frames;
          answer(
            top === null
              ? { type: 'gone', id: message.id }
              : { type: 'still', id: message.id, top },
          );
        }
        return;
      case 'choose':
        void pick(message.id, message.by, message.words);
        return;
      case 'stop':
        end();
    }
  });
  stop.addEventListener('abort', end);
  // Kept for the Back button, the page would come back with the layer still on it.
  window.addEventListener('pagehide', end, { signal: stop });
  // Shops change the page under one address, or the address of one page: the list says so (F10).
  navigation.addEventListener(
    'currententrychange',
    () => {
      // What the user was choosing from isn't there any more.
      if (overlay !== null && addressNow() !== overlay.on) overlay.layer.cancel();
      if (scanned === null || addressNow() === scanned) return;
      scanned = null;
      answer({ type: 'moved' });
    },
    { signal: stop },
  );
}

/** Starts the helper, unless a current one is here already. An old one stands down first (D33). */
export function startHelper(build: string): true {
  const before = world[KEY];
  try {
    if (before?.build === build && before.alive?.() === true) return true;
    before?.standDown?.();
  } catch {
    // Whatever an older build left here: it is replaced.
  }
  const ports = new Set<AbortController>();
  const own = chrome.runtime.id;
  const onConnect = (port: chrome.runtime.Port): void => {
    if (port.sender?.id !== own || !port.name.startsWith(HELPER_PORT)) return;
    const open = new AbortController();
    ports.add(open);
    port.onDisconnect.addListener(() => {
      open.abort();
      ports.delete(open);
    });
    serve(port, open.signal);
  };
  chrome.runtime.onConnect.addListener(onConnect);
  world[KEY] = {
    build,
    alive: () => chrome.runtime?.id === own,
    standDown: () => {
      for (const open of ports) open.abort();
      ports.clear();
      chrome.runtime?.onConnect?.removeListener(onConnect);
    },
  };
  return true;
}
