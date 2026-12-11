/**
 * Story chapters (Phase 9) — a short scripted arc built from the same
 * objective schema as generated missions, so MissionSystem runs them
 * through the identical objective runner. Chapters unlock sequentially;
 * completing one advances the story. Builders return null when their
 * prerequisites are missing (e.g. no designated garages in this world),
 * in which case MissionSystem falls through to generated missions.
 */

const reach = (spot, label, radius) => ({ kind: 'reach', x: spot.x, y: spot.y, label, ...(radius ? { radius } : {}) });

export const STORY_CHAPTERS = [
  {
    id: 'first_wheels', title: 'First Wheels', reward: 150, timeLimit: null,
    description: 'Drive to a garage and get your bearings.',
    build(ctx, h) {
      const g = h.nearestLocation('garage', ctx.player.x, ctx.player.y);
      if (!g) return null;
      return { objectives: [reach(g.entrance, `Reach ${g.name}`)] };
    },
  },
  {
    id: 'fuel_money', title: 'Fuel Money', reward: 200, timeLimit: null,
    description: 'Fuel up to at least 90% at a gas station.',
    build(ctx, h) {
      const g = h.nearestLocation('gas', ctx.player.x, ctx.player.y);
      if (!g) return null;
      return {
        objectives: [
          reach(g.entrance, `Reach ${g.name}`),
          { kind: 'fuel', minFuel: 90, label: 'Refuel the tank' },
        ],
      };
    },
  },
  {
    id: 'downtown_courier', title: 'Downtown Courier', reward: 320, timeLimit: 150,
    description: 'Cross downtown, then head back to residential.',
    build(ctx, h) {
      const a = h.roadSpotInDistrict('downtown', ctx.player.x, ctx.player.y, 700, 2600);
      const b = a && h.roadSpotInDistrict('residential', a.x, a.y, 900, 3000);
      if (!a || !b) return null;
      return { objectives: [reach(a, 'Reach Downtown'), reach(b, 'Deliver to Residential')] };
    },
  },
  {
    id: 'beach_run', title: 'Beach Run', reward: 280, timeLimit: 180,
    description: 'Hit the shoreline, then cruise through the park.',
    build(ctx, h) {
      const a = h.roadSpotInDistrict('beach', ctx.player.x, ctx.player.y, 900, 3200);
      const b = a && h.roadSpotInDistrict('park', a.x, a.y, 900, 3200);
      if (!a || !b) return null;
      return { objectives: [reach(a, 'Reach Sunset Beach'), reach(b, 'Reach Greenhaven Park')] };
    },
  },
  {
    id: 'wheels_of_yours', title: 'Wheels of Your Own', reward: 350, timeLimit: null,
    description: 'Visit a dealership and buy a vehicle of your own.',
    build(ctx, h) {
      const d = h.nearestLocation('dealership', ctx.player.x, ctx.player.y);
      if (!d) return null;
      return {
        objectives: [
          reach(d.entrance, `Reach ${d.name}`),
          { kind: 'ownVehicle', baseline: ctx.ownedCount || 0, label: 'Buy a vehicle' },
        ],
      };
    },
  },
  {
    id: 'grand_tour', title: "The King's Route", reward: 800, timeLimit: 420,
    description: 'Tour downtown, the beach and the docks in one run.',
    build() {
      return {
        objectives: [
          { kind: 'district', district: 'downtown', label: 'Enter Downtown' },
          { kind: 'district', district: 'beach', label: 'Reach Sunset Beach' },
          { kind: 'district', district: 'industrial', label: 'Reach the Dockyards' },
        ],
      };
    },
  },
];
