// The protocol's numbers and named values (SDK.md §3.1).

/** hotty's OSC number: the ASCII codes of H and O. */
export const NUMBER = "7279";
/** The most base64 bytes one sequence carries (SPEC §3.4). */
export const CHUNK = 4096;
/** The most columns or rows a surface has (SPEC §5.2). */
export const MAX_SIZE = 1000;
/** The longest a surface name is (SPEC §3.5). */
export const MAX_NAME = 64;
/**
 * The newest protocol version this SDK speaks (SPEC §4): hotty 0.13. It speaks
 * 0.12 and 0.11 too ({@link VERSIONS}).
 */
export const VERSION = "0.13";
/**
 * Every protocol version this SDK speaks, lowest first (SPEC §4, §15). Its
 * query lists them (`v=0.11,0.12,0.13`), and a host's capabilities must
 * name one of them for the SDK to use the host: `caps.v` is the version the
 * session is in. A host before 0.13 has no motion stages or cells surfaces
 * ({@link motion}). A 0.11 host has no `feedback`, sends no wheelend,
 * coastcancel or aim, and names a gesture's rotation `angle`, which is read
 * as {@link Gesture.rotation} (SDK.md §3.8). Versions compare as numbers:
 * 0.10 is after 0.9.
 */
export const VERSIONS: readonly string[] = ["0.11", "0.12", "0.13"];

/**
 * Whether version v comes before w, each `major.minor` compared as numbers
 * (SPEC §4): 0.9 is before 0.10.
 */
export function versionBefore(v: string, w: string): boolean {
  const [vm = 0, vn = 0] = v.split(".").map(Number);
  const [wm = 0, wn = 0] = w.split(".").map(Number);
  return vm < wm || (vm === wm && vn < wn);
}

/**
 * The version a host that speaks `spoken` answers a query listing `listed`
 * in (SPEC §4): the highest one both
 * have, or undefined when they share none, which is EVERSION, its detail
 * `spoken` lowest first.
 */
export function answerVersion(listed: string | undefined, spoken: readonly string[] = VERSIONS): string | undefined {
  const l = (listed ?? "").split(",");
  return spoken.filter((v) => l.includes(v)).sort((a, b) => {
    const [am, an] = a.split(".").map(Number);
    const [bm, bn] = b.split(".").map(Number);
    return bm! - am! || bn! - an!;
  })[0];
}

/** Which replies the host sends for a command (SPEC §3.5). */
export type Quiet = 0 | 1 | 2;
/** Reply whatever the outcome. */
export const REPLY_ALWAYS = 0;
/** Reply only on error. */
export const REPLY_ON_ERROR = 1;
/** Never reply. */
export const NO_REPLY = 2;

/** A document that scrolls vertically: {@link DocOptions.scroll}'s bit (SPEC §5.1). */
export const SCROLL_VERTICAL = 1;
/** A document that scrolls horizontally: {@link DocOptions.scroll}'s bit (SPEC §5.1). */
export const SCROLL_HORIZONTAL = 2;

/** The DOM button numbers (SPEC §9). */
export const BUTTON_PRIMARY = 0;
export const BUTTON_MIDDLE = 1;
export const BUTTON_SECONDARY = 2;
export const BUTTON_BACK = 3;
export const BUTTON_FORWARD = 4;

/** The event kind for a context menu gesture (SPEC §9). */
export const EVENT_CONTEXT_MENU = "contextmenu";
/** The event kind for another button released where it was pressed (SPEC §9). */
export const EVENT_AUX_CLICK = "auxclick";
/** The event kind for the start of a gesture of two fingers or a touchpad's pinch (SPEC §9.8). */
export const EVENT_GESTURE_START = "gesturestart";
/** The event kind for a gesture's transform changing (SPEC §9.8). */
export const EVENT_GESTURE = "gesture";
/** The event kind for the end of a gesture (SPEC §9.8). */
export const EVENT_GESTURE_END = "gestureend";
/** The event kind for the start of a finger's swipe in a zone, at zero (SPEC §9.13). */
export const EVENT_SWIPE_START = "swipestart";
/** The event kind for a zone's swipe moving, from its start (SPEC §9.13). */
export const EVENT_SWIPE = "swipe";
/** The event kind for the end of a zone's swipe, at the lift or cut (SPEC §9.13). */
export const EVENT_SWIPE_END = "swipeend";
/** The event kind for the wheel over an element that takes it (SPEC §9.9). */
export const EVENT_WHEEL = "wheel";
/** The event kind for a wheel's rest over an element the host moves (SPEC §9.11). */
export const EVENT_WHEEL_END = "wheelend";
/** The event kind for a coast cut short, where it stopped (SPEC §9.11). */
export const EVENT_COAST_CANCEL = "coastcancel";
/** The event kind for where a dragged element's release would settle changing (SPEC §9.11). */
export const EVENT_AIM = "aim";
/** The event kind for an action a motion stage commits (SPEC §9.12). */
export const EVENT_MOTION = "motion";
/** The event kind for where the user has a motion stage's camera (SPEC §9.12). */
export const EVENT_CAMERA = "camera";
/** The terminal's event for another kind of pointer than the program last heard of (SPEC §9). */
export const EVENT_POINTER = "pointer";
/** The event kind for where the pointer is over an element with move in its data-on, with no button held (SPEC §9.4). */
export const EVENT_MOVE = "move";

