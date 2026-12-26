/**
 * Chase camera. The camera is placed relative to the car, never smoothed in world space: chasing a moving point with a
 * lag of 1/9 s left it v/9 behind, which at 100 km/h turned the intended 8.2 m into 11.1 m. What does lag is what a
 * camera on a boom would do: it drops back when the car pulls, closes in under braking, and swings through corners.
 */
import { Spring } from './suspension';

export class ChaseRig {
  yaw = 0;
  /** Metres added behind the car by acceleration (negative: braking brings the camera closer). */
  readonly surge = new Spring(5.5, 0.85);
  /** Radians the view leans into the corner ahead. */
  readonly lead = new Spring(4, 1);
  private speed = 0;
  private heading = 0;
  private started = false;

  /** Returns how far behind the car the camera sits. `back` is the distance for this view when standing still. */
  update(heading: number, speed: number, dt: number, back: number, preview = 0) {
    if (!this.started) (this.started = true), (this.yaw = heading), (this.heading = heading), (this.speed = speed);
    const h = Math.max(dt, 1e-3);
    // A reset or a server correction is not acceleration.
    const jump = Math.abs(speed - this.speed) > 12;
    const accel = jump ? 0 : clamp((speed - this.speed) / h, -16, 12);
    const yawRate = clamp(wrap(heading - this.heading) / h, -1.5, 1.5);
    this.speed = speed;
    this.heading = heading;
    this.surge.step(accel * (accel > 0 ? 0.07 : 0.055), dt);
    this.lead.step(speed > 3 ? yawRate * 0.16 : 0, dt);
    this.yaw += wrap(heading + preview - this.yaw) * (1 - Math.exp(-dt * 5));
    return back + Math.min(2.6, speed * 0.05) + this.surge.value;
  }
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
