// The conformance vectors' SDK sections (conformance/README.md): wire,
// build, encode, decode, scan, detect, keys, keymap, edit and pace, every
// one of them.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Field } from "../src/field.ts";
import * as hotty from "../src/index.ts";
import { describe, test } from "./harness.ts";

const here = dirname(fileURLToPath(import.meta.url));
const copy = join(here, "testdata", "vectors.json");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const data: Any = JSON.parse(readFileSync(copy, "utf8"));

// What this SDK implements, of what a vector may require: everything.
const FEATURES = new Set(["options.unordered", "decode.abort-count", "decode.max", "decode.unterminated", "scanner.da1", "graphemes"]);

const runs = (v: Any) => (v.requires ?? []).every((r: string) => FEATURES.has(r));
const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();
// Bytes as a string of their codes, for comparing and printing.
const bin = (b: Uint8Array) => String.fromCharCode(...b);
// undefined as the vectors write it.
const nul = <T>(v: T | undefined): T | null => (v === undefined ? null : v);

function sections(name: string, run: (v: Any) => void) {
  describe(name, () => {
    for (const v of data[name] ?? []) {
      (runs(v) ? test : test.skip)(v.name, () => run(v));
    }
  });
}

test("the vectors are this SDK's version", () => {
  assert.equal(data.version, hotty.VERSION);
});

// The copy is the spec's, when a checkout is at hand (HOTTY_DIR, else one
// next to this repository).
{
  const dir = process.env.HOTTY_DIR ? resolve(process.env.HOTTY_DIR) : resolve(here, "../../../hotty/main");
  const spec = join(dir, "conformance", "vectors.json");
  (existsSync(spec) ? test : test.skip)("the vectors are current (make vectors copies them)", () => {
    assert.ok(readFileSync(spec).equals(readFileSync(copy)), `${copy} differs from ${spec}: run make vectors`);
  });
}

// A builder's or encoder's output as raw bytes and hotty sequences.
function oscSegments(out: string): { raw?: string; osc?: Uint8Array }[] {
  const sc = new hotty.Scanner();
  const segs = [...sc.feed(out), ...sc.flush()];
  return segs.map((s) => (s.kind === "pass" ? { raw: fromUtf8.decode(s.data) } : { osc: s.data }));
}

const controlObject = (m: hotty.Message) => Object.fromEntries(m.control);

// --- wire --------------------------------------------------------------------

sections("wire", (v) => {
  const sc = new hotty.Scanner();
  const dec = new hotty.Decoder();
  const got: hotty.Message[] = [];
  for (const s of [...sc.feed(v.stream), ...sc.flush()]) {
    if (s.kind !== "osc") continue;
    const f = dec.feed(s.data);
    if (f.result === "complete") got.push(f.message);
  }
  assert.equal(sc.invalid + dec.invalid, v.invalid, "invalid");
  assert.equal(got.length, v.commands.length, "commands");
  v.commands.forEach((want: Any, i: number) => {
    const m = got[i]!;
    assert.ok(!m.control.has("m") && !m.control.has("o"), "m or o left in the control");
    for (const [k, val] of Object.entries(want.control)) assert.equal(m.get(k), val, `${k}`);
    assert.equal(m.text(), want.payload, "payload");
  });
});

// --- build -------------------------------------------------------------------

function placement(p: Any): hotty.Placement {
  return {
    cols: p.cols,
    rows: p.rows,
    window: p.window,
    z: p.z,
    press: p.press,
    fit: p.fit,
    hover: p.hover,
    keepCursor: p.keep_cursor,
    backdrop: p.backdrop,
    pace: p.pace,
    keepKeyboard: p.keep_keyboard,
  };
}

