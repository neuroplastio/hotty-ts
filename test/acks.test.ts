// Acks beyond the pace vectors (SDK.md §4.9): ackOf and withAck, bytes
// stamped as bytes, and the Ready commands due.

import assert from "node:assert/strict";

import { Acks, ackOf, Decoder, encode, place, ready, withAck } from "../src/index.ts";
import { test } from "./harness.ts";

const event = (s: string) => {
  const f = new Decoder().feed(encode(s === "" ? [["a", "ev"], ["e", "command"]] : [["a", "ev"], ["s", s], ["e", "drag"]]));
  assert.equal(f.result, "complete");
  return f.message.event()!;
};

test("ackOf reads a whole number from 0 to 2^53 − 1 in decimal without leading zeros, and nothing else", () => {
  assert.equal(ackOf([["a", "ready"], ["ack", "7"]]), 7);
  assert.equal(ackOf([["ack", "0"]]), 0);
  assert.equal(ackOf({ a: "ready", ack: "9007199254740991" }), 9007199254740991);
  for (const bad of ["", "-1", "+1", "1.5", "0x1", "07", "00", "9007199254740992"]) assert.equal(ackOf([["ack", bad]]), undefined, bad);
  assert.equal(ackOf([["a", "ready"]]), undefined);
  const f = new Decoder().feed(ready("x", { ack: 3 }));
  assert.equal(f.result, "complete");
  if (f.result === "complete") assert.equal(ackOf(f.message), 3);
});

test("withAck sets ack after every other key and before o and m, in place of one there", () => {
  assert.deepEqual([...withAck([["a", "doc"], ["s", "x"], ["o", "z"], ["m", "1"]], 4)].map(([k]) => k), ["a", "s", "ack", "o", "m"]);
  assert.deepEqual([...withAck([["a", "ready"], ["ack", "1"], ["s", "x"]], 2)], [["a", "ready"], ["s", "x"], ["ack", "2"]]);
});

test("bytes are stamped as bytes, the rest of them as they were", () => {
  const acks = new Acks();
  acks.read(event("x"));
  const raw = new Uint8Array([0xc3, 0xa9, ...new TextEncoder().encode(ready("x"))]);
  const out = acks.stamp(raw);
  assert.ok(out instanceof Uint8Array);
  assert.deepEqual([...out.subarray(0, 2)], [0xc3, 0xa9]);
  assert.equal(String.fromCharCode(...out.subarray(2)), "\x1b]7279;a=ready:s=x:q=2:ack=1\x1b\\");
});

test("ready answers each paced surface, and the paced stream, whose count rose since the last ack that went there", () => {
  const acks = new Acks();
  acks.stamp(place("a", { cols: 1, pace: true }) + place("b", { cols: 1, pace: true }) + place("c", { cols: 1 }) + "\x1b]7279;a=edit:take=:pace=1\x1b\\");
  assert.equal(acks.ready(), "");
  assert.equal(acks.owed, false);
  for (const s of ["b", "a", "c", ""]) acks.read(event(s));
  assert.equal(acks.owed, true);
  assert.equal(acks.ready(), ready("a", { ack: 1 }) + ready("b", { ack: 1 }) + ready("", { ack: 1 }));
  assert.equal(acks.ready(), "", "answered once");
  acks.read(event("a"));
  acks.stamp(place("a", { cols: 1 }));
  assert.equal(acks.ready(), "", "a command to the surface answered it");
  acks.stamp(place("a", { cols: 1, pace: false }));
  acks.read(event("a"));
  assert.equal(acks.ready(), "", "a surface no longer paced is owed nothing");
});

test("in a 0.10 session nothing is stamped and no Ready is due", () => {
  const acks = new Acks("0.10");
  acks.stamp(place("a", { cols: 1, pace: true }));
  acks.read(event("a"));
  assert.equal(acks.stamp(ready("a")), ready("a"));
  assert.equal(acks.ready(), "");
  assert.equal(acks.owed, false);
  acks.version = "0.11";
  assert.equal(acks.ready(), ready("a", { ack: 1 }));
});
