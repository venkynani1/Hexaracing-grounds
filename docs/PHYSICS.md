# How the cars drive

One model (`packages/shared/src/sim/vehicle.ts`) runs on the server, in client prediction and in both practice modes.

## Workshop settings

The Engineer can change tyre pressure, final drive and springs (`SETUP` in `packages/shared/src/crew.ts`). The sizes of the
effects are game balance, not measurements. Directions follow real cars: higher pressure resists aquaplaning, lower pressure
grips better in the dry and rolls less freely, a shorter final drive helps at speed but changes gear more in town, soft springs
swallow breakers and lean more. `crew.test.ts` checks that each setting wins somewhere and loses elsewhere.

## Real figures it aims for

| | Published figure | Game (all four cars) |
|---|---|---|
| 100–0 km/h, dry | 32.6–38.9 m, 52 summer tyres, 225/40 R18 [1] | 32.5–34.3 m |
| 100–0 km/h, wet | 80–0 km/h in 27.4–43.6 m on the same tyres [1], which is about 43–68 m from 100 km/h at the same grip | 42.5–44.7 m |
| Cornering | 1.10 g for a Mustang Mach 1 on a test track [2]; set lower here for road tyres on public roads | 0.8–0.95 g |
| Acceleration | 0–60 mph in 4.1 s, same car [2] | 0–100 km/h in 5.2–6 s, kept close to the earlier game balance |
| Torque curve | 529 Nm at 4,900 rpm, 338 kW at 7,250 rpm [3] | Vortex GT: same peak and the same fall-off |

[1] tyrereviews.com, 2025 Summer Tyre Test Shootout. [2] edmunds.com, 2021 Ford Mustang Mach 1 track test.
[3] auto-motor-und-sport.de, technical data. The wet figure from 100 km/h is our own conversion, not a published test.
Gear ratios are our own: closer together than that car's (3.66 to 0.65) so that all six are used below 140 km/h.

## What is modelled

- Two axles with their own load, grip and slip angle. Braking moves weight forward, power moves it back.
- Each tyre has one budget for slowing, pulling and turning (friction ellipse); past about 8° of slip it lets go gently.
- Automatic six-speed gearbox, torque curve, 0.16 s gear changes, kick-down, engine braking.
- ABS, traction control and stability control. The handbrake switches stability control off.
- Steering asks for a share of the tyres' limit, so half lock is half the turn at any speed (matters on a phone).
- Rain ×0.75 grip, off-road ×0.6, standing water ×0.58. Worn tyres lose up to 30 %.

Not modelled: left-to-right weight shift, tyre temperature and pressure, suspension travel in the physics (it is drawn only).

## The cars

| Car | Drive | Character |
|---|---|---|
| Vortex GT | rear | balanced, needs revs |
| Thunder RS | rear | strong from low revs, the tail moves first |
| Phantom X | rear, mid engine | quickest to turn in |
| Titan XR | all four | calm, strongest launch in the wet, most durable |

Same top speed. Course times on the seven routes differ by at most 0.3 % between cars (`driveReference`), and by under 1 %
from the times stored in the map, so checkpoints and routes did not need to change. `fairness.perf.test.ts` enforces this.
