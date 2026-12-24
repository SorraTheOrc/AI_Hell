/**
 * Code-drawn neon power-up icons (GDD §4.4) — shared by field drops and
 * the standalone HUD. No external art assets (code-first convention).
 *
 * Each icon is drawn into a caller-owned Phaser Graphics object at the
 * given position and size, in the neon style (outlined shapes on black).
 */

import Phaser from 'phaser';

import { PowerUpId } from './types';
import { WeaponId } from '../utils/weapons';
import {
  getEvolvedWeaponDefinition,
  type EvolutionTransitionKind,
  type EvolvedWeaponId,
} from '../utils/weaponEvolutions';
import {
  FORCE_FIELD_COLOR,
  POWER_UP_BUBBLE_GLOW_ALPHA,
  POWER_UP_BUBBLE_RADIUS_FACTOR,
  POWER_UP_BUBBLE_STROKE_WIDTH,
} from '../core/constants';

/**
 * Icon stroke colours per type. Exported so shared effect visuals (the Thorn
 * Field aura, AH-0MVJ8YKR70096C6T) colour themselves from the very same
 * palette as the HUD icon and can never drift from it.
 */
export const ICON_COLORS: Record<PowerUpId, number> = {
  shield: 0x3399ff, // blue — shield
  bomb: 0xff3333, // red — bomb
  speed_boost: 0x00ffff, // cyan — speed
  phase_shift: 0xaaaaaa, // grey — ghost/phase
  teleport: 0xffcc00, // amber — teleport portal
  extra_life: 0xff6ec7, // pink — life
  magnet: 0xb57bff, // purple — magnet
  mineral_scoop: 0x33ff99, // neon green — mineral scoop
  smart_bomb: 0xcc66ff, // electric violet — Defender smart-bomb starburst
  force_field: FORCE_FIELD_COLOR, // aquamarine — Gradius reflect bubble
  mystery_ufo: 0xff2fd0, // neon magenta — Space Invaders mystery flying saucer
  frenzy: 0xff8800, // neon orange — doubled blows / damage amplifier
  chrono: 0x66ffff, // pale cyan — slowed-time swirl
  thorns: 0x99ff33, // neon lime — spiked counter
  salvage: 0xffd700, // gold — mineral bounty at the wreck
  strike: 0xaa66ff, // light violet — descending lightning bolt
  // Mining Laser (AH-0MW9QMNYP006ZO6T): mint green reads as the mineral
  // economy the beam feeds. The sheets phase (AH-0MW9QMRC7007HVHQ) draws the
  // comb/beam glyph in this colour below.
  mining_laser: 0x7cffb2,
};

/**
 * Shared grey for an **inactive** HUD row — a charge-based power-up the
 * player owns whose pool is currently empty (AH-0MV82I97Y007MB6M). The HUD
 * derives both the icon stroke and the label/value text colour from this one
 * value, so a greyed row can never render its icon and text in different
 * greys.
 */
export const POWER_UP_GREY_COLOUR = 0xaaaaaa;

/**
 * CSS (`#rrggbb`) form of {@link POWER_UP_GREY_COLOUR} for Phaser Text
 * objects, derived from the same numeric value as the icon stroke so the two
 * surfaces cannot drift apart.
 */
export const POWER_UP_GREY_COLOUR_CSS = `#${POWER_UP_GREY_COLOUR.toString(16)
  .padStart(6, '0')}`;

/** Icon stroke colours per weapon type (matching bullet colours). */
const WEAPON_ICON_COLORS: Record<WeaponId, number> = {
  cannon: 0x00ffff, // neon cyan
  spread: 0xffaa00, // neon orange — fan arc
  dual: 0xff00ff, // neon magenta — parallel bars
  rapid: 0xffff00, // neon yellow — stacked dots
  wave_laser: 0xff0000, // pure red — short stopping beam
  ricochet: 0x33ff66, // neon green — edge-bouncing pellet
  cluster: 0xff3366, // neon hot pink — splitting warhead cluster
  options: 0x00ffcc, // neon aquamarine — orbiting satellite pods
  nova: 0x66ffff, // pale cyan — expanding ring
  mortar: 0xff6600, // deep orange — shell/blast
  arc: 0xcc66ff, // electric purple — chaining bolt
  quake: 0xddaa55, // warm earth amber — ground-wave ring
  depth_charge: 0x3388ff, // deep sea blue — paired small detonations
  // Net-new weapons (AH-0MVCRC52P001YIPW) — ordinary catalogue entries.
  rear_guard: 0xff5599, // warm rose — backward-covering shot
  broadside: 0x44ffdd, // bright teal — perpendicular pair
  railgun: 0x66aaff, // sky blue — long tracer that levels into a line piercer
  shard_swarm: 0xc0ff33, // lime — narrow shard fan
  heavy_slug: 0xff2222, // deep red — heavy slow slug
};

/** Icon stroke colour for the Reset drop (returns ship to cannon). */
const RESET_ICON_COLOR = 0xffffff; // white — return/undo arrow

/**
 * Draws a weapon power-up icon into `graphics` (cleared first),
 * centred at (x, y) with the given size (radius extent in px).
 *
 * Each weapon's icon is a distinctive shape that hints at its shot
 * pattern: fan arc for Spread, parallel bars for Dual, stacked dots
 * for Rapid (high fire rate), and a return/undo arrow for Reset.
 *
 * @param graphics — Caller-owned Phaser Graphics.
 * @param weaponId — The weapon identifier.
 * @param x — Centre x position.
 * @param y — Centre y position.
 * @param size — Icon radius extent in px.
 */

/** The weapon-drop icon types, including the Reset drop. */
export type WeaponDropIconId = WeaponId | 'reset';

/**
 * Draws a power-up icon into `graphics` (cleared first),
 * centred at (x, y) with the given size (radius extent in px).
 *
 * @param graphics — Caller-owned Phaser Graphics.
 * @param id — The power-up identifier.
 * @param x — Centre x position.
 * @param y — Centre y position.
 * @param size — Icon radius extent in px.
 * @param color — Optional stroke colour override (e.g.
 *   {@link POWER_UP_GREY_COLOUR} for a greyed HUD row). Defaults to the
 *   icon's own neon colour.
 */
export function drawPowerUpIcon(
  graphics: Phaser.GameObjects.Graphics,
  id: PowerUpId,
  x: number,
  y: number,
  size: number,
  color?: number,
): void {
  graphics.clear();
  _drawPowerUpIcon(graphics, id, x, y, size, color);
}

/**
 * Inner power-up icon drawing WITHOUT clearing first — shared by
 * `drawPowerUpIcon` (HUD icons) and `drawPowerUpDrop` (field drops
 * with the glowing bubble layered underneath).
 */
