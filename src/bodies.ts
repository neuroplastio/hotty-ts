// The types of a host's bodies (SPEC §3.3): an error's (§3.6), the
// capabilities (§4), and each event kind's detail (§9). Reply, Event and
// Caps read a body as its type (SDK.md §3.9), and the test host writes it
// by its type, so that a float goes out as one even when it is whole.

import type { Type } from "./msgpack.ts";

export const ERROR: Type = { code: "str", detail: "str" };
export const HIT: Type = { t: "str", tx: "int", ty: "int" };

export const CAPS: Type = {
  v: "str",
  cellcss: { w: "float", h: "float" },
  scale: "float",
  scheme: "str",
  mod: "str",
  features: ["str"],
  limits: { "*": "int" },
  net: { "*": ["str"] },
  edit: { "*": ["str"] },
  host: "str",
  version: "str",
};

const AREA: Type = { c: "int", r: "int", w: "int", h: "int" };
// A precise drag's points are [x, y, ms] each (SPEC §9.1), and a pen's
// pressure floats.
const DRAG: Type = {
  c: "int",
  r: "int",
  mods: "int",
  x: "int",
  y: "int",
  tx: "int",
  ty: "int",
  finger: "int",
  pts: [["int"]],
  pressure: ["float"],
};
const GESTURE: Type = { c: "int", r: "int", x: "int", y: "int", fingers: "int", scale: "float", rotation: "float", angle: "float" };

const SWIPE: Type = { c: "int", r: "int", pointer: "str", translation: ["float"] };

/** Each kind's detail; a kind not here carries none a program reads. */
export const DETAIL: ReadonlyMap<string, Type> = new Map([
  ["click", { value: "str", href: "str", url: "str", area: AREA, mods: "int", count: "int", pointer: "str", x: "int", y: "int" }],
  ["press", { area: AREA, mods: "int", button: "int", c: "int", r: "int", pointer: "str", x: "int", y: "int" }],
  ["contextmenu", { area: AREA, mods: "int", c: "int", r: "int", pointer: "str", x: "int", y: "int" }],
  ["auxclick", { value: "str", href: "str", url: "str", area: AREA, mods: "int", button: "int", c: "int", r: "int", x: "int", y: "int" }],
  ["change", { checked: "bool", value: "str", rev: "int" }],
  ["input", { value: "str", rev: "int", sel: ["int"] }],
  ["caret", { sel: ["int"], rev: "int" }],
  ["submit", { fields: [["str"]] }],
  ["fit", { r: "int" }],
  ["dragstart", { ...DRAG, button: "int", pointer: "str" }],
  ["drag", DRAG],
  ["dragend", { ...DRAG, cut: "bool", translation: ["float"], velocity: ["float"], to: "str" }],
  ["gesturestart", { ...GESTURE, mods: "int", pointer: "str" }],
  ["gesture", GESTURE],
  ["gestureend", { ...GESTURE, translation: ["float"], origin: ["float"], to: "str", cut: "bool" }],
  ["swipestart", SWIPE],
  ["swipe", SWIPE],
  ["swipeend", { ...SWIPE, cut: "bool", velocity: ["float"] }],
  ["wheel", { dx: "float", dy: "float", c: "int", r: "int", x: "int", y: "int", mods: "int", pointer: "str", precise: "bool", offset: ["float"] }],
  ["wheelend", { translation: ["float"], to: "str" }],
  ["coastcancel", { translation: ["float"] }],
  ["aim", { to: "str" }],
  ["motion", { rev: "int", travel: ["float"], drop: "str", camera: ["float"] }],
  ["camera", { rev: "int", camera: ["float"], phase: "str", cut: "bool" }],
  ["hover", { c: "int", r: "int", out: "bool" }],
  ["move", { c: "int", r: "int", x: "int", y: "int", mods: "int", pointer: "str", out: "bool" }],
  ["view", { in: { "*": AREA }, end: "bool" }],
  ["command", { name: "str", key: "str", text: "str", times: "int" }],
  ["caps", CAPS],
  ["pointer", { pointer: "str" }],
]);
