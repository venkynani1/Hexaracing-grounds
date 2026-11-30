import { useEffect, useState } from 'react';
import { testMap, type MapId, type WorldMap } from '@redline/shared';

/** Load the map the server announced. Each city (~0.8–0.9 MB of ODbL-derived data) is its own lazy chunk. */
export function useWorldMap(id: MapId | undefined): WorldMap | null {
  const [map, setMap] = useState<WorldMap | null>(id === 'test' ? testMap() : null);
  useEffect(() => {
    let alive = true;
    if (id === 'test') setMap(testMap());
    else if (id === 'chennai') void import('@redline/shared/map/chennai').then((m) => alive && setMap(m.chennaiMap()));
    else if (id === 'coimbatore') void import('@redline/shared/map/coimbatore').then((m) => alive && setMap(m.coimbatoreMap()));
    return () => {
      alive = false;
    };
  }, [id]);
  return map;
}