function _drawPowerUpIcon(
  graphics: Phaser.GameObjects.Graphics,
  id: PowerUpId,
  x: number,
  y: number,
  size: number,
  color: number = ICON_COLORS[id],
): void {
  graphics.lineStyle(2, color, 1);

  switch (id) {
    case 'shield':
      drawShield(graphics, x, y, size);
      break;
    case 'bomb':
      drawBomb(graphics, x, y, size);
      break;
    case 'speed_boost':
      drawLightning(graphics, x, y, size);
      break;
    case 'phase_shift':
      drawPhase(graphics, x, y, size);
      break;
    case 'teleport':
      drawTeleport(graphics, x, y, size);
      break;
    case 'extra_life':
      drawHeart(graphics, x, y, size);
      break;
    case 'magnet':
      drawMagnet(graphics, x, y, size);
      break;
    case 'mineral_scoop':
      drawMineralScoop(graphics, x, y, size);
      break;
    case 'smart_bomb':
      drawSmartBomb(graphics, x, y, size);
      break;
    case 'force_field':
      drawForceField(graphics, x, y, size);
      break;
    case 'mystery_ufo':
      drawMysteryUfo(graphics, x, y, size);
      break;
    case 'frenzy':
      drawFrenzy(graphics, x, y, size);
      break;
    case 'chrono':
      drawChrono(graphics, x, y, size);
      break;
    case 'thorns':
      drawThorns(graphics, x, y, size);
      break;
    case 'salvage':
      drawSalvage(graphics, x, y, size);
      break;
    case 'strike':
      drawStrike(graphics, x, y, size);
      break;
    case 'mining_laser':
      drawMiningLaser(graphics, x, y, size);
      break;
  }
}

/** Lightning bolt — speed. */
function drawLightning(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.moveTo(x + s * 0.1, y - s);
  g.lineTo(x - s * 0.6, y + s * 0.1);
  g.lineTo(x - s * 0.1, y + s * 0.1);
  g.lineTo(x - s * 0.1, y + s);
  g.lineTo(x + s * 0.6, y - s * 0.1);
  g.lineTo(x + s * 0.1, y - s * 0.1);
  g.closePath();
  g.strokePath();
}

/** Heart — extra life. */
function drawHeart(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Two circle lobes + a triangle base.
  g.beginPath();
  g.arc(x - s * 0.3, y - s * 0.25, s * 0.35, Math.PI, 0, false);
  g.arc(x + s * 0.3, y - s * 0.25, s * 0.35, Math.PI, 0, false);
  g.closePath();
  g.strokePath();

  g.beginPath();
  g.moveTo(x - s * 0.65, y - s * 0.1);
  g.lineTo(x, y + s);
  g.lineTo(x + s * 0.65, y - s * 0.1);
  g.closePath();
  g.strokePath();
}

/** Shield outline — classic heater shield. */
function drawShield(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.moveTo(x - s * 0.6, y - s * 0.5);
  g.lineTo(x + s * 0.6, y - s * 0.5);
  g.lineTo(x + s * 0.6, y + s * 0.2);
  g.lineTo(x, y + s * 0.9);
  g.lineTo(x - s * 0.6, y + s * 0.2);
  g.closePath();
  g.strokePath();
  // Inner highlight line
  g.beginPath();
  g.moveTo(x, y - s * 0.5);
  g.lineTo(x, y + s * 0.5);
  g.strokePath();
}

/** Bomb — circle body with fuse and radiating blast lines. */
function drawBomb(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.arc(x, y + s * 0.2, s * 0.45, 0, Math.PI * 2);
  g.strokePath();
  // Fuse
  g.beginPath();
  g.moveTo(x + s * 0.15, y - s * 0.15);
  g.lineTo(x + s * 0.4, y - s * 0.6);
  g.strokePath();
  // Spark
  g.beginPath();
  g.arc(x + s * 0.45, y - s * 0.65, s * 0.1, 0, Math.PI * 2);
  g.strokePath();
  // Radiating blast ticks
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    const r0 = s * 0.65;
    const r1 = s * 0.9;
    g.beginPath();
    g.moveTo(x + Math.cos(angle) * r0, y + Math.sin(angle) * r0);
    g.lineTo(x + Math.cos(angle) * r1, y + Math.sin(angle) * r1);
    g.strokePath();
  }
}

/** Phase shift — ghostly double outline (offset ghost). */
function drawPhase(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Outer ghost body (rounded top, wavy bottom)
  g.beginPath();
  g.arc(x, y - s * 0.2, s * 0.5, Math.PI, 0, false);
  g.lineTo(x + s * 0.5, y + s * 0.6);
  g.lineTo(x + s * 0.25, y + s * 0.35);
  g.lineTo(x, y + s * 0.6);
  g.lineTo(x - s * 0.25, y + s * 0.35);
  g.lineTo(x - s * 0.5, y + s * 0.6);
  g.closePath();
  g.strokePath();
  // Inner offset ghost for shift effect
  g.beginPath();
  g.arc(x + s * 0.15, y - s * 0.15, s * 0.35, Math.PI, 0, false);
  g.lineTo(x + s * 0.5, y + s * 0.45);
  g.lineTo(x + s * 0.32, y + s * 0.25);
  g.lineTo(x + s * 0.15, y + s * 0.45);
  g.closePath();
  g.strokePath();
  // Eyes
  g.beginPath();
  g.arc(x - s * 0.18, y - s * 0.15, s * 0.08, 0, Math.PI * 2);
  g.strokePath();
  g.beginPath();
  g.arc(x + s * 0.18, y - s * 0.15, s * 0.08, 0, Math.PI * 2);
  g.strokePath();
}

/** Teleport — concentric portal rings with directional chevron. */
function drawTeleport(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  for (const r of [0.3, 0.55, 0.8]) {
    g.beginPath();
    g.arc(x, y, s * r, 0, Math.PI * 2);
    g.strokePath();
  }
  // Directional chevron (right-pointing)
  g.beginPath();
  g.moveTo(x - s * 0.15, y - s * 0.25);
  g.lineTo(x + s * 0.25, y);
  g.lineTo(x - s * 0.15, y + s * 0.25);
  g.strokePath();
}

/** U-shaped magnet. */
function drawMagnet(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  const arm = s * 0.8;
  const width = s * 0.7;
  const thick = s * 0.28;

  g.lineStyle(2, ICON_COLORS.magnet, 1);
  // Left arm
  g.beginPath();
  g.moveTo(x - width / 2, y - arm);
  g.lineTo(x - width / 2, y - arm / 3);
  g.lineTo(x - width / 2 + thick, y - arm / 3);
  g.lineTo(x - width / 2 + thick, y - arm);
  g.strokePath();

  // Right arm
  g.beginPath();
  g.moveTo(x + width / 2 - thick, y - arm);
  g.lineTo(x + width / 2 - thick, y - arm / 3);
  g.lineTo(x + width / 2, y - arm / 3);
  g.lineTo(x + width / 2, y - arm);
  g.strokePath();

  // Base connecting the arms
  g.beginPath();
  g.moveTo(x - width / 2, y - arm / 3);
  g.lineTo(x + width / 2, y - arm / 3);
  g.strokePath();
}

/**
 * Mineral scoop — a shovel/scoop bowl with a handle and mineral dots
 * gathering inside it. Distinct neon-green hue so it never reads as the
 * purple Magnet.
 */