function build(b: Any): string {
  const a = b.args ?? {};
  const o = b.options ?? {};
  const ro: hotty.ReplyOptions = { n: o.n, q: o.q, ack: o.ack };
  switch (b.build) {
    case "query":
      return hotty.query(a.n, { late: o.late });
    case "withdraw_late":
      return hotty.withdrawLate();
    case "doc":
      return hotty.doc(a.surface, a.html, { ...ro, detached: o.detached, scroll: o.scroll });
    case "source":
      return hotty.source(a.surface, a.stage, a.cols, a.rows, a.html, ro);
    case "cells":
      return hotty.cells(a.surface, ro);
    case "motion":
      return hotty.motion(a.surface, a.cols, a.rows, a.plan, ro);
    case "place":
      return hotty.place(a.surface, placement(a.placement), ro);
    case "place_at":
      return hotty.placeAt(a.surface, a.x, a.y, placement(a.placement), ro);
    case "hide":
      return hotty.hide(a.surface, ro);
    case "delta":
      return hotty.delta(a.surface, a.ops, ro);
    case "set_text":
      return hotty.setText(a.surface, a.target, a.text, ro);
    case "set_var":
      return hotty.setVar(a.surface, a.target, a.name, a.value, ro);
    case "set_attr":
      return hotty.setAttr(a.surface, a.target, a.name, a.value, ro);
    case "remove_attr":
      return hotty.removeAttr(a.surface, a.target, a.name, ro);
    case "morph_to":
      return hotty.morphTo(a.surface, a.target, a.html, ro);
    case "reveal":
      return hotty.reveal(a.surface, a.target, a.where ?? "", ro);
    case "scroll":
      return hotty.scroll(a.surface, a.target ?? "", a.action, ro);
    case "res":
      return hotty.res(a.id, a.mime, a.data, ro);
    case "del_res":
      return hotty.delRes(a.id, ro);
    case "del":
      return hotty.del(a.surface, ro);
    case "del_all":
      return hotty.delAll(ro);
    case "detach":
      return hotty.detach(a.surface, ro);
    case "focus":
      return hotty.focus(a.surface, a.target ?? "", ro);
    case "blur":
      return hotty.blur(a.surface, ro);
    case "hit":
      return hotty.hit(a.surface, a.c, a.r, ro);
    case "edit":
      return hotty.edit(a.names ?? [], { ...ro, pace: o.pace });
    case "ready":
      return hotty.ready(a.surface ?? "", ro);
    case "menu":
      return hotty.menu(a.menu, ro);
    case "menu_show":
      return hotty.menuShow(a.keys, ro);
    case "menu_hide":
      return hotty.menuHide(ro);
    case "set_field":
      return hotty.setField(a.surface, a.target, a.change, ro);
    case "touch":
      return hotty.touch(a.areas, ro);
    case "zones":
      return hotty.zones(a.areas, ro);
    case "sync":
      return hotty.sync(...a.commands.map(build));
  }
  throw new Error(`no builder ${b.build}`);
}

sections("build", (v) => {
  const dec = new hotty.Decoder();
  const got = oscSegments(build(v)).map((s) => {
    if (s.raw !== undefined) return { raw: s.raw };
    const f = dec.feed(s.osc!);
    assert.equal(f.result, "complete", "a command did not decode");
    return { cmd: { control: controlObject(f.message!), payload: Buffer.from(f.message!.payload).toString("base64") } };
  });
  const want = v.out.map((s: Any) =>
    s.cmd
      ? {
          cmd: {
            control: s.cmd.control,
            payload: s.cmd.payload_b64 ?? Buffer.from(utf8.encode(s.cmd.payload ?? "")).toString("base64"),
          },
        }
      : s,
  );
  assert.deepEqual(got, want);
});

// --- encode ------------------------------------------------------------------

sections("encode", (v) => {
  const payload: Uint8Array = v.payload_b64 !== undefined ? hotty_fromBase64(v.payload_b64) : utf8.encode(v.payload);
  const out = hotty.encode(v.control, payload);
  if (v.bytes !== undefined) assert.equal(out, v.bytes, "bytes");
  const seqs = oscSegments(out).flatMap((s) => (s.osc ? [s.osc] : []));
  if (v.chunks !== undefined) {
    const got = seqs.map((s) => {
      const inner = bin(s).slice("\x1b]7279;".length, -2);
      const semi = inner.indexOf(";");
      return { control: inner.slice(0, semi), len: inner.length - semi - 1 };
    });
    assert.deepEqual(got, v.chunks, "chunks");
  }
  const dec = new hotty.Decoder();
  const results = seqs.map((s) => dec.feed(s));
  const last = results.at(-1);
  assert.equal(last?.result, "complete", "does not decode");
  assert.ok(Buffer.from(last!.message!.payload).equals(Buffer.from(payload)), "the payload differs after the round trip");
  // The keys in order, but m and o, which are Encode's (SDK.md §3.3).
  const keys = v.control.map((p: string[]) => p[0]).filter((k: string) => k !== "m" && k !== "o");
  assert.deepEqual([...last!.message!.control.keys()], keys, "control keys");
});

function hotty_fromBase64(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, "base64"));
}

// --- decode ------------------------------------------------------------------

function replyView(r: hotty.Reply) {
  return {
    ok: r.ok,
    re: nul(r.re),
    n: nul(r.n),
    surface: nul(r.surface),
    cols: nul(r.cols),
    rows: nul(r.rows),
    op: nul(r.op),
    code: nul(r.code),
    detail: nul(r.detail),
    hit: r.hit ? { t: r.hit.t, tx: nul(r.hit.tx), ty: nul(r.hit.ty) } : null,
  };
}

