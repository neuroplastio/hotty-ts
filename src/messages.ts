// What the host sends: replies, events and capabilities (SDK.md §3.9).
// Their bodies are msgpack maps (SPEC §3.3), each read whole as its type
// (bodies.ts): one that does not decode leaves absent what it would fill,
// and the message stands.

import { CAPS, DETAIL, ERROR, HIT } from "./bodies.ts";
import { BUTTON_PRIMARY, type ErrorCode, type EventKind, type Feature } from "./constants.ts";
import { readBody, unpack } from "./msgpack.ts";
import type { Camera } from "./motion.ts";

const decoder = new TextDecoder();

/** A body: a msgpack map's fields, by name. */
type Body = Record<string, unknown>;

// A map as unpack gives it, not bin, a time or an array.
const isMap = (v: unknown): v is Body => typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/** A control value as a number: undefined when it is not an integer. */
function int(s: string | undefined): number | undefined {
  return s !== undefined && /^-?[0-9]+$/.test(s) ? Number(s) : undefined;
}

/**
 * One hotty message, decoded: a reply or an event from the host, or a
 * command from a program (what a host, or a test, decodes). Its control
 * has no `m` or `o`.
 */
export class Message {
  readonly control: ReadonlyMap<string, string>;
  readonly payload: Uint8Array;

  constructor(control: ReadonlyMap<string, string>, payload: Uint8Array) {
    this.control = control;
    this.payload = payload;
  }

  /** A control key's value, or undefined when the message lacks it. */
  get(key: string): string | undefined {
    return this.control.get(key);
  }

  /** The payload as UTF-8 text. */
  text(): string {
    return decoder.decode(this.payload);
  }

  /**
   * The body, one msgpack map (SPEC §3.3), as plain values, whatever their
   * types ({@link unpack}); undefined when there is none, or it is not one
   * map that decodes.
   */
  body(): Body | undefined {
    if (this.payload.length === 0) return undefined;
    try {
      const v = unpack(this.payload);
      return isMap(v) ? v : undefined;
    } catch {
      return undefined;
    }
  }

  /** The message as a reply (`a=ok` or `a=err`), or undefined when it is not one. */
  reply(): Reply | undefined {
    const a = this.get("a");
    return a === "ok" || a === "err" ? new Reply(this) : undefined;
  }

  /** The message as an event (`a=ev`), or undefined when it is not one. */
  event(): Event | undefined {
    return this.get("a") === "ev" ? new Event(this) : undefined;
  }
}

/**
 * An error reply (SPEC §3.6), as an Error: what was refused and why,
 * `hotty: delta card: ENOTARGET (go)`.
 */
export class HottyError extends Error {
  /** EINVAL, ENOENT, …; "" when the host gave none. */
  readonly code: ErrorCode | (string & {});
  readonly detail: string | undefined;
  /** The action answered. */
  readonly re: string | undefined;
  readonly surface: string | undefined;
  /** The index of the op at fault, from 0, in an error answering a delta (SPEC §6.1). */
  readonly op: number | undefined;

  constructor(code: string, detail?: string, re?: string, surface?: string, op?: number) {
    let msg = "hotty: " + (re ?? "?");
    if (surface) msg += " " + surface;
    msg += ": " + (code || "error");
    if (detail) msg += " (" + detail + ")";
    super(msg);
    this.name = "HottyError";
    this.code = code;
    this.detail = detail;
    this.re = re;
    this.surface = surface;
    this.op = op;
  }
}

/** The host's answer to a command (SPEC §3.6). */
export class Reply {
  /** `a=ok`. */
  readonly ok: boolean;
  /** The action answered: "doc", "place", "q", …. */
  readonly re: string | undefined;
  /** The request number, when the command had one. */
  readonly n: number | undefined;
  /** The surface the command named, when it named one. */
  readonly surface: string | undefined;
  /** A placement's size, in a reply to place: with auto rows, the rows the host chose. */
  readonly cols: number | undefined;
  readonly rows: number | undefined;
  /**
   * The index of the op at fault, from 0, in an error answering a delta
   * (the control key `i`, SPEC §6.1); absent otherwise.
   */
  readonly op: number | undefined;
  /** What went wrong, when not ok: absent when the body has none, or does not decode. */
  readonly code: ErrorCode | (string & {}) | undefined;
  readonly detail: string | undefined;
  /** The reply as it came. */
  readonly message: Message;
  /** What a cell holds in an ok reply to hit (SPEC §9.7); absent for other replies or a body that does not decode. */
  readonly hit: HitCell | undefined;

