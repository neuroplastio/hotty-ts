// What a text field does with a key (SDK.md §3.10; SPEC §10.2, §10.4): key
// names, the keys in what a terminal sends, and keymaps.

/** The modifier keys, in the order a key's name writes them (myelin key names §2; SPEC §10.4). */
export const MODIFIERS = ["super", "ctrl", "alt", "shift"] as const;
/** One of {@link MODIFIERS}. */
export type Modifier = (typeof MODIFIERS)[number];

/** The scroll actions (SPEC §10.2, scrolling keys), which a text field's keymap leaves out. */
export const SCROLL_ACTIONS = [
  "scroll-up",
  "scroll-down",
  "scroll-left",
  "scroll-right",
  "scroll-page-up",
  "scroll-page-down",
  "scroll-half-page-up",
  "scroll-half-page-down",
  "scroll-start",
  "scroll-end",
] as const;
/** One of {@link SCROLL_ACTIONS}. */
export type ScrollAction = (typeof SCROLL_ACTIONS)[number];

/** The actions a keymap binds (SPEC §10.2): a text field's, `program`, `prefix`, `default`, and the scroll actions. */
export const ACTIONS = [
  "char-backward",
  "char-forward",
  "word-backward",
  "word-forward",
  "line-start",
  "line-end",
  "delete-char-backward",
  "delete-char-forward",
  "delete-word-backward",
  "delete-word-forward",
  "delete-to-line-start",
  "delete-to-line-end",
  "line-previous",
  "line-next",
  "page-up",
  "page-down",
  "input-start",
  "input-end",
  "select-all",
  "newline",
  "submit",
  "program",
  "prefix",
  "copy",
  "cut",
  "paste",
  "undo",
  "redo",
  "default",
  ...SCROLL_ACTIONS,
] as const;
/** One of {@link ACTIONS}. */
export type Action = (typeof ACTIONS)[number];

/** The actions only a multi-line field has (SPEC §10.2). */
export const MULTILINE_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  "line-previous",
  "line-next",
  "page-up",
  "page-down",
  "newline",
]);

/** The moves, which select with Shift (SPEC §10.2). */
export const MOVES: ReadonlySet<Action> = new Set<Action>([
  "char-backward",
  "char-forward",
  "word-backward",
  "word-forward",
  "line-start",
  "line-end",
  "line-previous",
  "line-next",
  "page-up",
  "page-down",
  "input-start",
  "input-end",
]);

/** What {@link Keymap.lookup} returns for a character the field types. */
export const INSERT = "insert";

/**
 * The SDK's keymap (SDK.md §3.10), as a `data-keys-inner` value: the keys of
 * Bubble Tea's text input and text area, but mod+a selects all, as in a
 * GUI field: ctrl+a on Linux, while on macOS ctrl+a stays the line's
 * start. A program puts it on an element that holds its fields, and edits
 * its fields in cells with `resolve(platform, "input", "", TERMINAL_KEYS)`.
 */
export const TERMINAL_KEYS = [
  "arrow_left=char-backward ctrl+b=char-backward arrow_right=char-forward ctrl+f=char-forward",
  "alt+arrow_left=word-backward ctrl+arrow_left=word-backward alt+b=word-backward",
  "alt+arrow_right=word-forward ctrl+arrow_right=word-forward alt+f=word-forward",
  "home=line-start end=line-end ctrl+e=line-end",
  "backspace=delete-char-backward ctrl+h=delete-char-backward",
  "delete=delete-char-forward ctrl+d=delete-char-forward",
  "alt+backspace=delete-word-backward ctrl+w=delete-word-backward ctrl+backspace=delete-word-backward",
  "alt+delete=delete-word-forward alt+d=delete-word-forward ctrl+delete=delete-word-forward",
  "ctrl+u=delete-to-line-start ctrl+k=delete-to-line-end",
  "arrow_up=line-previous ctrl+p=line-previous arrow_down=line-next ctrl+n=line-next",
  "page_up=page-up page_down=page-down",
  "alt+<=input-start ctrl+home=input-start alt+>=input-end ctrl+end=input-end",
  "mod+a=select-all",
  "ctrl+m=newline",
].join(" ");

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A text's characters: its grapheme clusters (SPEC §10.2), CR LF one. */
export function chars(s: string): string[] {
  return Array.from(segmenter.segment(s), (g) => g.segment);
}

const codePoints = (s: string) => [...s].length;

// Each code point's simple case mapping: one that maps to several is left.
const mapped = (s: string, f: (x: string) => string) =>
  [...s]
    .map((x) => {
      const y = f(x);
      return codePoints(y) === 1 ? y : x;
    })
    .join("");
const lower = (s: string) => mapped(s, (x) => x.toLowerCase());
const upper = (s: string) => mapped(s, (x) => x.toUpperCase());

