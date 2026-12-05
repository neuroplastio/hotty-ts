// The counts a program answers its paced surfaces with (SPEC §9.10, SDK.md
// §4.9): how many events of each surface, and of the terminal's stream, it
// has read, stamped as `ack` on what it sends.

import { ready } from "./commands.ts";
import { NUMBER, VERSION, versionBefore } from "./constants.ts";
import { Control, type ControlLike } from "./control.ts";
import { type Event, Message } from "./messages.ts";

/** The largest `ack`: 2^53 − 1 (SPEC §3.3). */
const MAX_ACK = Number.MAX_SAFE_INTEGER;

// A hotty sequence in what a program writes, its control and the rest; or
// a full reset (RIS).
const OUT = new RegExp(`\\x1b\\]${NUMBER};([^;\\x07\\x1b]*)((?:;[^\\x07\\x1b]*)?(?:\\x07|\\x1b\\\\))|\\x1bc`, "g");

/**
 * A command's `ack` (SPEC §9.10): a whole number from 0 to 2^53 − 1 in
 * decimal without leading zeros, or undefined where the command has none, or one that is not
 * such a number, which a host answers EINVAL.
 */
export function ackOf(m: Message | ControlLike): number | undefined {
  const v = m instanceof Message ? m.get("ack") : Control.from(m).get("ack");
  if (v === undefined || !/^(0|[1-9][0-9]*)$/.test(v)) return undefined;
  const n = Number(v);
  return n <= MAX_ACK ? n : undefined;
}

/**
 * The control with its `ack` set to n, after every other key and before
 * `o` and `m`, which {@link encode} writes last: what a relay sets for each
 * hop (SPEC §15).
 */
export function withAck(control: ControlLike, n: number): Control {
  const pairs = [...Control.from(control)].filter(([k]) => k !== "ack");
  let at = pairs.length;
  while (at > 0 && (pairs[at - 1]![0] === "o" || pairs[at - 1]![0] === "m")) at--;
  pairs.splice(at, 0, ["ack", String(Math.trunc(n))]);
  return new Control(pairs);
}

/**
 * The counts a program answers its paced surfaces with (SDK.md §4.9): for
 * each surface, how many of its events the program has read, and one count
 * for the terminal's stream, the events with no surface. The SDK layer
 * counts each event as it hands it to the program ({@link Acks.read}) and
 * stamps what it sends ({@link Acks.stamp}), so a program never counts. It
 * does no I/O.
 */
export class Acks {
  /**
   * The session's version, as the capabilities give it (SPEC §4): before
   * 0.11 nothing is paced, so stamp stamps nothing and ready sends
   * nothing.
   */
  version: string;
  readonly #counts = new Map<string, number>(); // by surface, "" for the stream: the events read
  readonly #sent = new Map<string, number>(); // the last ack that went there
  readonly #paced = new Set<string>(); // the surfaces placed with pace=1, and "" for a paced stream

  constructor(version: string = VERSION) {
    this.version = version;
  }

  #stamps(): boolean {
    return !versionBefore(this.version, "0.11");
  }

  /**
   * Counts one event as read, under its surface or the stream: called as
   * the event is handed to the program, before any handler runs, so an
   * event the program then drops is read too.
   */
  read(event: Event): void {
    this.#counts.set(event.surface, this.count(event.surface) + 1);
  }

  /** How many events of a surface, or with "" of the stream, the program has read since its count started. */
  count(surface = ""): number {
    return this.#counts.get(surface) ?? 0;
  }

  /**
   * Starts a surface's count again, for its document sent again after the
   * host lost it (SDK.md §4.3): the host takes it as new, and counts from
   * 0.
   */
  reset(surface: string): void {
    this.#forget(surface);
  }

  /** Starts the stream's count again, at a new answer to the query: a late answer, or a terminal that attaches. */
  resetStream(): void {
    this.#counts.delete("");
    this.#sent.delete("");
  }

  #forget(surface: string) {
    this.#counts.delete(surface);
    this.#sent.delete(surface);
    this.#paced.delete(surface);
  }

  #forgetAll() {
    for (const k of new Set([...this.#counts.keys(), ...this.#sent.keys(), ...this.#paced])) if (k !== "") this.#forget(k);
  }

  /**
   * Puts `ack` on each command in data, the bytes a program writes, in its
   * control, on a chunked command's first chunk, after every other key and
   * before `o` and `m`: a command that names a surface gets that surface's
   * count, and one with none, but the query, the stream's. An `ack` already
   * there stays. Bytes that are not hotty's pass as they are. On the way it
   * notes what the commands do to the counts: a placement's `pace`, and an
   * edit's, say what is paced; a Del of a surface, a Del of all and a full
   * reset forget the surfaces they remove, whose next Doc starts them from
   * 0. In a session older than 0.11 it stamps nothing.
   */
  stamp(data: string): string;
  stamp(data: Uint8Array): Uint8Array;
  stamp(data: string | Uint8Array): string | Uint8Array {
    if (typeof data === "string") return data.replace(OUT, (all, ctl?: string, rest?: string) => this.#one(all, ctl, rest));
    let text = "";
    for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
    const out = this.stamp(text);
    return Uint8Array.from(out, (c) => c.charCodeAt(0));
  }

  // One sequence, stamped: all of it, its control and what follows it, or
  // a full reset when ctl is undefined.
  #one(all: string, ctl: string | undefined, rest: string | undefined): string {
    if (ctl === undefined) {
      this.#forgetAll();
      return all;
    }
    const pairs: [string, string][] = ctl === "" ? [] : ctl.split(":").map((p) => {
      const i = p.indexOf("=");
      return i < 0 ? [p, ""] : [p.slice(0, i), p.slice(i + 1)];
    });
    const get = (k: string) => pairs.find(([key]) => key === k)?.[1];
    const a = get("a");
    if (a === undefined || a === "q") return all; // a chunk after the first, or the query
    const key = get("s") ?? "";
    const pace = get("pace");
    if (a === "place" && key !== "" && (pace === "0" || pace === "1")) {
      if (pace === "1") this.#paced.add(key);
      else this.#paced.delete(key);
    } else if (a === "edit" && key === "") {
      if (pace === "1") this.#paced.add("");
      else this.#paced.delete("");
    }
    let out = all;
    if (get("ack") !== undefined) {
      const n = ackOf(pairs);
      if (n !== undefined) this.#sent.set(key, n);
    } else if (this.#stamps()) {
      const n = this.count(key);
      this.#sent.set(key, n);
      out = "\x1b]" + NUMBER + ";" + [...withAck(pairs, n)].map(([k, v]) => `${k}=${v}`).join(":") + rest;
    }
    if (a === "del" && key !== "") this.#forget(key);
    else if (a === "del" && get("id") === undefined) this.#forgetAll();
    return out;
  }

  /**
   * The Ready commands due, stamped (SPEC §9.10): one for each paced
   * surface, and the stream where it is paced, whose count rose since the
   * last `ack` that went there. What a program that sends nothing after
   * what it read writes; "" when none is due, and in a session older than 0.11.
   */
  ready(): string {
    if (!this.#stamps()) return "";
    const due = [...this.#paced].filter((k) => this.count(k) > (this.#sent.get(k) ?? 0));
    due.sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a < b ? -1 : a > b ? 1 : 0));
    return this.stamp(due.map((k) => ready(k)).join(""));
  }

  /** Whether {@link ready} would send anything. */
  get owed(): boolean {
    return this.#stamps() && [...this.#paced].some((k) => this.count(k) > (this.#sent.get(k) ?? 0));
  }
}