function drawMineralScoop(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Handle: diagonal shaft from the upper-right into the bowl.
  g.beginPath();
  g.moveTo(x + s * 0.75, y - s * 0.85);
  g.lineTo(x + s * 0.2, y - s * 0.15);
  g.strokePath();
  // Bowl: lower semi-circle with a rim across the top opening.
  g.beginPath();
  g.arc(x, y + s * 0.05, s * 0.6, 0, Math.PI, false);
  g.strokePath();
  g.beginPath();
  g.moveTo(x - s * 0.6, y + s * 0.05);
  g.lineTo(x + s * 0.6, y + s * 0.05);
  g.strokePath();
  // Attracted mineral dots gathering in the bowl.
  for (const dotX of [-0.28, 0, 0.28]) {
    g.beginPath();
    g.arc(x + s * dotX, y + s * 0.32, s * 0.08, 0, Math.PI * 2);
    g.strokePath();
  }
}

/**
 * Smart Bomb — a neon starburst inside a ring: the screen-wide pulse
 * (Defender adaptation, AH-0MV1BIWP9003EHRQ). The ring echoes the pulse
 * wavefront, the radiating spokes the screen-clearing burst.
 */
function drawSmartBomb(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Outer pulse ring.
  g.beginPath();
  g.arc(x, y, s * 0.85, 0, Math.PI * 2);
  g.strokePath();
  // Eight radiating spokes (a starburst); alternating long/short so the
  // silhouette reads as a burst rather than a plain asterisk.
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const inner = s * 0.3;
    const outer = s * (i % 2 === 0 ? 0.72 : 0.55);
    g.beginPath();
    g.moveTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner);
    g.lineTo(x + Math.cos(angle) * outer, y + Math.sin(angle) * outer);
    g.strokePath();
  }
  // Bright core.
  g.fillStyle(ICON_COLORS.smart_bomb, 1);
  g.fillCircle(x, y, s * 0.22);
}

/**
 * Force Field — a hexagonal neon bubble with inward "reflect" arrow motifs
 * (Gradius homage, AH-0MV1BIX1W006XF95). The hexagon echoes the protective
 * bubble, the chevrons the bullets it bounces back at their source.
 */
function drawForceField(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Hexagonal bubble outline (flat-top hexagon).
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    const px = x + Math.cos(angle) * s * 0.9;
    const py = y + Math.sin(angle) * s * 0.9;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.strokePath();

  // Three inward chevrons radiating from the centre, reading as reflection.
  for (let i = 0; i < 3; i++) {
    const angle = (Math.PI / 3) * (2 * i) - Math.PI / 2;
    const tipX = x + Math.cos(angle) * s * 0.55;
    const tipY = y + Math.sin(angle) * s * 0.55;
    const backX = x + Math.cos(angle) * s * 0.15;
    const backY = y + Math.sin(angle) * s * 0.15;
    const perpX = Math.cos(angle + Math.PI / 2) * s * 0.22;
    const perpY = Math.sin(angle + Math.PI / 2) * s * 0.22;
    g.beginPath();
    g.moveTo(backX - perpX, backY - perpY);
    g.lineTo(tipX, tipY);
    g.lineTo(backX + perpX, backY + perpY);
    g.strokePath();
  }

  // Small bright core so the bubble reads as a charged field.
  g.fillStyle(ICON_COLORS.force_field, 1);
  g.fillCircle(x, y, s * 0.14);
}

/**
 * Mystery UFO — a classic neon flying saucer (Space Invaders homage,
 * AH-0MV1BIXFO006Z1I7): a wide saucer body with a domed cockpit and a
 * row of under-lights, hinting at the rare high-value bonus it drops.
 */
function drawMysteryUfo(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Domed cockpit on top of the saucer body.
  g.beginPath();
  g.arc(x, y - s * 0.18, s * 0.38, Math.PI, 0, false);
  g.strokePath();
  // Wide saucer body: a filled ellipse with a stroked rim.
  g.fillStyle(ICON_COLORS.mystery_ufo, 0.18);
  g.fillEllipse(x, y + s * 0.15, s * 1.7, s * 0.5);
  g.strokeEllipse(x, y + s * 0.15, s * 1.7, s * 0.5);
  // A row of under-lights along the saucer rim.
  g.fillStyle(ICON_COLORS.mystery_ufo, 1);
  for (const lightX of [-0.5, -0.15, 0.15, 0.5]) {
    g.fillCircle(x + s * lightX, y + s * 0.15, s * 0.06);
  }
}

/** Frenzy — doubled impact: two vectors hitting a bar (damage amplifier). */
function drawFrenzy(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Two parallel impact strokes converging on a target bar — "hits twice".
  g.lineStyle(2, ICON_COLORS.frenzy, 1);
  for (const offset of [-0.28, 0.28]) {
    g.beginPath();
    g.moveTo(x + s * offset, y - s * 0.9);
    g.lineTo(x + s * offset, y - s * 0.05);
    g.strokePath();
    // Arrowheads driving into the target bar.
    g.beginPath();
    g.moveTo(x + s * offset - s * 0.22, y - s * 0.28);
    g.lineTo(x + s * offset, y - s * 0.05);
    g.lineTo(x + s * offset + s * 0.22, y - s * 0.28);
    g.strokePath();
  }
  // The struck bar (the first enemy falls in one hit).
  g.beginPath();
  g.moveTo(x - s * 0.85, y + s * 0.35);
  g.lineTo(x + s * 0.85, y + s * 0.35);
  g.strokePath();
}

/**
 * Chrono Field — a spiral/swirl of slowed time (the swirl is drawn as
 * concentric offset arcs, hinting at bullets threading the gaps).
 */
function drawChrono(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.lineStyle(2, ICON_COLORS.chrono, 1);
  // An open spiral: three arcs, each starting at the previous end.
  const arcs: Array<[number, number, number]> = [
    // [radius, startAngle, endAngle]
    [s * 0.32, Math.PI * 0.5, Math.PI * 1.0],
    [s * 0.55, Math.PI * 1.0, Math.PI * 1.6],
    [s * 0.78, Math.PI * 1.6, Math.PI * 2.2],
  ];
  for (const [r, a0, a1] of arcs) {
    g.beginPath();
    g.arc(x, y, r, a0, a1, false);
    g.strokePath();
  }
  // A trailing dot: the slowed bullet.
  g.fillStyle(ICON_COLORS.chrono, 1);
  g.fillCircle(x + s * 0.28, y - s * 0.2, s * 0.1);
}