// One character (myelin key names §2.4): its first code point neither a space nor a control.
function isChar(v: string): boolean {
  return v !== "" && chars(v).length === 1 && v[0] !== " " && !/^\p{Cc}/u.test(v);
}

// A capital: a letter whose small form maps back to it.
const isCapital = (c: string) => codePoints(c) === 1 && lower(c) !== c && upper(lower(c)) === c;
// A character with case.
const isLetter = (c: string) => upper(c) !== c || isCapital(c);

// The physical keys (myelin key names, Appendix A).
const PHYSICAL: ReadonlySet<string> = new Set(
  (
    "backquote backslash bracket_left bracket_right comma digit_0 digit_1 digit_2 digit_3 digit_4 digit_5 digit_6 " +
    "digit_7 digit_8 digit_9 equal intl_backslash intl_ro intl_yen key_a key_b key_c key_d key_e key_f key_g key_h " +
    "key_i key_j key_k key_l key_m key_n key_o key_p key_q key_r key_s key_t key_u key_v key_w key_x key_y key_z " +
    "minus period quote semicolon slash alt_left alt_right backspace caps_lock context_menu control_left " +
    "control_right enter meta_left meta_right shift_left shift_right space tab convert kana_mode non_convert " +
    "delete end help home insert page_down page_up arrow_down arrow_left arrow_right arrow_up num_lock numpad_0 " +
    "numpad_1 numpad_2 numpad_3 numpad_4 numpad_5 numpad_6 numpad_7 numpad_8 numpad_9 numpad_add numpad_backspace " +
    "numpad_clear numpad_clear_entry numpad_comma numpad_decimal numpad_divide numpad_enter numpad_equal " +
    "numpad_memory_add numpad_memory_clear numpad_memory_recall numpad_memory_store numpad_memory_subtract " +
    "numpad_multiply numpad_paren_left numpad_paren_right numpad_subtract numpad_separator numpad_up numpad_down " +
    "numpad_right numpad_left numpad_begin numpad_home numpad_end numpad_insert numpad_delete numpad_page_up " +
    "numpad_page_down escape f1 f2 f3 f4 f5 f6 f7 f8 f9 f10 f11 f12 f13 f14 f15 f16 f17 f18 f19 f20 f21 f22 f23 " +
    "f24 f25 fn fn_lock print_screen scroll_lock pause browser_back browser_favorites browser_forward browser_home " +
    "browser_refresh browser_search browser_stop eject launch_app_1 launch_app_2 launch_mail media_play_pause " +
    "media_select media_stop media_track_next media_track_previous power sleep audio_volume_down audio_volume_mute " +
    "audio_volume_up wake_up copy cut paste"
  ).split(" "),
);
// The modifiers' names and aliases, as the default reading takes them.
const MOD_NAMES: Readonly<Record<string, Modifier>> = {
  super: "super",
  cmd: "super",
  command: "super",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  opt: "alt",
  option: "alt",
  shift: "shift",
};
// Other keymaps' names for physical keys, which the default reading takes.
const OTHER: Readonly<Record<string, string>> = {
  up: "arrow_up",
  down: "arrow_down",
  left: "arrow_left",
  right: "arrow_right",
  pageup: "page_up",
  pagedown: "page_down",
  pgup: "page_up",
  pgdn: "page_down",
  esc: "escape",
};
const ALIAS = /^<[A-Za-z0-9_-]+>$/;

// A physical key as the default reading takes it: its code value in snake
// case, or another keymap's name for it.
function physical(part: string): string | undefined {
  const low = part.toLowerCase();
  if (PHYSICAL.has(low)) return low;
  if (Object.hasOwn(OTHER, low)) return OTHER[low];
  let out = "";
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!;
    if (!/^[A-Za-z0-9]$/.test(c)) return undefined;
    if (i > 0 && /^[A-Z0-9]$/.test(c)) out += "_";
    out += c.toLowerCase();
  }
  return PHYSICAL.has(out) ? out : undefined;
}

// A key's name from its modifiers, in order, and its value.
function join(mods: Iterable<string>, value: string): string {
  const m = new Set(mods);
  return [...["mod", ...MODIFIERS].filter((x) => m.has(x)), value].join("+");
}

