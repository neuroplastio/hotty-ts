// The package's version and the hotty version it speaks (gov P-5 rule 6):
// an SDK's MAJOR.MINOR is the spec's, and its PATCH its own. hotty 0.11 is
// @neuroplastio/hotty 0.11.x. The vectors are VERSION's (vectors.test.ts).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import * as hotty from "../src/index.ts";
import { Decoder, Detector, VERSIONS, answerVersion, doc, encode, place, query } from "../src/index.ts";
import { pack } from "../src/msgpack.ts";
import { Host } from "../src/test/index.ts";
import { test } from "./harness.ts";

test("the package's MAJOR.MINOR is the hotty version it speaks", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.version, /^\d+\.\d+\.\d+(-next\.\d+)?$/);
  assert.equal(pkg.version.split(".").slice(0, 2).join("."), hotty.VERSION);
});

// The versions spoken (SPEC §4, §15).

test("the SDK speaks 0.10 and 0.11, lowest first, as its query lists them", () => {
  assert.deepEqual([hotty.VERSION, ...VERSIONS], ["0.11", "0.10", "0.11"]);
  const d = new Decoder().feed(query(3).replace("\x1b[c", ""));
  assert.equal(d.result, "complete");
  if (d.result === "complete") assert.equal(d.message.get("v"), "0.10,0.11");
});

test("the detector takes a host that answers in 0.10 or 0.11, and refuses 0.9 and 99.0", () => {
  const outcome = (v: string) => {
    const det = new Detector();
    det.start(0);
    const f = new Decoder().feed(encode([["a", "ok"], ["n", 1], ["re", "q"]], pack({ v })));
    if (f.result === "complete") det.reply(f.message.reply()!, 5);
    return [det.state, det.caps?.v];
  };
  assert.deepEqual(outcome("0.9"), ["text", undefined]);
  assert.deepEqual(outcome("0.10"), ["native", "0.10"]);
  assert.deepEqual(outcome("0.11"), ["native", "0.11"]);
  assert.deepEqual(outcome("0.1"), ["text", undefined]);
  assert.deepEqual(outcome("99.0"), ["text", undefined]);
});

test("the version a host answers in is the highest the query shares with the SDK, compared as numbers; none shared is undefined", () => {
  assert.equal(answerVersion("0.10,0.11"), "0.11");
  assert.equal(answerVersion("0.11,0.10"), "0.11");
  assert.equal(answerVersion("0.9,0.10"), "0.10");
  assert.equal(answerVersion("0.10"), "0.10");
  assert.equal(answerVersion("0.10,0.11,1.0", ["0.11", "1.0", "0.10"]), "1.0");
  assert.equal(answerVersion("0.9,0.11", ["0.9", "0.11"]), "0.11");
  for (const none of ["0.9", "99.0", "0.1", "0.110", "", undefined]) assert.equal(answerVersion(none), undefined);
});

test("the test host answers a query in the shared version, and with EVERSION, 0.10,0.11, when none is shared", () => {
  const ask = (v: string | undefined) => {
    const h = new Host();
    h.write(encode(v === undefined ? [["a", "q"], ["n", 1]] : [["a", "q"], ["n", 1], ["v", v]]));
    const r = h.replies()[0]!.reply()!;
    return [r.ok, r.ok ? r.caps()?.v : r.code, r.detail];
  };
  assert.deepEqual(ask("0.10,0.11"), [true, "0.11", undefined]);
  assert.deepEqual(ask("0.11"), [true, "0.11", undefined]);
  assert.deepEqual(ask("0.10"), [true, "0.10", undefined]);
  assert.deepEqual(ask("0.9"), [false, "EVERSION", "0.10,0.11"]);
  assert.deepEqual(ask(undefined), [false, "EVERSION", "0.10,0.11"]);
});

test("a 0.10 session hears 0.10's events: nothing paced, no move, no points, no steps on a click; a=ready is EINVAL and ack is ignored", () => {
  const html = `<b id=b data-on="drag path click" data-steps="10 0">b</b><i id=m data-on=move>m</i>`;
  const run = (v: string) => {
    const h = new Host({ lenient: true });
    h.write(encode([["a", "q"], ["n", 1], ["v", v]]) + doc("p", html) + place("p", { cols: 20, rows: 5, pace: true }));
    h.setArea("p", "b", { c: 0, r: 0, w: 10, h: 1 });
    h.events();
    h.pointerMove({ surface: "p", target: "m", x: 12.5, y: 0.5 });
    h.pointerMove({ surface: "p", target: "b", x: 0.5, y: 0.5 });
    h.pointerDown({ surface: "p", target: "b", x: 0.5, y: 0.5 });
    h.pointerMove({ surface: "p", target: "b", x: 4.5, y: 0.5, ms: 30 });
    h.pointerMove({ surface: "p", target: "b", x: 6.5, y: 0.5, ms: 50 });
    h.write(hotty.ready("p", { n: 2 }) + hotty.setText("p", "b", "c", { n: 3, ack: 1 }));
    h.pointerUp({ surface: "p", target: "b", x: 6.5, y: 0.5, ms: 60 });
    h.pointerDown({ surface: "p", target: "b", x: 2.5, y: 0.5 });
    h.pointerUp({ surface: "p", target: "b", x: 2.5, y: 0.5 });
    const events = h.events().map((e) => `${e.kind} ${JSON.stringify(e.detail ?? null)}`);
    const replies = h.replies().map((r) => `${r.get("re")} ${r.reply()!.code ?? "ok"}`);
    return [h.paced("p"), events, replies];
  };
  const area = '"area":{"c":0,"r":0,"w":10,"h":1}';
  assert.deepEqual(run("0.10"), [false, [
    'pointer {"pointer":"mouse"}', 'dragstart {"c":0,"r":0,"x":1,"pointer":"mouse"}',
    'drag {"c":4,"r":0,"x":5}', 'drag {"c":6,"r":0,"x":7}', 'dragend {"c":6,"r":0,"x":7}', `click {${area},"pointer":"mouse"}`,
    'dragstart {"c":2,"r":0,"x":3,"pointer":"mouse"}', 'dragend {"c":2,"r":0,"x":3}', `click {${area},"pointer":"mouse"}`,
  ], ["q ok", "ready EINVAL", "delta ok"]]);
  assert.deepEqual(run("0.11"), [true, [
    'move {"c":12,"r":0,"pointer":"mouse"}', 'move {"out":true}',
    'pointer {"pointer":"mouse"}', 'dragstart {"c":0,"r":0,"x":1,"pointer":"mouse"}',
    // Held while the dragstart's round is out, merged, and sent before the dragend.
    'drag {"c":6,"r":0,"x":7,"pts":[[5,0,30],[7,0,50]]}', 'dragend {"c":6,"r":0,"x":7,"pts":[[7,0,60]]}', `click {${area},"pointer":"mouse","x":7}`,
    'dragstart {"c":2,"r":0,"x":3,"pointer":"mouse"}', 'dragend {"c":2,"r":0,"x":3,"pts":[[3,0,0]]}', `click {${area},"pointer":"mouse","x":3}`,
  ], ["q ok", "ready ok", "delta ok"]]);
});