/** Thorns — a spiked triangle, the counter pointing into the rammer. */
function drawThorns(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.lineStyle(2, ICON_COLORS.thorns, 1);
  // A star of spikes radiating from a central diamond.
  g.beginPath();
  const spikes = 8;
  for (let i = 0; i < spikes; i++) {
    const angle = (i / spikes) * Math.PI * 2 - Math.PI / 2;
    const outer = s * (i % 2 === 0 ? 0.95 : 0.62);
    const px = x + Math.cos(angle) * outer;
    const py = y + Math.sin(angle) * outer;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.strokePath();
  g.fillStyle(ICON_COLORS.thorns, 0.18);
  g.fillCircle(x, y, s * 0.34);
}

/** Salvage — a gold mineral nugget with a droplet spurting from the wreck. */
function drawSalvage(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.lineStyle(2, ICON_COLORS.salvage, 1);
  // A hexagonal nugget (minerals are gold dots; the nugget is the wreck payout).
  g.beginPath();
  const hex = 6;
  for (let i = 0; i < hex; i++) {
    const angle = (i / hex) * Math.PI * 2 - Math.PI / 6;
    const px = x + Math.cos(angle) * s * 0.6;
    const py = y + Math.sin(angle) * s * 0.6;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.strokePath();
  g.fillStyle(ICON_COLORS.salvage, 0.2);
  g.fillCircle(x, y, s * 0.28);
  // A small droplet flying off the top-right (the bonus mineral).
  g.fillStyle(ICON_COLORS.salvage, 1);
  g.fillCircle(x + s * 0.72, y - s * 0.62, s * 0.12);
  g.beginPath();
  g.arc(x + s * 0.55, y - s * 0.42, s * 0.16, Math.PI, 0, true);
  g.strokePath();
}

/**
 * Orbital Strike — a descending lightning bolt (the auto-targeting bolt
 * falling from the top of the screen to the nearest enemy).
 */
function drawStrike(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.lineStyle(2, ICON_COLORS.strike, 1);
  g.beginPath();
  g.moveTo(x + s * 0.15, y - s);
  g.lineTo(x - s * 0.55, y + s * 0.25);
  g.lineTo(x - s * 0.1, y + s * 0.25);
  g.lineTo(x - s * 0.15, y + s);
  g.lineTo(x + s * 0.55, y - s * 0.25);
  g.lineTo(x + s * 0.1, y - s * 0.25);
  g.closePath();
  g.strokePath();
  // A grounded impact dot where the bolt lands.
  g.fillStyle(ICON_COLORS.strike, 1);
  g.fillCircle(x, y + s * 0.62, s * 0.12);
}

/**
 * Mining Laser — a narrow cutting beam striking a chunk of rock.
 *
 * Distinct from the Orbital Strike's zig-zag bolt: two straight converging
 * emitter arms feed a single beam down onto a filled asteroid polygon, with a
 * hot spark where the beam bites. Reads as "auto-fires at rocks" at a glance
 * (the kind's whole rule) and shares the shared icon-draw path with every
 * other drop (AH-0MW9QMRC7007HVHQ).
 */
function drawMiningLaser(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.lineStyle(2, ICON_COLORS.mining_laser, 1);
  // Emitter collar across the top.
  g.beginPath();
  g.moveTo(x - s * 0.55, y - s);
  g.lineTo(x + s * 0.55, y - s);
  g.strokePath();
  // Two converging beam arms focusing onto the rock below.
  g.beginPath();
  g.moveTo(x - s * 0.35, y - s * 0.9);
  g.lineTo(x, y);
  g.moveTo(x + s * 0.35, y - s * 0.9);
  g.lineTo(x, y);
  g.strokePath();
  // The rock being cut: a small angular asteroid polygon.
  g.fillStyle(ICON_COLORS.mining_laser, 0.85);
  g.beginPath();
  g.moveTo(x - s * 0.6, y + s * 0.55);
  g.lineTo(x - s * 0.2, y + s * 0.25);
  g.lineTo(x + s * 0.3, y + s * 0.35);
  g.lineTo(x + s * 0.6, y + s * 0.7);
  g.lineTo(x + s * 0.15, y + s);
  g.lineTo(x - s * 0.45, y + s * 0.85);
  g.closePath();
  g.fillPath();
  // The hot spark where the beam meets the rock.
  g.fillStyle(0xffffff, 1);
  g.fillCircle(x, y + s * 0.05, s * 0.14);
}

// ── Weapon power-up icons ──────────────────────────────────────────

/**
 * Draws a weapon power-up icon into `graphics` (cleared first),
 * centred at (x, y) with the given size (radius extent in px).
 *
 * Each weapon's icon is a distinctive shape that hints at its shot
 * pattern: fan arc for Spread, parallel bars for Dual, stacked dots
 * for Rapid (high fire rate), and a return/undo arrow for Reset.
 *
 * @param graphics — Caller-owned Phaser Graphics.
 * @param weaponId — The weapon or reset identifier.
 * @param x — Centre x position.
 * @param y — Centre y position.
 * @param size — Icon radius extent in px.
 */
export function drawWeaponIcon(
  graphics: Phaser.GameObjects.Graphics,
  weaponId: WeaponDropIconId,
  x: number,
  y: number,
  size: number,
): void {
  graphics.clear();
  _drawWeaponIcon(graphics, weaponId, x, y, size);
}

// ── Evolved weapon icons and the fusion/expiry badge glyph (epic AC7) ─

/**
 * The palette colour an evolved weapon's icon (and its HUD badge glyph) is
 * drawn in. Read from the evolved definition's own `colour` field so the icon
 * can never drift from the bullet tint the same definition drives.
 */
export function evolvedWeaponIconColour(evolvedId: EvolvedWeaponId): number {
  return getEvolvedWeaponDefinition(evolvedId).colour;
}

/**
 * Draws the icon for an evolved weapon into `graphics` (cleared first),
 * centred at (x, y) with the given size (radius extent in px). Each glyph is
 * a distinct shape hinting at the evolved weapon's behaviour — a chain of
 * linked circles for Chain Ricochet, a burst of radial spikes for Cluster
 * Barrage, and a spread fan for Fan Escort.
 *
 * @param graphics — Caller-owned Phaser Graphics.
 * @param evolvedId — The evolved weapon to draw.
 * @param x — Centre x position.
 * @param y — Centre y position.
 * @param size — Icon radius extent in px.
 */
export function drawEvolvedWeaponIcon(
  graphics: Phaser.GameObjects.Graphics,
  evolvedId: EvolvedWeaponId,
  x: number,
  y: number,
  size: number,
): void {
  graphics.clear();
  graphics.lineStyle(2, evolvedWeaponIconColour(evolvedId), 1);
  const icon = getEvolvedWeaponDefinition(evolvedId).icon;
  switch (icon) {
    case 'chain':
      drawChainGlyph(graphics, x, y, size);
      break;
    case 'barrage':
      drawBarrageGlyph(graphics, x, y, size);
      break;
    case 'fan':
      drawFanGlyph(graphics, x, y, size);
      break;
  }
}

/**
 * Draws the fusion/expiry badge glyph — the **shape** half of the
 * fusion-vs-expiry distinction (epic AC7). The two glyphs are geometric
 * opposites that read without colour: a **merge** chevron (two lines joining
 * into one upward stem) for fusion, and a **split** chevron (one stem breaking
 * into two downward lines) for expiry. The HUD badge pairs the glyph with the
 * evolved weapon's name, so a player never has to distinguish the two by hue
 * alone.
 *
 * The glyph is drawn WITHOUT clearing first, so the caller can layer it onto
 * the badge's existing Graphics object (mirroring `drawCountdownRing`). The
 * stroke colour is supplied by the caller (the evolved weapon's palette hue);
 * the shape — never the hue — is what distinguishes the two kinds.
 *
 * @param graphics - Caller-owned Phaser Graphics.
 * @param kind - `'fusion'` (merge chevron) or `'expiry'` (split chevron).
 * @param x - Centre x position.
 * @param y - Centre y position.
 * @param size - Radius extent in px.
 * @param colour - Stroke colour (palette hue; not the distinguishing signal).
 */
export function drawEvolutionBadgeGlyph(
  graphics: Phaser.GameObjects.Graphics,
  kind: EvolutionTransitionKind,
  x: number,
  y: number,
  size: number,
  colour: number,
): void {
  graphics.lineStyle(2, colour, 1);
  if (kind === 'fusion') {
    drawMergeChevron(graphics, x, y, size);
  } else {
    drawSplitChevron(graphics, x, y, size);
  }
}

/** Chain Ricochet — two linked circles, hinting at the chained bounce. */
function drawChainGlyph(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.arc(x - s * 0.35, y, s * 0.28, 0, Math.PI * 2);
  g.strokePath();
  g.beginPath();
  g.arc(x + s * 0.35, y, s * 0.28, 0, Math.PI * 2);
  g.strokePath();
  // The link joining the two links.
  g.beginPath();
  g.moveTo(x - s * 0.07, y);
  g.lineTo(x + s * 0.07, y);
  g.strokePath();
}

/** Cluster Barrage — a burst of radial spikes around a central dot. */
function drawBarrageGlyph(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.arc(x, y, s * 0.16, 0, Math.PI * 2);
  g.strokePath();
  for (let i = 0; i < 4; i += 1) {
    const angle = (i * Math.PI) / 2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(angle) * s * 0.6, y + Math.sin(angle) * s * 0.6);
    g.strokePath();
  }
}

/** Fan Escort — a fan of three lines from a common origin, matching Spread. */
function drawFanGlyph(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  const originX = x - s * 0.3;
  const spreadAngle = Math.PI / 6;
  for (const offset of [-1, 0, 1]) {
    g.beginPath();
    g.moveTo(originX, y);
    g.lineTo(
      originX + s * 0.9,
      y + Math.sin(offset * spreadAngle) * s * 0.6,
    );
    g.strokePath();
  }
}

/** Fusion merge chevron — two lines joining into one upward stem. */
function drawMergeChevron(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  const topY = y - s * 0.55;
  const bottomY = y + s * 0.5;
  g.beginPath();
  g.moveTo(x - s * 0.5, bottomY);
  g.lineTo(x, y);
  g.lineTo(x, topY);
  g.strokePath();
  g.beginPath();
  g.moveTo(x + s * 0.5, bottomY);
  g.lineTo(x, y);
  g.strokePath();
}

/** Expiry split chevron — one stem breaking into two downward lines. */
function drawSplitChevron(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  const topY = y - s * 0.55;
  const bottomY = y + s * 0.5;
  g.beginPath();
  g.moveTo(x, topY);
  g.lineTo(x, y);
  g.lineTo(x - s * 0.5, bottomY);
  g.strokePath();
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + s * 0.5, bottomY);
  g.strokePath();
}