// The default reading of a key's name (myelin key names §4.1), `mod`
// standing for that modifier, or refused when undefined. With `keep`, a
// key written with `mod` keeps it, first.
function read(text: string, mod: string | undefined, keep: boolean): string | undefined {
  if (text === "" || ALIAS.test(text)) return undefined;
  const parts: string[] = [];
  for (let i = 0; ; ) {
    const j = text.indexOf("+", i);
    if (j < 0) {
      parts.push(text.slice(i));
      break;
    }
    parts.push(text.slice(i, j));
    i = j + 1;
    if (i === text.length) {
      if (parts[parts.length - 1] !== "") return undefined; // ctrl+, a+
      break;
    }
  }
  const mods = new Set<string>();
  const order: string[] = [];
  const written = new Set<string>();
  const named = new Set<string>();
  let value: string | undefined;
  for (const p of parts) {
    const low = p.toLowerCase();
    let m: string | undefined = Object.hasOwn(MOD_NAMES, low) ? MOD_NAMES[low] : undefined;
    if (low === "meta") return undefined;
    if (low === "mod") {
      if (mod === undefined) return undefined;
      // `mod` with `super` or `ctrl`, whichever it stands for, is refused
      // (SPEC §10.4), and `mod` twice, as any modifier is.
      if (named.has("mod") || named.has("super") || named.has("ctrl")) return undefined;
      named.add("mod");
      m = mod;
      written.add(m);
    } else if (m !== undefined) {
      if ((m === "super" || m === "ctrl") && named.has("mod")) return undefined;
      named.add(m);
    }
    if (m !== undefined) {
      if (mods.has(m)) return undefined;
      mods.add(m);
      order.push(m);
      continue;
    }
    if (value !== undefined) return undefined;
    if (p === "") value = "+";
    else if (isChar(p)) value = lower(p);
    else {
      value = physical(p);
      if (value === undefined) return undefined;
    }
  }
  if (value === undefined) {
    if (order.length === 0) return undefined;
    value = order[order.length - 1]!;
    mods.delete(value);
    written.delete(value);
  }
  if (keep && written.size > 0) return join([...[...mods].filter((x) => !written.has(x)), "mod"], value);
  return join(mods, value);
}

/**
 * A key's name read with myelin key names' default reading (SPEC §10.4;
 * SDK.md §3.10), in its canonical form: `Shift+Ctrl+A` is `ctrl+shift+a`,
 * `PageDown` is `page_down`, `esc` is `escape`. Undefined when the reading
 * refuses it: empty, an unknown modifier, a modifier twice, no key,
 * `meta`, and `mod`, which only a Platform reads ({@link readKey}).
 */
export function parseKey(name: string): string | undefined {
  return read(name, undefined, false);
}

// A canonical key as its modifiers, its value and its kind (myelin key
// names §2.1): a "physical" key, a "modifier" key or a "character".
function split(k: string): [Modifier[], string, "physical" | "modifier" | "character"] {
  const parts = k.split("+");
  const mods: Modifier[] = [];
  while (parts.length > 1 && (MODIFIERS as readonly string[]).includes(parts[0]!)) mods.push(parts.shift() as Modifier);
  const value = parts.join("+");
  const kind = PHYSICAL.has(value) ? "physical" : (MODIFIERS as readonly string[]).includes(value) ? "modifier" : "character";
  return [mods, value, kind];
}

/**
 * The text a key types in a field (SPEC §10.2; SDK.md §3.10): a
 * character's, a letter with `shift` as its capital, a space for `space`,
 * and none for any other key, or a key with `ctrl`, `alt` or `super`.
 * Undefined for none, and for a name that does not parse.
 */
export function keyText(key: string): string | undefined {
  const k = parseKey(key);
  if (k === undefined) return undefined;
  const [mods, value, kind] = split(k);
  if (mods.some((m) => m === "super" || m === "ctrl" || m === "alt")) return undefined;
  if (value === "space") return " ";
  if (kind !== "character") return undefined;
  return mods.includes("shift") && isLetter(value) ? upper(value) : value;
}

// --- decoding (SPEC §10.4) ---------------------------------------------------

// The key of a character with modifiers: a capital is shift with its
// letter, a space is `space`.
function charKey(c: string, mods: Iterable<string> = []): string {
  const m = new Set(mods);
  if (c === " ") return join(m, "space");
  if (isCapital(c)) {
    m.add("shift");
    c = lower(c);
  }
  return join(m, c);
}

const C0: Record<number, string> = {
  0x00: "ctrl+space",
  0x08: "ctrl+h",
  0x09: "tab",
  0x0d: "enter",
  0x1b: "escape",
  0x7f: "backspace",
  0x1c: "ctrl+\\",
  0x1d: "ctrl+]",
  0x1e: "ctrl+^",
  0x1f: "ctrl+_",
};
const CSI_FINAL: Record<string, string> = { A: "arrow_up", B: "arrow_down", C: "arrow_right", D: "arrow_left", H: "home", F: "end", P: "f1", Q: "f2", R: "f3", S: "f4" };
const TILDE: Record<number, string> = {
  1: "home", 7: "home", 4: "end", 8: "end", 2: "insert", 3: "delete", 5: "page_up", 6: "page_down",
  11: "f1", 12: "f2", 13: "f3", 14: "f4", 15: "f5", 17: "f6", 18: "f7", 19: "f8", 20: "f9", 21: "f10",
  23: "f11", 24: "f12", 29: "context_menu",
};
const CODES: Record<number, string> = { 9: "tab", 13: "enter", 27: "escape", 8: "backspace", 127: "backspace", 32: "space" };
// The kitty keyboard protocol's keypad codes, as a legacy terminal sends
// the keys, and its menu key.
const KITTY: Record<number, string> = {
  57363: "context_menu",
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [57399 + i, String(i)])),
  57409: ".",
  57410: "/",
  57411: "*",
  57412: "-",
  57413: "+",
  57414: "enter",
  57415: "=",
  57417: "arrow_left",
  57418: "arrow_right",
  57419: "arrow_up",
  57420: "arrow_down",
  57421: "page_up",
  57422: "page_down",
  57423: "home",
  57424: "end",
  57425: "insert",
  57426: "delete",
};