  constructor(m: Message) {
    this.message = m;
    this.ok = m.get("a") === "ok";
    this.re = m.get("re");
    this.n = int(m.get("n"));
    this.surface = m.get("s");
    this.cols = int(m.get("c"));
    this.rows = int(m.get("r"));
    const i = int(m.get("i"));
    this.op = i !== undefined && i >= 0 ? i : undefined;
    if (this.ok && this.re === "hit") {
      const body = readBody(m.payload, HIT);
      if (body) this.hit = { t: (body.t as string | undefined) ?? "", tx: body.tx as number | undefined, ty: body.ty as number | undefined };
    }
    if (!this.ok) {
      const body = readBody(m.payload, ERROR);
      this.code = body?.code as string | undefined;
      this.detail = body?.detail as string | undefined;
    }
  }

  /**
   * The capabilities an ok reply to a query carries; undefined when it
   * carries none, or they do not decode, as a 0.1 host's JSON does not.
   * Whatever version they name: the Detector takes the terminal for a host
   * only when they name a version in VERSIONS.
   */
  caps(): Caps | undefined {
    if (!this.ok || this.re !== "q") return undefined;
    const body = readBody(this.message.payload, CAPS);
    return body && new Caps(body);
  }

  /** The reply as an error, or undefined when ok. */
  err(): HottyError | undefined {
    return this.ok ? undefined : new HottyError(this.code ?? "", this.detail, this.re, this.surface, this.op);
  }
}

/** What a cell of a surface holds (SPEC §9.7). */
export interface HitCell {
  /** The element a drag would name there; empty for none. */
  t: string;
  /** The steps in a drop target with data-steps; absent along an axis it does not count. */
  tx?: number;
  ty?: number;
}

/** Where a drag's pointer is (SPEC §9.1); the modifier keys held are the event's {@link Event.mods}. */
export interface Drag {
  /** The surface's column and row under the pointer, from 0 at its top left (not its window's); they go on past its edges. */
  c: number;
  r: number;
  /**
   * Where in the dragged element the pointer is, for an element with
   * data-steps (SPEC §9.1): a step from 0 to its count, along its width (x)
   * and down its height (y), measured against the element the drag started
   * on wherever the pointer is. Absent along an axis the element does not
   * count, which the detail leaves out; 0 is a step like any other.
   */
  x?: number;
  y?: number;
  /**
   * Where in t the pointer is, for a t with drop in its data-on and
   * data-steps (SPEC §9.1), in drag and dragend: measured as x and y are, against t's box. Absent along an
   * axis t does not count.
   */
  tx?: number;
  ty?: number;
  /**
   * A precise drag's points (SPEC §9.1), on an element with path beside
   * drag in its data-on: every move the platform reported since the event
   * before, oldest first, the last at x and y. Absent where the detail has
   * none.
   */
  points?: Point[];
  /** A pen's pressure at each point, from 0 to 1; absent where the detail has none, as for a mouse or a touch. */
  pressure?: number[];
}

/** One move of a precise drag (SPEC §9.1). */
export interface Point {
  /** The step in the dragged element along its width; 0 along an axis without steps. */
  x: number;
  /** The step down its height; 0 along an axis without steps. */
  y: number;
  /** The whole milliseconds since the drag's press (a touch's touch-down), all on one clock. */
  ms: number;
}

/**
 * Where the pointer is over an element with move in its data-on, with no
 * button held (SPEC §9.4); the modifier keys and the kind of pointer are
 * the event's {@link Event.mods} and {@link Event.pointer}.
 */
export interface Move {
  /** The surface's cell under the pointer, counted as a drag's are (SPEC §9.1); absent when out. */
  c?: number;
  r?: number;
  /** The pointer's step in an element with data-steps; absent along an axis it does not count. */
  x?: number;
  y?: number;
  /** The pointer left the element, or a button was pressed. */
  out: boolean;
}

/**
 * Where a pointer's click, press, auxclick or contextmenu landed in an
 * element with data-steps (SPEC §9, Steps): the step along each axis it
 * counts, absent along one it does not.
 */
