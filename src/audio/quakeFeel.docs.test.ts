/**
 * Quake feel package — audio/docs guard (F3, parent AH-0MXEIDMD40018VSV).
 *
 * Quake is the new area weapon: an `onFire` expanding ground-wave ring with a
 * larger radius than Nova for the same low 1-hit damage and a low-register
 * bass-drum sound. This guard pins the baked cue entries, their reserved seeds,
 * the cue-to-docs mapping and that the two cues are distinct assets from the
 * other `area`/heavy weapon cues (no aliasing).
 *
 * (AH-0MXTNVKE50051CTJ) Both cues were sub-bass-only and therefore inaudible
 * on laptop/phone speakers, so each now carries a slap-bass attack (a plucked
 * sawtooth fundamental plus a bandpassed string-slap noise click) layered over
 * the **retained** sub-bass body. The register guard below asserts that pairing
 * — the retained sub-bass sine **and** the new midrange transient — and a new
 * rendered-WAV spectral assertion proves the attack energy is really in the
 * baked assets, so a future recipe edit cannot silently regress audibility.
 *
 * Behavioural coverage lives in `effects.test.ts` (dispatch/assets),
 * `src/scenes/core/AoeWeapons.test.ts` (shared onFire seam ring + radius +
 * impact cue), `src/utils/weapons.test.ts` (metadata) and
 * `src/utils/weaponLevels.test.ts` (authored ladder).
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { CUE_MANIFEST } from './cueManifest';
import * as effects from './effects';

const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');

/**
 * The recipe's node blocks, keyed by node id — the text under `nodes:` between
 * one `  <id>:` line and the next (so an oscillator, its envelope and its gain
 * are separate entries, as the ToneForge compiler sees them).
 */
function parseNodes(recipe: string): Map<string, string> {
  const nodes = new Map<string, string>();
  const section = /^nodes:\n([\s\S]*?)^routing:/m.exec(recipe);
  if (!section) throw new Error('recipe has no nodes section');
  const chunks = section[1]!.split(/^  ([A-Za-z]\w*):\n/m);
  for (let i = 1; i < chunks.length; i += 2) {
    nodes.set(chunks[i]!, chunks[i + 1] ?? '');
  }
  return nodes;
}

/** The recipe's routing chains, each a list of node ids. */
function parseChains(recipe: string): string[][] {
  const chains: string[][] = [];
  const chainRe = /- chain: \[([^\]]+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = chainRe.exec(recipe)) !== null) {
    chains.push(match[1]!.split(',').map((id) => id.trim()));
  }
  return chains;
}

/**
 * Every oscillator node block in a recipe, so a guard can tell the retained
 * sub-bass sine apart from the new slap-bass pluck instead of only looking at
 * the first oscillator in the file.
 */
function oscillatorBlocks(recipe: string): string[] {
  return [...parseNodes(recipe).values()].filter((block) =>
    /kind: oscillator/.test(block),
  );
}

/** Every oscillator node's start frequency (`params.frequency`). */
function oscillatorStartFrequencies(recipe: string): number[] {
  return oscillatorBlocks(recipe)
    .map((block) => /frequency: ([\d.]+)/.exec(block))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => Number(match[1]));
}

/** The first oscillator's start frequency (the catalogue-wide proxy). */
function firstFrequency(recipe: string): number {
  const starts = oscillatorStartFrequencies(recipe);
  if (starts.length === 0) throw new Error('recipe has no oscillator');
  return starts[0]!;
}

/** True for the documented 100–200 Hz slap-bass fundamental band. */
const slapBandHz = (frequency: number): boolean =>
  frequency >= 100 && frequency <= 200;

/**
 * The oscillator node id whose start frequency is in the 100–200 Hz slap band
 * and whose waveform is a sawtooth/square pluck.
 */
