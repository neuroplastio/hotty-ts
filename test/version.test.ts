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

test("the SDK speaks 0.11, 0.12 and 0.13, lowest first, as its query lists them", () => {
  assert.deepEqual([hotty.VERSION, ...VERSIONS], ["0.13", "0.11", "0.12", "0.13"]);
  const d = new Decoder().feed(query(3).replace("\x1b[c", ""));
  assert.equal(d.result, "complete");
  if (d.result === "complete") assert.equal(d.message.get("v"), "0.11,0.12,0.13");
});

// The features a host may list (SPEC §4; SDK.md §3.1).

test("the features are SPEC §4's, each addition to 0.13 by its name", () => {
  assert.deepEqual(
    [...hotty.FEATURES],
    ["passthrough", "hover", "count", "menu", "backdrop", "feedback", "motion", "cells", "zones", "padswipe", "parts", "keep"],
  );
  assert.deepEqual(
    [hotty.FEATURE_ZONES, hotty.FEATURE_PAD_SWIPE, hotty.FEATURE_PARTS, hotty.FEATURE_KEEP],
    ["zones", "padswipe", "parts", "keep"],
  );
});

test("the detector takes a host that answers in 0.11, 0.12 or 0.13, and refuses 0.9 and 99.0", () => {
  const outcome = (v: string) => {
    const det = new Detector();
    det.start(0);
    const f = new Decoder().feed(encode([["a", "ok"], ["n", 1], ["re", "q"]], pack({ v })));
    if (f.result === "complete") det.reply(f.message.reply()!, 5);
    return [det.state, det.caps?.v];
  };
  assert.deepEqual(outcome("0.9"), ["text", undefined]);
  assert.deepEqual(outcome("0.13"), ["native", "0.13"]);
  assert.deepEqual(outcome("0.12"), ["native", "0.12"]);
  assert.deepEqual(outcome("0.11"), ["native", "0.11"]);
  assert.deepEqual(outcome("0.1"), ["text", undefined]);
  assert.deepEqual(outcome("99.0"), ["text", undefined]);
});

test("the version a host answers in is the highest the query shares with the SDK, compared as numbers; none shared is undefined", () => {
  assert.equal(answerVersion("0.11,0.12,0.13"), "0.13");
  assert.equal(answerVersion("0.11,0.12"), "0.12");
  assert.equal(answerVersion("0.12,0.11"), "0.12");
  assert.equal(answerVersion("0.9,0.11"), "0.11");
  assert.equal(answerVersion("0.11"), "0.11");
  assert.equal(answerVersion("0.10,0.11,1.0", ["0.11", "1.0", "0.10"]), "1.0");
  assert.equal(answerVersion("0.9,0.11", ["0.9", "0.11"]), "0.11");
  for (const none of ["0.9", "99.0", "0.1", "0.110", "", undefined]) assert.equal(answerVersion(none), undefined);
});

test("the test host answers a query in the shared version, and with EVERSION, 0.11,0.12,0.13, when none is shared", () => {
  const ask = (v: string | undefined) => {
    const h = new Host();
    h.write(encode(v === undefined ? [["a", "q"], ["n", 1]] : [["a", "q"], ["n", 1], ["v", v]]));
    const r = h.replies()[0]!.reply()!;
    return [r.ok, r.ok ? r.caps()?.v : r.code, r.detail];
  };
  assert.deepEqual(ask("0.11,0.12,0.13"), [true, "0.13", undefined]);
  assert.deepEqual(ask("0.11,0.12"), [true, "0.12", undefined]);
  assert.deepEqual(ask("0.11"), [true, "0.11", undefined]);
  assert.deepEqual(ask("0.12"), [true, "0.12", undefined]);
  assert.deepEqual(ask("0.9"), [false, "EVERSION", "0.11,0.12,0.13"]);
  assert.deepEqual(ask(undefined), [false, "EVERSION", "0.11,0.12,0.13"]);
});

