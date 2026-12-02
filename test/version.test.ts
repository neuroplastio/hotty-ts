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

test("the test host answers a query in the shared version, and with EVERSION, 0.9,0.10, when none is shared", () => {
  const ask = (v: string | undefined) => {
    const h = new Host();
    h.write(encode(v === undefined ? [["a", "q"], ["n", 1]] : [["a", "q"], ["n", 1], ["v", v]]));
    const r = h.replies()[0]!.reply()!;
    return [r.ok, r.ok ? r.caps()?.v : r.code, r.detail];
  };
  assert.deepEqual(ask("0.9,0.10"), [true, "0.10", undefined]);
  assert.deepEqual(ask("0.10"), [true, "0.10", undefined]);
  assert.deepEqual(ask("0.9"), [true, "0.9", undefined]);
  assert.deepEqual(ask("0.8"), [false, "EVERSION", "0.9,0.10"]);
  assert.deepEqual(ask(undefined), [false, "EVERSION", "0.9,0.10"]);
});

test("a 0.9 session hears 0.9's events: no pointer event, no kind, no finger, no cut, and no gesture or wheel read from data-on", () => {
  const html = `<b id=b data-on="click drag gesture wheel">b</b>`;
  const run = (v: string) => {
    const h = new Host();
    h.write(encode([["a", "q"], ["n", 1], ["v", v]]) + doc("p", html) + place("p", { cols: 20, rows: 5, press: true }));
    h.events();
    h.click("p", "b");
    const f = h.fingerDragStart("p", "b", 1, 0);
    h.write(hotty.hide("p") + place("p", { cols: 20, rows: 5 }));
    h.fingerDragEnd(f, "", 1, 0);
    h.gestureStart("p", "b", 1, 0);
    h.gestureEnd();
    const terminal = h.wheel({ surface: "p", target: "b", x: 1.5, y: 0.5 }, 0, 18);
    return [terminal, h.events().map((e) => `${e.kind} ${JSON.stringify(e.detail ?? null)}`)];
  };
  assert.deepEqual(run("0.9"), [true, ["press null", "click null", "press null", 'dragstart {"c":1,"r":0}', 'dragend {"c":1,"r":0}']]);
  assert.deepEqual(run("0.10"), [false, [
    'pointer {"pointer":"mouse"}', 'press {"pointer":"mouse"}', 'click {"pointer":"mouse"}',
    'pointer {"pointer":"touch"}', 'press {"pointer":"touch"}', 'dragstart {"c":1,"r":0,"finger":0,"pointer":"touch"}', 'dragend {"c":1,"r":0,"finger":0,"cut":true}',
    'gesturestart {"c":1,"r":0,"fingers":2,"pointer":"touch"}', 'gestureend {"scale":1,"angle":0,"c":1,"r":0,"fingers":2}',
    'pointer {"pointer":"mouse"}', 'wheel {"dx":0,"dy":18,"c":1,"r":0,"pointer":"mouse","precise":false}',
  ]]);
});