// ── HUD countdown ring (parent AH-0MVZ8YQQV006Q09W) ───────────────────

/**
 * Radius (px) of the HUD countdown ring around a row icon. The glyph is drawn
 * at 8 px (a 4 px radius), so a 6 px ring sits just outside it and, with a
 * 2 px stroke, still clears the label column (`NAME_X = 24`, icon centre at
 * `ICON_X = 10`) and the 22 px row band.
 */
export const RING_RADIUS = 6;

/** Stroke width (px) of the HUD countdown ring — thin enough to read at 8 px. */
export const RING_STROKE_WIDTH = 2;

/**
 * Minimum ring sweep (fraction of a full turn) drawn while a countdown is
 * live. A nearly-expired window (`remaining / duration → 0`) would otherwise
 * shrink the arc to nothing and flicker out before the timer actually ends;
 * the floor keeps a visible sliver until the window expires and the row stops
 * drawing a ring at all (the same legibility idea as
 * `MINERAL_BAR_MIN_FILL`).
 */
export const MIN_RING_SWEEP = 0.02;

/**
 * The palette colour a weapon's icon (and its countdown ring) is drawn in.
 * Exported so the HUD can colour a row's ring from the very same palette as
 * the glyph it encircles instead of keeping a second colour table.
 */
export function weaponIconColour(weaponId: WeaponDropIconId): number {
  return weaponId === 'reset' ? RESET_ICON_COLOR : WEAPON_ICON_COLORS[weaponId];
}

/**
 * Draw the HUD countdown ring around a row icon (GDD §4.4): a thin arc of
 * `fraction` of a full turn, started at 12 o'clock and swept **clockwise**,
 * drawn onto the row's existing `Graphics` object (no mask, no new object, no
 * external asset — code-first convention).
 *
 * The caller passes the direction-corrected sweep from
 * `resolveCountdownSweep`, so this helper is deliberately direction-agnostic:
 * an `arriving` sweep grows as the wait elapses and an `expiring` sweep shrinks
 * as the window burns down. A fraction of `0` draws nothing ("no live
 * countdown, no ring" — e.g. the instant a charge is spent or after expiry);
 * any live fraction below {@link MIN_RING_SWEEP} still draws the minimum
 * sliver so a nearly-done timer never flickers out.
 *
 * The glyph must be drawn **before** this helper: the ring is appended to the
 * same command buffer rather than clearing it.
 *
 * @param graphics - The row icon's Graphics object (already holding the glyph).
 * @param x - Icon centre x (container coordinates).
 * @param y - Icon centre y (container coordinates).
 * @param fraction - Direction-corrected sweep in `[0, 1]`.
 * @param colour - Palette colour for the ring (the icon's own hue, or the
 *   shared grey when the row is greyed out).
 */
export function drawCountdownRing(
  graphics: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  fraction: number,
  colour: number,
): void {
  const clamped = Math.min(1, Math.max(0, fraction));
  if (clamped <= 0) return;
  const sweep = Math.max(clamped, MIN_RING_SWEEP);
  const startAngle = -Math.PI / 2; // 12 o'clock
  graphics.lineStyle(RING_STROKE_WIDTH, colour, 1);
  graphics.beginPath();
  // `anticlockwise: false` sweeps increasing-angle = clockwise on screen.
  graphics.arc(
    x,
    y,
    RING_RADIUS,
    startAngle,
    startAngle + sweep * Math.PI * 2,
    false,
  );
  graphics.strokePath();
}

