import { Suspense, lazy } from 'react';
import { useWorldMap } from '../game/useWorldMap';

const TestDrive = lazy(() => import('../game/TestDrive'));

/**
 * /test-drive — offline visual-quality checkpoint on a real city map (never touches the event).
 * `?map=coimbatore` drives the Coimbatore edition; `&course=<start code>` picks which course's final approach.
 */
export function TestDrivePage() {
  const city = new URLSearchParams(location.search).get('map') === 'coimbatore' ? 'coimbatore' : 'chennai';
  const map = useWorldMap(city);
  if (!map) return <div className="page narrow">Loading {city === 'coimbatore' ? 'Coimbatore' : 'Chennai'}…</div>;
  return (
    <Suspense fallback={<div className="page narrow">Loading renderer…</div>}>
      <TestDrive map={map} />
    </Suspense>
  );
}
