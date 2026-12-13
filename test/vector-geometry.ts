// Border boxes for the signed pointer fixtures, in cells. Keys are the
// first 16 hex digits of SHA-256 of the document payload. Entries follow
// paint order. @0/1 means the second element child of the first body
// child. This supplies the test host's input independently of event
// expectations and requires neither a renderer nor a browser at test time.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import type { Host, PointerHit, Surface } from "../src/test/index.ts";
import { attr, find, isElement, styleProp } from "../src/test/dom.ts";

type Element = NonNullable<ReturnType<Surface["byId"]>>;
type Box = readonly [locator: string, x: number, y: number, width: number, height: number];
const boxes: Record<string, readonly Box[]> = {
  "be349c5495ecfd30": [["p", 0, 0, 4, 1]],
  "bc82f538a065072f": [["a", 0, 0, 3, 1], ["s", 1, 0, 1, 1], ["b", 3, 0, 3, 1], ["g", 6, 0, 3, 1]],
  "aa32a6aecc6e56a4": [["a", 0, 0, 3, 1], ["b", 3, 0, 3, 1]],
  "4b087aa5dc948432": [["a", 0, 0, 3, 1], ["b", 3, 0, 3, 1]],
  "4f48cfa7149cf412": [["a", 0, 0, 3, 1], ["b", 3, 0, 3, 1]],
  "449da424c76872e6": [["café", 0, 0, 3, 1], ["a😀b", 4, 0, 3, 1]],
  "a1a29fb27bdeefcd": [["@0", 0, 0, 3, 1], ["n", 3, 0, 3, 1]],
  "c97aba3e553c733f": [["a", 0, 0, 10, 2], ["@1", 0, 2, 10, 1], ["b", 0, 3, 10, 1]],
  "15831b7978154edd": [["a", 0, 0, 10, 1], ["b", 0, 1, 10, 1], ["c", 0, 2, 10, 1]],
  "72cab67ef88f7f5b": [["b", 2, 1, 3, 2], ["h", 7.5, 0, 2, 1]],
  "b911bacf28a1ff5d": [["m", 2, 0, 3, 1], ["k", 6, 1, 3, 1]],
  "9241b1be68c65688": [["o", 0, 0, 9, 3], ["i", 3, 1, 3, 1], ["n", 10, 0, 3, 1], ["k", 0, 4, 3, 1], ["f", 10, 2, 6, 1]],
  "79d9c911e6e5fe36": [["m", 0, 0, 3, 1], ["k", 6, 0, 3, 1]],
  "eb468915b3ffe91c": [["m", 0, 0, 4, 1], ["q", 6, 0, 4, 1]],
  "c69c0ca1ac48a110": [["w", 0, 0, 6, 1], ["c", 1, 0, 3, 1], ["p", 8, 0, 4, 1]],
  "f723f6744eea7eaa": [["o", 0, 0, 9, 3], ["i", 3, 1, 3, 1], ["n", 10, 0, 3, 1], ["k", 0, 4, 3, 1], ["s", 4, 4, 3, 1], ["f", 10, 2, 6, 1]],
  "ae1b636be6b7b1ca": [["s", 0, 0, 3, 1], ["a", 4, 0, 3, 1], ["b", 8, 0, 3, 1]],
  "c0ad117f3ac00a4f": [["d", 0, 0, 3, 1], ["i", 4, 0, 3, 1]],
  "a3c81b7bc0644958": [["g", 0, 0, 5, 1]],
  "7ac8ccd190476ab6": [["c", 0, 0, 10, 3], ["n", 2, 1, 3, 1]],
  "fa24a2485a009f57": [["track", 4, 0, 8, 1]],
  "fef6e10cf95a5330": [["card", 0, 0, 6, 1], ["ada", 0, 1, 6, 1], ["col", 0, 2, 6, 3]],
  "d38179ac90b472e6": [["v", 0, 0, 10, 3], ["m", 12, 0, 4, 1]],
  "33f6db260429794a": [["o", 0, 0, 10, 3], ["i", 2, 1, 3, 1], ["q", 11, 0, 9, 3], ["j", 14, 1, 3, 1]],
  "58df804403c92ec4": [["@0", 0, 0, 4, 1], ["v", 5, 0, 3, 1], ["@2", 10, 0, 3, 1], ["@3", 14, 0, 3, 1], ["w", 0, 2, 9, 1], ["@4/0", 0, 2, 3, 1]],
  "a4e7529d00fe3ba6": [["e", 4, 2, 2, 1]],
  "2b36ad269897d571": [["k", -1, 3, 4, 2], ["@1", 10, 0, 3, 1]],
  "a1182a6560fed431": [["l", 0, 0, 4, 1]],
  "c03baa09506bc196": [["a", 0, 0, 8, 1], ["list", 0, 1, 8, 1], ["w", 0, 2, 8, 1], ["@2/0", 0, 2, 8, 1]],
  "4c3e09d13f54d7d0": [["row", 0, 0, 4, 1]],
  "c8466d97459fb570": [["p", 0, 0, 30, 1]],
  "f3490b054a643169": [["b", 0, 0, 4, 1], ["c", 0, 1, 4, 1]],
  "fa82ed55fc1c45c4": [["b", 2, 1, 3, 2]],
  "9f0385003d77f08e": [["b", 0, 0, 10, 1]],
  "8a80d2ba88dcd651": [["cv", 0, 0, 10, 2], ["n", 0, 2, 10, 1]],
  "801f3fc0abb2920d": [["b", 0, 0, 10, 1], ["cv", 0, 1, 10, 1]],
  "60592d1c89621726": [["a", 0, 0, 3, 1], ["b", 3, 0, 3, 1]],
  "4f8d5a182d480c59": [["a", 0, 0, 3, 1], ["b", 3, 0, 3, 1], ["p", 12, 1, 3, 1]],
  "5fe890c8fd484ad6": [["a", 0, 0, 3, 1]],
  "8372be4975f0ecb2": [["h1", 0, 0, 10, 1], ["h2", 0, 1, 10, 1], ["h3", 0, 2, 10, 1]],
  "6e17bc4a24d81ba9": [["cv", 0, 0, 10, 2], ["@0/0", 4, 1, 3, 1], ["@1", 12, 3, 4, 1]],
  "42ac4fe7de3503d7": [["cv", 0, 0, 10, 2]],
  "6e066548ac7c4cee": [["a", 0, 0, 3, 1], ["b", 3, 0, 3, 1], ["mv", 10, 1, 5, 1]],
  "106ab7c050a04381": [["p", 0, 0, 10, 1]],
  "64c45ce4fe643571": [["a", 0, 0, 3, 1]],
  "65e8b45818c3a287": [["h", 0, 0, 6, 1]],
};