function eventView(e: hotty.Event) {
  const link = e.link();
  const hover = e.hover();
  const drag = e.drag();
  const view = e.view();
  const cmd = e.command();
  const g = e.gesture();
  const w = e.wheel();
  const mv = e.move();
  const st = e.step();
  return {
    surface: e.surface || null,
    kind: e.kind,
    target: e.target,
    value: nul(e.value()),
    checked: nul(e.checked()),
    rev: nul(e.rev()),
    sel: nul(e.sel()),
    fields: nul(e.fields()),
    mods: e.mods(),
    link: link ? { href: link.href, url: nul(link.url) } : null,
    fit_rows: nul(e.fitRows()),
    drag: drag
      ? {
          c: drag.c,
          r: drag.r,
          x: nul(drag.x),
          y: nul(drag.y),
          tx: nul(drag.tx),
          ty: nul(drag.ty),
          points: drag.points ? drag.points.map((p) => [p.x, p.y, p.ms]) : null,
          pressure: nul(drag.pressure),
        }
      : null,
    move: mv ? { c: nul(mv.c), r: nul(mv.r), x: nul(mv.x), y: nul(mv.y), out: mv.out } : null,
    step: st ? { x: nul(st.x), y: nul(st.y) } : null,
    hover: hover ? { c: nul(hover.c), r: nul(hover.r), out: hover.out } : null,
    area: nul(e.area()),
    button: nul(e.button()),
    c: nul(e.c()),
    r: nul(e.r()),
    count: nul(e.count()),
    pointer: e.pointer(),
    finger: nul(e.finger()),
    cut: e.cut(),
    gesture: g ? { ...g, x: nul(g.x), y: nul(g.y) } : null,
    translation: pair(e.translation()),
    velocity: pair(e.velocity()),
    origin: pair(e.origin()),
    offset: pair(e.offset()),
    to: e.to(),
    travel: pair(e.travel()),
    drop: nul(e.drop()),
    camera: nul(e.camera()),
    phase: nul(e.phase()),
    wheel: w ? { ...w, x: nul(w.x), y: nul(w.y) } : null,
    view: view ? { areas: view.areas, at_end: view.atEnd } : null,
    command: cmd ? { name: cmd.name, key: cmd.key, text: cmd.text ?? "", has_text: cmd.text !== undefined, times: cmd.times } : null,
  };
}

const pair = (v: hotty.Vec2 | undefined) => (v ? [v.x, v.y] : null);