function findPluckNodeId(recipe: string): string {
  for (const [id, block] of parseNodes(recipe)) {
    if (!/kind: oscillator/.test(block)) continue;
    if (!/type: (sawtooth|square)/.test(block)) continue;
    const frequency = /frequency: ([\d.]+)/.exec(block);
    if (frequency && slapBandHz(Number(frequency[1]))) return id;
  }
  throw new Error('recipe has no 100-200 Hz pluck oscillator');
}

/** The attack-layer envelope decay (seconds) routed after the pluck node. */
function pluckDecaySeconds(recipe: string): number {
  const pluckId = findPluckNodeId(recipe);
  const chain = parseChains(recipe).find((ids) => ids[0] === pluckId);
  if (!chain || chain.length < 2) throw new Error('pluck node is not routed');
  const nodes = parseNodes(recipe);
  const envelope = chain
    .slice(1)
    .map((id) => nodes.get(id) ?? '')
    .find((block) => /kind: envelope/.test(block));
  if (!envelope) throw new Error('pluck node has no routed envelope');
  const decay = /decay: ([\d.]+)/.exec(envelope);
  if (!decay) throw new Error('pluck envelope has no decay');
  return Number(decay[1]);
}

/**
 * The centre frequency of the recipe's bright click filter — the bandpass that
 * isolates the string-slap noise (the retained sub-bass layers use lowpass).
 */
function clickBandCenterHz(recipe: string): number {
  const match = /type: bandpass\s*\n\s*frequency: ([\d.]+)/.exec(recipe);
  if (!match) throw new Error('recipe has no bandpassed click layer');
  return Number(match[1]);
}

/**
 * Share of the first 40 ms of a rendered PCM WAV's energy above 200 Hz, via a
 * log-spaced bank of Goertzel resonators (dependency-free, deterministic).
 *
 * This is the documented, machine-checkable proxy for "audible on a laptop or
 * phone speaker": a cue made only of sub-bass content scores ≈ 0.001 here, so
 * a value near or above the floor means the slap-bass attack really reached the
 * baked asset. Parsing follows the sibling reader pattern in
 * `scripts/audio-balance-guard.mjs` (`analyzeWavBuffer`) — the measurement is
 * taken from the committed asset, never a fixture.
 */
function midrangeAttackShare(buffer: Buffer): number {
  let sampleRate = 0;
  let channels = 1;
  let bits = 16;
  let dataOffset = -1;
  let dataSize = 0;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      channels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12);
      bits = buffer.readUInt16LE(offset + 22);
    } else if (id === 'data' && dataOffset < 0) {
      dataOffset = offset + 8;
      dataSize = size;
    }
    offset += 8 + size + (size % 2);
  }
  if (sampleRate === 0 || dataOffset < 0) throw new Error('unparsable WAV');

  const bytesPerSample = bits / 8;
  const frameCount = Math.floor(dataSize / bytesPerSample) / channels;
  const windowFrames = Math.min(
    Math.floor(frameCount),
    Math.round((sampleRate * EARLY_WINDOW_MS) / 1000),
  );
  const window = new Float64Array(windowFrames);
  for (let i = 0; i < windowFrames; i += 1) {
    let mixed = 0;
    for (let c = 0; c < channels; c += 1) {
      const at = dataOffset + (i * channels + c) * bytesPerSample;
      mixed +=
        bits === 16 ? buffer.readInt16LE(at) / 32768 : (buffer.readUInt8(at) - 128) / 128;
    }
    // Hann window so the band energies are not smeared by the truncation.
    window[i] = (mixed / channels) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (windowFrames - 1)));
  }

  const BINS = 64;
  const MIN_HZ = 120;
  const MAX_HZ = Math.min(8000, sampleRate / 2);
  const CUTOFF_HZ = 200;
  let above = 0;
  let total = 0;
  for (let k = 0; k < BINS; k += 1) {
    const frequency = MIN_HZ * (MAX_HZ / MIN_HZ) ** (k / (BINS - 1));
    const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < windowFrames; i += 1) {
      const value = window[i]! + coefficient * s1! - s2!;
      s2 = s1;
      s1 = value;
    }
    const energy = s1 * s1 + s2 * s2 - coefficient * s1 * s2;
    total += energy;
    if (frequency > CUTOFF_HZ) above += energy;
  }
  return total > 0 ? above / total : 0;
}

