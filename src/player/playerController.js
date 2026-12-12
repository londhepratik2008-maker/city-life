import { PlayerCharacter, PlayerMode } from './playerCharacter.js';
import { findInteractable, doorPoints, vehicleName, vehiclePlate } from './interactions.js';

/**
 * PlayerController (Phase 7) — owns the driving <-> on-foot mode machine.
 *
 * Three distinct actors, deliberately NOT merged:
 *  - PlayerCar  : your car, arcade VehiclePhysics (unchanged).
 *  - TrafficVehicle (possessed): a civilian car you climb into. Instead of
 *    re-implementing its AI as a player driver, the PlayerCar physics body
 *    is teleported onto it and the traffic vehicle is synced to the player
 *    car every frame (marked playerControlled so TrafficSimulation /
 *    TrafficManager skip it, and excluded from the render traffic list).
 *    Every downstream system (camera, HUD, police, missions, racing)
 *    keeps talking to PlayerCar exactly as before. On exit, state is
 *    written back into the TrafficVehicle and its AI resumes.
 *  - PlayerCharacter: the on-foot avatar (separate controller/file).
 *
 * Game calls update() once per frame and reads mode / focal / prompt /
 * possessedVehicle / shopOpen. Interaction effects that belong to other
 * systems (toasts, economy, wanted) arrive via hooks.
 */

const MAX_EXIT_SPEED = 40; // px/s — must be crawling to climb out
const MAX_ENTER_SPEED = 45; // px/s — traffic cars must be (near-)stopped

export class PlayerController {
  constructor(world, playerCar, hooks = {}) {
    this.world = world;
    this.car = playerCar;
    this.character = new PlayerCharacter(world);
    this.mode = PlayerMode.DRIVING;
    this.possessed = null; // TrafficVehicle currently possessed, or null (own car)
    this.prompt = null; // current interactable (on foot only)
    this.shopOpen = false;
    this._interactLatch = false; // one-frame guard so closing a shop with E does not reopen it
    this.hooks = hooks; // { onToast(text,dur), onShopOpen(building), onEnterVehicle(v), onExitVehicle(v), onBuildingEnter(b), onStationEnter() }
    this._ctx = { enterableVehicles: [], lockedVehicles: [], wreckVehicles: [] };
    this._lastInteractable = null;
  }

  get onFoot() { return this.mode === PlayerMode.ON_FOOT; }
  get driving() { return this.mode === PlayerMode.DRIVING; }

  /** Camera/HUD focal entity: car while driving, character while on foot. */
  get focal() { return this.onFoot ? this.character : this.car; }

  /** Current vehicle label/plate for HUD/debug ("Your Car · YOU-001"). */
  get vehicleIdLabel() {
    if (this.possessed) return `${vehicleName(this.possessed)} · ${vehiclePlate(this.possessed)}`;
    if (this.driving) return 'Your Car · YOU-001';
    return null;
  }

  parkCar() {
    // Zero the physics body in place so the parked car stays where left.
    const p = this.car.physics;
    p.speed = 0; p.vx = 0; p.vy = 0; p.lateralSpeed = 0; p.totalSpeed = 0;
    if (typeof p.placeAt === 'function') p.placeAt(this.car.x, this.car.y, this.car.angle);
  }

  /** Per-frame: ctx = { enterableVehicles, lockedVehicles, wreckVehicles, blockers } */
  update(dt, input, ctx = {}) {
    this._ctx = ctx;
    if (this.shopOpen) {
      this.prompt = null;
      return; // world keeps simulating; character waits at the shop door
    }
    if (this.driving) {
      this.prompt = null;
      if (input && input.wasPressed && input.wasPressed('interact')) this.exitVehicle();
      return;
    }
    // On foot: move, collide, then (re)target interactions.
    this.character.update(dt, input, ctx.blockers || []);
    this.prompt = findInteractable(this.world, {
      px: this.character.x,
      py: this.character.y,
      ownCar: this.possessed ? null : this.car, // possessed car can't be driving target (we're outside it; actually it IS enterable again below via enterable list)
      enterableVehicles: this._enterableNow(ctx.enterableVehicles || []),
      lockedVehicles: ctx.lockedVehicles || [],
      wreckVehicles: ctx.wreckVehicles || [],
    });
    if (input && input.wasPressed && input.wasPressed('interact') && this.prompt && !this._interactLatch) {
      this.interact(this.prompt);
    }
    this._interactLatch = false; // latch only suppresses the frame it was set on
  }

