// A hotty host that runs inside a test (SDK.md §4.4).

import { ackOf } from "../acks.ts";
import { CAPS, DETAIL, ERROR } from "../bodies.ts";
import { deltaOf, menuFind, menuLevelOf, menuOf, menuShowOf, touchOf, type MenuItem, type MenuTree, type Op, type TouchArea } from "../commands.ts";
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  EVENT_AUX_CLICK,
  EVENT_CONTEXT_MENU,
  EVENT_GESTURE,
  EVENT_GESTURE_END,
  EVENT_GESTURE_START,
  EVENT_POINTER,
  EVENT_WHEEL,
  MAX_SIZE,
  MOD_ALT,
  MOD_CTRL,
  MOD_SHIFT,
  MOD_SUPER,
  POINTER_MOUSE,
  POINTER_PEN,
  POINTER_TOUCH,
  VERSION,
  VERSIONS,
  answerVersion,
} from "../constants.ts";
import { DEFAULT_MAX, Decoder } from "../decoder.ts";
import { encode } from "../encode.ts";
import { chars, Field } from "../field.ts";
import { decodeKeys, keyText, parseKey, type Keymap, platformOf, readKey, resolve as resolveKeymap } from "../keys.ts";
import { type Area, Caps, type CapsBody, type Event, HottyError, type Message } from "../messages.ts";
import { pack, readBody, type Type } from "../msgpack.ts";
import { validName } from "../names.ts";
import {
  attr,
  box,
  closest,
  control,
  editingHost,
  find,
  focusable,
  hyperlink,
  isElement,
  listens,
  reportsClick,
  Surface,
  submits,
  textOf,
  walk,
} from "./dom.ts";
import { keymaps, keyReader, keySequence, splitName, textField } from "./keys.ts";
import { Screen } from "./screen.ts";

// The body of an a=field (SPEC §6.4), by its fields' types.
const FIELD: Type = { rev: "int", value: "str", from: "int", to: "int", text: "str", sel: ["int"], checked: "bool" };

// Where the code points of a value begin, in bytes of its UTF-8 and in its
// UTF-16 units, and its end (SPEC §6.4: positions fall between code points).
function codePoints(v: string): { bytes: number[]; units: number[] } {
  const bytes: number[] = [];
  const units: number[] = [];
  let b = 0;
  let u = 0;
  for (const c of v) {
    bytes.push(b);
    units.push(u);
    b += utf8.encode(c).length;
    u += c.length;
  }
  bytes.push(b);
  units.push(u);
  return { bytes, units };
}

// The UTF-16 index of a byte position of v; undefined past its end or inside a code point.
function unitOf(v: string, pos: number): number | undefined {
  const { bytes, units } = codePoints(v);
  const i = bytes.indexOf(pos);
  return i < 0 ? undefined : units[i];
}

// The index in grapheme clusters of the cluster that holds a UTF-16 index of v: a place inside one is its start.
function clusterOf(v: string, unit: number): number {
  let k = 0;
  let u = 0;
  for (const c of chars(v)) {
    if (u + c.length > unit) break;
    u += c.length;
    k++;
  }
  return k;
}

// The byte position of a place counted in grapheme clusters.
function bytesOf(v: string, cluster: number): number {
  return utf8.encode(chars(v).slice(0, cluster).join("")).length;
}

type El = NonNullable<ReturnType<Surface["byId"]>>;
type AnyNode = Parameters<typeof walk>[0];

/** Why a user's action could not be done, or the program broke the protocol. */
export type HostErrorCode =
  | "protocol" // the program broke the protocol (a strict host)
  | "not-host" // the terminal is not a hotty host
  | "no-surface"
  | "no-element"
  | "detached" // the surface is detached, and reports nothing
  | "not-placed"
  | "no-press" // the surface did not ask for presses
  | "not-control" // the element is not a control that takes this
  | "no-report" // nothing with an id reports this click
  | "no-drag" // no drag is in progress
  | "dragging" // a drag is already in progress
  | "gesturing"; // a gesture is already in progress

/** An error of the test host: a user's action it could not do, or the program's protocol error. */
export class HostError extends Error {
  readonly code: HostErrorCode;
  constructor(code: HostErrorCode, message: string) {
    super("hotty test host: " + message);
    this.name = "HostError";
    this.code = code;
  }
}

/**
 * The capabilities a Host reports unless its options say otherwise. Its
 * features are the ones it can honour: it lays nothing out, so it has no
 * passthrough, but it hears where the pointer is (hover), counts clicks
 * (count, {@link Host.doubleClick}) and records the menu a program shows
 * (menu, {@link Host.menu}).
 */
export function defaultCaps(): CapsBody {
  return {
    v: VERSION,
    cellcss: { w: 9, h: 18 },
    scale: 1,
    scheme: "dark",
    features: ["hover", "count", "menu"],
    limits: { surfaces: 64, message: DEFAULT_MAX },
    host: "hotty-ts-test",
  };
}

/** Options of a {@link Host}. */
export interface HostOptions {
  /**
   * Capability fields to report instead of the defaults' ({@link defaultCaps}),
   * each sent as its type (SPEC §4): scale as a float, whole or not.
   * `features` replaces the default list: a test that wants a host without
   * hover or menus names the ones it has. The
   * host speaks VERSIONS whatever v they give: it answers a query in the
   * highest version the query lists that it speaks, and a query that lists
   * none gets EVERSION.
   */
  caps?: CapsBody;
  /**
   * A terminal that is not a hotty host: it answers DA1 and the cursor's
   * position, and ignores hotty, until becomeHost.
   */
  text?: boolean;
  /**
   * Record protocol errors (errors()) instead of throwing them from write: a
   * malformed message, one the host refuses as EINVAL, or a hotty command
   * other than the query sent to a terminal that is not a host.
   */
  lenient?: boolean;
  /** Answer the kitty graphics query, as a terminal that shows images does. */
  kittyGraphics?: boolean;
  /** The terminal's size in cells; 80 × 24 by default. */
  cols?: number;
  rows?: number;
  /**
   * How many rows a placement with auto rows gets, for its surface laid out
   * cols wide. The default counts the body's lines of text.
   */
  autoRows?: (s: Surface, cols: number) => number;
}

/** A pointer location and the element hit there, supplied by the test. */
export interface PointerHit {
  surface?: string;
  target?: string | El;
  x: number;
  y: number;
  /**
   * During a drag, the whole milliseconds since its press, for the points
   * of a precise drag (SPEC §9.1); the time of the point before when left
   * out, 0 at the press.
   */
  ms?: number;
  /** A pen's pressure, from 0 to 1, for the points of a precise drag. */
  pressure?: number;
}

interface PointerHold {
  s: Surface;
  start: El | undefined;
  aux?: El;
  button: number;
  hit: PointerHit;
  keys: readonly string[];
  kind: string; // the kind of pointer that pressed
}

// A drag in progress: the pointer is its surface's until the release.
interface Drag {
  s: Surface;
  button: number;
  pointer: string; // the kind of pointer that began it
  finger?: number; // a touch's drag's finger (SPEC §9.1)
  start: El; // the element that opted in, where it began
  id: string; // its id
  t: string; // the element under the pointer, as last reported
  c: number;
  r: number; // the cell under the pointer, as last reported
  from: [number, number]; // the cell where it began
  n: [number, number]; // the element's data-steps when the drag began: none is 0
  x: number;
  y: number; // the step as last reported, along each counted axis
  tn: [number, number]; // t's data-steps as last reported: none is 0
  tx: number;
  ty: number; // the step in t as last reported, along each counted axis
  precise: boolean; // path beside drag in the element's data-on, and steps: every point goes (SPEC §9.1)
  pts: [number, number, number][]; // a precise drag's points since its last event
  pressure: number[] | undefined; // their pen's pressure: undefined once one has none
  ms: number; // the time of the last point, since the press
}

// A paced surface (SPEC §9.10): what it holds, and its round out. The host
// keeps one round out at a time.
interface Pacing {
  acked: number; // the last ack heard, no greater than the count sent
  out: number; // the count with the last round sent: it is out while acked is below it
  held: Held[];
  hovered: string | undefined; // the t of the last hover the program heard
}

// An event held for a round, and how many it stands for.
interface Held {
  kind: string;
  target: string;
  detail: Record<string, unknown> | undefined;
  finger: number; // a touch's finger, -1 for none
  merged: number;
}

// The kinds a paced surface holds while its round is out (SPEC §9.10).
const HELD = new Set(["drag", "move", "wheel", "gesture", "hover", "caret", "view", "fit", "input", "aim"]);

// Whether next merges into h, the newest held for its finger (SPEC §9.10):
// of the same kind and element (for hover, any element) with the same
// mods, a wheel of the same precise; or a caret into its field's input.
function mergeable(h: Held, next: Held): boolean {
  if (h.kind === "input" && next.kind === "caret") return h.target === next.target;
  if (h.kind === "hover" && next.kind === "hover") return true;
  if (h.kind !== next.kind || h.target !== next.target || (h.detail?.mods ?? 0) !== (next.detail?.mods ?? 0)) return false;
  return h.kind !== "wheel" || h.detail?.precise === next.detail?.precise;
}

// Merges next into h: a caret becomes its input's sel, a precise drag's
// points add up, with their pressure while both have it, a wheel's pixels
// sum, and of everything else the last stands.
function merge(h: Held, next: Held) {
  const old = h.detail ?? {};
  let d = next.detail;
  if (h.kind === "input" && next.kind === "caret") {
    h.detail = { ...old, sel: d?.sel };
    return;
  }
  if (h.kind === "drag" && d) {
    const pts = old.pts as unknown[] | undefined;
    const pr = old.pressure as number[] | undefined;
    d = { ...d };
    if (pts) d.pts = [...pts, ...((d.pts as unknown[] | undefined) ?? [])];
    if (pr && d.pressure) d.pressure = [...pr, ...(d.pressure as number[])];
    else delete d.pressure;
  } else if (h.kind === "wheel" && d) {
    d = { ...d, dx: Number(old.dx ?? 0) + Number(d.dx ?? 0), dy: Number(old.dy ?? 0) + Number(d.dy ?? 0) };
  }
  h.kind = next.kind;
  h.target = next.target;
  h.detail = d;
}

// A gesture in progress (SPEC §9.8): two fingers, or a touchpad's pinch, on
// an element with gesture in its data-on.
interface Gesture {
  from: [number, number]; // the centre's cell at the start
  s: Surface;
  t: string; // the element's id
  n: [number, number]; // its data-steps: none is 0
  pointer: string;
  fingers: number;
  scale: number;
  rotation: number;
  c: number;
  r: number;
  x: number;
  y: number; // the centre's step, along each counted axis
}

/** Where a finger's drag or a gesture's centre is, beside its cell (SPEC §9.1, §9.8). */
export interface TouchOptions {
  /** The step in the element, for one with data-steps: clamped to its count, ignored along an axis it does not count. */
  x?: number;
  y?: number;
  /** The step in t, for a t with drop in its data-on and data-steps, in a drag's move and end. */
  tx?: number;
  ty?: number;
  /** The modifier keys held on a keyboard ("shift", "ctrl", "alt", "super"). */
  keys?: readonly string[];
  /** In a drag's move and end, the whole milliseconds since the touch-down, for a precise drag's points (SPEC §9.1). */
  ms?: number;
}

/** A gesture's start (SPEC §9.8). */
export interface GestureOptions extends TouchOptions {
  /** How many fingers are down: 2 by default. */
  fingers?: number;
  /** A touchpad's pinch, of the mouse's kind, rather than fingers on the screen. */
  touchpad?: boolean;
}

/** A gesture's transform since its start and where its centre is (SPEC §9.8); what is left out stays as it was. */
export interface GestureMove {
  /** The fingers' spread over their spread at the start. */
  scale?: number;
  /** The turn since the start, in degrees, clockwise, counted on past a turn. */
  rotation?: number;
  /** The surface's cell under the centre. */
  c?: number;
  r?: number;
  /** The centre's step in an element with data-steps. */
  x?: number;
  y?: number;
  /** How many fingers are down; at the end, those that made it. */
  fingers?: number;
}

/** A wheel's turn (SPEC §9.9). */
export interface WheelOptions {
  /** A device that scrolls by pixels, a touchpad's, rather than a notched wheel. Default false. */
  precise?: boolean;
  /** The modifier keys held. */
  keys?: readonly string[];
}

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

// The rows a placement with auto rows gets by default: a row for each line
// of the body's text, wrapped at cols.
function estimateRows(s: Surface, cols: number): number {
  const body = s.body();
  if (!body) return 1;
  let rows = 0;
  for (const line of textOf(body).trim().split("\n")) {
    const n = [...line.trim()].length;
    rows += Math.max(1, Math.ceil(n / Math.max(1, cols)));
  }
  return Math.max(1, rows);
}

/**
 * A hotty host for a test: a terminal the program writes to ({@link write})
 * and reads from (it is an async iterable of what the terminal sends). The
 * test then looks at what the program showed, and plays the user.
 *
 * It keeps every surface's document as the program's commands leave it,
 * with the delta operations and the morph of SPEC §6, and answers each
 * command as SPEC §3.6 has hosts do. It lays nothing out and draws no
 * pixels: a placement with auto rows gets an estimate (autoRows), a click
 * or a press reports the area the test gave its element (setArea), a
 * document that asks to scroll records its axes (Surface.scroll), and
 * reveal and scroll move nothing. It does not list view: what is in view is a
 * test's to emit.
 *
 * It also answers what terminals answer: Primary Device Attributes, the
 * cursor's position, the background colour, and, when asked to, the kitty
 * graphics query. It keeps the cells the program printed (screen, lines)
 * and where it left the cursor. A placement made on the alternate screen
 * goes with it, and so does its surface; a full reset deletes every
 * surface (SPEC §5.4) and ends the session, with the resources it stored
 * (SPEC §2, §7.1). The test can make it lose every surface and resource
 * without a word (forget). It keeps the touch areas the program names for
 * each screen, and checks them as a host does (touchAreas, SPEC §9.6); no
 * finger reaches them.
 *
 * It speaks 0.11, 0.12 and 0.13, in the version the query shares (0.13
 * without one). In a 0.11 session a surface placed with pace=1 has its frequent
 * events paced by the program's answers, with one round out at a time
 * (SPEC §9.10): what it holds goes when a command's ack covers the round,
 * an a=ready's among them, and before anything else the host sends.
 */
export class Host implements AsyncIterable<Uint8Array> {
  readonly cols: number;
  readonly rows: number;
  #caps: CapsBody;
  #heard: CapsBody; // the capabilities the program last heard (SPEC §4)
  #queried = false; // the program has asked, so it hears of changes
  #faultOp = -1; // the index of the op a delta failed at, or -1
  #menus: [MenuTree | undefined, MenuTree | undefined] = [undefined, undefined]; // the program's menu on the main and the alternate screen
  #shown = false; // the program shows a level of it (a=menu:show=1)
  #menuSeq: string[] = []; // the keys of the level shown
  #touch: [TouchArea[], TouchArea[]] = [[], []]; // the program's touch areas (a=touch) on the main and the alternate screen
  #prefix: Surface | undefined; // the surface whose keys all reach the program, while it has the keyboard (SPEC §10.5)
  #text: boolean;
  #late: Message | undefined; // a query asking for a late answer, held while not a host
  readonly #lenient: boolean;
  readonly #kitty: boolean;
  readonly #autoRows: (s: Surface, cols: number) => number;