function capsView(c: hotty.Caps, want: Any) {
  return {
    v: nul(c.v),
    cell_css: nul(c.cellCss),
    scale: nul(c.scale),
    scheme: nul(c.scheme),
    mod: nul(c.mod),
    features: c.features,
    limits: c.limits,
    net: c.net,
    edit: nul(c.edit),
    host: nul(c.host),
    version: nul(c.version),
    light: c.light(),
    has: Object.fromEntries(Object.keys(want.has ?? {}).map((f) => [f, c.has(f)])),
  };
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Every key want lists equals got's: objects key by key, numbers as numbers.
// A view's areas are compared whole: the same ids, each with the same area
// (conformance/README.md, Decode).
function match(got: Record<string, unknown>, want: Record<string, unknown>, path: string) {
  for (const [k, w] of Object.entries(want)) {
    const g = got[k] ?? null;
    if (k === "areas" && path.endsWith(".view")) assert.deepEqual(g, w, `${path}.${k}`);
    else if (isPlain(w) && isPlain(g)) match(g, w, `${path}.${k}`);
    else assert.deepEqual(g, w, `${path}.${k}`);
  }
}

sections("decode", (v) => {
  const dec = new hotty.Decoder();
  dec.max = v.max ?? 0;
  const results: string[] = [];
  const msgs: hotty.Message[] = [];
  for (const s of v.seqs) {
    const f = dec.feed(s);
    results.push(f.result);
    if (f.result === "complete") msgs.push(f.message);
  }
  assert.deepEqual(results, v.results, "results");
  assert.equal(dec.invalid, v.invalid, "invalid");
  assert.equal(msgs.length, v.messages.length, "messages");
  v.messages.forEach((want: Any, i: number) => {
    const m = msgs[i]!;
    assert.deepEqual(controlObject(m), want.control, "control");
    if (want.reply) {
      const r = m.reply();
      assert.ok(r, "not a reply");
      match(replyView(r), want.reply, "reply");
    }
    if (want.event) {
      const e = m.event();
      assert.ok(e, "not an event");
      match(eventView(e), want.event, "event");
      if (want.changed) {
        const ch = e.changed();
        assert.ok(ch, "no changed caps");
        assert.deepEqual(Object.keys(ch.raw), want.changed.fields, "changed fields");
        const { fields: _, ...w } = want.changed;
        match(capsView(ch, w), w, "changed");
      }
    }
    if ("caps" in want) {
      const c = m.reply()?.caps();
      // null: the reply carries none, as when its body does not decode.
      if (want.caps === null) {
        assert.equal(c, undefined, "caps, want none");
        return;
      }
      assert.ok(c, "no caps");
      match(capsView(c, want.caps), want.caps, "caps");
    }
  });
});

// --- scan --------------------------------------------------------------------

type Seg = [string, string];
const segs = (ss: hotty.Segment[]): Seg[] => {
  const out: Seg[] = [];
  for (const s of ss) {
    const last = out.at(-1);
    if (last && s.kind === "pass" && last[0] === "pass") last[1] += bin(s.data);
    else out.push([s.kind, bin(s.data)]);
  }
  return out;
};
const wantSegs = (ss: Any[] | undefined): Seg[] =>
  (ss ?? []).map((s) => {
    const [kind, text] = Object.entries(s)[0] as [string, string];
    return [kind, bin(utf8.encode(text))];
  });

sections("scan", (v) => {
  const stream = utf8.encode(v.stream);
  const da1 = (v.requires ?? []).includes("scanner.da1");
  // Every offset, and byte by byte; a long stream is cut at every offset
  // near its ends and at a stride between.
  let offsets: number[] = [];
  for (let i = 1; i < stream.length; i++) offsets.push(i);
  if (stream.length > 512) {
    const set = new Set<number>();
    for (let i = 1; i < 64; i++) set.add(i);
    for (let i = stream.length - 64; i < stream.length; i++) set.add(i);
    for (let i = 64; i < stream.length - 64; i += 4999) set.add(i);
    offsets = [...set].sort((a, b) => a - b);
  }
  const splits: number[][] = [[], ...offsets.map((i) => [i])];
  const all: number[] = [];
  for (let i = 1; i < stream.length; i++) all.push(i);
  splits.push(all);
  const want = wantSegs(v.segments);
  const wantFlush = wantSegs(v.flush);
  const wantHeld = bin(utf8.encode(v.held ?? ""));
  for (const cuts of splits) {
    const sc = new hotty.Scanner({ da1 });
    const got: hotty.Segment[] = [];
    let prev = 0;
    for (const c of [...cuts, stream.length]) {
      got.push(...sc.feed(stream.subarray(prev, c)));
      prev = c;
    }
    const where = `cut at ${cuts.slice(0, 3).join(",")}${cuts.length > 3 ? "…" : ""}`;
    assert.deepEqual(segs(got), want, `${where}: segments`);
    assert.equal(bin(sc.holding), wantHeld, `${where}: held`);
    assert.deepEqual(segs(sc.flush()), wantFlush, `${where}: flush`);
    assert.equal(sc.invalid, v.invalid ?? 0, `${where}: invalid`);
  }
});

// --- detect ------------------------------------------------------------------

sections("detect", (v) => {
  const det = new hotty.Detector({ n: v.n ?? 1, late: v.late ?? false });
  const dec = new hotty.Decoder();
  v.steps.forEach((st: Any, i: number) => {
    const at: number = st.at;
    let took: boolean | null = null;
    if (st.start) det.start(at);
    else if (st.da1) took = det.da1(at);
    else if (st.osc !== undefined) {
      const f = dec.feed(st.osc);
      const r = f.result === "complete" ? f.message.reply() : undefined;
      took = r ? det.reply(r, at) : false;
    } else if (st.tick) det.tick(at);
    else if (st.end) det.end(at);
    const got: Record<string, unknown> = { took, state: det.state, decided: det.decided, done: det.done, deadline: nul(det.deadline) };
    for (const k of ["took", "state", "decided", "done", "deadline"]) {
      if (k in st) assert.equal(got[k], st[k], `step ${i} (at ${at}): ${k}`);
    }
  });
  // null: no caps, as when the terminal is no host the SDK can use.
  if (v.caps === null) assert.equal(det.caps, undefined, "caps, want none");
  else if (v.caps) {
    assert.ok(det.caps, "no caps");
    match(capsView(det.caps, v.caps), v.caps, "caps");
  }
});

// --- keys, keymap, edit ------------------------------------------------------

sections("keys", (v) => {
  if ("input" in v) assert.deepEqual(hotty.decodeKeys(v.input).map(nul), v.keys);
  else if ("text" in v) assert.equal(nul(hotty.keyText(v.key)), v.text);
  else if ("mod" in v) assert.equal(nul(hotty.readKey({ mod: v.mod }, v.key)), v.canon);
  else assert.equal(nul(hotty.parseKey(v.key)), v.canon);
});

sections("keymap", (v) => {
  const platform = v.platform ?? {};
  if (!("reader" in v)) {
    assert.equal(hotty.parseKeymap(platform, v.parse ?? hotty.TERMINAL_KEYS).format(), v.format);
    return;
  }
  const m = hotty.resolve(platform, v.reader, v.own ?? "", ...(v.terminal_keys ? [hotty.TERMINAL_KEYS] : []), ...(v.inner ?? []));
  for (const [key, want] of Object.entries(v.lookup ?? {})) assert.equal(nul(m.lookup(key)), want, key);
  for (const [key, want] of Object.entries(v.selects ?? {})) assert.equal(m.selects(key), want, `selects ${key}`);
  for (const [key, want] of Object.entries(v.binds ?? {})) assert.equal(m.binds(key), want, `binds ${key}`);
  for (const [key, want] of Object.entries(v.program ?? {})) assert.equal(m.program(key), want, `program ${key}`);
  for (const [key, want] of Object.entries(v.prefix ?? {})) assert.equal(m.prefix(key), want, `prefix ${key}`);
  for (const [key, want] of Object.entries(v.scroll ?? {})) assert.equal(nul(m.scroll(key)), want, `scroll ${key}`);
});

sections("edit", (v) => {
  const f = new Field(v.field);
  v.steps.forEach((st: Any, i: number) => {
    let changed = false;
    if ("do" in st) changed = f.do(st.do);
    else if ("extend" in st) changed = f.extend(st.extend);
    else if ("select" in st) f.select(st.select[0], st.select[1]);
    else changed = f.type(st.type);
    // Nothing selected is an anchor at the caret (conformance/README.md).
    const got: Record<string, unknown> = { value: f.value, caret: f.caret, anchor: f.anchor ?? f.caret, changed };
    const what = st.do ?? st.extend ?? JSON.stringify(st.select ?? st.type);
    for (const k of ["value", "caret", "anchor", "changed"]) {
      if (k in st) assert.deepEqual(got[k], st[k], `step ${i} (${what}): ${k}`);
    }
  });
});

// --- pace --------------------------------------------------------------------

// Output as a Build vector's out has it: raw bytes, adjacent ones merged,
// and commands, each decoded whole from its chunks, with its control's
// keys in order.
function commandsOf(out: string): Any[] {
  const dec = new hotty.Decoder();
  const got: Any[] = [];
  for (const s of oscSegments(out)) {
    if (s.raw !== undefined) {
      const last = got.at(-1);
      if (last && "raw" in last) last.raw += s.raw;
      else got.push({ raw: s.raw });
      continue;
    }
    const f = dec.feed(s.osc!);
    if (f.result === "partial") continue;
    assert.equal(f.result, "complete", "a command did not decode");
    got.push({ cmd: { control: [...f.message.control], payload: Buffer.from(f.message.payload).toString("base64") } });
  }
  return got;
}

sections("pace", (v) => {
  const acks = new hotty.Acks(v.v ?? hotty.VERSION);
  const dec = new hotty.Decoder();
  v.ops.forEach((op: Any, i: number) => {
    if (op.read) {
      for (const seq of op.read) {
        const f = dec.feed(seq);
        const e = f.result === "complete" ? f.message.event() : undefined;
        assert.ok(e, `op ${i}: ${JSON.stringify(seq)} is no event`);
        acks.read(e);
      }
    } else if (op.stamp !== undefined) {
      const want = op.out.map((s: Any) =>
        s.cmd
          ? {
              cmd: {
                control: Object.entries(s.cmd.control),
                payload: s.cmd.payload_b64 ?? Buffer.from(utf8.encode(s.cmd.payload ?? "")).toString("base64"),
              },
            }
          : s,
      );
      // A stamped command's keys are compared in order: ack goes after
      // every other key (SDK.md §4.9).
      assert.deepEqual(commandsOf(acks.stamp(op.stamp)), want, `op ${i}: stamp`);
    } else if (op.reset !== undefined) acks.reset(op.reset);
    else if (op.reset_stream) acks.resetStream();
    else assert.fail(`op ${i}: unknown ${JSON.stringify(op)}`);
  });
});
