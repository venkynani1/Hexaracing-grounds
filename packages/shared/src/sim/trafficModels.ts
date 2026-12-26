/**
 * The traffic models (50 everyday ones and an ambulance): what each one is and its real size in metres. Shared, so the model a phone draws is exactly
 * the outline the server collides with. A vehicle's model follows from its id: nothing extra is sent or stored.
 */
import type { TrafficType } from './traffic';

export interface TrafficModel {
  key: string;
  length: number;
  width: number;
}
const m = (key: string, length: number, width: number): TrafficModel => ({ key, length, width });

export const TRAFFIC_MODELS: Record<TrafficType, readonly TrafficModel[]> = {
  car: [
    // hatchbacks
    m('hatch-city', 3.45, 1.52),
    m('hatch-tall', 3.66, 1.62),
    m('hatch-family', 3.84, 1.73),
    m('hatch-sport', 3.98, 1.75),
    m('hatch-crossover', 3.99, 1.76),
    m('hatch-old', 3.34, 1.44),
    // sedans
    m('sedan-compact', 3.99, 1.69),
    m('sedan-mid', 4.42, 1.73),
    m('sedan-executive', 4.67, 1.8),
    m('sedan-taxi', 3.99, 1.69),
    m('sedan-classic', 4.32, 1.66),
    // SUVs
    m('suv-compact', 3.99, 1.79),
    m('suv-mid', 4.33, 1.79),
    m('suv-ladder', 4.46, 1.82),
    m('suv-full', 4.8, 1.86),
    m('suv-offroad', 3.99, 1.82),
    // vans and people-carriers
    m('van-carrier', 4.74, 1.83),
    m('van-taxi', 4.74, 1.83),
    m('van-micro', 3.68, 1.48),
    m('van-delivery', 4.4, 1.7),
  ],
  motorcycle: [
    m('bike-commuter', 2.0, 0.76),
    m('bike-commuter-pillion', 2.02, 0.76),
    m('bike-classic', 2.16, 0.8),
    m('bike-sport', 2.0, 0.76),
    m('bike-naked', 2.02, 0.78),
    m('bike-cruiser', 2.18, 0.8),
    m('bike-delivery', 2.04, 0.78),
    m('bike-moped', 1.86, 0.72),
    m('scooter-family', 1.83, 0.7),
    m('scooter-family-pillion', 1.83, 0.7),
    m('scooter-retro', 1.77, 0.7),
    m('scooter-sport', 1.86, 0.7),
    m('scooter-electric', 1.8, 0.7),
  ],
  bus: [
    m('bus-city', 11, 2.5),
    m('bus-city-lowfloor', 11.4, 2.5),
    m('bus-city-deluxe', 11, 2.5),
    m('bus-city-small', 7.6, 2.2),
    m('bus-private-coach', 11.6, 2.5),
    m('bus-private-staff', 9.6, 2.4),
    m('bus-private-mini', 6.9, 2.1),
  ],
  truck: [
    m('truck-slatted', 9, 2.4),
    m('truck-container', 9.2, 2.44),
    m('truck-tipper', 7.1, 2.4),
    m('truck-water', 7.3, 2.35),
    m('truck-box', 5.6, 1.95),
    m('truck-mini', 3.8, 1.5),
  ],
  auto: [m('auto-petrol', 2.64, 1.3), m('auto-cng', 2.64, 1.3), m('auto-share', 2.88, 1.35), m('auto-goods', 2.86, 1.35)],
  ambulance: [m('ambulance', 5.4, 1.9)],
};

/** Which model of its type vehicle `id` is. Consecutive ids are spread so neighbours differ. */
export function modelIndex(type: TrafficType, id: number): number {
  const h = Math.imul(id ^ (id >>> 7), 0x9e3779b1) >>> 0;
  return (h >>> 8) % TRAFFIC_MODELS[type].length;
}
export function modelOf(type: TrafficType, id: number): TrafficModel {
  return TRAFFIC_MODELS[type][modelIndex(type, id)]!;
}