export interface Step {
  x?: number;
  y?: number;
}

/**
 * Where a gesture's centre is, and its transform since the start (SPEC
 * §9.8): a gesturestart's, a gesture's or a gestureend's. Each gesture
 * carries the whole transform since the gesturestart, never a step.
 */
export interface Gesture {
  /** The surface's cell under the fingers' centre, counted as a drag's are (SPEC §9.1). */
  c: number;
  r: number;
  /** The centre's step in an element with data-steps; absent along an axis it does not count. */
  x?: number;
  y?: number;
  /** The fingers' spread over their spread at the start: 2 for twice as far apart; 1 when the detail has none, as at the start. */
  scale: number;
  /** How far the fingers have turned since the start, in degrees, clockwise, counted on past a turn; 0 when the detail has none. */
  rotation: number;
  /** How many fingers are down; a gestureend's counts the one that lifted. 0 when the detail has none. */
  fingers: number;
}

/** A pair of CSS pixels, across and down. */
export interface Vec2 {
  x: number;
  y: number;
}

/** A wheel over an element with `wheel` in its data-on (SPEC §9.9). */
export interface Wheel {
  /** The CSS pixels the wheel would have scrolled, positive to the right and down, summed over a frame; 0 when absent. */
  dx: number;
  dy: number;
  /** The pointer's cell, counted as a drag's are (SPEC §9.1). */
  c: number;
  r: number;
  /** The pointer's step in an element with data-steps; absent along an axis it does not count. */
  x?: number;
  y?: number;
  /** Whether the device scrolls by pixels (a touchpad, a free wheel), not by notches; false when absent. */
  precise: boolean;
}

/** Where a hover event says the pointer is (SPEC §9.4). */
export interface Hover {
  /** The surface's cell under the pointer when the element changed; absent when out. */
  c?: number;
  r?: number;
  /** The pointer left the window. */
  out: boolean;
}

/**
 * The cells an element covers, as a click, a press or a view reports them
 * (SPEC §9): from 0 at the surface's top left cell, as a drag's are. An
 * element partly clipped or scrolled away reports its whole area, so c and
 * r may be negative or past the surface.
 */
export interface Area {
  c: number;
  r: number;
  w: number;
  h: number;
}

/** Which elements are in view, and whether the document shows its end (SPEC §9.5). */
export interface View {
  /**
   * Each element with data-on~=view and an id that is in view, by its id,
   * with its cells as a click's area has them: the whole element, however
   * little of it is shown.
   */
  areas: Record<string, Area>;
  /** The document's root is scrolled as far down as it goes, as a root that does not scroll down always is. */
  atEnd: boolean;
}

/** A clicked link (SPEC §9). */
/**
 * An edit command (SPEC §10.6): the program decides what it means, and with
 * nothing to do takes it as its key, as a text field does.
 */
export interface Command {
  /** `copy`, `cut`, `paste`, `undo`, `redo` or `select-all`. */
  name: string;
  /** The key that sent it, as SPEC §10.4 names it; empty from the terminal's menu. */
  key: string;
  /** A paste's text; absent when the clipboard holds none or the host cannot read it. */
  text?: string;
  /**
   * How many key presses it stands for: a held key's repeats merged on a
   * paced stream (SPEC §10.6), 1 when the detail has none. The program
   * does the command that many times, or what that many would do.
   */
  times: number;
}

export interface Link {
  /** The href, as the document has it. */
  href: string;
  /** The href resolved against the document's base URL; absent when it resolves to nothing outside the document. */
  url?: string;
}

// The kinds whose detail carries mods, and those that carry pointer (SPEC §9).
const MODS = new Set<string>(["click", "press", "contextmenu", "auxclick", "dragstart", "drag", "dragend", "gesturestart", "wheel", "move"]);
const POINTERS = new Set<string>(["click", "press", "contextmenu", "dragstart", "gesturestart", "wheel", "move", "pointer", "swipestart", "swipe", "swipeend"]);
const SWIPES = new Set<string>(["swipestart", "swipe", "swipeend"]);
const CELLS = new Set<string>(["contextmenu", "auxclick", "press", "swipestart", "swipe", "swipeend"]);
// The kinds whose detail carries the pointer's step in t (SPEC §9, Steps).
const STEPPED = new Set<string>(["click", "press", "auxclick", "contextmenu"]);
// The kinds of a drag.
const DRAGS = new Set<string>(["dragstart", "drag", "dragend"]);
// The fields that are a Vec2: two floats.
const PAIRS = ["translation", "velocity", "origin", "offset", "travel"];