  _enterableNow(list) {
    // A possessed-and-exited car is listed by Game as enterable; a car we
    // are currently associated with while ON FOOT is simply parked.
    return list.filter((v) => Math.abs(v.speed || 0) <= MAX_ENTER_SPEED);
  }

  /** Sync the possessed TrafficVehicle onto the PlayerCar body (driving). */
  syncPossessed() {
    const v = this.possessed;
    if (!v) return;
    v.x = this.car.x;
    v.y = this.car.y;
    v.angle = this.car.angle;
    v.speed = this.car.speed;
    v.throttle = this.car.throttle ? 1 : 0;
    v.brake = this.car.braking ? 1 : 0;
  }

  exitVehicle() {
    if (this.driving && Math.abs(this.car.speed || 0) > MAX_EXIT_SPEED) {
      this.hooks.onToast?.('SLOW DOWN TO GET OUT', 1.4);
      return false;
    }
    const carX = this.car.x;
    const carY = this.car.y;
    const angle = this.car.angle;
    const hw = this.possessed ? (this.possessed.halfWidth ?? 12) : 12;
    const hl = this.possessed ? (this.possessed.halfLength ?? 21) : 23;
    const fake = { x: carX, y: carY, angle, halfWidth: hw, halfLength: hl };
    let spot = null;
    for (const d of doorPoints(fake, hw, carX, carY)) {
      // First door point (in distance order from the car centre, i.e. the
      // two sides first, near-equal) that is standable tile-wise wins.
      if (this.character.canStand(d.x, d.y)) { spot = d; break; }
    }
    if (!spot) {
      // Spiral search for the nearest standable pixel around the car.
      outer:
      for (let r = 20; r <= 90; r += 10) {
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
          const x = carX + Math.cos(a) * r;
          const y = carY + Math.sin(a) * r;
          if (this.character.canStand(x, y)) { spot = { x, y }; break outer; }
        }
      }
    }
    if (!spot) {
      this.hooks.onToast?.('NO ROOM TO GET OUT HERE', 1.6);
      return false;
    }

    // Hand the physical footprint back before parking the body.
    const leaving = this.possessed;
    this.parkCar();
    if (leaving) this._releasePossessed(leaving);