  // What the program writes, parsed as it comes.
  #state = 0; // 0 text, 'e' after ESC, '[' CSI, ']' OSC, 'P' another string
  #seq: number[] = [];
  #partial: number[] = []; // the start of a UTF-8 character split between writes
  #dec = new Decoder();
  #invalid = 0;
  #output: Uint8Array[] = [];
  #scr: Screen;
  #main: Screen | undefined; // the main screen, while the alternate one is on
  #hidden = false; // the cursor is not on show (DECTCEM)

  #surfaces = new Map<string, Surface>();
  #created = 0;
  #res = new Map<string, { mime: string; data: Uint8Array }>();
  #keyboard: Surface | undefined; // the surface that has the keyboard
  readonly #buttons = new Set<number>();
  #hold: PointerHold | undefined;
  #clickRun: { el: El; count: number } | undefined;
  #drag: Drag | undefined; // the mouse's or the pen's drag in progress (SPEC §9.1)
  #fingers = new Map<number, Drag | undefined>(); // the fingers down, by number, each with its drag (SPEC §9.1)
  #gesture: Gesture | undefined; // the gesture in progress (SPEC §9.8)
  #kind: string = POINTER_MOUSE; // the kind of pointer the test plays with (usePointer)
  #heardKind: string | undefined; // the kind the program last heard of (SPEC §9, pointer)
  #moving: { s: Surface; t: string } | undefined; // the element with move the pointer is over, as the program heard it (SPEC §9.4)
  #pacing = new WeakMap<Surface, Pacing>(); // the paced surfaces (SPEC §9.10)
  #counts = new WeakMap<Surface, number>(); // the events sent each surface since its a=doc created it
  #hovered: Surface | undefined; // the surface the pointer is on
  #alt = false;
  #commands: Message[] = [];
  #replies: Message[] = [];
  #events: Event[] = [];
  #opened: string[] = [];
  #errs: string[] = [];
  #newErrs: string[] = [];

  // The program's input: what the host sent, not read yet.
  #in: Uint8Array[] = [];
  #closed = false;
  #wake: (() => void) | undefined;

  constructor(options: HostOptions = {}) {
    this.cols = options.cols ?? 80;
    this.rows = options.rows ?? 24;
    this.#caps = { ...defaultCaps(), ...options.caps };
    // What the program sends is decoded with at most the limit the host
    // reports as limits.message (SPEC §13), DEFAULT_MAX when the caps name
    // none.
    const message = this.#caps.limits?.message ?? 0;
    this.#dec.max = message > 0 ? message : DEFAULT_MAX;
    if (!(message > 0)) this.#caps.limits = { ...this.#caps.limits, message: DEFAULT_MAX };
    this.#heard = this.#caps;
    this.#text = options.text ?? false;
    this.#lenient = options.lenient ?? false;
    this.#kitty = options.kittyGraphics ?? false;
    this.#autoRows = options.autoRows ?? estimateRows;
    this.#scr = new Screen(this.cols, this.rows);
  }

  /** The capabilities the host reports. */
  get caps(): Caps {
    return new Caps(this.#caps);
  }

  /** Whether the terminal is a hotty host: false when made with text, until becomeHost. */
  get host(): boolean {
    return !this.#text;
  }

  /**
   * Makes a terminal made with text a host from now on, as a terminal
   * attaching to a multiplexer's pane does (SDK.md §4.4): it answers the
   * query that asked for a late answer and was not answered, if one was
   * sent and not withdrawn (SPEC §4), and every command after.
   */
  becomeHost(): void {
    if (!this.#text) return;
    this.#text = false;
    const q = this.#late;
    this.#late = undefined;
    if (q) this.#command(q);
  }

  // --- the terminal's two sides ------------------------------------------------

  // Writes to the program's input. What the paced surfaces hold goes
  // first, so that nothing jumps a held event (SPEC §9.10, Order).
  #send(s: string) {
    if (this.#closed) return;
    this.#flushHeld();
    this.#write(s);
  }

  #write(s: string) {
    if (this.#closed) return;
    this.#in.push(utf8.encode(s));
    this.#wake?.();
  }

  /**
   * What the host has sent the program and nothing has read, taken now: for
   * a test that hands a program its input itself.
   */
  take(): Uint8Array {
    const out = new Uint8Array(this.buffered);
    let o = 0;
    for (const b of this.#in) {
      out.set(b, o);
      o += b.length;
    }
    this.#in = [];
    return out;
  }

  /** How many bytes the host has sent that the program has not read. */
  get buffered(): number {
    return this.#in.reduce((n, b) => n + b.length, 0);
  }

  /** The program's input: answers, events and keys, as a terminal sends them, until close. */
  async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    for (;;) {
      if (this.#in.length > 0) {
        yield this.take();
        continue;
      }
      if (this.#closed) return;
      await new Promise<void>((resolve) => (this.#wake = resolve));
      this.#wake = undefined;
    }
  }

  /** Ends the program's input, once it has read what was sent. */
  close(): void {
    this.#closed = true;
    this.#wake?.();
  }

  /** Sends text to the program as keys typed: "q", "\r" for Enter, "\x03" for Ctrl-C, "\x1b" for Escape. */
  type(keys: string): void {
    for (const k of decodeKeys(utf8.encode(keys))) if (k !== undefined) this.#menuKey(k);
    this.#send(keys);
  }

  /**
   * The program's output. It is parsed as it comes: hotty commands are
   * carried out and answered, the terminal's queries answered, and the rest
   * kept as cells. A strict host throws a HostError, once the whole write
   * is taken, for a protocol error in it.
   */
  write(data: string | Uint8Array): boolean {
    const b = typeof data === "string" ? utf8.encode(data) : data;
    this.#output.push(b.slice());
    for (const c of b) this.#byte(c);
    const errs = this.#newErrs;
    this.#newErrs = [];
    if (errs.length > 0 && !this.#lenient) throw new HostError("protocol", errs.join("; "));
    return true;
  }

  #byte(c: number) {
    switch (this.#state) {
      case 0:
        if (c === 0x1b) this.#state = 0x65; // 'e'
        else if (c < 0x20 || c === 0x7f) this.#scr.control(c);
        else this.#printable(c);
        return;
      case 0x65: // after ESC
        this.#state = 0;
        switch (c) {
          case 0x5b: // [
            this.#state = 0x5b;
            this.#seq = [];
            return;
          case 0x5d: // ]
            this.#state = 0x5d;
            this.#seq = [0x1b, 0x5d];
            return;
          case 0x50: // P, _, ^, X: strings
          case 0x5f:
          case 0x5e:
          case 0x58:
            this.#state = 0x50;
            this.#seq = [0x1b, c];
            return;
          case 0x37: // 7
            this.#scr.save();
            return;
          case 0x38: // 8
            this.#scr.restore();
            return;
          case 0x44: // D
            this.#scr.index();
            return;
          case 0x45: // E
            this.#scr.index();
            this.#scr.col = 0;
            return;
          case 0x4d: // M
            this.#scr.reverseIndex();
            return;
          case 0x63: // c
            this.#reset();
            return;
        }
        return;
      case 0x5b: // CSI
        if (c >= 0x40 && c <= 0x7e) {
          this.#state = 0;
          this.#csi(String.fromCharCode(...this.#seq), String.fromCharCode(c));
          return;
        }
        this.#seq.push(c);
        return;
      case 0x5d: // OSC
      case 0x50: {
        const seq = this.#seq;
        seq.push(c);
        const n = seq.length;
        if ((this.#state === 0x5d && c === 0x07) || (n >= 2 && seq[n - 2] === 0x1b && c === 0x5c)) {
          const kind = this.#state;
          this.#state = 0;
          const s = binary(seq);
          if (kind === 0x5d) this.#osc(s);
          else this.#str(s);
        }
        return;
      }
    }
  }

  #printable(c: number) {
    const p = this.#partial;
    p.push(c);
    const want = p[0]! < 0x80 ? 1 : p[0]! >= 0xf0 ? 4 : p[0]! >= 0xe0 ? 3 : 2;
    if (p.length < want) return;
    this.#partial = [];
    this.#scr.put(fromUtf8.decode(new Uint8Array(p)));
  }

  // Enters or leaves the alternate screen. A placement made there belongs
  // to it: leaving deletes its surface (SPEC §5.4, SHOULD).
  #altScreen(on: boolean) {
    if (on !== this.#alt) {
      // The screen changed: the level shown hides, and leaving the
      // alternate screen drops its menu (SPEC §10.7) and its touch areas
      // (SPEC §9.6).
      this.#shown = false;
      if (this.#alt) {
        this.#menus[1] = undefined;
        this.#touch[1] = [];
      }
    }
    if (!on && this.#alt) {
      for (const [name, s] of this.#surfaces) {
        if (s.placed && s.alt) {
          if (this.#keyboard === s) this.#keyboard = undefined;
          this.#cancelPointer(s, false);
          this.#surfaces.delete(name);
        }
      }
    }
    if (on && !this.#alt) {
      this.#main = this.#scr;
      this.#scr = new Screen(this.cols, this.rows, true);
    } else if (!on && this.#alt) {
      this.#scr = this.#main!;
    }
    this.#alt = on;
  }

  // RIS: a full reset deletes every surface (SPEC §5.4) and ends the
  // session, with the resources it stored (§2, §7.1), drops both screens'
  // touch areas (§9.6), and forgets a held late query (§4).
  #reset() {
    this.#late = undefined;
    this.#surfaces.clear();
    this.#res.clear();
    this.#keyboard = undefined;
    this.#prefix = undefined;
    this.#buttons.clear();
    this.#hold = undefined;
    this.#clickRun = undefined;
    this.#drag = undefined;
    this.#fingers.clear();
    this.#gesture = undefined;
    this.#moving = undefined;
    this.#heardKind = undefined;
    this.#hovered = undefined;
    this.#caps = { ...this.#caps, v: VERSION };
    this.#queried = false;
    this.#menus = [undefined, undefined];
    this.#touch = [[], []];
    this.#shown = false;
    this.#scr = new Screen(this.cols, this.rows);
    this.#alt = false;
    this.#hidden = false;
  }

  #cursorReport(): string {
    return `${this.#scr.row - this.#scr.top + 1};${Math.min(this.#scr.col, this.cols - 1) + 1}`;
  }

  #csi(params: string, final: string) {
    if (final === "c" && (params === "" || params === "0")) this.#send("\x1b[?62;22c");
    else if (final === "n" && params === "6") this.#send(`\x1b[${this.#cursorReport()}R`);
    else if (final === "n" && params === "?6") this.#send(`\x1b[?${this.#cursorReport()}R`);
    else if ((final === "h" || final === "l") && ["?1049", "?1047", "?47"].includes(params)) this.#altScreen(final === "h");
    else if ((final === "h" || final === "l") && params === "?25") this.#hidden = final === "l";
    else this.#scr.csi(params, final);
  }

  // The kitty graphics query: a=q on an image id.
  #str(seq: string) {
    if (!this.#kitty || !seq.startsWith("\x1b_G")) return;
    const ctl = seq.slice(3).replace(/\x1b\\$/, "").split(";")[0]!;
    let id = "";
    let query = false;
    for (const kv of ctl.split(",")) {
      const [k, v = ""] = kv.split("=");
      if (k === "i") id = v;
      if (k === "a") query = v === "q";
    }
    if (query && id) this.#send(`\x1b_Gi=${id};OK\x1b\\`);
  }

  #osc(seq: string) {
    if (seq.startsWith("\x1b]11;?")) {
      this.#send("\x1b]11;" + (this.caps.light() ? "rgb:ffff/ffff/ffff" : "rgb:1212/1212/1a1a") + "\x1b\\");
      return;
    }
    const before = this.#dec.invalid;
    const f = this.#dec.feed(seq);
    if (this.#dec.invalid > before) {
      this.#invalid += this.#dec.invalid - before;
      this.#protocol(`a malformed hotty message (SPEC §3.7): ${JSON.stringify(seq.slice(0, 80))}`);
    }
    if (f.result !== "complete") return;
    const m = f.message;
    this.#commands.push(m);
    if (this.#text) {
      if (m.get("a") !== "q") this.#protocol(`a hotty command to a terminal that is not a host (SPEC §14): ${ctlString(m)}`);
      // One query held at a time: any other takes its place (SPEC §4).
      else this.#late = m.get("late") === "1" && m.get("q") !== "2" ? m : undefined;
      return;
    }
    this.#command(m);
  }

