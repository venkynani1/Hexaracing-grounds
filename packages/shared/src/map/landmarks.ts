import type { WorldMap } from './types';
import { deEnds } from '../sim/road';
// Metres in the scaled Chennai graph. Fit footprints on the public-road side of each site.
// Facing is local -Z. Artwork and vehicle collision share these dimensions.
export const LANDMARKS = [
  { id: 'central', name: 'Chennai Central', x: 5319, z: 24265, w: 104, d: 24, h: 15, rot: -0.1 },
  { id: 'marina', name: 'Marina Lighthouse', x: 5787, z: 20231, w: 12, d: 12, h: 46, rot: 0 },
  { id: 'tidel', name: 'TIDEL Park', x: 2940, z: 15501, w: 154, d: 78, h: 51, rot: -1.33 },
] as const;
// Directed approach edges link back into the full Chennai Central course. Validate the
// join so a future OSM rebuild cannot send a player down an unrelated road.
export function scenicRoute(map: WorldMap, place: string | null) {
  const main = map.courses.chennai_central;
  if (!main) return;
  const link =
    place === 'central'
      ? { via: [20922, 24338, 37726, 31792, 37728, 37730, 20790, 20792], join: 20794, offset: 96 }
      : place === 'marina'
        ? { via: [42608, 49220, 49222, 42606], join: 43386, offset: 9 }
        : place === 'tidel'
          ? { via: [], join: 40776, offset: 45 }
          : null;
  if (!link) return;
  const index = main.des.indexOf(link.join);
  if (index < 0) return;
  const des = link.via.concat(main.des.slice(index));
  if (
    des.some(
      (d, i) =>
        !map.net.edges[d >> 1] ||
        (d & 1 && map.net.edges[d >> 1]!.oneway) ||
        (i > 0 && deEnds(map.net, des[i - 1]!).to.id !== deEnds(map.net, d).from.id),
    )
  )
    return;
  return { des, offset: link.offset };
}
