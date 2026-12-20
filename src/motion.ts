// Motion stages and cells surfaces (SPEC §5.6): a program describes how its
// views are arranged and where each gesture takes them, and the host moves
// them itself.

/** Left, top, width and height, in CSS pixels from the stage's top left. */
export type Rect = readonly [x: number, y: number, w: number, h: number];

/** Where a stage's world is seen from: a point (u, v) of it is at x + k·u, y + k·v of the stage. k is from 0.035 to 1.5. */
export type Camera = readonly [x: number, y: number, k: number];

/**
 * What the user's gestures on a view ask for, each an action's name (SPEC
 * §9.12). An action with a destination in {@link Plan.routes} is shown as
 * the gesture goes; the program hears a motion event once it commits.
 */
export interface Hit {
  /** A click, or a tap without a drag. */
  tap?: string;
  /** A drag, or a scroll of the content, each way. */
  left?: string;
  right?: string;
  up?: string;
  down?: string;
  /** The pointer over the view: the destination's views are shown over the pose, and no event comes. */
  tip?: string;
  /** The view carried to another that has reorder too: the event's `drop()` is that one's. */
  reorder?: string;
  /** A divider: its destinations are the name with `L` and with `R` after it, and the event has the name alone. */
  resize?: string;
}

/** A view of a source, or of the terminal's own cells, on a stage (SPEC §5.6). */
export interface StageView {
  /** Its name, one of a kind in its pose: a view of the same name in another pose is this one, moved. */
  id: string;
  /** Where it is. Required but with `cells`, whose placement says. */
  r?: Rect;
  /** The source it shows, stretched to `r` (`source`). */
  src?: string;
  /** The placed cells surface it shows live (`cells`): one view at most, and none in a destination. */
  cells?: string;
  /** The part of the stage it shows in. */
  clip?: Rect;
  /** Its opacity, from 0 to 1; 1 when absent. */
  alpha?: number;
  /** `r` is in the world, seen through the pose's camera. */
  world?: boolean;
  /** The group it scrolls with, up and down under its clip. */
  scroll?: string;
  hit?: Hit;
}

/** An arrangement of views, from the back to the front (SPEC §5.6). */
export interface Pose {
  views: readonly StageView[];
  /** Where the world is seen from: the user pans and zooms it. */
  camera?: Camera;
}

/** Where an action takes the views (SPEC §5.6). */
export interface Destination extends Pose {
  /** How far the views that are in one pose only slide, across and down; they fade without it. */
  shift?: readonly [dx: number, dy: number];
  /** The CSS pixels of a gesture that go all the way there: 140 when absent. */
  distance?: number;
  /** The CSS pixels a gesture commits from when it is let go: 42 when absent. */
  threshold?: number;
}

/** What a stage shows, and where the user can take it (SPEC §5.6). */
export interface Plan extends Pose {
  /** Goes up with each plan of a placement: an event names the plan it came from. */
  rev: number;
  /** How long the move from the plan before takes, in milliseconds from 0 to 2000: 300 when absent. */
  ms?: number;
  /** As a destination's, for that move. */
  shift?: readonly [dx: number, dy: number];
  /** Where each action goes, by its name. */
  routes?: Readonly<Record<string, Destination>>;
  /** The action of the motion event this answers: the host has shown its move already, and settles here. */
  ack?: string;
  /** The action for zooming out. */
  reveal?: string;
}
