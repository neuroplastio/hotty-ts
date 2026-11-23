// What the test host needs to take a key as SPEC §10.2 has a host take it:
// which elements are text fields, the keymap above an element, and a key as
// a terminal sends it (SPEC §10.4).

import type { DefaultTreeAdapterTypes as T } from "parse5";

import { keyText, MODIFIERS, type Reader } from "../keys.ts";
import { attr, box, closest, editingHost } from "./dom.ts";

type Element = T.Element;

const DATE_TYPES = new Set(["date", "time", "datetime-local", "month", "week"]);
const OTHER_TYPES = new Set(["hidden", "button", "submit", "reset", "checkbox", "radio", "image", "file", "color", "range", ...DATE_TYPES]);

export function keyReader(el: Element | undefined): Reader {
  if (!el) return "element";
  if (el.tagName === "textarea" || editingHost(el)) return "multiline";
  if (el.tagName === "select") return "select";
  if (["button", "a", "summary"].includes(el.tagName) || box(el)) return "button";
  if (el.tagName === "input") {
    const type = attr(el, "type")?.toLowerCase() ?? "";
    if (DATE_TYPES.has(type)) return "date";
    if (["button", "submit", "reset"].includes(type)) return "button";
    if (!OTHER_TYPES.has(type)) return "input";
  }
  return "element";
}

export function textField(el: Element): boolean {
  const reader = keyReader(el);
  return reader === "input" || reader === "multiline";
}

/** Own and inner values for the focused element, or for the body after focus fixup. */
export function keymaps(focused: Element | undefined, body: Element | undefined, legacy: boolean): [string, ...string[]] {
  const el = focused ?? body;
  const inner: string[] = [];
  closest(el, (n) => {
    if (n !== focused) {
      const value = attr(n, legacy ? "data-keys" : "data-keys-inner");
      if (value !== undefined) inner.unshift(value);
    }
    return false;
  });
  return [attr(el, "data-keys") ?? "", ...inner];
}

/** A canonical key as its modifiers and the rest of its name: `["ctrl", "shift"]` and `"arrow_left"` for `ctrl+shift+arrow_left`. */
export function splitName(key: string): [string[], string] {
  const parts = key.split("+");
  const mods: string[] = [];
  while (parts.length > 1 && (MODIFIERS as readonly string[]).includes(parts[0]!)) mods.push(parts.shift()!);
  return [mods, parts.join("+")];
}

const SEQUENCES: Record<string, string> = {
  enter: "\r",
  tab: "\t",
  escape: "\x1b",
  backspace: "\x7f",
  arrow_up: "\x1b[A",
  arrow_down: "\x1b[B",
  arrow_right: "\x1b[C",
  arrow_left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  insert: "\x1b[2~",
  delete: "\x1b[3~",
  page_up: "\x1b[5~",
  page_down: "\x1b[6~",
  f10: "\x1b[21~",
  context_menu: "\x1b[29~",
};

/**
 * A canonical key as a terminal sends it, in the legacy encoding; "" when
 * it has none here. A physical key of a character (`key_w`, `digit_1`) is
 * sent as that character.
 */
export function keySequence(key: string): string {
  const [mods, rest] = splitName(key);
  let ctrl = false;
  let alt = false;
  let shift = false;
  for (const m of mods) {
    if (m === "ctrl") ctrl = true;
    else if (m === "alt") alt = true;
    else if (m === "shift") shift = true;
    else return "";
  }
  const name = /^(?:key|digit)_(.)$/.exec(rest)?.[1] ?? rest;
  let seq = SEQUENCES[name] ?? "";
  if (name === "tab" && shift) seq = "\x1b[Z";
  else if (name === "f10" && shift && !ctrl) seq = "\x1b[21;2~";
  else if (seq !== "") {
    // a named key
  } else if (ctrl && name === "space") seq = "\0";
  else if (ctrl) {
    if ([...name].length !== 1) return "";
    const c = name.toLowerCase().charCodeAt(0);
    if (c < 0x40 || c > 0x7e) return "";
    seq = String.fromCharCode(c & 0x1f);
  } else seq = keyText(shift ? "shift+" + name : name) ?? "";
  return seq !== "" && alt ? "\x1b" + seq : seq;
}