    this.character.placeAt(spot.x, spot.y, angle);
    // Face the vehicle we just left.
    this.character.angle = Math.atan2(carX - spot.x, -(carY - spot.y));
    this.mode = PlayerMode.ON_FOOT;
    this.hooks.onExitVehicle?.(leaving);
    this.hooks.onToast?.(leaving ? `LEFT ${vehicleName(leaving).toUpperCase()} · ${vehiclePlate(leaving)}` : 'ON FOOT — E TO ENTER A VEHICLE', 1.8);
    return true;
  }

  _releasePossessed(v) {
    v.x = this.car.x;
    v.y = this.car.y;
    v.angle = this.car.angle;
    v.speed = 0;
    v.throttle = 0;
    v.brake = 1;
    v.state = 'stopped';
    v.playerControlled = false;
    v.collided = false;
    // Restore the standard player-car body size for your own car.
    this.car.physics.body.width = 25;
    this.car.physics.body.length = 46;
    this.possessed = null;
    // Resume AI navigation from where it was left.
    const fx = Math.sin(v.angle);
    const fy = -Math.cos(v.angle);
    v.headingIndex = Math.abs(fx) > Math.abs(fy)
      ? (fx >= 0 ? 1 : 3)
      : (fy >= 0 ? 2 : 0);
    v.route = [];
    v.routeIndex = 0;
    v.routePending = false;
    v._turnPath = null;
    v._stuckTimer = 0;
    v._initTargetTile(this.world);
    if (v._storageId) {
      // Phase 10: owned vehicles stay parked where you left them.
      v._parkedOwned = true;
      v.targetSpeed = 0;
      v.state = 'stopped';
    } else {
      v.targetSpeed = v.maxSpeed ?? 90;
      v.state = 'cruise';
    }
    // Return your own car to where it was parked when you climbed into
    // this one. Without this, exiting a stolen car also left your red
    // car sitting at the exit spot (teleport/duplication artifact).
    if (this._possessReturnSpot) {
      const s = this._possessReturnSpot;
      this._possessReturnSpot = null;
      this.car.placeAt(s.x, s.y, s.angle);
    }
  }

  enterVehicle(target) {
    if (!target) return false;
    if (target.kind === 'ownCar') {
      this.possessed = null;
      this.mode = PlayerMode.DRIVING;
      this.hooks.onEnterVehicle?.(null);
      this.hooks.onToast?.('YOUR CAR · YOU-001', 1.4);
      return true;
    }
    const v = target.vehicle;
    if (!v || v.playerControlled) return false;
    // Possess: PlayerCar physics takes over this car's body. Remember
    // where your own car is parked so it can be restored on exit.
    this._possessReturnSpot = { x: this.car.x, y: this.car.y, angle: this.car.angle };
    this.possessed = v;
    v.playerControlled = true;
    v._parkedOwned = false; // Phase 10: entering wakes the owned car up
    v.speed = 0;
    v.parkedByPlayer = true;
    this.car.physics.body.width = (v.halfWidth ?? 11) * 2;
    this.car.physics.body.length = (v.halfLength ?? 21) * 2;
    this.car.placeAt(v.x, v.y, v.angle);
    this.mode = PlayerMode.DRIVING;
    this.hooks.onEnterVehicle?.(v);
    this.hooks.onToast?.(`${vehicleName(v).toUpperCase()} · ${vehiclePlate(v)}`, 1.6);
    return true;
  }

  interact(target) {
    if (!target) return false;
    switch (target.kind) {
      case 'ownCar':
      case 'vehicle':
        return this.enterVehicle(target);
      case 'lockedVehicle':
        this.hooks.onToast?.('LOCKED — NOT THIS ONE', 1.5);
        return false;
      case 'wreck':
        this.hooks.onToast?.('WRECKED — IT IS NOT GOING ANYWHERE', 1.6);
        return false;
      case 'shop':
        this.shopOpen = true;
        this.hooks.onShopOpen?.(target.building);
        return true;
      case 'gas':
      case 'garage':
      case 'hospital':
      case 'restaurant':
      case 'dealership':
      case 'safehouse':
      case 'parking':
      case 'station':
      case 'busStop':
      case 'railStation':
      case 'subwayEntrance':
        // Phase 8 functional locations: freeze the actor and let Game
        // open the location panel for this target.
        this.shopOpen = true;
        if (this.hooks.onLocation) this.hooks.onLocation(target);
        else if (target.kind === 'station') this.hooks.onStationEnter?.();
        return true;
      case 'building':
        this.hooks.onBuildingEnter?.(target.building);
        return true;
      default:
        return false;
    }
  }

  closeShop() {
    this.shopOpen = false;
    this._interactLatch = true;
  }

  /** R (on foot): walk back to the parked/possessed car. */
  resetOnFootToVehicle() {
    const spot = this._doorSpot(this.car.x, this.car.y, this.car.angle,
      this.possessed ? (this.possessed.halfWidth ?? 12) : 12,
      this.possessed ? (this.possessed.halfLength ?? 21) : 23);
    if (spot) this.character.placeAt(spot.x, spot.y, this.car.angle);
  }

  _doorSpot(cx, cy, angle, hw, hl) {
    const fake = { x: cx, y: cy, angle, halfWidth: hw, halfLength: hl };
    for (const d of doorPoints(fake, hw, cx, cy)) {
      if (this.character.canStand(d.x, d.y)) return d;
    }
    return null;
  }

  teleportCharacter(x, y, angle) {
    this.character.placeAt(x, y, angle);
  }

  /** Debug/test snapshot. */
  getState() {
    return {
      mode: this.mode,
      onFoot: this.onFoot,
      possessedId: this.possessed ? this.possessed.id : null,
      vehicleLabel: this.vehicleIdLabel,
      character: {
        x: Math.round(this.character.x), y: Math.round(this.character.y),
        speed: Math.round(this.character.speed),
        moving: this.character.moving, running: this.character.running,
        angle: Math.round(this.character.angle * 180 / Math.PI),
      },
      prompt: this.prompt ? this.prompt.label : null,
      promptKind: this.prompt ? this.prompt.kind : null,
    };
  }
}