/**
 * Inner weapon icon drawing WITHOUT clearing first — shared by
 * `drawWeaponIcon` (caller-owned buffers) and `drawWeaponDrop` (field
 * drops with the glowing bubble layered underneath). Each weapon's
 * icon metaphor: fan arc (Spread), parallel bars (Dual), stacked
 * dots (Rapid — high rate), return arrow (Reset).
 */
function _drawWeaponIcon(
  graphics: Phaser.GameObjects.Graphics,
  weaponId: WeaponDropIconId,
  x: number,
  y: number,
  size: number,
): void {
  if (weaponId === 'reset') {
    graphics.lineStyle(2, RESET_ICON_COLOR, 1);
    drawResetIcon(graphics, x, y, size);
    return;
  }
  graphics.lineStyle(2, WEAPON_ICON_COLORS[weaponId], 1);

  switch (weaponId) {
    case 'cannon':
      drawCannonIcon(graphics, x, y, size);
      break;
    case 'spread':
      drawSpreadIcon(graphics, x, y, size);
      break;
    case 'dual':
      drawDualIcon(graphics, x, y, size);
      break;
    case 'rapid':
      drawRapidIcon(graphics, x, y, size);
      break;
    case 'wave_laser':
      drawWaveLaserIcon(graphics, x, y, size);
      break;
    case 'ricochet':
      drawRicochetIcon(graphics, x, y, size);
      break;
    case 'cluster':
      drawClusterIcon(graphics, x, y, size);
      break;
    case 'options':
      drawOptionsIcon(graphics, x, y, size);
      break;
    case 'nova':
      drawNovaIcon(graphics, x, y, size);
      break;
    case 'mortar':
      drawMortarIcon(graphics, x, y, size);
      break;
    case 'arc':
      drawArcIcon(graphics, x, y, size);
      break;
    // New area weapon (F3, parent AH-0MXEIDMD40018VSV): a ground-wave ring.
    case 'quake':
      drawQuakeIcon(graphics, x, y, size);
      break;
    // New area weapon (F4, parent AH-0MXEIDMD40018VSV): a pair of small blasts.
    case 'depth_charge':
      drawDepthChargeIcon(graphics, x, y, size);
      break;
    // Net-new weapons (AH-0MVCRC52P001YIPW): each glyph hints at
    // the weapon's firing geometry so the drop reads at a glance.
    case 'rear_guard':
      drawRearGuardIcon(graphics, x, y, size);
      break;
    case 'broadside':
      drawBroadsideIcon(graphics, x, y, size);
      break;
    case 'railgun':
      drawRailgunIcon(graphics, x, y, size);
      break;
    case 'shard_swarm':
      drawShardSwarmIcon(graphics, x, y, size);
      break;
    case 'heavy_slug':
      drawHeavySlugIcon(graphics, x, y, size);
      break;
  }
}

/**
 * Reset icon — a return/undo arrow (counter-clockwise arc with arrowhead),
 * hinting at "return to the starting cannon".
 */
function drawResetIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Counter-clockwise arc from the top, sweeping left, ending at 45°.
  g.beginPath();
  g.arc(x, y, s * 0.55, -Math.PI / 2, Math.PI * 0.8, false);
  g.strokePath();
  // Arrowhead at the arc end (pointing left-ish / back).
  const tipAngle = Math.PI * 0.7;
  const tipX = x + Math.cos(tipAngle) * s * 0.55;
  const tipY = y + Math.sin(tipAngle) * s * 0.55;
  g.beginPath();
  g.moveTo(tipX, tipY);
  g.lineTo(tipX - s * 0.22, tipY - s * 0.14);
  g.strokePath();
  g.beginPath();
  g.moveTo(tipX, tipY);
  g.lineTo(tipX - s * 0.22, tipY + s * 0.14);
  g.strokePath();
}

/**
 * Cannon icon — simple bullet circle with a barrel line.
 * Hints at the single-shot, straight-ahead pattern.
 */
function drawCannonIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Barrel line pointing right
  g.beginPath();
  g.moveTo(x - s * 0.4, y);
  g.lineTo(x + s * 0.6, y);
  g.strokePath();
  // Bullet circle at the tip
  g.beginPath();
  g.arc(x + s * 0.6, y, s * 0.25, 0, Math.PI * 2);
  g.strokePath();
}

/**
 * Spread icon — three radial lines fanning from a central point,
 * hinting at the 3-bullet fan pattern (-30°/0°/+30°).
 */
function drawSpreadIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Fan of three lines from a common origin
  const originX = x - s * 0.3;
  const spreadAngle = Math.PI / 6; // 30°
  for (const offset of [-1, 0, 1]) {
    g.beginPath();
    g.moveTo(originX, y);
    const endX = originX + s * 0.9;
    const endY = y + Math.sin(offset * spreadAngle) * s * 0.6;
    g.lineTo(endX, endY);
    g.strokePath();
  }
}

/**
 * Dual icon — two parallel vertical bars, hinting at the two
 * side-by-side bullets offset perpendicular to heading.
 */
function drawDualIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  const halfW = s * 0.2;
  const barH = s * 0.7;
  // Left bar
  g.beginPath();
  g.moveTo(x - halfW, y - barH / 2);
  g.lineTo(x - halfW, y + barH / 2);
  g.strokePath();
  // Right bar
  g.beginPath();
  g.moveTo(x + halfW, y - barH / 2);
  g.lineTo(x + halfW, y + barH / 2);
  g.strokePath();
}

/**
 * Rapid icon — tightly stacked dots, hinting at the rapid fire-rate
 * (125 ms interval) — a stream of bullets firing faster than the
 * eye can track. The dot stack is noticeably denser than the cannon's
 * single bullet, making the rate difference immediately apparent.
 */
function drawRapidIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // 5 dots stacked vertically (along the y-axis) with tight spacing.
  // At small sizes this reads as a rapid stream of bullets.
  const dotRadius = s * 0.1;
  const spacing = s * 0.25;
  const startY = y - s * 0.5;
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.arc(x, startY + i * spacing, dotRadius, 0, Math.PI * 2);
    g.strokePath();
  }
}

/**
 * Wave laser icon — a short red beam that **stops** at a bright blocking edge,
 * hinting at the hitscan shot that deals 1 damage to the first thing it meets
 * and runs its short level-0 extent when nothing intercepts it
 * (AH-0MVREBUJ5004HDRQ, AH-0MW10J31B0053E56).
 */
function drawWaveLaserIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Short horizontal beam.
  g.beginPath();
  g.moveTo(x - s * 0.9, y);
  g.lineTo(x + s * 0.9, y);
  g.strokePath();
  // The intercept: a short perpendicular bar where the beam stops (no
  // pass-through chevrons — the beam never pierces).
  for (const bx of [-0.2, 0.5]) {
    g.beginPath();
    g.moveTo(x + s * bx, y - s * 0.55);
    g.lineTo(x + s * bx, y + s * 0.55);
    g.strokePath();
  }
}

/**
 * Cluster missile icon — a central warhead with four fragment dots radiating
 * outward along short spokes, hinting at the Missile Command MIRV split.
 */
function drawClusterIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Central missile body (stroked, matching the other weapon icon style).
  g.beginPath();
  g.arc(x, y, s * 0.28, 0, Math.PI * 2);
  g.strokePath();
  // Four fragment warheads radiating along short spokes.
  for (let i = 0; i < 4; i++) {
    const angle = (Math.PI / 2) * i + Math.PI / 4;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    g.beginPath();
    g.moveTo(x + dx * s * 0.4, y + dy * s * 0.4);
    g.lineTo(x + dx * s * 0.72, y + dy * s * 0.72);
    g.strokePath();
    g.beginPath();
    g.arc(x + dx * s * 0.88, y + dy * s * 0.88, s * 0.14, 0, Math.PI * 2);
    g.strokePath();
  }
}

/**
 * Options icon — a central ship dot ringed by orbiting satellite pods, hinting
 * at the Gradius Options escort that trails the ship and fires alongside it.
 */
function drawOptionsIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Central ship.
  g.beginPath();
  g.arc(x, y, s * 0.22, 0, Math.PI * 2);
  g.strokePath();
  // Orbit ring.
  g.beginPath();
  g.arc(x, y, s * 0.72, 0, Math.PI * 2);
  g.strokePath();
  // Two satellite pods on the orbit (base escort).
  for (let i = 0; i < 2; i++) {
    const angle = Math.PI * i + Math.PI / 6;
    g.beginPath();
    g.arc(
      x + Math.cos(angle) * s * 0.72,
      y + Math.sin(angle) * s * 0.72,
      s * 0.16,
      0,
      Math.PI * 2,
    );
    g.strokePath();
  }
}

/**
 * Ricochet icon — a zig-zag "bank shot" path bouncing between two walls,
 * hinting at the Centipede edge-reflecting pellet.
 */
function drawRicochetIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Two vertical walls the pellet banks between.
  for (const wx of [-0.7, 0.7]) {
    g.beginPath();
    g.moveTo(x + s * wx, y - s * 0.8);
    g.lineTo(x + s * wx, y + s * 0.8);
    g.strokePath();
  }
  // Zig-zag trajectory reflecting off each wall.
  g.beginPath();
  g.moveTo(x - s * 0.7, y - s * 0.5);
  g.lineTo(x + s * 0.7, y + s * 0.1);
  g.lineTo(x - s * 0.7, y + s * 0.6);
  g.strokePath();
}

/**
 * Nova icon — two concentric rings around a core dot, hinting at the
 * expanding onFire pulse centred on the ship.
 */
function drawNovaIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.arc(x, y, s * 0.85, 0, Math.PI * 2);
  g.strokePath();
  g.beginPath();
  g.arc(x, y, s * 0.5, 0, Math.PI * 2);
  g.strokePath();
  g.beginPath();
  g.arc(x, y, s * 0.14, 0, Math.PI * 2);
  g.strokePath();
}

/**
 * Mortar icon — a lobbed shell (rounded body) with an arced trajectory and
 * a small blast burst, hinting at the random detonation.
 */
function drawMortarIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  // Arced trajectory from the lower-left to the shell.
  g.beginPath();
  g.moveTo(x - s * 0.8, y + s * 0.4);
  g.lineTo(x - s * 0.3, y - s * 0.4);
  g.lineTo(x + s * 0.15, y - s * 0.1);
  g.strokePath();
  // Shell body (rounded) at the arc's end.
  g.beginPath();
  g.arc(x + s * 0.3, y + s * 0.25, s * 0.32, 0, Math.PI * 2);
  g.strokePath();
  // Blast ticks radiating from the shell.
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const r0 = s * 0.45;
    const r1 = s * 0.8;
    g.beginPath();
    g.moveTo(x + s * 0.3 + Math.cos(angle) * r0, y + s * 0.25 + Math.sin(angle) * r0);
    g.lineTo(x + s * 0.3 + Math.cos(angle) * r1, y + s * 0.25 + Math.sin(angle) * r1);
    g.strokePath();
  }
}

/**
 * Arc icon — a jagged lightning bolt, hinting at the chaining electric
 * strike between nearby targets.
 */
function drawArcIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.moveTo(x + s * 0.25, y - s * 0.95);
  g.lineTo(x - s * 0.45, y + s * 0.05);
  g.lineTo(x - s * 0.05, y + s * 0.05);
  g.lineTo(x - s * 0.25, y + s * 0.95);
  g.lineTo(x + s * 0.45, y - s * 0.05);
  g.lineTo(x + s * 0.05, y - s * 0.05);
  g.closePath();
  g.strokePath();
}

/**
 * Quake icon — two wide concentric ground-wave rings with radiating ground
 * cracks, hinting at the larger area-denial onFire ring centred on the ship
 * (F3, parent AH-0MXEIDMD40018VSV).
 */
function drawQuakeIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.arc(x, y, s * 0.9, 0, Math.PI * 2);
  g.strokePath();
  g.beginPath();
  g.arc(x, y, s * 0.42, 0, Math.PI * 2);
  g.strokePath();
  // Ground cracks radiating out past the inner ring.
  for (const angle of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    g.beginPath();
    g.moveTo(x + Math.cos(angle) * s * 0.55, y + Math.sin(angle) * s * 0.55);
    g.lineTo(x + Math.cos(angle) * s * 0.78, y + Math.sin(angle) * s * 0.78);
    g.strokePath();
  }
}

/**
 * Depth Charge icon — two small detonation rings offset diagonally with
 * short splash ticks, hinting at the onRandom pair of low-damage blasts
 * (F4, parent AH-0MXEIDMD40018VSV).
 */
function drawDepthChargeIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  const centres = [
    { cx: x - s * 0.42, cy: y + s * 0.18 },
    { cx: x + s * 0.42, cy: y - s * 0.18 },
  ];
  for (const { cx, cy } of centres) {
    g.beginPath();
    g.arc(cx, cy, s * 0.4, 0, Math.PI * 2);
    g.strokePath();
    g.beginPath();
    g.arc(cx, cy, s * 0.2, 0, Math.PI * 2);
    g.strokePath();
    // Three splash ticks fanning out from each small blast.
    for (const angle of [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6]) {
      g.beginPath();
      g.moveTo(cx + Math.cos(angle) * s * 0.48, cy + Math.sin(angle) * s * 0.48);
      g.lineTo(cx + Math.cos(angle) * s * 0.7, cy + Math.sin(angle) * s * 0.7);
      g.strokePath();
    }
  }
}

/**
 * Rear Guard icon — a chevron pointing backwards (down) with a small
 * trailing dot, hinting at the rearward shot (AH-0MVCRC52P001YIPW).
 */
function drawRearGuardIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.moveTo(x - s * 0.7, y - s * 0.35);
  g.lineTo(x, y + s * 0.35);
  g.lineTo(x + s * 0.7, y - s * 0.35);
  g.strokePath();
  g.beginPath();
  g.arc(x, y - s * 0.75, s * 0.16, 0, Math.PI * 2, false);
  g.strokePath();
}