/** Length of the early window the spectral guard measures (milliseconds). */
const EARLY_WINDOW_MS = 40;

const FIRE_CUE = 'playQuakeFireSound';
const IMPACT_CUE = 'playQuakeImpactSound';
const FIRE_RECIPE = 'aihell-quake-fire';
const IMPACT_RECIPE = 'aihell-quake-impact';

describe('Quake feel package — audio catalogue', () => {
  it('bakes both cues with their reserved seeds', () => {
    const fire = CUE_MANIFEST.find((entry) => entry.cue === FIRE_CUE);
    const impact = CUE_MANIFEST.find((entry) => entry.cue === IMPACT_CUE);
    expect(fire?.recipe).toBe(FIRE_RECIPE);
    expect(fire?.delivery).toBe('baked');
    expect(fire?.seeds).toEqual([32297]);
    expect(impact?.recipe).toBe(IMPACT_RECIPE);
    expect(impact?.delivery).toBe('baked');
    expect(impact?.seeds).toEqual([32298]);
  });

  it('exports both cues and registers the impact cue in the player registry (AC3)', () => {
    expect(typeof effects.playQuakeFireSound).toBe('function');
    expect(typeof effects.playQuakeImpactSound).toBe('function');
    expect(effects.isPlayerWeaponImpactCue(IMPACT_CUE)).toBe(true);
  });

  it('is a different asset from Nova, Depth Charge, Heavy Slug and Mortar — no aliasing', () => {
    const fire = CUE_MANIFEST.find((entry) => entry.cue === FIRE_CUE)!;
    const impact = CUE_MANIFEST.find((entry) => entry.cue === IMPACT_CUE)!;
    const others = [
      'playNovaFireSound',
      'playNovaImpactSound',
      'playDepthChargeFireSound',
      'playDepthChargeImpactSound',
      'playHeavySlugFireSound',
      'playHeavySlugImpactSound',
      'playMortarFireSound',
      'playMortarDetonationSound',
      'playMortarImpactSound',
    ];
    for (const cue of others) {
      const other = CUE_MANIFEST.find((entry) => entry.cue === cue)!;
      expect(other.cue, cue).toBeDefined();
      expect(fire.recipe, `fire vs ${cue}`).not.toBe(other.recipe);
      expect(impact.recipe, `impact vs ${cue}`).not.toBe(other.recipe);
      expect(fire.seeds, `fire seeds vs ${cue}`).not.toEqual(other.seeds);
      expect(impact.seeds, `impact seeds vs ${cue}`).not.toEqual(other.seeds);
    }
  });

  it('retains the sub-bass body and fronts it with a slap-bass attack (both recipes)', () => {
    const novaFire = read('audio/toneforge/recipes/aihell-nova-fire.yaml');
    for (const recipe of [FIRE_RECIPE, IMPACT_RECIPE]) {
      const source = read(`audio/toneforge/recipes/${recipe}.yaml`);
      // (1) The retained sub-bass body: the lowest oscillator is the deep sine
      // thump, still below Nova's fire fundamental.
      const starts = oscillatorStartFrequencies(source);
      const sineBody = oscillatorBlocks(source).find((block) =>
        /type: sine/.test(block),
      );
      expect(sineBody, `${recipe} keeps a sine sub body`).toBeDefined();
      expect(Number(/frequency: ([\d.]+)/.exec(sineBody!)![1])).toBeLessThan(
        firstFrequency(novaFire),
      );
      // The retained lowpassed noise layer is part of the body too.
      expect(/type: lowpass/.test(source)).toBe(true);
      // (2) The new slap-bass pluck: a saw/square fundamental inside the
      // 100–200 Hz slap band with a fast (~30 ms) decay.
      const pluck = oscillatorBlocks(source).find(
        (block) =>
          /type: (sawtooth|square)/.test(block) &&
          slapBandHz(Number(/frequency: ([\d.]+)/.exec(block)![1])),
      );
      expect(pluck, `${recipe} adds a 100-200 Hz plucked attack`).toBeDefined();
      expect(pluckDecaySeconds(source)).toBeLessThanOrEqual(0.035);
      // (3) The string-slap click: a noise layer bandpassed in the bright
      // 1–3 kHz band.
      expect(clickBandCenterHz(source)).toBeGreaterThanOrEqual(1000);
      expect(clickBandCenterHz(source)).toBeLessThanOrEqual(3000);
      // (4) The identity strings the docs guard on are retained.
      expect(source).toContain(recipe === FIRE_RECIPE ? 'bass-drum' : 'low');
      expect(Math.min(...starts)).toBeLessThan(200);
    }
  });
});