/**
 * What the user did in a surface (SPEC §9). Its detail is read by its kind
 * (SDK.md §3.9), and each accessor is undefined where the event does not
 * carry what it reads, or its detail does not decode.
 */
export class Event {
  readonly surface: string;
  /** One of {@link EventKind}, or a kind this SDK does not know, as it came. */
  readonly kind: EventKind | (string & {});
  /** The id of the element that reported, or a zone's (SPEC §9.13); empty where the host sends no `t` (SPEC §9). */
  readonly target: string;
  /** The event as it came. */
  readonly message: Message;
  // The detail read as its kind's type: its fields have their types.
  readonly #d: Body | undefined;

  constructor(m: Message) {
    this.message = m;
    this.surface = m.get("s") ?? "";
    this.kind = m.get("e") ?? "";
    this.target = m.get("t") ?? "";
    const t = DETAIL.get(this.kind);
    let d = t && readBody(m.payload, t);
    // A point is three ints, and a pts holding anything else does not
    // decode (SDK.md §3.9).
    if (d && DRAGS.has(this.kind) && (d.pts as number[][] | undefined)?.some((p) => p.length !== 3)) d = undefined;
    if (d && PAIRS.some((k) => d![k] !== undefined && (d![k] as number[]).length !== 2)) d = undefined;
    if (d?.camera !== undefined && (d.camera as number[]).length !== 3) d = undefined;
    this.#d = d;
  }

  /**
   * The detail as it came ({@link Message.body}), whatever its fields'
   * types; undefined when the event carries none, or it is not one map.
   */
  get detail(): Body | undefined {
    return this.message.body();
  }

