import { deEnds, feature, nearestEdge, wrapAngle, type WorldMap, type WorldState, type CrewView, type RoadReport } from '@redline/shared';
type Point = { x: number; z: number };
export type CarPos = Point & { h: number; cs: string; cp: number };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
/** Seconds a hazard is worth avoiding when the Captain asks for the safest road. */
const HAZARD = { water: 45, hump: 6, patch: 9 };
/** What drivers really manage in heavy rain, against the limit. */
const RAIN_PACE = 0.82;
// Reverse, multi-source Dijkstra. Cache a tree per destination, weather revision and preference.
// Cost to either end of an edge includes travel along the edge. Never route backwards on a one-way.
export function routePlanner(map: WorldMap) {
  const net = map.net;
  const incoming = net.nodes.map(() => [] as number[]);
  for (const row of net.out) for (const de of row) incoming[deEnds(net, de).to.id]!.push(de);
  const trees = new Map<string, ReturnType<typeof tree>>();
  function tree(goal: Point, mode: CrewView['course'], ws?: WorldState | null, traffic?: RoadReport) {
    const blocked = new Set(ws?.closures.flatMap((x) => x.edges));
    const slow = new Map<number, number>();
    for (const x of ws?.slowRoads ?? []) for (const e of x.edges) slow.set(e, x.mul);
    for (const [e, share] of traffic?.slow ?? []) slow.set(e, (slow.get(e) ?? 1) * share);
    const pace = ws?.rain ? RAIN_PACE : 1;
    const hazards = (id: number) => {
      const kind = feature(net, id)?.kind;
      return kind && (kind !== 'water' || ws?.rain) ? HAZARD[kind as keyof typeof HAZARD] / net.edges[id]!.length : 0;
    };
    // Seconds per metre, except for the shortest road. The safe one counts queues twice and adds what lies on the road.
    const cost = (id: number) => {
      if (mode === 'Short') return 1;
      const share = slow.get(id) ?? 1;
      const time = 1 / (net.edges[id]!.speedLimit * share * pace);
      return mode === 'Safe' ? time / share + hazards(id) : time;
    };
    const scores = new Float64Array(net.nodes.length).fill(Infinity);
    const next = new Int32Array(net.nodes.length).fill(-1);
    const heap: { n: number; v: number }[] = [];
    function push(n: number, v: number, de: number) {
      if (scores[n]! <= v) return;
      scores[n] = v;
      next[n] = de;
      let i = heap.length;
      while (i > 0) {
        const j = (i - 1) >> 1;
        if (heap[j]!.v <= v) break;
        heap[i] = heap[j]!;
        i = j;
      }
      heap[i] = { n, v };
    }
    const edge = nearestEdge(net, goal.x, goal.z).edge;
    const dest = net.edges[edge];
    if (dest && !blocked.has(edge)) {
      push(dest.a, dist(net.nodes[dest.a]!, goal) * cost(edge), -1);
      if (!dest.oneway) push(dest.b, dist(net.nodes[dest.b]!, goal) * cost(edge), -1);
    }
    while (heap.length) {
      const { n, v } = heap[0]!,
        last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        while (2 * i + 1 < heap.length) {
          let j = 2 * i + 1;
          if (j + 1 < heap.length && heap[j + 1]!.v < heap[j]!.v) j++;
          if (last.v <= heap[j]!.v) break;
          heap[i] = heap[j]!;
          i = j;
        }
        heap[i] = last;
      }
      if (v !== scores[n]) continue;
      for (const de of incoming[n]!) {
        const id = de >> 1;
        if (!blocked.has(id)) push(deEnds(net, de).from.id, v + net.edges[id]!.length * cost(id), de);
      }
    }
    return { scores, next, cost, edge, blocked, slow, pace };
  }
  return (car: CarPos, mode: CrewView['course'], ws?: WorldState | null, traffic?: RoadReport) => {
    const station = mode === 'Station' ? [...map.stations].sort((a, b) => dist(car, a) - dist(car, b))[0] : null;
    const cp = map.courses[car.cs]?.checkpoints[car.cp];
    const goal = station ?? cp ?? map.destination;
    const label =
      station?.name ?? (cp ? 'Checkpoint ' + (car.cp + 1) + '/' + map.courses[car.cs]!.checkpoints.length : 'Gate');
    const key = [mode, goal.x, goal.z, ws?.rev, traffic?.rev].join('/');
    if (!trees.has(key)) {
      if (trees.size >= 6) trees.delete(trees.keys().next().value!);
      trees.set(key, tree(goal, mode, ws, traffic));
    }
    const { scores, next, cost, edge, blocked, slow, pace } = trees.get(key)!;
    const near = nearestEdge(net, car.x, car.z),
      e = net.edges[near.edge];
    if (!e || blocked.has(e.id)) return null;
    let queues = 0,
      water = 0;
    const note = (id: number) => {
      if ((slow.get(id) ?? 1) < 0.55) queues++;
      if (ws?.rain && feature(net, id)?.kind === 'water') water++;
    };
    const points: Point[] = [car],
      limits: number[] = [];
    let n = e.b;
    const score = (i: number) => scores[i]! + dist(car, net.nodes[i]!) * cost(e.id);
    if (!e.oneway && score(e.a) < score(n)) n = e.a;
    if (e.id !== edge || (e.oneway && near.t > nearestEdge(net, goal.x, goal.z).t)) {
      if (!Number.isFinite(score(n))) return null;
      points.push(net.nodes[n]!);
      limits.push(e.speedLimit * (slow.get(e.id) ?? 1));
      while (next[n]! >= 0 && points.length <= net.nodes.length) {
        const de = next[n]!,
          id = de >> 1;
        n = deEnds(net, de).to.id;
        points.push(net.nodes[n]!);
        note(id);
        limits.push(net.edges[id]!.speedLimit * (slow.get(id) ?? 1));
      }
    }
    points.push(goal);
    limits.push(net.edges[edge]?.speedLimit ?? 12);
    let metres = 0,
      seconds = 0,
      turn = '',
      at = 0,
      heading = car.h;
    let aim: Point = goal;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!,
        length = dist(a, b);
      if (metres < 22) aim = b;
      const h = Math.atan2(b.x - a.x, b.z - a.z);
      const delta = wrapAngle(h - heading);
      if (length > 4 && !turn && Math.abs(delta) > 0.62) {
        turn = Math.abs(delta) > 2.55 ? 'Turn back' : delta > 0 ? 'Right' : 'Left';
        at = metres;
      }
      if (length > 4) heading = h;
      metres += length;
      seconds += length / (limits[i - 1]! * pace);
    }
    return {
      points,
      label,
      metres: Math.round(metres),
      queues,
      water,
      minutes: Math.max(1, Math.ceil(seconds / 60)),
      fuel: Math.ceil(metres * 0.003),
      cue: turn ? turn + (at < 18 ? ' now' : ' in ' + Math.round(at) + ' m') : 'Straight',
      angle: wrapAngle(Math.atan2(aim.x - car.x, aim.z - car.z) - car.h),
    };
  };
}