class Malformed extends Error {}

// A CSI parameter as a number; anything but digits is malformed.
function int(s: string): number {
  if (!/^\d+$/.test(s)) throw new Malformed();
  return Number(s);
}

// A key's name with more modifiers.
function withMods(name: string | undefined, add: readonly Modifier[]): string | undefined {
  if (name === undefined) return undefined;
  const [mods, value] = split(name);
  return join([...mods, ...add], value);
}

// The modifiers in a CSI parameter `m[:e]`, and whether it is a release.
function modifiers(field: string): [Set<string>, boolean] {
  const parts = field.split(":");
  const m = parts[0] ? int(parts[0]) : 1;
  const e = parts.length > 1 && parts[1] ? int(parts[1]) : 1;
  // Absent, empty or below 2: no modifier.
  const bits = Math.max(m - 1, 0);
  const mods = new Set<string>();
  if (bits & 1) mods.add("shift");
  if (bits & 2) mods.add("alt");
  if (bits & 4) mods.add("ctrl");
  if (bits & (8 | 32)) mods.add("super");
  return [mods, e === 3];
}

// The key a kitty or modifyOtherKeys code names.
function codeKey(code: number, mods: Set<string>, shifted?: number, text?: string): string | undefined {
  const named = CODES[code];
  if (named !== undefined) return join(mods, named);
  if (code >= 57344) {
    const k = KITTY[code];
    return k === undefined ? undefined : join(mods, k);
  }
  if (code < 0x20 || code === 0x7f) return undefined;
  const c = String.fromCodePoint(code);
  // A letter is itself written small, with its shift; a capital without
  // Shift being its small letter, as Caps Lock makes it.
  if (isLetter(c)) return join(mods, lower(c));
  if (mods.has("shift")) {
    const rest = new Set([...mods].filter((m) => m !== "shift"));
    if (shifted) return charKey(String.fromCodePoint(shifted), rest);
    if (text) return charKey(text, rest);
  }
  return join(mods, c);
}

// The key a CSI sequence names.
function csi(params: string, final: string): string | undefined {
  if (["<", "=", ">", "?"].includes(params.slice(0, 1))) return undefined;
  const fields = params.split(";");
  try {
    const mods = (): [Set<string>, boolean] => (fields.length > 1 ? modifiers(fields[1]!) : [new Set(), false]);
    if (final === "u") {
      const codes = fields[0]!.split(":").map((x) => (x ? int(x) : 0));
      const [m, release] = mods();
      if (release) return undefined;
      const text =
        fields.length > 2
          ? fields[2]!
              .split(":")
              .filter((x) => x)
              .map((x) => String.fromCodePoint(int(x)))
              .join("")
          : undefined;
      return codeKey(codes[0]!, m, codes.length > 1 ? codes[1] : undefined, text);
    }
    if (final === "~") {
      const n = fields[0] ? int(fields[0]) : 0;
      if (n === 27 && fields.length >= 3) {
        const [m, release] = modifiers(fields[1]!);
        return release ? undefined : codeKey(int(fields[2]!), m);
      }
      const named = TILDE[n];
      if (named === undefined) return undefined;
      const [m, release] = mods();
      return release ? undefined : join(m, named);
    }
    const named = CSI_FINAL[final];
    if (named !== undefined) {
      const [m, release] = mods();
      return release ? undefined : join(m, named);
    }
    if (final === "Z") return "shift+tab";
  } catch (e) {
    if (e instanceof Malformed || e instanceof RangeError) return undefined;
    throw e;
  }
  return undefined;
}

const utf8 = new TextEncoder();