/**
 * The kinds of pointer, as Pointer Events name `pointerType` (SPEC §9): an
 * event's {@link Event.pointer}. A touchpad is the mouse. A program takes
 * a kind it does not know as POINTER_MOUSE ({@link pointerKind}).
 */
export const POINTER_MOUSE = "mouse";
export const POINTER_PEN = "pen";
export const POINTER_TOUCH = "touch";
/** One of the kinds of pointer this SDK names. */
export type PointerKind = typeof POINTER_MOUSE | typeof POINTER_PEN | typeof POINTER_TOUCH;

/**
 * A kind of pointer as a program takes it (SPEC §9): POINTER_PEN or
 * POINTER_TOUCH as they are, and any other, a later kind or none, as
 * POINTER_MOUSE.
 */
export function pointerKind(kind: string | undefined): PointerKind {
  return kind === POINTER_PEN || kind === POINTER_TOUCH ? kind : POINTER_MOUSE;
}

/**
 * The event kinds a host sends (SPEC §9). A program ignores kinds it does
 * not know: later versions add some, and an Event reports its kind as it
 * came.
 */
export const EVENT_KINDS = [
  "click",
  "change",
  "input",
  "caret",
  "submit",
  "press",
  EVENT_CONTEXT_MENU,
  EVENT_AUX_CLICK,
  "focus",
  "blur",
  "fit",
  "hover",
  EVENT_MOVE,
  "view",
  "dragstart",
  "drag",
  "dragend",
  EVENT_GESTURE_START,
  EVENT_GESTURE,
  EVENT_GESTURE_END,
  EVENT_SWIPE_START,
  EVENT_SWIPE,
  EVENT_SWIPE_END,
  EVENT_WHEEL,
  EVENT_WHEEL_END,
  EVENT_COAST_CANCEL,
  EVENT_AIM,
  EVENT_MOTION,
  EVENT_CAMERA,
  "command",
  "caps",
  EVENT_POINTER,
] as const;
/** One of {@link EVENT_KINDS}. */
export type EventKind = (typeof EVENT_KINDS)[number];

/** The error codes of an `a=err` reply (SPEC §3.6). */
export const ERROR_CODES = ["EINVAL", "ENOENT", "ENOTARGET", "EDETACHED", "EQUOTA", "EBUDGET", "ENOTERM", "ESTALE", "EVERSION"] as const;
/** One of {@link ERROR_CODES}. */
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * The optional features a host may have (SPEC §4), as its capabilities list
 * them ({@link Caps.has}). Everything else a host does.
 */
export const FEATURES = ["passthrough", "hover", "count", "menu", "backdrop", "feedback", "motion", "cells", "zones", "padswipe", "parts", "keep"] as const;
/** The feature a host lists when it takes `a=zones` (SPEC §4, §9.13); only in a 0.13 answer. */
export const FEATURE_ZONES = "zones";
/** The feature a host lists when a touchpad's swipe goes to a zone directly (SPEC §4, §9.13). */
export const FEATURE_PAD_SWIPE = "padswipe";
/** The feature a host lists when a stage moves parts of the live cells and of placed surfaces; with `cells` (SPEC §4, §9.14). */
export const FEATURE_PARTS = "parts";
/** The feature a host lists when a placement with `keep=1` holds the keyboard through a finger's or a pen's press elsewhere, not a mouse's (SPEC §4, §10.1). */
export const FEATURE_KEEP = "keep";
/** One of {@link FEATURES}. */
export type Feature = (typeof FEATURES)[number];

/** Shift held, in an event's `mods` (SPEC §9). */
export const MOD_SHIFT = 1;
/** Alt held, in an event's `mods` (SPEC §9). */
export const MOD_ALT = 2;
/** Ctrl held, in an event's `mods` (SPEC §9). */
export const MOD_CTRL = 4;
/** Super held, in an event's `mods` (SPEC §9). */
export const MOD_SUPER = 8;

/** The delta operations (SPEC §6.1). */
export const OPS = [
  "morph",
  "inner",
  "replace",
  "append",
  "prepend",
  "before",
  "after",
  "remove",
  "attr",
  "unattr",
  "text",
  "var",
  "reveal",
  "scroll",
] as const;
/** One of {@link OPS}: what an {@link Op} does. */
export type OpName = (typeof OPS)[number];