  /** The detail's value: a control's, or the value attribute of what was clicked. */
  value(): string | undefined {
    const k = this.kind;
    return k === "click" || k === "auxclick" || k === "change" || k === "input" ? (this.#d?.value as string | undefined) : undefined;
  }

  /** A checkbox's or radio button's state, in a change event. */
  checked(): boolean | undefined {
    return this.kind === "change" ? (this.#d?.checked as boolean | undefined) : undefined;
  }

  /**
   * The control's revision (SPEC §6.4) in a change, an input or a caret
   * event: what {@link setField} sends back as `rev`. In a motion or a
   * camera event, the revision of the plan it came from (SPEC §9.12): one
   * older than the program's last is of a plan it has replaced.
   */
  rev(): number | undefined {
    const k = this.kind;
    return k === "change" || k === "input" || k === "caret" || k === "motion" || k === "camera" ? (this.#d?.rev as number | undefined) : undefined;
  }

  /**
   * The selection, its anchor and its caret, in bytes of the value's UTF-8
   * (SPEC §6.4), in an input or a caret event of a field with
   * `data-on~=caret`.
   */
  sel(): [anchor: number, caret: number] | undefined {
    const k = this.kind;
    if (k !== "input" && k !== "caret") return undefined;
    const s = this.#d?.sel as number[] | undefined;
    return s === undefined || s.length !== 2 ? undefined : [s[0]!, s[1]!];
  }

  /**
   * A submit's fields in tree order, each a name and a value: two fields of
   * one name are two pairs (SPEC §9). A detail whose pair is not two strs
   * does not decode.
   */
  fields(): [name: string, value: string][] | undefined {
    if (this.kind !== "submit" || !this.#d) return undefined;
    const given = this.#d.fields as string[][] | undefined;
    if (given === undefined || given.some((p) => p.length !== 2)) return undefined;
    return given.map((p) => [p[0]!, p[1]!]);
  }

  /** The modifier keys held, as MOD_SHIFT, MOD_ALT, MOD_CTRL and MOD_SUPER bits. */
  mods(): number {
    if (!MODS.has(this.kind)) return 0;
    return (this.#d?.mods as number | undefined) ?? 0;
  }

  /**
   * The kind of pointer that made the event (SPEC §9), as it came:
   * POINTER_MOUSE, POINTER_PEN, POINTER_TOUCH or a later kind, which a
   * program takes as the mouse ({@link pointerKind}). Empty where the
   * detail has none: from the keyboard, on the events that follow a
   * dragstart or a gesturestart. On a click, a press, a contextmenu, a
   * dragstart, a gesturestart, a wheel, a move, the terminal's pointer
   * event and a zone's swipe.
   */
  pointer(): string {
    if (!POINTERS.has(this.kind)) return "";
    return (this.#d?.pointer as string | undefined) ?? "";
  }

  /**
   * A touch's drag's finger (SPEC §9.1): the lowest number no finger down
   * held when it touched, so 0 for the first. Undefined for a mouse's or a
   * pen's drag. A program pairs a drag's events by surface and finger.
   */
  finger(): number | undefined {
    const k = this.kind;
    return k === "dragstart" || k === "drag" || k === "dragend" ? (this.#d?.finger as number | undefined) : undefined;
  }

  /**
   * Whether something other than the release or the lift ended the drag, a
   * gesture, a hide or a new document among them (SPEC §9.1): a dragend's;
   * or the zone's swipe or gesture, its zone gone or the screen changed
   * among them (SPEC §9.13): a swipeend's or a gestureend's; or a camera
   * is at rest because its input was cancelled, not let go (SPEC §9.12).
   */
  cut(): boolean {
    const k = this.kind;
    return (k === "dragend" || k === "swipeend" || k === "gestureend" || k === "camera") && this.#d?.cut === true;
  }

  /** A gesturestart's, gesture's or gestureend's centre and transform (SPEC §9.8); undefined when the detail has no c or r. */
  gesture(): Gesture | undefined {
    const k = this.kind;
    if (k !== "gesturestart" && k !== "gesture" && k !== "gestureend") return undefined;
    const d = (this.#d ?? {}) as Partial<Gesture>;
    if (d.c === undefined || d.r === undefined) return undefined;
    const g: Gesture = { c: d.c, r: d.r, scale: d.scale ?? 1, rotation: d.rotation ?? (d as { angle?: number }).angle ?? 0, fingers: d.fingers ?? 0 };
    if (d.x !== undefined) g.x = d.x;
    if (d.y !== undefined) g.y = d.y;
    return g;
  }

  /** A wheel's pixels and place (SPEC §9.9); undefined when the detail has no c or r. */
  wheel(): Wheel | undefined {
    if (this.kind !== "wheel") return undefined;
    const d = (this.#d ?? {}) as Partial<Wheel>;
    if (d.c === undefined || d.r === undefined) return undefined;
    const w: Wheel = { dx: d.dx ?? 0, dy: d.dy ?? 0, c: d.c, r: d.r, precise: d.precise === true };
    if (d.x !== undefined) w.x = d.x;
    if (d.y !== undefined) w.y = d.y;
    return w;
  }

  /**
   * How far, in CSS pixels: the pointer's from the press in a dragend, the
   * gesture's centre's from its start in a gestureend, the wheel's moves in
   * a wheelend, a coast's to where it stopped in a coastcancel, the finger's
   * from its start in a zone's swipe, signed, zero again when it comes back
   * (SPEC §9.1, §9.8, §9.11, §9.13).
   */
  translation(): Vec2 | undefined {
    const k = this.kind;
    return k === "dragend" || k === "gestureend" || k === "wheelend" || k === "coastcancel" || SWIPES.has(k) ? this.#pair("translation") : undefined;
  }

  /**
   * How fast the pointer moved when a drag or a zone's swipe was let go, in
   * CSS pixels per millisecond (SPEC §9.1, §9.13): a dragend's, and a
   * swipeend's from a host that can tell, unless it was cut.
   */
  velocity(): Vec2 | undefined {
    return this.kind === "dragend" || this.kind === "swipeend" ? this.#pair("velocity") : undefined;
  }

  /**
   * Where a gesture's centre was at its start, from the top left of the
   * element's border box, or of the screen for a zone's (SPEC §9.8,
   * §9.13): a gestureend's.
   */
  origin(): Vec2 | undefined {
    return this.kind === "gestureend" ? this.#pair("origin") : undefined;
  }

  /** The pointer in the element the wheel moves, from the top left of its border box (SPEC §9.11): a wheel's. */
  offset(): Vec2 | undefined {
    return this.kind === "wheel" ? this.#pair("offset") : undefined;
  }

  /**
   * Where a release settles, or where a dragged element is aimed, as the
   * document wrote it (SPEC §9.11): a dragend's, a gestureend's, a
   * wheelend's or an aim's. Empty where the detail has none.
   */
  to(): string {
    const k = this.kind;
    return k === "dragend" || k === "gestureend" || k === "wheelend" || k === "aim" ? ((this.#d?.to as string | undefined) ?? "") : "";
  }

  /**
   * How far the gesture that committed a motion went, in CSS pixels: none
   * for a tap (SPEC §9.12).
   */
  travel(): Vec2 | undefined {
    return this.kind === "motion" ? this.#pair("travel") : undefined;
  }

  /**
   * The reorder action of the view a motion dropped its view on, "" for a
   * motion that is no drop (SPEC §9.12); undefined for another kind.
   */
  drop(): string | undefined {
    return this.kind === "motion" ? (this.#d?.drop as string | undefined) : undefined;
  }

  /**
   * A motion stage's camera where the user has it, as a {@link Pose} takes
   * it: [0, 0, 1] in a motion of a plan without one (SPEC §9.12). A
   * motion's and a camera event's.
   */
  camera(): Camera | undefined {
    const c = this.kind === "motion" || this.kind === "camera" ? (this.#d?.camera as number[] | undefined) : undefined;
    return c && [c[0]!, c[1]!, c[2]!];
  }

  /**
   * What has a motion stage's camera, in a camera event (SPEC §9.12):
   * "held" while the user holds it, "coast" while it moves on by itself,
   * "rest" otherwise, or a later value as it came. A plan that answers a
   * camera event is best sent at "rest". Undefined from a host from before
   * it, and for a wheel whose stop the host can't tell: go by a pause.
   */
  phase(): string | undefined {
    return this.kind === "camera" ? (this.#d?.phase as string | undefined) : undefined;
  }

  #pair(field: string): Vec2 | undefined {
    const v = this.#d?.[field] as number[] | undefined;
    return v === undefined ? undefined : { x: v[0]!, y: v[1]! };
  }

  /**
   * The DOM button number on an auxclick or a dragstart (SPEC §9), and on
   * a press where present, as an 0.8 host sent it for its secondary press.
   * A dragstart without a button uses BUTTON_PRIMARY.
   */
  button(): number | undefined {
    const k = this.kind;
    if (k === "dragstart") return (this.#d?.button as number | undefined) ?? BUTTON_PRIMARY;
    return k === "auxclick" || k === "press" ? (this.#d?.button as number | undefined) : undefined;
  }

  /**
   * The pointer's column on a contextmenu, at an auxclick's release, and on
   * a press where present; a zone's swipe's screen column where it began,
   * the same through to its end (SPEC §9.13).
   */
  c(): number | undefined {
    return CELLS.has(this.kind) ? (this.#d?.c as number | undefined) : undefined;
  }

  /** The pointer's row, in the same events as {@link Event.c}. */
  r(): number | undefined {
    return CELLS.has(this.kind) ? (this.#d?.r as number | undefined) : undefined;
  }

  /** A link's href and, when available, its url, on click or auxclick. */
  link(): Link | undefined {
    const href = this.#d?.href as string | undefined;
    if ((this.kind !== "click" && this.kind !== "auxclick") || href === undefined) return undefined;
    const url = this.#d?.url as string | undefined;
    return url !== undefined ? { href, url } : { href };
  }

  /** The rows a fit event says the document needs now. */
  fitRows(): number | undefined {
    const r = this.#d?.r as number | undefined;
    return this.kind === "fit" && r !== undefined && r >= 1 ? r : undefined;
  }

  /** A dragstart's, drag's or dragend's cell, and its steps. */
  drag(): Drag | undefined {
    if (!DRAGS.has(this.kind)) return undefined;
    const { c, r, x, y, tx, ty, pts, pressure } = (this.#d ?? {}) as Partial<Drag> & { pts?: number[][] };
    if (c === undefined || r === undefined) return undefined;
    const drag: Drag = { c, r };
    if (x !== undefined) drag.x = x;
    if (y !== undefined) drag.y = y;
    if (tx !== undefined) drag.tx = tx;
    if (ty !== undefined) drag.ty = ty;
    if (pts !== undefined) drag.points = pts.map(([px, py, ms]) => ({ x: px!, y: py!, ms: ms! }));
    if (pressure !== undefined) drag.pressure = [...pressure];
    return drag;
  }

  /**
   * Where the pointer is over an element with move in its data-on (SPEC
   * §9.4), or out; undefined for another kind, or a detail with neither a
   * cell nor out.
   */
  move(): Move | undefined {
    if (this.kind !== "move") return undefined;
    const { c, r, x, y, out } = (this.#d ?? {}) as Partial<Move>;
    if (out === true) return { out: true };
    if (c === undefined || r === undefined) return undefined;
    const mv: Move = { c, r, out: false };
    if (x !== undefined) mv.x = x;
    if (y !== undefined) mv.y = y;
    return mv;
  }

  /**
   * The pointer's step in t on a click, a press, an auxclick or a
   * contextmenu of an element with data-steps (SPEC §9, Steps); undefined
   * where the detail has neither x nor y, as from the keyboard.
   */
  step(): Step | undefined {
    if (!STEPPED.has(this.kind)) return undefined;
    const { x, y } = (this.#d ?? {}) as Step;
    if (x === undefined && y === undefined) return undefined;
    const st: Step = {};
    if (x !== undefined) st.x = x;
    if (y !== undefined) st.y = y;
    return st;
  }

  /**
   * The element's cells on a click, press, contextmenu or auxclick: where the program places what
   * belongs next to it, such as a select's list. Absent unless the detail
   * has all of c, r, w and h.
   */
  area(): Area | undefined {
    const k = this.kind;
    if (k !== "click" && k !== "press" && k !== "contextmenu" && k !== "auxclick") return undefined;
    if ((k === "contextmenu" || k === "auxclick") && this.target === "" && this.link() === undefined) return undefined;
    const a = this.#d?.area as Partial<Area> | undefined;
    if (a?.c === undefined || a.r === undefined || a.w === undefined || a.h === undefined) return undefined;
    return { c: a.c, r: a.r, w: a.w, h: a.h };
  }

  /**
   * A click's place in its run of clicks on its element, as the user's
   * platform counts them (SPEC §9): 2 for the second click of a double
   * click, 1 for a single click or the keyboard's. Absent for any other
   * kind.
   */
  count(): number | undefined {
    if (this.kind !== "click") return undefined;
    const n = this.#d?.count;
    return typeof n === "number" && n > 1 ? n : 1;
  }

  /** A hover's cell, or out. The element is the event's target. */
  hover(): Hover | undefined {
    if (this.kind !== "hover") return undefined;
    const { c, r, out } = (this.#d ?? {}) as { c?: number; r?: number; out?: boolean };
    if (out === true) return { out: true };
    if (c === undefined || r === undefined) return undefined;
    return { c, r, out: false };
  }

  /** A command's (SPEC §10.6); undefined for another kind or a detail with no name. */
  command(): Command | undefined {
    if (this.kind !== "command" || typeof this.#d?.name !== "string") return undefined;
    const c: Command = { name: this.#d.name, key: (this.#d.key as string | undefined) ?? "", times: (this.#d.times as number | undefined) ?? 1 };
    if (this.#d.text !== undefined) c.text = this.#d.text as string;
    return c;
  }

  /**
   * A caps event's capabilities that changed (SPEC §4): a Caps whose raw
   * has only those fields, for {@link Caps.merge}.
   */
  changed(): Caps | undefined {
    return this.kind === "caps" && this.#d ? new Caps(this.#d as CapsBody) : undefined;
  }

  /**
   * A view's elements in view and whether the document shows its end. It
   * names every element in view, not what changed. An element whose area
   * lacks one of c, r, w and h is left out.
   */
  view(): View | undefined {
    if (this.kind !== "view" || !this.#d) return undefined;
    const given = (this.#d.in ?? {}) as Record<string, Partial<Area>>;
    const areas = Object.fromEntries(
      Object.entries(given).flatMap(([id, a]) =>
        a.c === undefined || a.r === undefined || a.w === undefined || a.h === undefined
          ? []
          : [[id, { c: a.c, r: a.r, w: a.w, h: a.h }] as const],
      ),
    );
    return { areas, atEnd: this.#d.end === true };
  }
}

/**
 * The capabilities, as a host sends them (SPEC §4): each field of its type,
 * and any other a later version adds.
 */
export interface CapsBody {
  v?: string;
  cellcss?: { w?: number; h?: number };
  scale?: number;
  scheme?: string;
  mod?: string;
  features?: string[];
  limits?: Record<string, number>;
  net?: Record<string, string[]>;
  edit?: Record<string, string[]>;
  host?: string;
  version?: string;
  [field: string]: unknown;
}

/** A caps event's field that became absent: an empty map, array or string (SPEC §9). */
const isEmpty = (v: unknown): boolean => {
  if (v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v !== "object" || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return (proto === Object.prototype || proto === null) && Object.keys(v).length === 0;
};

/**
 * What a host says about itself in its reply to a query (SPEC §4), from a
 * body whose fields have their types ({@link Reply.caps}), and, with only
 * the fields that changed, in a caps event ({@link Event.changed}). A field
 * the SDK does not know is in raw.
 */
export class Caps {
  /** The protocol version the host answers in (SPEC §4): "0.11", "0.12" or "0.13", for a host this SDK uses (VERSIONS). */
  readonly v: string | undefined;
  /** A cell's size in CSS pixels (SPEC §5.3); undefined when the host did not say. */
  readonly cellCss: { w: number; h: number } | undefined;
  /** Device pixels per CSS pixel: a hint for the resolution of images. */
  readonly scale: number | undefined;
  /** The terminal's colour scheme: "dark" or "light". */
  readonly scheme: string | undefined;
  /** The modifier `mod` stands for in bindings, "ctrl" or "super" (SPEC §10.4). */
  readonly mod: string | undefined;
  /** The optional features the host has (SPEC §4): see {@link Caps.has}. */
  readonly features: string[];
  /** The host's limits, such as surfaces (a count), resources and message (bytes) (SPEC §13). */
  readonly limits: Record<string, number>;
  /** The host's network policy, from directive to the sources it allows (SPEC §7.2): empty when it fetches nothing. */
  readonly net: Record<string, string[]>;
  /** The host's edit shortcuts, from each action to its keys (SPEC §10.2); a host that reports them takes edit commands. */
  readonly edit: Record<string, string[]> | undefined;
  /** A name for the implementation, when it gives one. */
  readonly host: string | undefined;
  /** The implementation's version, with host. */
  readonly version: string | undefined;
  /** The capabilities as they came, the fields the SDK does not know among them. */
  readonly raw: Readonly<CapsBody>;

  constructor(body: CapsBody = {}) {
    this.raw = body;
    this.v = body.v;
    const cell = body.cellcss;
    this.cellCss = cell?.w !== undefined && cell.h !== undefined ? { w: cell.w, h: cell.h } : undefined;
    this.scale = body.scale;
    this.scheme = body.scheme;
    this.mod = body.mod;
    this.features = [...(body.features ?? [])];
    this.limits = { ...body.limits };
    this.net = {};
    for (const [k, v] of Object.entries(body.net ?? {})) this.net[k] = [...v];
    this.edit = body.edit && Object.fromEntries(Object.entries(body.edit).map(([a, k]) => [a, [...k]]));
    this.host = body.host;
    this.version = body.version;
  }

  /**
   * Whether the host has an optional feature (SPEC §4): `passthrough`,
   * `hover`, `count`, `menu`, `backdrop`, `feedback`, `motion`, `cells`, `zones`, `padswipe`, `parts` or `keep`.
   * Everything else a host does.
   */
  has(feature: Feature | (string & {})): boolean {
    return this.features.includes(feature);
  }

  /**
   * These capabilities with the fields a caps event changed
   * ({@link Event.changed}) in place of their own, and without those it
   * empties: a field that became absent comes as `{}`, `[]` or `""` (SPEC
   * §9). Its raw is this one's with those fields replaced, so a relay
   * announces the capabilities as they are now.
   */
  merge(changed: Caps): Caps {
    const raw: Record<string, unknown> = { ...this.raw, ...changed.raw };
    for (const [k, v] of Object.entries(changed.raw)) if (isEmpty(v)) delete raw[k];
    return new Caps(raw as CapsBody);
  }

  /** Whether the terminal's colour scheme is light. */
  light(): boolean {
    return this.scheme === "light";
  }
}