function element(surface: Surface, locator: string): Element {
  if (!locator.startsWith("@")) {
    const node = surface.byId(locator);
    assert.ok(node, `fixture element #${locator}`);
    return node;
  }
  let node = surface.body();
  for (const index of locator.slice(1).split("/")) {
    node = node?.childNodes.filter(isElement)[Number(index)];
  }
  assert.ok(node, `fixture element ${locator}`);
  return node;
}

export class VectorPointer {
  readonly #documents = new Map<string, string>();
  #point: { surface: string; x: number; y: number } | undefined;

  document(surface: string, payload: string): void {
    this.#documents.set(surface, createHash("sha256").update(payload).digest("hex").slice(0, 16));
  }

  prepare(host: Host, surface: Surface): void {
    for (const [locator, x, y, w, h] of this.#boxes(surface)) {
      const c = Math.floor(x), r = Math.floor(y);
      host.setArea(surface.name, element(surface, locator), {
        c, r, w: Math.ceil(x + w) - c, h: Math.ceil(y + h) - r,
      });
    }
  }

  move(host: Host, surface: string, at: string | [number, number]): void {
    const s = host.surface(surface);
    assert.ok(s, `pointer surface ${surface}`);
    if (typeof at === "string") {
      const box = this.#boxes(s).find(([locator]) => locator === at);
      assert.ok(box, `no border box for #${at}`);
      const [, c, r, w, h] = box;
      // A centre on a cell boundary belongs to the preceding cell.
      this.#point = { surface, x: c + w / 2 - 1e-9, y: r + h / 2 - 1e-9 };
    } else this.#point = { surface, x: at[0] + 0.5, y: at[1] + 0.5 };
  }

  leave(): void {
    this.#point = undefined;
  }

  hit(host: Host): PointerHit {
    if (!this.#point) return { x: 0, y: 0 };
    const { surface, x, y } = this.#point;
    const s = host.surface(surface);
    if (!s?.placed || s.detached) return { x, y };
    const { cols, rows = 0, window } = s.placement;
    const { x: left, y: top, w, h } = window ?? { x: 0, y: 0, w: cols, h: rows };
    if (x < left || y < top || x >= left + w || y >= top + h) return { x, y };
    const box = this.#boxes(s).findLast(([, c, r, width, height]) => x >= c && y >= r && x < c + width && y < r + height);
    return { surface, x, y, target: box ? element(s, box[0]) : undefined };
  }

  #boxes(s: Surface): readonly Box[] {
    const key = this.#documents.get(s.name);
    const layout = key === undefined ? undefined : boxes[key];
    assert.ok(layout, `no pointer fixture for ${s.name} (document ${key})`);
    return layout;
  }

  hasGeometry(s: Surface): boolean {
    const key = this.#documents.get(s.name);
    return key !== undefined && Object.hasOwn(boxes, key);
  }
}

// The sizing fixtures use a single block with a height specified in cell
// units. Read the current inline height/custom property or linked resource
// so that the host has to apply each command before measuring it.
export function vectorRows(host: Host, surface: Surface): number {
  const node = surface.body()?.childNodes.filter(isElement).find((el) => el.tagName !== "style" && el.tagName !== "link");
  const inline = attr(node, "style") ?? "";
  const height = /height:\s*calc\(\s*(?:(\d+(?:\.\d+)?)|var\(--n,\s*(\d+)\))\s*\*\s*var\(--hotty-cell-h\)\)/;
  const measured = height.exec(inline);
  if (measured?.[1]) return Math.ceil(Number(measured[1]));
  if (measured?.[2]) return Math.ceil(Number(styleProp(inline, "--n") ?? measured[2]));
  const link = find(surface.doc, (el) => isElement(el) && el.tagName === "link");
  const href = attr(link, "href");
  const resource = href?.startsWith("cid:") ? host.resource(href.slice(4)) : undefined;
  if (resource?.mime === "text/css") {
    const css = new TextDecoder().decode(resource.data);
    const rows = height.exec(css)?.[1];
    if (rows) return Math.ceil(Number(rows));
  }
  return 1;
}