// The code point of a UTF-8 sequence at data[i], and its length; undefined
// when the bytes there are not one.
function codePointAt(data: Uint8Array, i: number): [number, number] | undefined {
  const b = data[i]!;
  const n = b < 0x80 ? 1 : b >> 5 === 6 ? 2 : b >> 4 === 14 ? 3 : b >> 3 === 30 ? 4 : 0;
  if (n === 0 || i + n > data.length) return undefined;
  if (n === 1) return [b, 1];
  let c = b & (0xff >> (n + 1));
  for (let k = 1; k < n; k++) {
    const x = data[i + k]!;
    if (x >> 6 !== 2) return undefined;
    c = (c << 6) | (x & 0x3f);
  }
  const min = [0, 0, 0x80, 0x800, 0x10000][n]!;
  if (c < min || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return undefined;
  return [c, n];
}

// The key of a control byte or a character at data[i], and its length.
function one(data: Uint8Array, i: number): [string | undefined, number] {
  const b = data[i]!;
  if (b < 0x20 || b === 0x7f) return [C0[b] ?? "ctrl+" + String.fromCharCode(b + 0x60), 1];
  // The text from here up to the next control, then its first character.
  let text = "";
  for (let j = i; j < data.length && data[j]! >= 0x20 && data[j] !== 0x7f; ) {
    const cp = codePointAt(data, j);
    if (!cp) break;
    text += String.fromCodePoint(cp[0]);
    j += cp[1];
  }
  if (text === "") return [undefined, 1];
  const c = chars(text)[0]!;
  return [charKey(c), utf8.encode(c).length];
}

/**
 * The keys in input from the terminal, the bytes a program reads, as SPEC
 * §10.4's table names them: a canonical name for each key, or undefined for
 * input that is no key it names (a mouse report, a sequence it does not
 * know). It is pure: an ESC at the end of the input is `escape`, so the
 * caller passes each read whole.
 */
export function decodeKeys(input: Uint8Array | string): (string | undefined)[] {
  const data = typeof input === "string" ? utf8.encode(input) : input;
  const out: (string | undefined)[] = [];
  let i = 0;
  while (i < data.length) {
    if (data[i] !== 0x1b) {
      const [k, n] = one(data, i);
      out.push(k);
      i += n;
      continue;
    }
    if (i + 1 === data.length) {
      out.push("escape");
      break;
    }
    const next = data[i + 1]!;
    if ((next === 0x5b || next === 0x4f) && i + 2 < data.length) {
      if (next === 0x4f) {
        const f = String.fromCharCode(data[i + 2]!);
        out.push(CSI_FINAL[f]);
        i += 3;
        continue;
      }
      let j = i + 2;
      while (j < data.length && data[j]! >= 0x30 && data[j]! <= 0x3f) j++;
      const params = String.fromCharCode(...data.subarray(i + 2, j));
      while (j < data.length && data[j]! >= 0x20 && data[j]! <= 0x2f) j++;
      if (j === data.length) {
        out.push(undefined);
        break;
      }
      out.push(data[j]! >= 0x40 ? csi(params, String.fromCharCode(data[j]!)) : undefined);
      i = j + 1;
      continue;
    }
    const [k, n] = one(data, i + 1);
    out.push(withMods(k, ["alt"]));
    i += 1 + n;
  }
  return out;
}

// --- keymaps (SPEC §10.2) ----------------------------------------------------

const isAction = (a: string): a is Action => (ACTIONS as readonly string[]).includes(a);
const isScroll = (a: string): a is ScrollAction => (SCROLL_ACTIONS as readonly string[]).includes(a);
const UNBINDABLE = new Set(["tab", "shift+tab", "escape"]);

// Only resolve makes a field's keymap, retaining its defaults so that a
// binding to default can give a key back to them (SDK.md §3.10).
const fieldDefaults = new WeakMap<Keymap, Keymap>();
const readers = new WeakMap<Keymap, Reader>();

/**
 * How a host reads bindings (SDK.md §3.10): the modifier `mod` stands for,
 * "ctrl" (the default) or "super" (SPEC §10.4), and its edit shortcuts,
 * from each action to its keys (SPEC §10.2), {@link defaultEdit} when
 * absent.
 */
export interface Platform {
  mod?: string;
  edit?: Readonly<Record<string, readonly string[]>>;
}

// What a Platform's mod is: "super", or "ctrl" for anything else.
const modOf = (platform: Platform): "ctrl" | "super" => (platform.mod === "super" ? "super" : "ctrl");

/** The Platform of a host's capabilities: its mod and edit, the defaults where it reports none. */
export function platformOf(caps: { mod?: string; edit?: Record<string, string[]> }): Platform {
  return { mod: caps.mod, edit: caps.edit };
}

/**
 * A key's name as the platform reads it (SPEC §10.4; myelin key names
 * §4.4): its canonical name ({@link parseKey}) with `mod` standing for the
 * platform's, so that where `mod` is `ctrl` `mod+a` and `ctrl+a` read
 * alike, and `mod+ctrl+a` is refused. A menu's keys compare with the keys
 * typed this way ({@link menuLevelOf}). Undefined for a name the reading
 * refuses.
 */
export function readKey(platform: Platform, name: string): string | undefined {
  return read(name, modOf(platform), false);
}

/**
 * Bindings of keys to actions (SPEC §10.2). {@link parseKeymap} reads one
 * from `data-keys` or `data-keys-inner`; {@link resolve} makes the one a reader uses, whose
 * {@link Keymap.lookup} says what the field does with a key, and
 * {@link Keymap.selects} whether it selects as it moves.
 * {@link Keymap.program} says whether any focused element's keymap gives a
 * key to the program, and {@link Keymap.scroll} what it scrolls with it.
 */
export class Keymap {
  readonly #bindings = new Map<string, Action>();
  readonly #written = new Map<string, string>();
  readonly #platform: Platform;
  /** Whether the field is multi-line: the actions only it has are the field's. */
  readonly multiline: boolean;
  /** What `mod` reads as: "ctrl" or "super". */
  readonly mod: "ctrl" | "super";

  constructor(multiline = false, platform: Platform = {}) {
    this.multiline = multiline;
    this.#platform = platform;
    this.mod = modOf(platform);
  }

  /**
   * Binds a key to an action, as a host reads a binding: false, and
   * nothing bound, when the key does not parse ({@link readKey}), the
   * action is unknown, or the key is shift+tab, escape, or tab bound to
   * anything but program or default. A key bound
   * again keeps its place, and is written as its last binding wrote it:
   * canonical, with `mod` first where it was written.
   */
  bind(key: string, action: string): boolean {
    const k = readKey(this.#platform, key);
    if (k === undefined || !isAction(action) || (UNBINDABLE.has(k) && !(k === "tab" && (action === "program" || action === "default")))) return false;
    this.#bindings.set(k, action);
    this.#written.set(k, read(key, this.mod, true)!);
    return true;
  }

  /** The bindings, in the order their keys were first bound. */
  bindings(): ReadonlyMap<string, Action> {
    return this.#bindings;
  }

  /** The keymap as a `data-keys` or `data-keys-inner` value: `key=action`, separated by a space. */
  format(): string {
    return [...this.#bindings].map(([k, a]) => `${this.#written.get(k)}=${a}`).join(" ");
  }

  /**
   * Whether the keymap binds a key, or, for a key with `shift` that is not
   * a character and that it does not bind, the key without `shift` (SPEC
   * §10.2). A host that has two names for a press (SPEC §10.4) asks of the
   * physical one first, and of the other where the keymap does not bind
   * it.
   */
  binds(key: string): boolean {
    return this.#bound(key)?.action !== undefined;
  }

  /**
   * What the field does with a key: an action; {@link INSERT} for a key it
   * types ({@link keyText}); undefined when the key is not the field's (it
   * reaches the program, or `tab` moves focus). For a selection, returns
   * only `copy` when the key copies it.
   */
  lookup(key: string): Action | typeof INSERT | undefined {
    const b = this.#bound(key);
    if (b === undefined || UNBINDABLE.has(b.key)) return undefined;
    if (readers.get(this) === "selection") {
      const action = b.action === "default" ? fieldDefaults.get(this)?.lookup(b.key) : b.action;
      return action === "copy" ? action : undefined;
    }
    const a = b.action;
    if (a === "default") {
      const base = fieldDefaults.get(this);
      return base ? base.lookup(b.key) : keyText(b.key) !== undefined ? INSERT : undefined;
    }
    if (a !== undefined) return a === "program" || a === "prefix" || isScroll(a) || (MULTILINE_ACTIONS.has(a) && !this.multiline) ? undefined : a;
    return keyText(b.key) !== undefined ? INSERT : undefined;
  }

  /**
   * Whether the field selects with a key (SPEC §10.2, Shift selects):
   * {@link lookup} returns a move for it ({@link MOVES}), and its name has
   * `shift` (`shift+arrow_left`, `ctrl+shift+end`, not `alt+<`). The field
   * then does the move with `Field.extend`.
   */
  selects(key: string): boolean {
    const b = this.#bound(key);
    if (b === undefined) return false;
    const a = this.lookup(b.key);
    return a !== undefined && a !== INSERT && MOVES.has(a) && split(b.key)[0].includes("shift");
  }

  /**
   * Whether the keymap gives a key to the program: binds it to `program`
   * or `prefix`, with the fallback of {@link binds} (SPEC §10.2, keys for
   * the program). Tab is given only by a field's keymap from resolve,
   * bound to program; otherwise it moves focus.
   *
   * A host uses {@link resolve} with the focused element's reader, or
   * with `element` and the body's bindings when nothing is focused.
   * A key given to the program reaches it before the element uses it.
   */
  program(key: string): boolean {
    const b = this.#bound(key);
    const reader = readers.get(this);
    if (b?.key === "tab" && (reader === undefined || !isField(reader))) return false;
    const a = b?.action;
    return a === "program" || a === "prefix";
  }

  /**
   * Whether the keymap binds a key to `prefix`, with the same fallback
   * without `shift` as {@link binds}. A host asks it of a key `program`
   * gives the program, and from then on gives the program every key, tab,
   * shift+tab and escape too, until the program sends `a=focus` or
   * `a=blur`, the surface loses the keyboard, or the user focuses an
   * element of it with a press (SPEC §10.5).
   */
  prefix(key: string): boolean {
    return this.#bound(key)?.action === "prefix";
  }

  /**
   * The scroll action the keymap binds a key to, with the same fallback
   * without `shift` as {@link binds}; undefined for none (SPEC §10.2,
   * scrolling keys). A host asks it of the keymap it asks program of, for a
   * key the focused element does not use, along an axis the document
   * scrolls.
   */
  scroll(key: string): ScrollAction | undefined {
    const a = this.#bound(key)?.action;
    return a !== undefined && isScroll(a) ? a : undefined;
  }

  // The action the keymap binds a key to, with the key, canonical: a key
  // with shift that is not a character, and that no binding names, is
  // looked up without shift (SPEC §10.2). Undefined when the key does not
  // parse.
  #bound(key: string): { key: string; action: Action | undefined } | undefined {
    const k = parseKey(key);
    if (k === undefined) return undefined;
    if (k === "shift+tab" || k === "escape") return { key: k, action: undefined };
    let action = this.#bindings.get(k);
    if (action === undefined) {
      const [mods, value, kind] = split(k);
      if (mods.includes("shift") && kind !== "character") {
        action = this.#bindings.get(join(mods.filter((m) => m !== "shift"), value));
      }
    }
    return { key: k, action };
  }
}

// A data-keys value's bindings as written, key and action, in order: split
// at the last "=", none checked yet.
function* bindingsOf(value: string): Generator<[string, string]> {
  // ASCII white space separates bindings; NBSP and the rest do not.
  for (const b of value.split(/[ \t\n\f\r]+/)) {
    const i = b.lastIndexOf("=");
    if (i >= 0) yield [b.slice(0, i), b.slice(i + 1)];
  }
}

/** A `data-keys` or `data-keys-inner` value's bindings, without those a host ignores (SPEC §10.2), each key read on the platform. */
export function parseKeymap(platform: Platform, value: string): Keymap {
  const m = new Keymap(false, platform);
  for (const [k, a] of bindingsOf(value)) m.bind(k, a);
  return m;
}

// The edit actions, in SPEC §10.2's order.
const EDIT_ACTIONS: readonly Action[] = ["select-all", "copy", "cut", "paste", "undo", "redo"];

/** The default edit shortcuts for a `mod` (SPEC §10.2), the keys read: `ctrl+shift+z` and `ctrl+y` for `redo` where it is `ctrl`. */
export function defaultEdit(mod = "ctrl"): Record<string, string[]> {
  const m = mod === "super" ? "super" : "ctrl";
  const e: Record<string, string[]> = {
    "select-all": [`${m}+a`],
    copy: [`${m}+c`],
    cut: [`${m}+x`],
    paste: [`${m}+v`],
    undo: [`${m}+z`],
    redo: [`${m}+shift+z`],
  };
  if (m === "ctrl") e.redo!.push("ctrl+y");
  return e;
}

// The default keymap (SPEC §10.2): every host's keys, then those of its mod.
const DEFAULT_KEYS: readonly [string, Action][] = [
  ["arrow_left", "char-backward"],
  ["arrow_right", "char-forward"],
  ["alt+arrow_left", "word-backward"],
  ["alt+arrow_right", "word-forward"],
  ["home", "line-start"],
  ["end", "line-end"],
  ["backspace", "delete-char-backward"],
  ["delete", "delete-char-forward"],
  ["alt+backspace", "delete-word-backward"],
  ["alt+delete", "delete-word-forward"],
  ["arrow_up", "line-previous"],
  ["arrow_down", "line-next"],
  ["page_up", "page-up"],
  ["page_down", "page-down"],
];
const CTRL_KEYS: readonly [string, Action][] = [
  ["ctrl+arrow_left", "word-backward"],
  ["ctrl+arrow_right", "word-forward"],
  ["ctrl+home", "input-start"],
  ["ctrl+end", "input-end"],
  ["ctrl+backspace", "delete-word-backward"],
  ["ctrl+delete", "delete-word-forward"],
];
const SUPER_KEYS: readonly [string, Action][] = [
  ["super+arrow_left", "line-start"],
  ["super+arrow_right", "line-end"],
  ["super+arrow_up", "input-start"],
  ["super+arrow_down", "input-end"],
  ["super+backspace", "delete-to-line-start"],
  ["ctrl+a", "line-start"],
  ["ctrl+e", "line-end"],
  ["ctrl+b", "char-backward"],
  ["ctrl+f", "char-forward"],
  ["ctrl+p", "line-previous"],
  ["ctrl+n", "line-next"],
  ["ctrl+h", "delete-char-backward"],
  ["ctrl+d", "delete-char-forward"],
  ["ctrl+k", "delete-to-line-end"],
];

/**
 * The readers of a keymap (SPEC §10.2, Keymaps; SDK.md §3.10): a text
 * field, an `input` or a multi-line one; the other focused elements, by
 * their row of SPEC §10.2's first table (a button, an `input` of type
 * button, submit or reset, a link, a summary, a checkbox or a radio
 * button; a select; a date or time input; any other), where `element` is
 * also the surface with nothing focused; and a selection in the document
 * (SPEC §11).
 */
export const READERS = ["input", "multiline", "button", "select", "date", "element", "selection"] as const;
/** One of {@link READERS}. */
export type Reader = (typeof READERS)[number];

const isReader = (r: unknown): r is Reader => typeof r === "string" && (READERS as readonly string[]).includes(r);

// The keys each reader that is not a text field uses, unmodified or with
// shift only (SPEC §10.2, the first table), besides the characters a select
// and a date input use.
const USES: Partial<Record<Reader, ReadonlySet<string>>> = {
  button: new Set(["space", "enter"]),
  select: new Set(["space", "arrow_up", "arrow_down", "home", "end", "page_up", "page_down", "enter"]),
  date: new Set(["space", "backspace", "delete", "arrow_up", "arrow_down", "arrow_left", "arrow_right", "home", "end", "page_up", "page_down", "enter"]),
};

const isField = (r: Reader) => r === "input" || r === "multiline";

// Whether the reader uses canonical key k itself: the keys a text field
// types, and an element's row of SPEC §10.2's first table.
function uses(reader: Reader, k: string): boolean {
  if (isField(reader)) return keyText(k) !== undefined;
  const keys = USES[reader];
  if (keys === undefined) return false;
  const [mods, value, kind] = split(k);
  if (mods.some((m) => m !== "shift")) return false;
  return keys.has(value) || (reader !== "button" && kind === "character");
}

// Whether the reader takes the binding of canonical key k to action a,
// from the element's own data-keys (own) or an ancestor's data-keys-inner.
// One it does not take is as if it were not there: it neither acts nor
// overrides.
function takes(reader: Reader, k: string, a: Action, own: boolean): boolean {
  if (a === "default") return own;
  // An inner binding to program or prefix never takes a key the element
  // uses itself.
  if (a === "program" || a === "prefix") return own || !uses(reader, k);
  if (reader === "selection") return a === "copy" && own;
  if (isScroll(a)) return !isField(reader);
  return isField(reader);
}

/**
 * The keymap a reader reads (SPEC §10.2, Keymaps; SDK.md §3.10). `own` is
 * the focused element's `data-keys` value, and `inner` the
 * `data-keys-inner` values of the elements from the document's root down
 * to its parent, not its own.
 *
 * - `input` and `multiline`, a text field: SPEC §10.2's default keymap for
 *   the platform's `mod`, with its edit shortcuts, then each `inner` value
 *   in turn, then `own`.
 * - `button`, `select`, `date` and `element`, any other focused element:
 *   no default keymap, then each `inner`, then `own`. With nothing focused
 *   the reader is `element`, `own` is the body's `data-keys`, and `inner`
 *   the root's and the body's `data-keys-inner`.
 * - `selection`, a selection in the document: the default keymap for an
 *   `input`, then `inner` and `own` as with nothing focused.
 *
 * A binding the reader does not take is left out where it stands: it
 * neither acts nor overrides an earlier binding of its key. A field takes
 * the editing actions, `program` and `prefix`; any other element
 * `program`, `prefix` and the scroll actions; a selection `program`,
 * `prefix`, and `copy` from `own` only. No reader takes an `inner`
 * binding to `program` or `prefix` of a key it uses, and each takes
 * `default` from `own` only, which gives the key back to the default
 * keymap, or types it. In an 0.8 session a host passes each `data-keys`
 * as both its element's own and its inner (HOST.md §5.1).
 *
 * A reader outside {@link READERS} throws, so that an 0.8 call such as
 * `resolve(platform, false, …)` fails loudly.
 */
export function resolve(platform: Platform, reader: Reader, own = "", ...inner: string[]): Keymap {
  if (!isReader(reader)) throw new TypeError(`resolve: no reader ${JSON.stringify(reader)}`);
  const multiline = reader === "multiline";
  const m = new Keymap(multiline, platform);
  readers.set(m, reader);
  if (isField(reader) || reader === "selection") {
    for (const [k, a] of DEFAULT_KEYS) m.bind(k, a);
    m.bind("enter", multiline ? "newline" : "submit");
    for (const [k, a] of modOf(platform) === "super" ? SUPER_KEYS : CTRL_KEYS) m.bind(k, a);
    const edit = platform.edit ?? defaultEdit(platform.mod);
    for (const a of EDIT_ACTIONS) for (const k of edit[a] ?? []) m.bind(k, a);
    const base = new Keymap(multiline, platform);
    for (const [k, a] of m.bindings()) base.bind(k, a);
    fieldDefaults.set(m, base);
  }
  const values: [string, boolean][] = [...inner.map((v): [string, boolean] => [v, false]), [own, true]];
  for (const [v, isOwn] of values) {
    for (const [key, a] of bindingsOf(v)) {
      const k = readKey(platform, key);
      if (k !== undefined && isAction(a) && takes(reader, k, a, isOwn)) m.bind(key, a);
    }
  }
  return m;
}