  #protocol(msg: string) {
    this.#errs.push(msg);
    this.#newErrs.push(msg);
  }

  // --- commands ---------------------------------------------------------------

  // Carries out one command and answers it (SPEC §3.6).
  #command(m: Message) {
    const a = m.get("a") ?? "";
    this.#faultOp = -1;
    // An ack that is no whole number up to 2^53 − 1 is
    // EINVAL, and the command is not applied; a good one answers rounds
    // whether the command succeeds or fails (SPEC §9.10).
    const badAck = m.get("ack") !== undefined && ackOf(m) === undefined;
    if (!badAck) this.#answer(m);
    const { code, detail, extra } = badAck ? { code: "EINVAL", detail: "bad ack", extra: [] as [string, string][] } : this.#do(a, m);
    if (code === "EINVAL") this.#protocol(`${a} refused: EINVAL (${detail}): ${ctlString(m)}`);
    // Only errors, unless asked: a command with n, and a query, are
    // answered whatever the outcome (SPEC §3.5).
    const q = m.get("q") ?? (m.get("n") !== undefined || a === "q" || a === "hit" ? "0" : "1");
    if (!(q === "2" || (q === "1" && !code))) {
      const ctl: [string, string][] = [["a", code ? "err" : "ok"]];
      const n = m.get("n");
      if (n !== undefined) ctl.push(["n", n]);
      const s = m.get("s");
      if (s !== undefined) ctl.push(["s", s]);
      ctl.push(["re", a], ...extra);
      // A delta's error names the op at fault (SPEC §6.1).
      if (code && this.#faultOp >= 0) ctl.push(["i", String(this.#faultOp)]);
      let payload: Uint8Array | undefined;
      if (code) payload = pack({ code, detail }, ERROR);
      else if (a === "q") {
        payload = pack(this.#caps, CAPS);
        this.#heard = this.#caps;
        this.#queried = true;
      } else if (a === "hit") payload = pack({}); // no layout: no element at the cell
      this.#reply(encode(ctl, payload));
    }
    // After the reply: the host lays the document out on its next frame,
    // and fit comes from that layout.
    if (!code) this.#refit(a, m);
  }

  #reply(enc: string) {
    this.#record(enc);
    this.#send(enc);
  }

  // Notes a reply or an event the host sends.
  #record(enc: string) {
    const f = new Decoder().feed(enc);
    if (f.result === "complete") {
      if (f.message.reply()) this.#replies.push(f.message);
      const ev = f.message.event();
      if (ev) this.#events.push(ev);
    }
  }

  // --- pacing (SPEC §9.10) -------------------------------------------------------

  // Takes a command's ack: on a paced surface, an ack greater than the
  // last heard answers the round it covers, one past the events sent all
  // of them, and what is held goes as the next round.
  #answer(m: Message) {
    const n = ackOf(m);
    const s = this.#surfaces.get(m.get("s") ?? "");
    const p = s && this.#pacing.get(s);
    if (n === undefined || !s || !p) return;
    const ack = Math.min(n, this.#count(s));
    if (ack <= p.acked) return;
    p.acked = ack;
    if (p.acked >= p.out) this.#release(s, p, true);
  }

  #count(s: Surface): number {
    return this.#counts.get(s) ?? 0;
  }

  // Sends an event, or holds it on a paced surface whose round is out.
  // An event of another kind sends what every paced surface holds first.
  #pace(s: Surface, kind: string, target: string, detail: Record<string, unknown> | undefined) {
    const held = HELD.has(kind) && !((kind === "hover" || kind === "move") && detail?.out === true);
    if (!held) this.#flushHeld();
    const p = this.#pacing.get(s);
    if (p && held && (p.held.length > 0 || p.out > p.acked)) {
      const e: Held = { kind, target, detail, finger: typeof detail?.finger === "number" ? detail.finger : -1, merged: 1 };
      for (let i = p.held.length - 1; i >= 0; i--) {
        const h = p.held[i]!;
        if (h.finger !== e.finger) continue;
        if (mergeable(h, e)) {
          merge(h, e);
          h.merged++;
          return;
        }
        break;
      }
      p.held.push(e);
      return;
    }
    this.#deliver(s, kind, target, detail);
    if (p) {
      if (kind === "hover") p.hovered = target;
      p.out = this.#count(s);
    }
  }

  // Sends what a surface holds, in the order held, as a round out when
  // round is true. A merged hover back on what the program last heard is
  // no news, and is dropped.
  #release(s: Surface, p: Pacing, round: boolean) {
    const held = p.held;
    p.held = [];
    let sent = false;
    for (const h of held) {
      if (h.kind === "hover") {
        if (h.merged > 1 && h.target === p.hovered) continue;
        p.hovered = h.target;
      }
      this.#deliver(s, h.kind, h.target, h.detail);
      sent = true;
    }
    if (round && sent) p.out = this.#count(s);
  }

  // Sends what every paced surface holds, by name.
  #flushHeld() {
    for (const name of [...this.#surfaces.keys()].sort()) {
      const s = this.#surfaces.get(name)!;
      const p = this.#pacing.get(s);
      if (p && p.held.length > 0) this.#release(s, p, true);
    }
  }

  // Writes an event, counted for its surface.
  #deliver(s: Surface, kind: string, target: string, detail: Record<string, unknown> | undefined) {
    this.#counts.set(s, this.#count(s) + 1);
    const ctl: [string, string][] = [["a", "ev"], ["s", s.name], ["e", kind]];
    if (target !== "") ctl.push(["t", target]);
    const enc = encode(ctl, detail === undefined ? undefined : pack(detail, DETAIL.get(kind)));
    this.#record(enc);
    this.#write(enc);
  }

  /**
   * Whether a surface is paced (pace=1 in a 0.11 session, SPEC §9.10):
   * its held kinds wait while its round is out, for the program's answer.
   */
  paced(surface: string): boolean {
    const s = this.#surfaces.get(surface);
    return s !== undefined && this.#pacing.has(s);
  }

  #do(a: string, m: Message): { code?: string; detail?: string; extra: [string, string][] } {
    const ok = { extra: [] as [string, string][] };
    const err = (code: string, detail: string) => ({ code, detail, extra: [] as [string, string][] });
    // This host speaks VERSIONS (SPEC §4, §15): it answers a query in the
    // highest version the query lists, in whatever order and among whatever
    // others, and one that lists none with EVERSION and the versions it
    // speaks, lowest first. The session stays in the version answered.
    if (a === "q") {
      const v = answerVersion(m.get("v"));
      if (v === undefined) return err("EVERSION", VERSIONS.join(","));
      this.#caps.v = v;
      return ok;
    }
    if (a === "res") {
      const id = m.get("id");
      if (!id) return err("EINVAL", "missing id");
      const old = this.#res.get(id);
      const limit = this.#caps.limits?.resources ?? 0;
      if (limit > 0 && this.#resBytes() - (old?.data.length ?? 0) + m.payload.length > limit) return err("EQUOTA", "resources");
      this.#res.set(id, { mime: m.get("type") ?? "", data: m.payload });
      return ok;
    }
    if (a === "del") {
      const id = m.get("id");
      if (id !== undefined && !m.get("s")) {
        this.#res.delete(id);
        return ok;
      }
      if (m.get("s") === undefined) {
        this.#hold = undefined;
        this.#drag = undefined;
        this.#fingers.clear();
        this.#gesture = undefined;
        this.#moving = undefined;
        this.#surfaces.clear();
        this.#keyboard = undefined;
        return ok;
      }
    }
    if (a === "ready") {
      // It answers by its ack, taken before (#answer), and changes nothing;
      // with no s it answers the terminal's stream, which this host does
      // not pace (SPEC §9.10).
      const name = m.get("s");
      if (name === undefined) return ok;
      if (!validName(name)) return err("EINVAL", "bad surface name");
      return this.#surfaces.has(name) ? ok : err("ENOENT", "no surface " + name);
    }
    if (a === "menu") {
      // The program's menu, and the level of it shown (SPEC §10.7). A host
      // without the feature takes no a=menu.
      if (!this.caps.has("menu")) return err("EINVAL", "no menus here");
      return this.#menuCommand(m);
    }
    if (a === "touch") {
      // The cells where a finger drags as the mouse, kept for the screen
      // it is sent on (SPEC §9.6). No finger reaches them here.
      try {
        this.#touch[this.#screen()] = touchOf(m);
      } catch (e) {
        if (!(e instanceof HottyError)) throw e;
        return err(e.code, e.detail ?? "");
      }
      return ok;
    }
    if (!["doc", "place", "hide", "delta", "del", "detach", "focus", "blur", "field", "hit"].includes(a)) return err("EINVAL", "unknown action " + a);
    const name = m.get("s");
    if (name === undefined || !validName(name)) return err("EINVAL", "bad surface name");
    let s = this.#surfaces.get(name);
    if (a === "doc") {
      let markup: string;
      try {
        markup = strictUtf8.decode(m.payload);
      } catch {
        return err("EINVAL", "payload is not UTF-8"); // and nothing changes (SPEC §3.3)
      }
      if (!s) {
        const limit = this.#caps.limits?.surfaces ?? 0;
        if (limit > 0 && this.#surfaces.size >= limit) return err("EQUOTA", "surfaces");
        s = new Surface(name, markup, ++this.#created);
        this.#surfaces.set(name, s);
      } else {
        this.#cancelPointer(s, m.get("d") !== "1");
        s.setDoc(markup);
      }
      s.detached = m.get("d") === "1";
      if (s.detached) {
        s.keyb = false;
        if (this.#keyboard === s) this.#keyboard = undefined;
        if (this.#prefix === s) this.#prefix = undefined;
      }
      // Like d, scroll belongs to the document.
      const axes = m.get("scroll");
      s.scroll = axes === "1" || axes === "2" || axes === "3" ? Number(axes) : 0;
      return ok;
    }
    if (!s) return err("ENOENT", "no surface " + name);
    switch (a) {
      case "hit":
        if (![m.get("c"), m.get("r")].every((v) => v !== undefined && /^-?[0-9]+$/.test(v))) return err("EINVAL", "bad cell");
        if (s.detached) return err("EDETACHED", name);
        return ok;
      case "place":
        return this.#place(s, m);
      case "hide":
        this.#cancelPointer(s, true);
        if (s.placed && this.#keyboard === s) this.#blur(s);
        s.placed = false;
        return ok;
      case "delta": {
        // The whole body is checked before any op applies; a missing
        // target fails its op alone, and the ops after it still apply.
        let ops: Op[];
        try {
          ops = deltaOf(m);
        } catch (e) {
          if (!(e instanceof HottyError)) throw e;
          this.#faultOp = e.op ?? -1;
          return err(e.code, e.detail ?? "");
        }
        let failed: { code: string; detail: string } | undefined;
        ops.forEach((op, i) => {
          const out = s.delta(op);
          if (out && !failed) {
            failed = out;
            this.#faultOp = i;
          }
        });
        if (s.focusedNode && !focusable(s.focusedNode, true)) {
          if (s.keyb) this.#commit(s);
          s.focusedNode = undefined;
        }
        return failed ? err(failed.code, failed.detail) : ok;
      }
      case "del":
        if (this.#keyboard === s) this.#keyboard = undefined;
        this.#cancelPointer(s, false);
        this.#surfaces.delete(name);
        return ok;
      case "detach":
        if (this.#keyboard === s) this.#keyboard = undefined; // back to the terminal, with no blur
        this.#cancelPointer(s, false);
        s.detached = true;
        s.keyb = false;
        return ok;
      case "focus": {
        if (s.detached) return err("EDETACHED", name);
        let el: El | undefined;
        const t = m.get("t");
        if (t) {
          el = s.byId(t);
          if (!el) return err("ENOTARGET", t);
          if (!focusable(el, true)) el = s.focusedNode;
        } else if (s.focusedNode) {
          el = s.focusedNode;
        } else {
          const f = find(s.doc, (n) => isElement(n) && focusable(n));
          el = isElement(f) ? f : undefined;
        }
        // No focus event for focus the program gave (SPEC §10.1).
        this.#takeKeyboard(s, el, false);
        return ok;
      }
      case "blur":
        if (!s.detached && this.#keyboard === s) this.#blur(s);
        return ok;
      case "field":
        return this.#field(s, m);
    }
    return ok;
  }

  // a=field (SPEC §6.4): the whole command is checked before anything
  // changes, then made against the control's rev. It sends no event, leaves
  // rev as it is and moves neither focus nor the keyboard.
  #field(s: Surface, m: Message): { code?: string; detail?: string; extra: [string, string][] } {
    const ok = { extra: [] as [string, string][] };
    const err = (code: string, detail: string) => ({ code, detail, extra: [] as [string, string][] });
    // The first that holds: EDETACHED, ENOTARGET, EINVAL, ESTALE, and the
    // positions last (SPEC §6.4).
    if (s.detached) return err("EDETACHED", s.name);
    const t = m.get("t");
    if (t === undefined || t === "") return err("EINVAL", "missing t");
    const el = s.byId(t);
    if (!el) return err("ENOTARGET", t);
    const body = m.payload.length > 0 ? readBody(m.payload, FIELD) : undefined;
    if (body === undefined || typeof body.rev !== "number") return err("EINVAL", "not an a=field body");
    const { rev, value, from, to, text, checked } = body as { rev: number; value?: string; from?: number; to?: number; text?: string; checked?: boolean };
    const sel = body.sel as number[] | undefined;
    const type = (attr(el, "type") ?? "").toLowerCase();
    const isBox = box(el);
    const isSelect = el.tagName === "select";
    const isText = el.tagName === "textarea" || (el.tagName === "input" && textField(el));
    const isControl =
      isBox || isSelect || el.tagName === "textarea" || (el.tagName === "input" && !["hidden", "button", "submit", "reset", "image", "file"].includes(type));
    if (!isControl) return err("EINVAL", `#${t} is not a control`);
    const spliced = text !== undefined || from !== undefined || to !== undefined;
    if (value === undefined && !spliced && sel === undefined && checked === undefined) return err("EINVAL", "no field to change");
    if (value !== undefined && (isBox || spliced)) return err("EINVAL", "value does not fit");
    if ((from === undefined) !== (to === undefined) || ((from !== undefined || to !== undefined) && text === undefined)) return err("EINVAL", "from, to and text go together");
    if (from !== undefined && to !== undefined && from > to) return err("EINVAL", "from is past to");
    if (sel !== undefined && sel.length !== 2) return err("EINVAL", "sel is not two ints");
    if (checked !== undefined && !isBox) return err("EINVAL", "checked is for boxes");
    if ((spliced || sel !== undefined) && !isText) return err("EINVAL", "not a text field");
    if (value !== undefined && isSelect) {
      let found = false;
      walk(el, (o) => {
        if (isElement(o) && o.tagName === "option") found ||= (attr(o, "value") ?? textOf(o)) === value;
      });
      if (!found) return err("EINVAL", `no option ${JSON.stringify(value)}`);
    }
    // Positions count bytes of the value the program heard, so a stale
    // command is ESTALE whatever they are.
    if (rev !== s.rev(el)) return err("ESTALE", String(s.rev(el)));
    const cur = s.valueOf(el);
    // The new value, and where text left the caret, in UTF-16 units of it.
    let next = cur;
    let caret: number | undefined;
    if (value !== undefined) {
      next = isSelect ? value : this.#sanitize(el, value);
      caret = next.length;
    } else if (spliced) {
      const f = this.#fieldOf(s, el);
      const [lo, hi] = f.selection();
      const a = from === undefined ? bytesOf(cur, lo) : from;
      const b = to === undefined ? bytesOf(cur, hi) : to;
      const ua = unitOf(cur, a);
      const ub = unitOf(cur, b);
      if (ua === undefined || ub === undefined) return err("EINVAL", "a position is past the end or inside a code point");
      const put = el.tagName === "textarea" ? text!.replace(/\r\n?/g, "\n") : text!.replace(/[\r\n]/g, "");
      next = cur.slice(0, ua) + put + cur.slice(ub);
      caret = ua + put.length;
    }
    let anchorAt: number | undefined;
    if (sel !== undefined) {
      const ua = unitOf(next, sel[0]!);
      const uc = unitOf(next, sel[1]!);
      if (ua === undefined || uc === undefined) return err("EINVAL", "a position is past the end or inside a code point");
      anchorAt = ua;
      caret = uc;
    }
    if (checked !== undefined) {
      if (checked) for (const o of s.group(el)) if (o !== el) s.checked.set(o, false);
      s.checked.set(el, checked);
      return ok;
    }
    if (isSelect) {
      s.values.set(el, next);
      return ok;
    }
    if (next !== cur) s.values.set(el, next);
    if (isText) {
      const f = this.#fieldOf(s, el);
      f.value = next;
      const c = clusterOf(next, caret ?? next.length);
      const a = anchorAt === undefined ? c : clusterOf(next, anchorAt);
      f.select(a, c);
    } else if (next !== cur) {
      s.fields.delete(el);
    }
    return ok;
  }

  // A value as its control keeps it (SPEC §6.4): an input drops line breaks,
  // a textarea makes them LF, a range clamps and steps it, a number that does not parse is empty.
  #sanitize(el: El, v: string): string {
    if (el.tagName === "textarea") return v.replace(/\r\n?/g, "\n");
    v = v.replace(/[\r\n]/g, "");
    const type = (attr(el, "type") ?? "").toLowerCase();
    if (type === "number") return Number.isFinite(Number(v)) && v.trim() !== "" ? v : "";
    if (type === "range") {
      const lo = Number(attr(el, "min") ?? 0);
      const hi = Math.max(Number(attr(el, "max") ?? 100), lo);
      const step = Number(attr(el, "step") ?? 1);
      let n = Number(v);
      if (!Number.isFinite(n)) n = lo + (hi - lo) / 2;
      n = Math.min(Math.max(n, lo), hi);
      if (step > 0) n = Math.min(lo + Math.round((n - lo) / step) * step, hi);
      return String(n);
    }
    return v;
  }

  #resBytes(): number {
    let n = 0;
    for (const r of this.#res.values()) n += r.data.length;
    return n;
  }

  #place(s: Surface, m: Message): { code?: string; detail?: string; extra: [string, string][] } {
    const err = (detail: string) => ({ code: "EINVAL", detail, extra: [] as [string, string][] });
    const num = (k: string, def: number, lo: number, hi: number): number | undefined => {
      const v = m.get(k);
      if (v === undefined) return def;
      if (!/^-?\d+$/.test(v)) return undefined;
      const n = Number(v);
      return n >= lo && n <= hi ? n : undefined;
    };
    if (m.get("c") === undefined) return err("missing c");
    const c = num("c", 0, 1, MAX_SIZE);
    if (c === undefined) return err("c out of range");
    let r = 0;
    const rv = m.get("r");
    if (rv !== undefined && rv !== "" && rv !== "auto") {
      const n = num("r", 0, 1, MAX_SIZE);
      if (n === undefined) return err("r out of range");
      r = n;
    }
    if (r === 0) r = Math.max(1, Math.min(MAX_SIZE, this.#autoRows(s, c)));
    const x = num("x", 0, 0, MAX_SIZE);
    const y = num("y", 0, 0, MAX_SIZE);
    const w = x === undefined ? undefined : num("w", c - x, 1, MAX_SIZE);
    const h = y === undefined ? undefined : num("h", r - y, 1, MAX_SIZE);
    if (x === undefined || y === undefined || w === undefined || h === undefined || x + w > c || y + h > r || w < 1 || h < 1) {
      return err("window out of the surface");
    }
    const z = num("z", 0, -1000, 1000);
    if (z === undefined) return err("z out of range");
    s.placed = true;
    const flag = (k: string): boolean | undefined => (m.get(k) === "1" ? true : m.get(k) === "0" ? false : undefined);
    const pace = flag("pace");
    s.placement = { cols: c, rows: r, z, press: flag("p"), fit: flag("f"), hover: flag("v"), pace, keepCursor: m.get("C") === "1" };
    // p, f and v belong to the surface: a placement without one leaves it as
    // it was (SPEC §5.2).
    const wasHover = s.hover;
    s.press = s.placement.press ?? s.press;
    s.fit = s.placement.fit ?? s.fit;
    s.hover = s.placement.hover ?? s.hover;
    if (s.hover && !wasHover) s.heard = undefined; // v=1 starts from out (SPEC §9.4)
    // pace belongs to the surface too. Off, what it holds goes at once,
    // as a round that needs no answer (SPEC §9.10).
    const paced = this.#pacing.get(s);
    if (pace === true && !paced) this.#pacing.set(s, { acked: 0, out: 0, held: [], hovered: s.heard });
    else if (pace === false && paced) {
      this.#pacing.delete(s);
      this.#release(s, paced, false);
    }
    s.fitRows = r; // each placement counts from its own rows (SPEC §5.2)
    if (["x", "y", "w", "h"].some((k) => m.get(k) !== undefined)) s.placement.window = { x, y, w, h };
    s.col = this.#scr.col;
    s.row = this.#scr.row;
    s.alt = this.#alt;
    if (!s.placement.keepCursor) {
      // As if by h times IND, then CR.
      for (let i = 0; i < h; i++) this.#scr.index();
      this.#scr.col = 0;
    }
    return { extra: [["c", String(c)], ["r", String(r)]] };
  }

  // --- events -------------------------------------------------------------------

  // Sends fit to each surface a command may have changed the height of whose
  // placement asked for it (SPEC §5.2): the rows its document needs now,
  // when they differ from the rows it last heard. A resource can change any
  // document that refers to it, so it checks all.
  #refit(a: string, m: Message) {
    let check: Surface[] = [];
    if (a === "res") check = [...this.#surfaces.keys()].sort().map((k) => this.#surfaces.get(k)!);
    else if (a === "doc" || a === "delta" || a === "place") {
      const s = this.#surfaces.get(m.get("s") ?? "");
      if (s) check = [s];
    }
    for (const s of check) this.#refitSurface(s);
  }

  // Sends fit if the rows the surface's document needs now differ from the
  // rows the program last heard.
  #refitSurface(s: Surface) {
    if (!s.placed || !s.fit || s.detached) return;
    const n = Math.max(1, Math.min(MAX_SIZE, this.#autoRows(s, s.placement.cols)));
    if (n !== s.fitRows) {
      s.fitRows = n;
      this.#event(s, "fit", "", { r: n });
    }
  }

  // Sends an event, its detail written as its kind's type. t is left out
  // where no element is meant (SPEC §9).
  // On a paced surface it may be held (SPEC §9.10).
  #event(s: Surface, kind: string, target: string, detail?: unknown) {
    this.#pace(s, kind, target, detail as Record<string, unknown> | undefined);
  }

  // Gives a surface the keyboard at el, taking it from another (which sends
  // blur), and committing the control that loses focus. Focus the user
  // moves (report) is reported each time it lands on another element, named
  // by the nearest id from el outward (SPEC §10.1); the program's is not.
  #takeKeyboard(s: Surface, el: El | undefined, report: boolean) {
    if (this.#keyboard && this.#keyboard !== s) this.#blur(this.#keyboard);
    if (s.keyb && s.focusedNode !== el) this.#commit(s);
    const had = s.keyb;
    const was = s.focusedNode;
    s.focusedNode = el;
    s.keyb = true;
    this.#keyboard = s;
    this.#prefix = undefined; // a focus, the program's or the user's, ends a prefix (SPEC §10.5)
    if (report && (!had || was !== el)) {
      const n = closest(el, (n) => (attr(n, "id") ?? "") !== "");
      this.#event(s, "focus", n ? attr(n, "id")! : "");
    }
  }

  // Sends change for the focused text control, if the user edited it since
  // its last commit.
  #commit(s: Surface) {
    const el = s.focusedNode;
    if (!el) return;
    const before = s.edited.get(el);
    if (before === undefined) return;
    s.edited.delete(el);
    const id = attr(el, "id");
    const value = s.valueOf(el);
    if (value !== before && id !== undefined && !s.detached) this.#event(s, "change", id, { value, rev: s.rev(el) });
  }

  #blur(s: Surface) {
    if (s.keyb) this.#commit(s);
    s.keyb = false;
    if (this.#keyboard === s) this.#keyboard = undefined;
    if (this.#prefix === s) this.#prefix = undefined;
    this.#event(s, "blur", "");
  }

  // A surface the user can act in.
  #target(surface: string): Surface {
    if (this.#text) throw new HostError("not-host", "the terminal is not a hotty host");
    const s = this.#surfaces.get(surface);
    if (!s) throw new HostError("no-surface", `no surface ${surface}`);
    if (!s.placed) throw new HostError("not-placed", `${surface} is not placed`);
    return s;
  }

  #element(s: Surface, id: string): El {
    const n = s.byId(id);
    if (!n) throw new HostError("no-element", `no #${id} in ${s.name}`);
    return n;
  }

  #detachedError(s: Surface): HostError {
    return new HostError("detached", `${s.name} is detached, and reports nothing`);
  }

  // --- the user ----------------------------------------------------------------

  /**
   * Clicks the element with an id, as the user does (SPEC §9): a press
   * first, if the placement asks for presses; the keyboard, if the element
   * takes focus, or else back to the terminal (blur, SPEC §10.1); then
   * click, reported by the nearest element from it outward that reports
   * clicks, if that has an id. A link reports its href; a hyperlink
   * (target=_blank) is opened by the terminal and reports nothing (opened).
   * A submit button then submits its form. On a detached surface it does
   * what is local and throws "detached".
   *
   * keys are the modifier keys held ("shift", "ctrl", "alt", "super"); the
   * click carries those held at its release (SPEC §9). A press with Alt is
   * the program's own gesture (SPEC §9.2): the surface hears nothing of it,
   * and the pointer is out of its window.
   */
  click(surface: string, id: string, keys: readonly string[] = []): void {
    if (this.#buttons.size || this.#drag) return;
    const s = this.#target(surface);
    const el = this.#element(s, id);
    this.#input(this.#kind);
    if (this.#alt1(s, keys)) return;
    this.#click(s, el, this.#kind, 1, modBits(keys));
  }

  /**
   * Clicks the element with an id twice, as a double click does: click,
   * then a click that says it is the second of its run (count 2, SPEC §9).
   */
  doubleClick(surface: string, id: string, keys: readonly string[] = []): void {
    if (this.#buttons.size || this.#drag) return;
    const s = this.#target(surface);
    const el = this.#element(s, id);
    this.#input(this.#kind);
    if (this.#alt1(s, keys)) return;
    this.#click(s, el, this.#kind, 1, modBits(keys));
    this.#click(s, el, this.#kind, 2, modBits(keys));
  }

  /** Clicks the first link in a surface whose href is href, as written: for links with no id. It is click on that link. */
  clickLink(surface: string, href: string, keys: readonly string[] = []): void {
    if (this.#buttons.size || this.#drag) return;
    const s = this.#target(surface);
    const el = find(s.doc, (n) => isElement(n) && n.tagName === "a" && attr(n, "href") === href);
    if (!isElement(el)) throw new HostError("no-element", `no link to ${href} in ${s.name}`);
    this.#input(this.#kind);
    if (this.#alt1(s, keys)) return;
    this.#click(s, el, this.#kind, 1, modBits(keys));
  }

  // Whether a press is made with Alt held, which is the program's gesture
  // and not the surface's (SPEC §9.2): the pointer is then out of the
  // window (SPEC §9.4), and the surface hears nothing more.
  #alt1(s: Surface, keys: readonly string[]): boolean {
    if ((modBits(keys) & MOD_ALT) === 0) return false;
    this.#leave(s);
    if (this.#keyboard) this.#blur(this.#keyboard);
    return true;
  }

  // Whether the host has a feature (SPEC §4): without hover it never says
  // where the pointer is, and without count every click reads as the first
  // of its run.
  #hears(feature: string): boolean {
    return this.caps.has(feature);
  }


  // The pointer's step in el, for an element with data-steps, as a press,
  // a click, a contextmenu and an auxclick carry it
  // (SPEC §9); none where the test gives no pointer.
  #stepsAt(s: Surface, el: El | undefined, hit: PointerHit | undefined): { x?: number; y?: number } {
    if (!hit || !el) return {};
    const n = steps(el);
    if (n[0] === 0 && n[1] === 0) return {};
    const [x, y] = clampSteps(n, ...this.#pointerSteps(s, el, hit));
    return { ...(n[0] > 0 ? { x } : {}), ...(n[1] > 0 ? { y } : {}) };
  }

  // A press, a touch or a scroll of a kind (SPEC §9): a program that asked
  // (the query) hears pointer first when the kind is another than the one
  // it last heard of.
  #input(kind: string) {
    if (this.#text || !this.#queried || kind === this.#heardKind) return;
    this.#heardKind = kind;
    this.#reply(encode([["a", "ev"], ["e", EVENT_POINTER]], pack({ pointer: kind }, DETAIL.get(EVENT_POINTER))));
  }

  // The kind of pointer as a detail's field: none from the keyboard
  // (undefined).
  #kindOf(kind: string | undefined): { pointer?: string } {
    return kind === undefined ? {} : { pointer: kind };
  }

  /**
   * The kind of pointer the user plays with from now on (SPEC §9):
   * POINTER_MOUSE at first, POINTER_PEN, POINTER_TOUCH, or a kind of a later
   * version. A click, a press, a context menu, another button and a drag
   * carry it, and the program, once it has queried, hears a pointer event
   * at the next press of another kind than it last heard of. A finger's
   * drag (fingerDragStart) is a touch, a gesture a touch or a touchpad's,
   * and a wheel the mouse's, whatever this says.
   */
  usePointer(kind: string): void {
    this.#kind = kind;
  }

  // A click on el: by a pointer of a kind, which presses first, or by the
  // keyboard (kind undefined), which does not. count is its place in its run
  // of clicks, which its detail carries from 2 on (SPEC §9), and mods the
  // modifier keys held, as bits.
  #click(s: Surface, el: El, kind: string | undefined, count = 1, mods = 0) {
    if (s.detached) throw this.#detachedError(s);
    if (kind !== undefined && s.press && !closest(el, hyperlink)) this.#pressAt(s, el, mods, kind);
    this.#pointerFocus(s, el);
    if (!this.#activate(s, el, count, mods, kind)) throw new HostError("no-report", "nothing with an id reports this click");
  }

  #pointerFocus(s: Surface, el: El | undefined) {
    if (closest(el, hyperlink)) return;
    const f = closest(el, (n) => focusable(n));
    if (f) this.#takeKeyboard(s, f, true);
    else if (this.#keyboard) this.#blur(this.#keyboard);
  }

  #activate(s: Surface, el: El, count: number, mods: number, kind: string | undefined, hit?: PointerHit): boolean {
    const link = closest(el, hyperlink);
    if (link) {
      const url = resolve(s, link);
      if (url) this.#opened.push(url);
      return true;
    }
    const rep = closest(el, reportsClick);
    if (!rep) return false;
    const href = rep.tagName === "a" ? attr(rep, "href") : undefined;
    const id = attr(rep, "id") ?? "";
    if (id === "" && href === undefined) return false;
    const url = href === undefined ? "" : resolve(s, rep);
    const value = attr(rep, "value");
    const detail = {
      ...(mods === 0 ? {} : { mods }),
      ...(count > 1 && this.#hears("count") ? { count } : {}),
      ...(href === undefined ? {} : { href }),
      ...(url === "" ? {} : { url }),
      ...(value === undefined ? {} : { value }),
      ...areaOf(s, rep),
      ...this.#kindOf(kind),
      ...this.#stepsAt(s, rep, hit),
    };
    this.#event(s, "click", id, Object.keys(detail).length > 0 ? detail : undefined);
    if (submits(rep)) {
      const form = closest(rep, (n) => n.tagName === "form");
      if (form) this.#submit(s, form, rep);
    }
    return true;
  }

  /**
   * Presses the element with an id, or empty space (""), with the primary
   * button (SPEC §9): reported only on a surface that asked for presses, as
   * the id of the nearest element with one. keys are the modifier keys held,
   * as for click.
   */
  press(surface: string, id: string, keys: readonly string[] = []): void {
    if (this.#buttons.size || this.#drag) return;
    const s = this.#target(surface);
    const el = id === "" ? undefined : this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    if (!s.press) throw new HostError("no-press", "the surface did not ask for presses");
    this.#input(this.#kind);
    if (this.#alt1(s, keys)) return;
    this.#pressAt(s, el, modBits(keys), this.#kind);
  }

  /**
   * Opens a context menu by secondary click, or by a context gesture that
   * bypasses rightbutton (for example, a long press). The test supplies
   * the hit element, or "" for the body, and its cell.
   */
  contextMenu(surface: string, id: string, c: number, r: number, keys: readonly string[] = [], secondary = true): void {
    const s = this.#target(surface);
    const el = id === "" ? s.body() : this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    if (this.#buttons.size || this.#drag) return;
    this.#input(this.#kind);
    if (!this.#otherButtonAllowed(s, keys)) return;
    const on = secondary ? this.#secondaryTarget(el) : closest(el, listens(EVENT_CONTEXT_MENU));
    if (on && (!secondary || !listens("rightbutton")(on))) this.#contextEvent(s, on, keys, c, r, this.#kind);
  }

  #secondaryTarget(el: El | undefined): El | undefined {
    return closest(el, (n) => listens("rightbutton")(n) || listens(EVENT_CONTEXT_MENU)(n));
  }

  #auxTarget(el: El | undefined, button: number): El | undefined {
    if (button === BUTTON_SECONDARY) {
      const on = this.#secondaryTarget(el);
      return on && !hyperlink(on) && listens("rightbutton")(on) ? on : undefined;
    }
    return closest(el, (n) => listens("aux")(n) && !hyperlink(n));
  }

  #otherButtonAllowed(s: Surface, keys: readonly string[]): boolean {
    return !this.#alt1(s, keys) && (modBits(keys) & MOD_SHIFT) === 0;
  }

  // A contextmenu on on: from a pointer of a kind, at the cell c, r, or from
  // the menu key (no cell, no kind).
  #contextEvent(s: Surface, on: El, keys: readonly string[], c?: number, r?: number, kind?: string, hit?: PointerHit): void {
    const t = attr(on, "id") ?? "";
    const mods = modBits(keys);
    const detail = {
      ...(t === "" ? {} : areaOf(s, on)),
      ...(c === undefined ? {} : { c, r }),
      ...(mods === 0 ? {} : { mods }),
      ...this.#kindOf(kind),
      ...this.#stepsAt(s, on, hit),
    };
    this.#event(s, EVENT_CONTEXT_MENU, t, Object.keys(detail).length === 0 ? undefined : detail);
  }

  /**
   * Presses and releases a non-primary button. The test supplies both hit
   * elements ("" means the body), the release cell and the keys at each end.
   */
  auxClick(
    surface: string, id: string, button: number, c: number, r: number,
    keys: readonly string[] = [], releaseId = id, releaseKeys: readonly string[] = keys,
  ): void {
    const s = this.#target(surface);
    const at = (t: string) => t === "" ? s.body() : this.#element(s, t);
    const el = at(id);
    const release = at(releaseId);
    if (s.detached) throw this.#detachedError(s);
    if (this.#buttons.size || this.#drag || !auxButton(button)) return;
    this.#input(this.#kind);
    if (!this.#otherButtonAllowed(s, keys)) return;
    const on = this.#auxTarget(el, button);
    if (!on || this.#auxTarget(release, button) !== on) return;
    this.#auxEvent(s, on, button, c, r, releaseKeys);
  }

  #auxEvent(s: Surface, on: El, button: number, c: number, r: number, keys: readonly string[], hit?: PointerHit) {
    const t = attr(on, "id") ?? "";
    const mods = modBits(keys);
    const value = attr(on, "value");
    const href = on.tagName === "a" ? attr(on, "href") : undefined;
    const url = href === undefined ? "" : resolve(s, on);
    this.#event(s, EVENT_AUX_CLICK, t, {
      button, c, r, ...(t !== "" || href !== undefined ? areaOf(s, on) : {}),
      ...(mods === 0 ? {} : { mods }),
      ...(value === undefined ? {} : { value }),
      ...(href === undefined ? {} : { href }),
      ...(url === "" ? {} : { url }),
      ...this.#stepsAt(s, on, hit),
    });
  }

  #pressAt(s: Surface, el: El | undefined, mods: number, kind: string, hit?: PointerHit) {
    const n = closest(el, (n) => attr(n, "id") !== undefined);
    const id = n ? attr(n, "id")! : "";
    // The detail is the element's cells, which this host knows only from
    // the test (setArea), the modifiers held, the kind of pointer, and its
    // step in an element with data-steps (SPEC §9).
    const detail = { ...areaOf(s, n), ...(mods !== 0 ? { mods } : {}), ...this.#kindOf(kind), ...this.#stepsAt(s, n, hit) };
    this.#event(s, "press", id, Object.keys(detail).length > 0 ? detail : undefined);
  }

  /**
   * Says where an element is, in the surface's cells, for the area a click
   * or a press on it reports (SPEC §9): the host lays nothing out, so it
   * knows only what the test tells it. undefined forgets it. An element with
   * none reports no area.
   */
  setArea(surface: string, target: string | El, area: Area | undefined): void {
    const s = this.#target(surface);
    if (typeof target === "string") {
      if (area) s.areas.set(target, { ...area });
      else s.areas.delete(target);
    } else if (area) s.elementAreas.set(target, { ...area });
    else s.elementAreas.delete(target);
  }

  /** Supplies the geometry of the first link with this href, even without an id. */
  setLinkArea(surface: string, href: string, area: Area | undefined): void {
    const s = this.#target(surface);
    const link = find(s.doc, (n) => isElement(n) && n.tagName === "a" && attr(n, "href") === href);
    if (!isElement(link)) throw new HostError("no-element", `no link to ${href} in ${surface}`);
    this.setArea(surface, link, area);
  }

  /**
   * Types text into a text control, as the user does: the surface takes the
   * keyboard there (focus, if it did not have it), the control's value
   * becomes text (input, with data-on~=input), with the caret at its end and
   * nothing selected, and the change is committed when focus leaves it
   * (blur, another control, submit).
   */
  fill(surface: string, id: string, text: string): void {
    const s = this.#target(surface);
    const el = this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    if (!control(el) || box(el) || !focusable(el)) throw new HostError("not-control", `#${id} is not a text control`);
    this.#takeKeyboard(s, el, true);
    s.fields.delete(el); // the caret starts at the end of the text again
    this.#typeInto(s, el, text);
  }

  /** Sets a checkbox, or chooses a radio button (on must then be true): change comes at once. */
  check(surface: string, id: string, on: boolean): void {
    const s = this.#target(surface);
    const el = this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    if (!box(el) || !focusable(el)) throw new HostError("not-control", `#${id} is not a checkbox or a radio button`);
    const radio = (attr(el, "type") ?? "").toLowerCase() === "radio";
    if (radio && !on) throw new HostError("not-control", "a radio button is unchosen by choosing another");
    this.#takeKeyboard(s, el, true);
    if (radio) {
      const name = attr(el, "name") ?? "";
      const scope: AnyNode = closest(el, (n) => n.tagName === "form") ?? s.doc;
      walk(scope, (n) => {
        if (n === el || !isElement(n) || !box(n)) return;
        if ((attr(n, "type") ?? "").toLowerCase() === "radio" && name !== "" && attr(n, "name") === name) s.checked.set(n, false);
      });
    }
    if (s.isChecked(el) === on) return;
    s.checked.set(el, on);
    this.#event(s, "change", id, { checked: on, value: s.valueOf(el), rev: s.bump(el) });
  }

  /** Picks an option of a select by its value, as from its list: input (with data-on~=input) and change come at once. */
  choose(surface: string, id: string, value: string): void {
    const s = this.#target(surface);
    const el = this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    if (el.tagName !== "select") throw new HostError("not-control", `#${id} is not a select`);
    let found = false;
    walk(el, (o) => {
      if (isElement(o) && o.tagName === "option") found ||= (attr(o, "value") ?? textOf(o)) === value;
    });
    if (!found) throw new HostError("not-control", `no option ${JSON.stringify(value)}`);
    this.#takeKeyboard(s, el, true);
    this.#pick(s, el, value);
  }

  /**
   * Submits a form, as Enter in one of its fields does: id is the form's,
   * or a control's in it. The control being edited commits first. A form
   * without an id reports nothing.
   */
  submit(surface: string, id: string): void {
    const s = this.#target(surface);
    const el = this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    const form = closest(el, (n) => n.tagName === "form");
    if (!form) throw new HostError("not-control", `#${id} is in no form`);
    if (s.keyb) this.#commit(s);
    this.#submit(s, form, undefined);
  }

  // Sends the form's fields as FormData has them, in tree order: named
  // controls that are not disabled, boxes only when checked, and the
  // submitter's own.
  #submit(s: Surface, form: El, submitter: El | undefined) {
    const fid = attr(form, "id");
    if (fid === undefined) return;
    const fields: [string, string][] = [];
    walk(form, (n) => {
      if (!isElement(n)) return;
      const name = attr(n, "name");
      if (!name || attr(n, "disabled") !== undefined) return;
      if (n.tagName === "button" || (n.tagName === "input" && reportsClick(n))) {
        if (n === submitter) fields.push([name, attr(n, "value") ?? ""]);
      } else if (box(n)) {
        if (s.isChecked(n)) fields.push([name, s.valueOf(n)]);
      } else if (control(n)) {
        fields.push([name, s.valueOf(n)]);
      }
    });
    // The fields in tree order, two of one name two pairs; a form with none
    // still sends the list (SPEC §9).
    this.#event(s, "submit", fid, { fields });
  }

  /** Takes the keyboard from a surface, as a click elsewhere does: the control being edited commits, then blur. */
  blur(surface: string): void {
    const s = this.#target(surface);
    if (s.detached) throw this.#detachedError(s);
    if (s.keyb) this.#blur(s);
  }

  // --- keys (SPEC §10.2) ---------------------------------------------------------

  /**
   * Types a key as the user does, and does with it what SPEC §10.2 has a
   * host do while a surface has the keyboard. The key is named as SPEC §10.4
   * names it, once ({@link parseKey}): "a", "shift+a", "space", "enter",
   * "tab", "shift+tab", "backspace", "arrow_down", "escape", "ctrl+s". A
   * press has the name the test gives it: a test that wants the physical
   * name of a key (`ctrl+key_w`) gives that. Returns whether a surface used
   * it, and throws a TypeError for a name that is no key, `mod` included.
   *
   * Tab and Shift+Tab move focus among the surface's focusable elements in
   * tree order, those with a negative tabindex and those in an inert subtree
   * left out; past the last, or before the first, the surface loses the
   * keyboard (blur). A text field (a text-like input, a textarea, an editing
   * host) does what its keymap says (resolve, with the `data-keys` of the
   * elements from the root to it): it edits its value at a caret and a
   * selection this host keeps, as a Field does, with input for each edit
   * (data-on~=input); Shift with a move selects (Keymap.selects), and
   * select-all selects the value; submit (Enter in an input) commits it,
   * in a form or not, then submits its form if it is in one; characters
   * type, in place of the selection.
   *
   * Every focused element has its reader's keymap. With nothing focused,
   * the body's bindings hold, and Tab starts at the first focusable element.
   *
   * Every other key reaches the program, as typed (type) when it has a
   * terminal encoding here: characters, enter, tab, escape, backspace, the
   * arrows and the editing keys, and ctrl or alt with a character. So
   * does every key while no surface has the keyboard. The host lays nothing
   * out and does not report scroll, so no key scrolls: a key bound to a
   * scroll action goes on as if its keymap did not bind it (SPEC §10.2), and
   * a field's keymap leaves those bindings out.
   */
  key(name: string): boolean {
    const key = parseKey(name);
    if (key === undefined) throw new TypeError(`${JSON.stringify(name)} is no key name (SPEC §10.4)`);
    this.#menuKey(key);
    const s = this.#keyboard;
    // After a prefix every key reaches the program, whatever is focused
    // (SPEC §10.5).
    if (s && !s.detached && this.#prefix !== s && this.#useKey(s, key)) return true;
    const seq = keySequence(key);
    if (seq !== "") this.#send(seq);
    return false;
  }

  #useKey(s: Surface, key: string): boolean {
    const [mods, name] = splitName(key);
    const shiftOnly = mods.every((m) => m === "shift");
    const el = s.focusedNode;
    const platform = platformOf(this.caps);
    const reader = keyReader(el);
    const km = resolveKeymap(platform, reader, ...keymaps(el, s.body()));
    if (name === "tab" && shiftOnly) {
      if (km.program(key)) return false;
      this.#tab(s, mods.length > 0);
      return true;
    }
    if (km.program(key)) {
      if (km.prefix(key)) this.#prefix = s;
      return false;
    }
    if (!el) return false;
    if ((key === "context_menu" || key === "shift+f10") && km.lookup(key) === undefined) {
      const on = closest(el, listens(EVENT_CONTEXT_MENU));
      if (on) {
        this.#contextEvent(s, on, []);
        return true;
      }
    }
    if (reader === "input" || reader === "multiline") return this.#fieldKey(s, el, key, km);
    if (!shiftOnly) return false;
    if (reader === "date") {
      if (["arrow_up", "arrow_down", "page_up", "page_down"].includes(name)) return true;
      return this.#fieldKey(s, el, key, resolveKeymap(platform, "input"));
    }
    if (reader === "select") return this.#selectKey(s, el, name, keyText(key));
    if (box(el)) {
      if (name === "space") this.#toggle(s, el);
      else if (name === "enter") {
        const form = closest(el, (n) => n.tagName === "form");
        if (form) this.#submit(s, form, undefined);
      } else return false;
      return true;
    }
    if (reader === "button") {
      if (name !== "space" && name !== "enter") return false;
      try {
        this.#click(s, el, undefined, 1, mods.includes("shift") ? MOD_SHIFT : 0);
      } catch (e) {
        if (!(e instanceof HostError)) throw e; // nothing with an id reports it
      }
      return true;
    }
    return false;
  }

  // Gives a key to a text field, which does what its keymap says (SPEC
  // §10.2). A date or time input has the default keymap only.
  #fieldKey(s: Surface, el: El, key: string, keys: Keymap): boolean {
    const f = this.#fieldOf(s, el);
    const before = this.#sel(s, el);
    const a = keys.lookup(key);
    if (a === undefined) return false;
    if (a === "submit") {
      // Enter's action in an input commits the field, in a form or not,
      // then submits its form if it is in one (SPEC §9, §10.2).
      this.#commit(s);
      const form = closest(el, (n) => n.tagName === "form");
      if (form) this.#submit(s, form, undefined);
      return true;
    }
    // No copy or cut with nothing selected, nor in a password field: the
    // key is the program's (SPEC §10.2). This host keeps no clipboard, so a
    // copy does nothing, a cut only deletes, and a paste is the program's.
    if (a === "copy" || a === "cut") {
      const [lo, hi] = f.selection();
      if (lo === hi || f.password) return false;
      if (a === "cut" && f.do("delete-char-backward")) this.#typeInto(s, el, f.value);
      return true;
    }
    if (a === "paste") return false;
    const changed = f.key(keys, key);
    if (changed) this.#typeInto(s, el, f.value);
    else this.#moved(s, el, before);
    return true;
  }

  // Sends caret when the user moved the selection of a field that asks for it (SPEC §9).
  #moved(s: Surface, el: El, before: [number, number]) {
    const id = attr(el, "id");
    if (id === undefined || !listens("caret")(el)) return;
    const sel = this.#sel(s, el);
    if (sel[0] !== before[0] || sel[1] !== before[1]) this.#event(s, "caret", id, { sel, rev: s.rev(el) });
  }

  // Moves focus to the next focusable element, or the previous one.
  #tab(s: Surface, back: boolean) {
    const order: El[] = [];
    walk(s.doc, (n) => {
      if (!isElement(n)) return;
      const index = attr(n, "tabindex")?.trim() ?? "";
      if (n === s.focusedNode || (focusable(n) && !(/^-[0-9]+$/.test(index) && Number(index) < 0))) order.push(n);
    });
    const step = back ? -1 : 1;
    const i = s.focusedNode ? order.indexOf(s.focusedNode) + step : back ? order.length - 1 : 0;
    const next = order[i];
    if (next) this.#takeKeyboard(s, next, true);
    else this.#blur(s);
  }

  // Sets a text control's value as typing does.
  // The edit is one more rev; input carries it, and the selection when the
  // element listens for caret, which stands for input when it alone is
  // there (SPEC §9).
  #typeInto(s: Surface, el: El, v: string) {
    if (!s.edited.has(el)) s.edited.set(el, s.valueOf(el));
    s.values.set(el, v);
    const rev = s.bump(el);
    const id = attr(el, "id");
    if (id === undefined) return;
    const caret = listens("caret")(el);
    const sel = caret ? this.#sel(s, el) : undefined;
    if (listens("input")(el)) this.#event(s, "input", id, sel ? { value: v, rev, sel } : { value: v, rev });
    else if (caret) this.#event(s, "caret", id, { sel, rev });
  }

  // A text field's selection, its anchor and its caret, in bytes of its value's UTF-8 (SPEC §6.4).
  #sel(s: Surface, el: El): [number, number] {
    const f = this.#fieldOf(s, el);
    const v = s.valueOf(el);
    const [lo, hi] = f.selection();
    const back = f.anchor !== undefined && f.anchor > f.caret;
    const [a, c] = back ? [hi, lo] : [lo, hi];
    return [bytesOf(v, a), bytesOf(v, c)];
  }

  // A text field's state, kept with its element; its caret starts at the end of the value.
  #fieldOf(s: Surface, el: El): Field {
    let f = s.fields.get(el);
    if (!f) {
      const password = (attr(el, "type") ?? "").toLowerCase() === "password";
      f = new Field({ value: s.valueOf(el), multiline: el.tagName === "textarea" || editingHost(el), password });
      s.fields.set(el, f);
    }
    f.value = s.valueOf(el);
    return f;
  }

  // Space on a box: a checkbox flips, a radio button is chosen.
  #toggle(s: Surface, el: El) {
    const on = !s.isChecked(el);
    if ((attr(el, "type") ?? "").toLowerCase() === "radio") {
      if (!on) return;
      const name = attr(el, "name") ?? "";
      const scope: AnyNode = closest(el, (n) => n.tagName === "form") ?? s.doc;
      walk(scope, (n) => {
        if (n === el || !isElement(n) || !box(n)) return;
        if ((attr(n, "type") ?? "").toLowerCase() === "radio" && name !== "" && attr(n, "name") === name) s.checked.set(n, false);
      });
    }
    s.checked.set(el, on);
    const id = attr(el, "id");
    const rev = s.bump(el);
    if (id !== undefined) this.#event(s, "change", id, { checked: on, value: s.valueOf(el), rev });
  }

  // A key on a select.
  #selectKey(s: Surface, el: El, name: string, text: string | undefined): boolean {
    const all: { v: string; label: string; on: boolean }[] = [];
    walk(el, (o) => {
      if (!isElement(o) || o.tagName !== "option") return;
      all.push({ v: attr(o, "value") ?? textOf(o), label: attr(o, "label") ?? textOf(o), on: attr(o, "disabled") === undefined });
    });
    // The value may be a disabled option's, which a=field can pick: keys go from its place.
    const i = all.findIndex((o) => o.v === s.valueOf(el));
    const enabled = all.map((o, k) => (o.on ? k : -1)).filter((k) => k >= 0);
    let pick = -1;
    if (text !== undefined && name !== "space") {
      for (let k = 1; k <= all.length; k++) {
        const j = (i + k) % all.length;
        if (all[j]!.on && all[j]!.label.toLowerCase().startsWith(text.toLowerCase())) {
          pick = j;
          break;
        }
      }
    } else if (name === "arrow_down") pick = enabled.find((k) => k > i) ?? -1;
    else if (name === "arrow_up") pick = enabled.findLast((k) => k < i) ?? -1;
    else if (name === "home" || name === "page_up") pick = enabled[0] ?? -1;
    else if (name === "end" || name === "page_down") pick = enabled[enabled.length - 1] ?? -1;
    else if (name !== "space" && name !== "enter") return false;
    if (pick >= 0 && pick !== i) this.#pick(s, el, all[pick]!.v);
    return true;
  }

  // Picks a select's option by its value: input, with data-on~=input, and
  // change come at once, as a browser's select sends them (SPEC §10.2).
  #pick(s: Surface, el: El, v: string) {
    s.values.set(el, v);
    const rev = s.bump(el);
    const id = attr(el, "id");
    if (id === undefined) return;
    if (listens("input")(el)) this.#event(s, "input", id, { value: v, rev });
    this.#event(s, "change", id, { value: v, rev });
  }

  /**
   * Starts a pointer gesture at a hit supplied by the test. Coordinates
   * are in surface cells and may be fractional. A hit with no surface
   * represents the terminal's cells.
   */
  pointerDown(hit: PointerHit, button = BUTTON_PRIMARY, keys: readonly string[] = []): void {
    if (this.#buttons.has(button)) return;
    this.#buttons.add(button);
    if (this.#buttons.size !== 1 || this.#drag) return;
    // A press takes the pointer from an element with move, before its own
    // events (SPEC §9.4).
    this.#moveOut();
    // A press counts for the kind, in the cells and with Alt held as well.
    this.#input(this.#kind);
    const s = this.#pointerSurface(hit);
    const primary = button === BUTTON_PRIMARY;
    if (!s) {
      if (primary && this.#keyboard) this.#blur(this.#keyboard);
      return;
    }
    if (this.#alt1(s, keys)) return;
    const start = this.#pointerElement(s, hit);
    const kind = this.#kind;
    const hold = { s, start, button, hit, keys, kind };
    const c = Math.floor(hit.x), r = Math.floor(hit.y);
    if (primary) {
      this.#hold = hold;
      if (s.press && !closest(start, hyperlink)) this.#pressAt(s, start, modBits(keys), kind, hit);
      const drag = closest(start, listens("drag"));
      if (drag) this.#beginDrag(s, drag, button, c, r, this.#pointerSteps(s, drag, hit), keys, kind);
      this.#pointerFocus(s, start);
      return;
    }
    if (!auxButton(button) || (modBits(keys) & MOD_SHIFT) !== 0) return;
    const aux = this.#auxTarget(start, button);
    if (aux) {
      this.#hold = { ...hold, aux };
      return;
    }
    if (button !== BUTTON_SECONDARY) return;
    const menu = this.#secondaryTarget(start);
    if (menu && listens(EVENT_CONTEXT_MENU)(menu)) {
      this.#hold = hold;
      this.#contextEvent(s, menu, keys, c, r, kind, hit);
    }
  }

  /**
   * Moves a held pointer, or with no button held updates hover, and sends
   * move over an element with move in its data-on (SPEC §9.4).
   */
  pointerMove(hit: PointerHit, keys: string[] = []): void {
    if (this.#buttons.size === 0 && !this.#drag) {
      this.#pointerHover(hit);
      this.#pointerMoveEvent(hit, keys);
      return;
    }
    const hold = this.#hold;
    if (!hold) return;
    const { s, aux, button } = hold;
    if (!this.#drag && aux && listens("drag")(aux)) {
      const { w = 9, h = 18 } = this.caps.cellCss ?? {};
      if (Math.hypot((hit.x - hold.hit.x) * w, (hit.y - hold.hit.y) * h) > 8) {
        this.#beginDrag(s, aux, button, Math.floor(hold.hit.x), Math.floor(hold.hit.y), this.#pointerSteps(s, aux, hold.hit), hold.keys, hold.kind);
      }
    }
    if (this.#drag) {
      const el = this.#pointerElement(s, hit);
      const [x, y, tx, ty] = this.#pointerDragSteps(this.#drag, el, hit);
      this.#dragMove(this.#drag, el, Math.floor(hit.x), Math.floor(hit.y), x, y, tx, ty, keys, hit);
    }
  }

  /** Releases a button at the supplied hit. Count is the platform's click count. */
  pointerUp(hit: PointerHit, button = BUTTON_PRIMARY, keys: string[] = [], count = 1): void {
    if (!this.#buttons.delete(button)) return;
    const hold = this.#hold;
    if (hold?.button === button) {
      this.#hold = undefined;
      const { s, start, aux, kind } = hold;
      const el = this.#pointerElement(s, hit);
      const c = Math.floor(hit.x), r = Math.floor(hit.y);
      const drag = this.#drag;
      if (drag) {
        const [x, y, tx, ty] = this.#pointerDragSteps(drag, el, hit);
        const [, own] = this.#over(drag, el);
        this.#dragEnd(drag, el, c, r, x, y, tx, ty, keys, false, hit);
        if (button === BUTTON_PRIMARY && own === drag.id && reportsClick(drag.start)) {
          this.#pointerActivate(s, drag.start, keys, count, kind, hit);
        }
      } else if (aux && this.#auxTarget(el, button) === aux) {
        this.#auxEvent(s, aux, button, c, r, keys, hit);
      } else if (button === BUTTON_PRIMARY && start && el) {
        const rep = closest(start, reportsClick);
        if (rep && rep === closest(el, reportsClick)) this.#pointerActivate(s, rep, keys, count, kind, hit);
      }
      // The holding surface reports the release after its other events.
      // A different surface first reports hover on the next move.
      if (this.#pointerSurface(hit) === s) this.#pointerHover(hit);
      else if (this.#hovered === s) this.unhover();
    }
  }

  /** Cancels a captured gesture when the host loses the pointer. */
  pointerCancel(): void {
    const s = this.#hold?.s ?? this.#drag?.s;
    if (s) this.#cancelPointer(s, true);
    this.unhover();
  }

  #pointerActivate(s: Surface, el: El, keys: readonly string[], count: number, kind: string, hit: PointerHit) {
    const run = this.#clickRun;
    const reported = count > 1 && run?.el === el ? run.count + 1 : 1;
    this.#clickRun = { el, count: reported };
    this.#activate(s, el, reported, modBits(keys), kind, hit);
  }

  #pointerSurface(hit: PointerHit): Surface | undefined {
    const s = hit.surface === undefined ? undefined : this.#surfaces.get(hit.surface);
    return s?.placed && !s.detached ? s : undefined;
  }

  #pointerElement(s: Surface, hit: PointerHit): El | undefined {
    if (this.#pointerSurface(hit) !== s) return undefined;
    const target = hit.target;
    if (typeof target === "string") return target === "" ? s.body() : this.#element(s, target);
    if (target) return find(s.doc, (n) => n === target) ? target : undefined;
    return s.body();
  }

  #pointerHover(hit: PointerHit) {
    const s = this.#pointerSurface(hit);
    if (!s) {
      const hovered = this.#hovered;
      if (hovered?.placed) this.#leave(hovered);
      this.#hovered = undefined;
      return;
    }
    const el = this.#pointerElement(s, hit);
    const n = closest(el, (node) => attr(node, "id") !== undefined);
    this.hover(s.name, attr(n, "id") ?? "", Math.floor(hit.x), Math.floor(hit.y));
  }

  // move (SPEC §9.4), in a 0.11 session on a host with hover: with no
  // button held, the pointer over an element with move in its data-on, or
  // one inside it, sends where it is, to the nearest such element where it
  // has an id; leaving that element sends out. A touch moves no pointer.
  #pointerMoveEvent(hit: PointerHit, keys: readonly string[]) {
    const s = this.#kind === POINTER_TOUCH ? undefined : this.#pointerSurface(hit);
    const on = s && this.#hears("hover") ? closest(this.#pointerElement(s, hit), listens("move")) : undefined;
    const t = attr(on, "id") ?? "";
    if (this.#moving && (this.#moving.s !== s || this.#moving.t !== t)) this.#moveOut();
    if (!s || !on || t === "") return;
    this.#moving = { s, t };
    const mods = modBits(keys);
    this.#event(s, "move", t, {
      c: Math.floor(hit.x), r: Math.floor(hit.y),
      ...this.#stepsAt(s, on, hit),
      ...(mods === 0 ? {} : { mods }),
      pointer: this.#kind,
    });
  }

  // Sends move's out to the element the program last heard the pointer
  // move over, if its surface still shows it.
  #moveOut() {
    const m = this.#moving;
    this.#moving = undefined;
    if (m && m.s.placed && !m.s.detached && this.#surfaces.get(m.s.name) === m.s) this.#event(m.s, "move", m.t, { out: true });
  }

  #pointerSteps(s: Surface, el: El, hit: PointerHit): [number, number] {
    const { area } = areaOf(s, el);
    if (!area) return [0, 0];
    const [x, y] = steps(el);
    return [
      area.w ? Math.round((hit.x - area.c) / area.w * x) : 0,
      area.h ? Math.round((hit.y - area.r) / area.h * y) : 0,
    ];
  }

  #pointerDragSteps(d: Drag, el: El | undefined, hit: PointerHit): [number, number, number, number] {
    const [t] = this.#over(d, el);
    const target = t ? d.s.byId(t) : undefined;
    const origin = find(d.s.doc, (node) => node === d.start);
    const [x, y] = origin ? this.#pointerSteps(d.s, d.start, hit) : [d.x, d.y];
    const [tx, ty] = target ? this.#pointerSteps(d.s, target, hit) : [0, 0];
    return [x, y, tx, ty];
  }

  // What ends a drag early ends each drag of the surface, each finger's, and
  // its gesture (SPEC §9.1, §9.8): reported, or dropped where the surface
  // reports nothing more. A finger whose drag ends is still down.
  #cancelPointer(s: Surface, report: boolean) {
    if (this.#hold?.s === s) this.#hold = undefined;
    const d = this.#drag;
    if (d?.s === s) {
      this.#drag = undefined;
      if (report) this.#cutDrag(d);
    }
    for (const [f, fd] of this.#fingers) {
      if (fd?.s !== s) continue;
      this.#fingers.set(f, undefined);
      if (report) this.#cutDrag(fd);
    }
    const g = this.#gesture;
    if (g?.s === s) {
      this.#gesture = undefined;
      if (report) this.#event(s, EVENT_GESTURE_END, g.t, gestureDetail(g, this.#caps.v));
    }
  }

  /**
   * Presses a mouse's primary button on the element with an id and starts a
   * drag (SPEC §9.1), at the surface's cell c, r, with the modifier keys
   * held ("shift", "ctrl", "alt", "super"; Alt is the program's gesture, as
   * for click). press first, if the surface asked; then dragstart, from the
   * nearest element from it outward with drag in its data-on; then the
   * keyboard, as a click moves it. Throws "no-report", with no drag, if no
   * element with an id opts in. The host lays nothing out, so a test names
   * what is under the pointer: dragMove for each element or cell crossed,
   * then dragEnd. For another button, call this once the gesture has moved
   * past the drag slop, with the press cell and the button that began it.
   */
  dragStart(surface: string, id: string, c: number, r: number, keys: string[] = [], button = BUTTON_PRIMARY): void {
    this.#dragStart(surface, id, c, r, 0, 0, keys, button);
  }

  /**
   * dragStart on an element with data-steps (SPEC §9.1), with the pointer
   * at step x, y of it. The host lays nothing out, so the test says where in
   * the element the pointer is: a step past the element's count is clamped
   * to it, and one along an axis it does not count is ignored.
   */
  dragStartStep(surface: string, id: string, c: number, r: number, x: number, y: number, keys: string[] = [], button = BUTTON_PRIMARY): void {
    this.#dragStart(surface, id, c, r, x, y, keys, button);
  }

  #dragStart(surface: string, id: string, c: number, r: number, x: number, y: number, keys: string[], button: number): void {
    const s = this.#target(surface);
    const el = this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    if (this.#buttons.size) return;
    if (this.#drag) {
      if (this.#drag.button === button) throw new HostError("dragging", "a drag is already in progress");
      return;
    }
    const primary = button === BUTTON_PRIMARY;
    if (!primary && !auxButton(button)) return;
    const kind = this.#kind;
    this.#input(kind);
    if (primary) {
      if (this.#alt1(s, keys)) return;
      if (s.press) this.#pressAt(s, el, modBits(keys), kind);
    } else if (!this.#otherButtonAllowed(s, keys)) return;
    const aux = primary ? undefined : this.#auxTarget(el, button);
    const on = primary ? closest(el, listens("drag")) : aux && listens("drag")(aux) ? aux : undefined;
    if (on) this.#beginDrag(s, on, button, c, r, [x, y], keys, kind);
    if (primary) this.#pointerFocus(s, el);
    if (!this.#drag) throw new HostError("no-report", "no element with an id opts in to drags");
  }

  // Begins a drag of el by a pointer of a kind, or by a finger: the mouse's
  // or the pen's is the drag in progress, a finger's that finger's.
  #beginDrag(s: Surface, el: El, button: number, c: number, r: number, at: [number, number], keys: readonly string[], kind: string, finger?: number): Drag | undefined {
    const id = attr(el, "id");
    if (!id) return undefined;
    const n = steps(el);
    const [x, y] = clampSteps(n, ...at);
    // path is read in a 0.11 session, on an element that counts steps.
    const precise = listens("path")(el) && (n[0] > 0 || n[1] > 0);
    const d: Drag = { s, button, pointer: kind, start: el, id, t: id, c, r, from: [c, r], n, x, y, tn: [0, 0], tx: 0, ty: 0, precise, pts: [], pressure: [], ms: 0 };
    if (finger === undefined) this.#drag = d;
    else {
      d.finger = finger;
      this.#fingers.set(finger, d);
    }
    this.#event(s, "dragstart", id, { ...this.#dragDetail(d, c, r, keys), ...this.#kindOf(kind), ...(button === BUTTON_PRIMARY ? {} : { button }) });
    return d;
  }

  /**
   * Moves the pointer of the drag in progress onto the element with an id in
   * its surface, or onto none (""), at the surface's cell c, r: drag when t,
   * the element under the pointer, changes, and while that is none, when the
   * cell does. t is the nearest element with an id and drag or drop in its
   * data-on. In a t with data-steps the pointer stays
   * at the step it was at in t, or 0 in a new one (dragOver).
   */
  dragMove(id: string, c: number, r: number, keys: string[] = []): void {
    const d = this.#current();
    this.#dragMove(d, id, c, r, d.x, d.y, d.tx, d.ty, keys);
  }

  /**
   * dragMove with the pointer at step x, y of the element the drag began on,
   * wherever the pointer is (dragStartStep): drag also when the step changes.
   */
  dragMoveStep(id: string, c: number, r: number, x: number, y: number, keys: string[] = []): void {
    const d = this.#current();
    this.#dragMove(d, id, c, r, x, y, d.tx, d.ty, keys);
  }

  /**
   * dragMove with the pointer at step tx, ty of t, for a t with drop in its
   * data-on and data-steps (SPEC §9.1): a row with "0 1" is split in halves, a folder with "0 2"
   * into before, into and after. The host lays nothing out, so the test says
   * where in t the pointer is: a step past t's count is clamped to it, and
   * one along an axis t does not count is ignored. drag also when that step
   * changes.
   */
  dragOver(id: string, c: number, r: number, tx: number, ty: number, keys: string[] = []): void {
    const d = this.#current();
    this.#dragMove(d, id, c, r, d.x, d.y, tx, ty, keys);
  }

  #dragMove(d: Drag, id: string | El | undefined, c: number, r: number, x: number, y: number, tx: number, ty: number, keys: readonly string[], at?: { ms?: number; pressure?: number }): void {
    const [t] = this.#over(d, id);
    [x, y] = clampSteps(d.n, x, y);
    this.#point(d, x, y, at);
    const tn = this.#targetSteps(d, t);
    [tx, ty] = clampSteps(tn, tx, ty);
    const unchanged = t === d.t && (t !== "" || (c === d.c && r === d.r)) && x === d.x && y === d.y && tx === d.tx && ty === d.ty;
    Object.assign(d, { t, c, r, x, y, tn, tx, ty });
    if (unchanged) return;
    this.#event(d.s, "drag", t, this.#dragDetail(d, c, r, keys));
  }

  /**
   * Releases the button of the drag in progress over the element with an id,
   * or none (""): dragend, and the click of the element it began on, if it
   * ends there and reports clicks: the nearest element with an id and drag
   * in its data-on, from the one named outward, is the one it began on,
   * whatever t is.
   */
  dragEnd(id: string, c: number, r: number, keys: string[] = []): void {
    const d = this.#current();
    this.#dragEnd(d, id, c, r, d.x, d.y, d.tx, d.ty, keys);
  }

  /** dragEnd with the pointer at step x, y of the element the drag began on (dragStartStep). */
  dragEndStep(id: string, c: number, r: number, x: number, y: number, keys: string[] = []): void {
    const d = this.#current();
    this.#dragEnd(d, id, c, r, x, y, d.tx, d.ty, keys);
  }

  /** dragEnd with the pointer at step tx, ty of t (dragOver). */
  dragEndOver(id: string, c: number, r: number, tx: number, ty: number, keys: string[] = []): void {
    const d = this.#current();
    this.#dragEnd(d, id, c, r, d.x, d.y, tx, ty, keys);
  }

  #dragEnd(d: Drag, id: string | El | undefined, c: number, r: number, x: number, y: number, tx: number, ty: number, keys: readonly string[], activate = true, at?: { ms?: number; pressure?: number }): void {
    const [t, own] = this.#over(d, id);
    [d.x, d.y] = clampSteps(d.n, x, y);
    // The release is a point where it is not the last one's step.
    const last = d.pts.at(-1);
    if (!last || last[0] !== d.x || last[1] !== d.y) this.#point(d, d.x, d.y, at);
    d.tn = this.#targetSteps(d, t);
    [d.tx, d.ty] = clampSteps(d.tn, tx, ty);
    if (d.finger === undefined) this.#drag = undefined;
    else this.#fingers.set(d.finger, undefined);
    this.#event(d.s, "dragend", t, { ...this.#dragDetail(d, c, r, keys), ...this.#travel(d.from, c, r) });
    if (activate && d.button === BUTTON_PRIMARY && own === d.id && reportsClick(d.start)) {
      const v = attr(d.start, "value");
      const m = modBits(keys);
      const detail = { ...(m !== 0 ? { mods: m } : {}), ...(v === undefined ? {} : { value: v }), ...this.#kindOf(d.pointer) };
      this.#event(d.s, "click", d.id, Object.keys(detail).length > 0 ? detail : undefined);
    }
  }

  /** Whether a drag is in progress. */
  get dragging(): boolean {
    return this.#drag !== undefined;
  }

  #current(): Drag {
    const d = this.#drag;
    if (!d) throw new HostError("no-drag", "no drag is in progress");
    return d;
  }

  // What is under the pointer of the drag in progress, from the element named
  // outward: t, the nearest element with an id and drag or drop in its
  // data-on; and own, the nearest with an id and drag, for whether the
  // release is a click.
  #over(d: Drag, target: string | El | undefined): [string, string] {
    const el = typeof target === "string" ? (target === "" ? undefined : this.#element(d.s, target)) : target;
    const withId = (on: (n: El) => boolean) => attr(closest(el, (n) => attr(n, "id") !== undefined && on(n)), "id") ?? "";
    const own = withId(listens("drag"));
    const t = withId((n) => listens("drag")(n) || listens("drop")(n));
    return [t, own];
  }

  // t's data-steps, when t has drop in its data-on.
  #targetSteps(d: Drag, t: string): [number, number] {
    const el = t === "" ? undefined : d.s.byId(t);
    return el && listens("drop")(el) ? steps(el) : [0, 0];
  }

  // Ends a drag early (SPEC §9.1): dragend, with no target, the last cell
  // the pointer was on, no step in t, and cut.
  #cutDrag(d: Drag) {
    d.tn = [0, 0];
    this.#event(d.s, "dragend", "", { ...this.#dragDetail(d, d.c, d.r, []), ...this.#travel(d.from, d.c, d.r), cut: true });
  }

  // Adds a point to a precise drag (SPEC §9.1): its step, and the time
  // since the press, never less than the one before; its pressure for a
  // pen's, while every point has one.
  #point(d: Drag, x: number, y: number, at?: { ms?: number; pressure?: number }) {
    if (!d.precise) return;
    d.ms = Math.max(d.ms, Math.floor(at?.ms ?? d.ms));
    d.pts.push([x, y, d.ms]);
    if (d.pressure && d.pointer === POINTER_PEN && at?.pressure !== undefined) d.pressure.push(at.pressure);
    else d.pressure = undefined;
  }

  // A drag event's detail: the cell, the modifier keys held as bits (left
  // out when none is), the step along each axis the element counts, and t,
  // a touch's finger, and a precise drag's points since its last event,
  // which it takes.
  // Where a drag or a gesture's centre went, and a drag's speed, in a 0.12
  // session (SPEC §9.1, §9.8): from the cells, as this host lays nothing
  // out, so a drag is always let go held still.
  #travel(from: [number, number], c: number, r: number, speed = true): Record<string, unknown> {
    if (this.#caps.v === "0.11") return {};
    const cell = new Caps(this.#caps).cellCss ?? { w: 0, h: 0 };
    return { translation: [(c - from[0]) * cell.w, (r - from[1]) * cell.h], ...(speed ? { velocity: [0, 0] } : {}) };
  }

  #dragDetail(d: Drag, c: number, r: number, keys: readonly string[]): Record<string, unknown> {
    const detail: Record<string, unknown> = { c, r };
    const mods = modBits(keys);
    if (mods !== 0) detail.mods = mods;
    if (d.n[0] > 0) detail.x = d.x;
    if (d.n[1] > 0) detail.y = d.y;
    if (d.tn[0] > 0) detail.tx = d.tx;
    if (d.tn[1] > 0) detail.ty = d.ty;
    if (d.finger !== undefined) detail.finger = d.finger;
    if (d.pts.length > 0) {
      detail.pts = d.pts;
      if (d.pressure) detail.pressure = d.pressure;
      d.pts = [];
      d.pressure = [];
    }
    return detail;
  }

  // --- fingers, gestures and the wheel (SPEC §9.1, §9.8, §9.9) --------------------

  /**
   * Touches the element with an id with a finger that drags it (SPEC §9.1):
   * a touch on an element that opts in, whose touch-action allows no pan
   * along its first move, at the surface's cell c, r. The host lays nothing
   * out, so the test says the finger drags. The program, once it has
   * queried, hears pointer first if the last kind it heard was not touch;
   * then press, if the surface asked; then dragstart, from the nearest
   * element from it outward with drag in its data-on, with the touch's kind
   * and its finger; then the keyboard moves as a click moves it. Returns the
   * finger, the lowest number no finger down holds, which fingerDragMove
   * and fingerDragEnd take. Each finger drags on its own beside the others,
   * on this surface or another.
   *
   * Throws "no-report" where no element with an id opts in to drags. A touch with Alt held is
   * never a drag, and reports nothing.
   */
  fingerDragStart(surface: string, id: string, c: number, r: number, options: TouchOptions = {}): number {
    const s = this.#target(surface);
    const el = this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    let finger = 0;
    while (this.#fingers.has(finger)) finger++;
    this.#fingers.set(finger, undefined);
    this.#input(POINTER_TOUCH);
    const keys = options.keys ?? [];
    if (this.#gesture || (modBits(keys) & MOD_ALT) !== 0) return finger;
    if (s.press) this.#pressAt(s, el, modBits(keys), POINTER_TOUCH);
    const on = closest(el, listens("drag"));
    const d = on && this.#beginDrag(s, on, BUTTON_PRIMARY, c, r, [options.x ?? 0, options.y ?? 0], keys, POINTER_TOUCH, finger);
    this.#pointerFocus(s, el);
    if (!d) {
      this.#fingers.delete(finger);
      throw new HostError("no-report", "no element with an id opts in to drags");
    }
    return finger;
  }

  /**
   * Moves a finger's drag onto the element with an id, or onto none (""), at
   * the surface's cell c, r, as dragMove does the mouse's, with the steps in
   * options where the element or t counts them. A finger whose drag ended
   * early moves nothing. Throws "no-drag" for a finger that is not down.
   */
  fingerDragMove(finger: number, id: string, c: number, r: number, options: TouchOptions = {}): void {
    const d = this.#finger(finger);
    if (d) this.#dragMove(d, id, c, r, options.x ?? d.x, options.y ?? d.y, options.tx ?? d.tx, options.ty ?? d.ty, options.keys ?? [], options);
  }

  /**
   * Lifts a finger over the element with an id, or none (""), at the
   * surface's cell c, r: its drag's dragend, and the click of the element it
   * began on, if it lifts there and that reports clicks. A finger whose drag
   * ended early lifts with nothing reported. Throws "no-drag" for a finger
   * that is not down.
   */
  fingerDragEnd(finger: number, id: string, c: number, r: number, options: TouchOptions = {}): void {
    const d = this.#finger(finger);
    if (d) this.#dragEnd(d, id, c, r, options.x ?? d.x, options.y ?? d.y, options.tx ?? d.tx, options.ty ?? d.ty, options.keys ?? [], true, options);
    this.#fingers.delete(finger);
  }

  #finger(finger: number): Drag | undefined {
    if (!this.#fingers.has(finger)) throw new HostError("no-drag", `no finger ${finger} is down`);
    return this.#fingers.get(finger);
  }

  /** The fingers down, by number in order, each with whether it drags: for a test that checks how the host numbered them. */
  get fingers(): ReadonlyMap<number, boolean> {
    return new Map([...this.#fingers].sort(([a], [b]) => a - b).map(([f, d]) => [f, d !== undefined]));
  }

  /**
   * Starts a gesture on the element with an id (SPEC §9.8): two fingers or
   * more on it, one of them past the tap slop, or with touchpad a
   * touchpad's pinch over it, the fingers' centre at the surface's cell c,
   * r. The gesture is the nearest element from it outward with gesture in
   * its data-on, and reports only where that has an id. A touch's gesture
   * first ends each finger's drag of the surface, with cut. The program,
   * once it has queried, hears pointer first where the kind changed; then
   * gesturestart, with the cell, the fingers, the modifier keys, the kind
   * (touch, or the mouse's for a touchpad) and the centre's step in an
   * element with data-steps.
   */
  gestureStart(surface: string, id: string, c: number, r: number, options: GestureOptions = {}): void {
    const s = this.#target(surface);
    const el = this.#element(s, id);
    if (s.detached) throw this.#detachedError(s);
    if (this.#gesture) throw new HostError("gesturing", "a gesture is already in progress");
    const kind = options.touchpad ? POINTER_MOUSE : POINTER_TOUCH;
    this.#input(kind);
    const on = closest(el, listens("gesture"));
    const t = attr(on, "id") ?? "";
    if (!on || t === "") return;
    if (!options.touchpad) {
      for (const [f, d] of this.#fingers) {
        if (d?.s !== s) continue;
        this.#fingers.set(f, undefined);
        this.#cutDrag(d);
      }
    }
    const n = steps(on);
    const [x, y] = clampSteps(n, options.x ?? 0, options.y ?? 0);
    const g: Gesture = { s, t, n, pointer: kind, fingers: options.fingers ?? 2, scale: 1, rotation: 0, from: [c, r], c, r, x, y };
    this.#gesture = g;
    const mods = modBits(options.keys ?? []);
    const { scale: _s, rotation: _a, angle: _b, ...where } = gestureDetail(g, this.#caps.v);
    this.#event(s, EVENT_GESTURE_START, t, { ...where, ...(mods === 0 ? {} : { mods }), pointer: kind });
  }

  /**
   * The gesture's transform changed (SPEC §9.8): gesture, with the scale and
   * the angle since the start (degrees, clockwise, counted on past a turn),
   * and where the centre is now. What move leaves out stays as it was.
   * With no gesture in progress, as where none reported, it does nothing.
   */
  gestureMove(move: GestureMove): void {
    const g = this.#gesture;
    if (!g) return;
    updateGesture(g, move);
    this.#event(g.s, EVENT_GESTURE, g.t, gestureDetail(g, this.#caps.v));
  }

  /**
   * Ends the gesture (SPEC §9.8): fewer than two fingers are left, or the
   * touchpad's pinch ended. gestureend carries the transform at the end, and
   * the fingers that made it.
   */
  gestureEnd(move: GestureMove = {}): void {
    const g = this.#gesture;
    if (!g) return;
    this.#gesture = undefined;
    updateGesture(g, move);
    this.#event(g.s, EVENT_GESTURE_END, g.t, { ...gestureDetail(g, this.#caps.v), ...this.#travel(g.from, g.c, g.r, false) });
  }

  /** Whether a gesture is in progress. */
  get gesturing(): boolean {
    return this.#gesture !== undefined;
  }

  /**
   * Turns the mouse's wheel, or scrolls a touchpad, by dx and dy CSS pixels,
   * positive to the right and down, with the pointer at the hit (SPEC §9.9);
   * a notched wheel's line is a cell's height down and its width across.
   * Over an element with wheel in its data-on, or one inside it, the wheel
   * is the nearest such element's: nothing scrolls, and where it has an id
   * the program hears wheel, with the pixels, the pointer's cell and its
   * step in an element with data-steps, the modifier keys, Ctrl included,
   * the mouse's kind, and precise. Returns whether the wheel went on to the
   * terminal, as anywhere else it does here, where nothing scrolls. A
   * scroll counts for the kind, so the
   * program, once it has queried, hears pointer first where the kind
   * changed.
   */
  wheel(hit: PointerHit, dx: number, dy: number, options: WheelOptions = {}): boolean {
    if (this.#text) return true;
    this.#input(POINTER_MOUSE);
    const s = this.#pointerSurface(hit);
    if (!s) return true;
    const on = closest(this.#pointerElement(s, hit), listens("wheel"));
    if (!on) return true;
    const t = attr(on, "id") ?? "";
    if (t === "") return false;
    const n = steps(on);
    const [x, y] = clampSteps(n, ...this.#pointerSteps(s, on, hit));
    const mods = modBits(options.keys ?? []);
    this.#event(s, EVENT_WHEEL, t, {
      dx, dy, c: Math.floor(hit.x), r: Math.floor(hit.y),
      ...(n[0] > 0 ? { x } : {}),
      ...(n[1] > 0 ? { y } : {}),
      ...(mods === 0 ? {} : { mods }),
      pointer: POINTER_MOUSE,
      precise: options.precise ?? false,
    });
    return false;
  }

  /**
   * Moves the pointer onto a placed surface, over the element with an id (or
   * "" for nothing with an id), at the surface's cell c, r. The surface the
   * pointer was on is left first. A surface that asked for hover, on a
   * host with the feature, hears hover when the element differs from what
   * it heard last.
   */
  hover(surface: string, id: string, c: number, r: number): void {
    const s = this.#target(surface);
    if (id !== "") this.#element(s, id);
    if (this.#hovered && this.#hovered !== s) this.#leave(this.#hovered);
    this.#hovered = s;
    if (s.hover && s.placed && !s.detached && this.#hears("hover") && s.heard !== id) {
      s.heard = id;
      this.#event(s, "hover", id, { c, r });
    }
  }

  /** Takes the pointer off the surface it is on; a surface that asked for hover hears it is out. */
  unhover(): void {
    this.#moveOut();
    if (this.#hovered) {
      this.#leave(this.#hovered);
      this.#hovered = undefined;
    }
  }

  #leave(s: Surface) {
    if (s.placed && s.hover && !s.detached && this.#hears("hover") && s.heard !== undefined) {
      s.heard = undefined;
      this.#event(s, "hover", "", { out: true });
    }
  }

  /**
   * Sends any event from a surface, for what the other actions do not
   * cover: a kind from a later version, an event the test makes up. The
   * detail goes out as a msgpack map: each field of a kind SPEC §9 lists as
   * its type, and in any other field a whole number as an int, another
   * number or a `Float` as a float.
   */
  emit(surface: string, kind: string, target: string, detail?: unknown): void {
    if (this.#text) throw new HostError("not-host", "the terminal is not a hotty host");
    const s = this.#surfaces.get(surface);
    if (!s) throw new HostError("no-surface", `no surface ${surface}`);
    if (s.detached) throw this.#detachedError(s);
    this.#event(s, kind, target, detail);
  }

  /**
   * Changes the capabilities the host reports, as the terminal does when the
   * user changes its font, theme or settings, or when a multiplexer's
   * program moves to another viewer's host (SPEC §4): f is given a copy to
   * change. The program, if it asked, then hears `caps` with every field
   * that differs from what it last heard (SPEC §9), the empty value for one
   * that became absent. A new scale alone says nothing: a zoom is not told
   * (SPEC §4). A new cell size lays the documents out again, so a surface
   * that asked for fit may hear it.
   */
  change(f: (c: CapsBody) => void): void {
    const c = structuredClone(this.#caps);
    f(c);
    const cellChanged = !same(c.cellcss, this.#caps.cellcss);
    this.#caps = c;
    if (this.#queried && !this.#text) this.#tellCaps();
    if (cellChanged) for (const s of this.surfaces()) this.#refitSurface(s);
  }

  // Sends caps with the fields that differ from what the program last
  // heard, if any besides the scale.
  #tellCaps() {
    const was = this.#heard;
    const now = this.#caps;
    const body: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (same(was[k], now[k])) continue;
      const v = now[k];
      // A field that became absent comes as its type's empty value (SPEC §9).
      body[k] = v !== undefined ? v : Array.isArray(was[k]) ? [] : typeof was[k] === "string" ? "" : typeof was[k] === "number" ? 0 : {};
    }
    const keys = Object.keys(body);
    // A zoom changes the scale alone, and says nothing (SPEC §4).
    if (keys.length === 0 || (keys.length === 1 && keys[0] === "scale")) return;
    this.#heard = now;
    this.#reply(encode([["a", "ev"], ["e", "caps"]], pack(body, CAPS)));
  }

  // --- the program's menu (SPEC §10.7) ----------------------------------------------

  // Carries out an a=menu: a menu, with no show; the level to show, with
  // show=1; the level hidden, with show=0.
  #menuCommand(m: Message): { code?: string; detail?: string; extra: [string, string][] } {
    const ok = { extra: [] as [string, string][] };
    try {
      switch (m.get("show")) {
        case undefined:
          // A level shown stays, as the same keys' level of the new menu.
          this.#menus[this.#screen()] = menuOf(m);
          break;
        case "0":
          this.#shown = false;
          break;
        case "1":
          this.#menuSeq = menuShowOf(m);
          this.#shown = true;
          break;
        default:
          return { code: "EINVAL", detail: "show is 0 or 1", extra: [] };
      }
    } catch (e) {
      if (!(e instanceof HottyError)) throw e;
      return { code: e.code, detail: e.detail ?? "", extra: [] };
    }
    return ok;
  }

  // The index of the screen on: 0 the main, 1 the alternate.
  #screen(): 0 | 1 {
    return this.#alt ? 1 : 0;
  }

  // The items the level shown has a key for, in order: none when the
  // program shows none, or its keys reach no group, or no item has a key.
  #level(): MenuItem[] {
    if (!this.#shown) return [];
    const items = menuLevelOf(this.#menus[this.#screen()], platformOf(this.caps), this.#menuSeq) ?? [];
    return items.filter((it) => (it.key ?? "") !== "");
  }

  // Hides the level a program shows when a key makes it stale: Escape, or a
  // key it does not list (SPEC §10.7). A key it lists keeps it: the program
  // shows the next level. The key still goes where it would without the level.
  #menuKey(key: string) {
    if (!this.#shown) return;
    const p = platformOf(this.caps);
    const k = readKey(p, key);
    if (k !== undefined && k !== "escape" && this.#level().some((it) => readKey(p, it.key ?? "") === k)) return;
    this.#shown = false;
  }

  /**
   * The menu the program keeps on the screen it is on (`a=menu`, SPEC
   * §10.7), undefined when it has none: the program sent none or an empty
   * `a=menu`, or it was the alternate screen's and the program left it, or
   * a reset. A host without the feature `menu` answers `a=menu` EINVAL.
   */
  menu(): MenuTree | undefined {
    return this.#menus[this.#screen()];
  }

  /**
   * The touch areas the program keeps on the screen it is on (`a=touch`,
   * SPEC §9.6), in the order it listed them: empty when it has none. It
   * sent none, or an `a=touch` with no areas, or they were the alternate
   * screen's and the program left it, or a reset dropped them. An `a=touch`
   * whose body is no map of areas is EINVAL, and leaves the areas as they
   * were.
   */
  touchAreas(): TouchArea[] {
    return this.#touch[this.#screen()].map((a) => ({ ...a }));
  }

  /**
   * The level of the menu that the host shows (`a=menu:show=1`, SPEC
   * §10.7): the items of the group the program's keys reach that have a
   * key, in order. Empty when no level shows: the program showed none or
   * hid it, or the user's Escape or a key the level does not list hid it,
   * or the keys reach no group, or no item there has a key.
   */
  shown(): MenuItem[] {
    return this.#level();
  }

  /**
   * Picks the item of the program's menu named name, as a multiplexer's
   * palette or an agent would (SPEC §10.7): the program hears a `command`
   * event with that name. The first item so named, depth first, is the
   * one. It sends nothing, and returns false, for an item that is not
   * enabled, a name no item has, or no menu.
   */
  pick(name: string): boolean {
    const it = menuFind(this.#menus[this.#screen()], name);
    if (!it || it.enabled === false) return false;
    this.#reply(encode([["a", "ev"], ["e", "command"]], pack({ name }, DETAIL.get("command"))));
    return true;
  }

  /**
   * The name of the surface whose keys all reach the program since a key its
   * keymap binds to `prefix` (SPEC §10.5), until the program sends `a=focus`
   * or `a=blur`, the surface loses the keyboard, or the user focuses an
   * element of it with a press; "" when none.
   */
  get prefix(): string {
    return this.#prefix !== undefined && this.#prefix === this.#keyboard ? this.#prefix.name : "";
  }

  /**
   * Drops every surface and resource behind the program's back, as a host
   * does that restarts behind a relay: the program is not told, and finds
   * out from the ENOENT its next placement gets. The screen stays as it is.
   */
  forget(): void {
    this.#surfaces.clear();
    this.#res.clear();
    this.#keyboard = undefined;
    this.#hovered = undefined;
    this.#prefix = undefined;
    this.#buttons.clear();
    this.#hold = undefined;
    this.#clickRun = undefined;
    this.#drag = undefined;
    this.#fingers.clear();
    this.#gesture = undefined;
    this.#moving = undefined;
  }

  // --- inspection ---------------------------------------------------------------

  /** The surface of a name, undefined when there is none. */
  surface(name: string): Surface | undefined {
    return this.#surfaces.get(name);
  }

  /** The surfaces there are, in the order they were created. */
  surfaces(): Surface[] {
    return [...this.#surfaces.values()].sort((a, b) => a.created - b.created);
  }

  /**
   * The cells the program printed, a line a row, without colours: the main
   * screen with its scrollback, or the alternate screen while it is on.
   * Surfaces are not drawn in it.
   */
  screen(): string {
    return this.#scr.toString();
  }

  /** The screen's text as the program wrote its lines: rows it wrapped onto joined. */
  lines(): string[] {
    return this.#scr.logical();
  }

  /** Where the cursor is (row is a line of screen), and whether it is on show. */
  cursor(): { col: number; row: number; shown: boolean } {
    return { col: Math.min(this.#scr.col, this.cols - 1), row: this.#scr.row, shown: !this.#hidden };
  }

  /** Every byte the program wrote, as text. */
  output(): string {
    const d = new TextDecoder();
    return this.#output.map((b) => d.decode(b, { stream: true })).join("") + d.decode();
  }

  /** The hotty messages the program sent, in order. */
  commands(): Message[] {
    return [...this.#commands];
  }

  /** The replies the host sent, in order. */
  replies(): Message[] {
    return [...this.#replies];
  }

  /** The events the host sent the program, in order. */
  events(): Event[] {
    return [...this.#events];
  }

  /** A resource the program stored (SPEC §7.1). */
  resource(id: string): { mime: string; data: Uint8Array } | undefined {
    return this.#res.get(id);
  }

  /** The hyperlinks the user opened (target=_blank), which the terminal opens and never reports. */
  opened(): string[] {
    return [...this.#opened];
  }

  /** The protocol errors the program made. */
  errors(): string[] {
    return [...this.#errs];
  }

  /** The malformed messages the program sent. */
  get invalid(): number {
    return this.#invalid;
  }

  /** The surface that has the keyboard, if any. */
  get keyboard(): Surface | undefined {
    return this.#keyboard;
  }
}

// A sequence's bytes as a string of their codes, as the Decoder takes it.
function binary(b: number[]): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.slice(i, i + 8192));
  return s;
}

function ctlString(m: Message): string {
  return [...m.control].map(([k, v]) => `${k}=${v}`).join(":");
}

// The modifier keys held ("shift", "alt", "ctrl", "super"), as the bits of
// a detail's mods (SPEC §9).
function modBits(keys: readonly string[]): number {
  let bits = 0;
  if (keys.includes("shift")) bits |= MOD_SHIFT;
  if (keys.includes("alt")) bits |= MOD_ALT;
  if (keys.includes("ctrl")) bits |= MOD_CTRL;
  if (keys.includes("super")) bits |= MOD_SUPER;
  return bits;
}

// A gesture's and a gestureend's detail: the transform since the start, the
// centre's cell, its step along each axis the element counts, and the
// fingers (SPEC §9.8).
function gestureDetail(g: Gesture, version: string | undefined): Record<string, unknown> {
  return {
    scale: g.scale,
    // 0.11's name for the turn is angle.
    [version === "0.11" ? "angle" : "rotation"]: g.rotation,
    c: g.c,
    r: g.r,
    ...(g.n[0] > 0 ? { x: g.x } : {}),
    ...(g.n[1] > 0 ? { y: g.y } : {}),
    fingers: g.fingers,
  };
}

function updateGesture(g: Gesture, m: GestureMove) {
  g.scale = m.scale ?? g.scale;
  g.rotation = m.rotation ?? g.rotation;
  g.c = m.c ?? g.c;
  g.r = m.r ?? g.r;
  g.fingers = m.fingers ?? g.fingers;
  [g.x, g.y] = clampSteps(g.n, m.x ?? g.x, m.y ?? g.y);
}

// A step kept within counts n, 0 along an axis n does not count.
function clampSteps(n: [number, number], x: number, y: number): [number, number] {
  return [Math.min(Math.max(x, 0), n[0]), Math.min(Math.max(y, 0), n[1])];
}

// An element's data-steps (SPEC §9.1): "<x>" or "<x> <y>", whole numbers
// from 0 to 2^53 − 1; anything else is none.
function steps(el: El): [number, number] {
  const f = (attr(el, "data-steps") ?? "").split(/[ \t\n\f\r]+/).filter((v) => v !== "");
  if (f.length < 1 || f.length > 2 || !f.every((v) => /^[0-9]+$/.test(v) && Number.isSafeInteger(Number(v)))) return [0, 0];
  return [Number(f[0]), Number(f[1] ?? 0)];
}

// A link's URL against the document's base (SPEC §7.3), "" when it is under
// https://hotty.invalid/.
function resolve(s: Surface, a: El): string {
  const href = attr(a, "href") ?? "";
  let base = "https://hotty.invalid/";
  const b = find(s.doc, (n) => isElement(n) && n.tagName === "base");
  const bh = attr(b, "href");
  if (bh !== undefined) {
    try {
      const u = new URL(bh);
      if (u.protocol === "http:" || u.protocol === "https:") base = u.href;
    } catch {
      // not a URL: the default base
    }
  }
  try {
    const u = new URL(href, base);
    return u.host === "hotty.invalid" ? "" : u.href;
  } catch {
    return "";
  }
}

// DOM button 5 is reserved for a pen eraser. Extra mouse buttons begin at 6.
function auxButton(button: number): boolean {
  return Number.isSafeInteger(button) && button > BUTTON_PRIMARY && button !== 5;
}

// The area a click or a press on the element with this id reports, as a
// detail's field: none for an element the test placed nowhere.
function areaOf(s: Surface, el: El | undefined): { area?: Area } {
  if (!el) return {};
  const id = attr(el, "id");
  const area = s.elementAreas.get(el) ?? (id === undefined ? undefined : s.areas.get(id));
  return area ? { area: { ...area } } : {};
}

// Whether two values are the same: by content, a map's order apart.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