/**
 * Broadside icon — two horizontal lances leaving the hull in opposite
 * directions, hinting at the perpendicular pair (AH-0MVCRC52P001YIPW).
 */
function drawBroadsideIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.moveTo(x - s * 0.95, y);
  g.lineTo(x - s * 0.2, y);
  g.moveTo(x + s * 0.2, y);
  g.lineTo(x + s * 0.95, y);
  g.strokePath();
  // Arrowheads at both lance tips.
  g.beginPath();
  g.moveTo(x - s * 0.6, y - s * 0.22);
  g.lineTo(x - s * 0.95, y);
  g.lineTo(x - s * 0.6, y + s * 0.22);
  g.moveTo(x + s * 0.6, y - s * 0.22);
  g.lineTo(x + s * 0.95, y);
  g.lineTo(x + s * 0.6, y + s * 0.22);
  g.strokePath();
}

/**
 * Railgun icon — a long horizontal tracer with speed lines, hinting at the
 * line-piercing shot the weapon levels into (AH-0MVCRC52P001YIPW).
 */
function drawRailgunIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.beginPath();
  g.moveTo(x - s * 0.95, y);
  g.lineTo(x + s * 0.95, y);
  g.moveTo(x - s * 0.55, y - s * 0.3);
  g.lineTo(x + s * 0.5, y - s * 0.3);
  g.moveTo(x - s * 0.55, y + s * 0.3);
  g.lineTo(x + s * 0.5, y + s * 0.3);
  g.strokePath();
}

/**
 * Shard Swarm icon — a tight five-way fan of short shards, hinting at the
 * narrow multi-shot burst (AH-0MVCRC52P001YIPW).
 */
function drawShardSwarmIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  for (const degrees of [-30, -15, 0, 15, 30]) {
    const rad = (degrees * Math.PI) / 180;
    g.beginPath();
    g.moveTo(x, y + s * 0.6);
    g.lineTo(x + Math.sin(rad) * s * 0.85, y + s * 0.6 - Math.cos(rad) * s * 0.85);
    g.strokePath();
  }
}

/**
 * Heavy Slug icon — a thick shell with a heavy outline, hinting at the slow,
 * oversized round (AH-0MVCRC52P001YIPW).
 */
function drawHeavySlugIcon(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  s: number,
): void {
  g.strokeRect(x - s * 0.5, y - s * 0.7, s, s * 1.4);
  g.beginPath();
  g.moveTo(x - s * 0.5, y - s * 0.35);
  g.lineTo(x + s * 0.5, y - s * 0.35);
  g.strokePath();
}

// ── Field drop rendering: glowing bubble + icon ────────────────────
// Larger, legible on-field drops (AH-0MTG5MGPZ00986B4): every drop is
// surrounded by a neon bubble (glow halo + crisp ring) in its aura
// colour, drawn with raw Phaser Graphics — no external assets (GDD
// §7.1). The bubble is scaled with the drop lifecycle by the caller
// (`setScale` on the shared Graphics).
//
// Collection matches the bubble (AH-0MTVYCM2N002NKE4): `dropCollectRadius()`
// derives the pickup boundary from the same `POWER_UP_BUBBLE_RADIUS_FACTOR`
// used to draw the ring, so the ship collects a drop as soon as its hull
// touches the visible bubble and the visual and collision boundaries cannot
// drift apart.

/**
 * Radius (px) of the crisp bubble ring drawn around a drop whose icon
 * radius-extent is `size` px. Single source of truth for the visible
 * bubble (`drawDropBubble`) and the collection boundary
 * (`dropCollectRadius`).
 */
export function dropBubbleRadius(size: number): number {
  return size * POWER_UP_BUBBLE_RADIUS_FACTOR;
}

/**
 * Collection radius (px) for a drop whose icon radius-extent is `size`
 * px at lifecycle `scale`: the ship hull collects the drop on first
 * contact with its visible bubble (`dropBubbleRadius(size) × scale`).
 *
 * Tune `POWER_UP_BUBBLE_RADIUS_FACTOR` to change both the bubble and the
 * pickup boundary; scenes must use this helper rather than recomputing the
 * radius so the game and every gym stay consistent.
 */
export function dropCollectRadius(size: number, scale: number): number {
  return dropBubbleRadius(size) * scale;
}

/** Bubble aura colour for a non-combat power-up type. */
function powerUpBubbleColor(id: PowerUpId): number {
  return ICON_COLORS[id];
}

/** Bubble aura colour for a weapon/reset drop. */
function weaponBubbleColor(weaponId: WeaponDropIconId): number {
  return weaponId === 'reset' ? RESET_ICON_COLOR : WEAPON_ICON_COLORS[weaponId];
}

/**
 * Draws the glowing bubble around a drop icon into `graphics`
 * (appends — never clears). Neon style: a soft outer glow halo (two
 * stacked translucent fills, approximation of a bloom without shaders)
 * plus a crisp ring, centred at (x, y). Radius is
 * `POWER_UP_BUBBLE_RADIUS_FACTOR × size`.
 *
 * @param graphics — Caller-owned Phaser Graphics.
 * @param x — Centre x position.
 * @param y — Centre y position.
 * @param size — Drop radius extent in px (e.g. `POWER_UP_DROP_SIZE`).
 * @param color — Aura colour (per-type neon colour of the drop).
 */
export function drawDropBubble(
  graphics: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  size: number,
  color: number,
): void {
  const radius = dropBubbleRadius(size);

  // Soft outer halo — two stacked fills read as a glow on black.
  graphics.fillStyle(color, POWER_UP_BUBBLE_GLOW_ALPHA * 0.4);
  graphics.fillCircle(x, y, radius * 1.6);
  graphics.fillStyle(color, POWER_UP_BUBBLE_GLOW_ALPHA);
  graphics.fillCircle(x, y, radius * 1.2);

  // Crisp neon ring.
  graphics.lineStyle(POWER_UP_BUBBLE_STROKE_WIDTH, color, 1);
  graphics.strokeCircle(x, y, radius);
}

/**
 * Draws a complete non-combat field drop into `graphics` (cleared
 * first): glowing bubble + icon, centred at (x, y) with the given size
 * (radius extent in px).
 */
export function drawPowerUpDrop(
  graphics: Phaser.GameObjects.Graphics,
  id: PowerUpId,
  x: number,
  y: number,
  size: number,
): void {
  graphics.clear();
  drawDropBubble(graphics, x, y, size, powerUpBubbleColor(id));
  _drawPowerUpIcon(graphics, id, x, y, size);
}

/**
 * Draws a complete weapon/reset field drop into `graphics` (cleared
 * first): glowing bubble + icon, centred at (x, y) with the given size
 * (radius extent in px).
 */
export function drawWeaponDrop(
  graphics: Phaser.GameObjects.Graphics,
  weaponId: WeaponDropIconId,
  x: number,
  y: number,
  size: number,
): void {
  graphics.clear();
  drawDropBubble(graphics, x, y, size, weaponBubbleColor(weaponId));
  _drawWeaponIcon(graphics, weaponId, x, y, size);
}