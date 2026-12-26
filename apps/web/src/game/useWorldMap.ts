import { useEffect, useState } from 'react';
import { testMap, type MapId, type WorldMap } from '@redline/shared';

/** Load the map the server announced. The Chennai data loads on demand. */
export function useWorldMap(id: MapId | undefined): WorldMap | null {
  const [map, setMap] = useState<WorldMap | null>(id === 'test' ? testMap() : null);
  useEffect(() => {
    let alive = true;
    if (id === 'test') setMap(testMap());
    else if (id === 'chennai') void import('@redline/shared/map/chennai').then((m) => alive && setMap(m.chennaiMap()));
    return () => {
      alive = false;
    };
  }, [id]);
  return map;
}