describe('Quake feel package — rendered assets carry the midrange attack (AH-0MXTNVKE50051CTJ)', () => {
  it('puts a documented share of early-window energy above 200 Hz in both baked cues', () => {
    // The sub-bass body alone measured ~0.1–0.2 % of early-window energy above
    // 200 Hz (inaudible on laptop/phone speakers); with the slap-bass attack
    // both cues now measure ≈ 10–12 %. The documented floor below is set well
    // under the measured value and far above the pre-fix measurement, so a
    // recipe edit that drops the transient fails here.
    const MEASURED_SHARE_FLOOR = 0.05;
    for (const [cue, asset] of [
      [FIRE_CUE, 'aihell-quake-fire.32297.wav'],
      [IMPACT_CUE, 'aihell-quake-impact.32298.wav'],
    ] as const) {
      const buffer = fs.readFileSync(
        path.resolve(process.cwd(), 'public/audio/sfx', asset),
      );
      const share = midrangeAttackShare(buffer);
      expect(share, `${cue} midrange attack share`).toBeGreaterThanOrEqual(
        MEASURED_SHARE_FLOOR,
      );
    }
  });
});

describe('Quake feel package — documentation', () => {
  it('records both cues in both AUDIO_TONEFORGE_CUE_MAPPING tables', () => {
    const doc = read('docs/AUDIO_TONEFORGE_CUE_MAPPING.md');
    expect(doc).toContain(`| \`${FIRE_CUE}\``);
    expect(doc).toContain(`| \`${IMPACT_CUE}\``);
    expect(doc).toMatch(
      new RegExp(`\\| \`${FIRE_RECIPE}\` \\| \`${FIRE_CUE}\`[^\\n]*\\| 32297 \\|`),
    );
    expect(doc).toMatch(
      new RegExp(`\\| \`${IMPACT_RECIPE}\` \\| \`${IMPACT_CUE}\`[^\\n]*\\| 32298 \\|`),
    );
  });

  it('reserves both seeds in the ToneForge README table', () => {
    const readme = read('audio/toneforge/README.md');
    expect(readme).toMatch(
      new RegExp(`\\| \`${FIRE_RECIPE}\\.yaml\` \\| \`${FIRE_CUE}\`[^\\n]*\\| 32297 \\|`),
    );
    expect(readme).toMatch(
      new RegExp(
        `\\| \`${IMPACT_RECIPE}\\.yaml\` \\| \`${IMPACT_CUE}\`[^\\n]*\\| 32298 \\|`,
      ),
    );
  });

  it('records the Quake rows in the GDD and README', () => {
    const gdd = read('docs/Game Design Document.md');
    expect(gdd).toContain('**Quake**');
    expect(gdd).toContain('| Quake fire |');
    expect(gdd).toContain('| Quake impact |');
    const readme = read('README.md');
    expect(readme).toContain('`quake`');
    expect(readme).toContain('playQuakeImpactSound');
  });
});
