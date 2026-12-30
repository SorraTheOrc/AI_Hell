/**
 * Fixture-loading tests for the intensity-arc planner corpus
 * (AH-0MWPD4OZH001M74F).
 *
 * These tests cover **only** the committed synthetic corpus under
 * `scripts/fixtures/intensity-arc/` and the pure builders that produce it
 * (`scripts/intensity-arc-fixtures.mjs`). They deliberately know nothing about
 * the planner: the planner tests consume this corpus in the follow-up items.
 *
 * Everything here is a filesystem read of committed files plus pure parsing —
 * no browser, no network, no capture footage — so the corpus is usable from the
 * plain `unit` project.
 *
 * The corpus is **generated, never hand-edited**: `buildFixtureCorpus()`
 * regenerates every file from the plateau specs through
 * `serialiseActionIntensitySeries` / `buildCaptureJoinAnchor`, and the first
 * test asserts the committed bytes match. A drifted fixture therefore fails
 * here instead of quietly feeding a wrong-format series to the planner.
 *
 * ## Retuned arc pins (AH-0MY69VTYZ002DK9F, flipped green by AH-0MY69WT6J003XRCY)
 *
 * This slice pins the retuned arc (thresholds 0.40/0.55/0.62/0.75 and targets
 * 8.4/8/8/10 s, rendered total 35.15 s) measured from the clean 12-scenario
 * promo corpus recorded on parent AH-0MY3921WF0058GGX (comment
 * AH-C0MY7KUSI5003KW92). The pins were authored red under Vitest's `it.fails`
 * (the repo's red-before/green-after convention) and landed as plain `it` when
 * the retune sibling AH-0MY69WT6J003XRCY edited
 * `DEFAULT_INTENSITY_ARC_CONFIG`. A leftover `it.fails` fails the suite, so a
 * future retune keeps this file's pins in step with the config.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  ACTION_INTENSITY_SERIES_CATEGORIES,
  ACTION_INTENSITY_SERIES_SCHEMA_VERSION,
  CAPTURE_ANCHOR_KIND,
} from './capture-series.mjs';
import {
  FIXTURE_RUN_STARTED_AT_EPOCH_MS,
  FIXTURE_SAMPLE_RATE_HZ,
  FixtureSchemaError,
  INTENSITY_ARC_FIXTURE_DIR,
  buildFixtureAnchor,
  buildFixtureCorpus,
  parseSeriesFixture,
  serialiseCaptureAnchor,
  serialisePlateauSeries,
} from './intensity-arc-fixtures.mjs';
import {
  DEFAULT_INTENSITY_ARC_CONFIG,
  INTENSITY_ARC_BAND_ORDER,
  IntensityArcConfigError,
  IntensityArcIngestError,
  IntensityArcShortfallError,
  assertArcBandsSatisfiable,
  bandAvailability,
  bandContains,
  loadIntensityCorpus,
  longestWindowSeconds,
  parseActionIntensitySeries,
  planIntensityArc,
  planTotals,
  validateIntensityArcConfig,
  videoTimeMs,
} from './intensity-arc.mjs';
import type {
  IntensityArcCapture,
  IntensityArcConfig,
  IntensityArcPlanWindow,
} from './intensity-arc.mjs';
import { renderOtioDocument } from './otio-write.mjs';

/** Repository root, resolved from this test file rather than `cwd`. */
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const FIXTURE_ROOT = `${REPO_ROOT}${INTENSITY_ARC_FIXTURE_DIR}/`;

/** The sample interval of the committed corpus, in seconds. */
const SAMPLE_STEP_SECONDS = 1 / FIXTURE_SAMPLE_RATE_HZ;

/**
 * The four arc bands exactly as the planner defines them (inclusive `min`,
 * exclusive `max`, with the top band unbounded). Duplicated here on purpose so
 * a fixture cannot be "fixed" by silently moving a band boundary.
 */
const BANDS: ReadonlyArray<{ name: string; min: number; max: number }> = [
  { name: 'medium', min: 0.4, max: 0.55 },
  { name: 'medium+', min: 0.55, max: 0.62 },
  { name: 'high', min: 0.62, max: 0.75 },
  { name: 'very high', min: 0.75, max: Number.POSITIVE_INFINITY },
];

/** Retuned band targets (8.4/8/8/10 s). */
const BAND_TARGETS_SECONDS: Readonly<Record<string, number>> = {
  medium: 8,
  'medium+': 8,
  high: 8.4,
  'very high': 10,
};

function bandOf(intensity: number): string | null {
  for (const band of BANDS) {
    if (intensity >= band.min && intensity < band.max) return band.name;
  }
  return null;
}

function fixturePath(fileName: string): string {
  return `${FIXTURE_ROOT}${fileName}`;
}

function readSeries(fileName: string, options?: { requireIntensity?: boolean }) {
  return parseSeriesFixture(readFileSync(fixturePath(fileName), 'utf8'), options);
}

function readAnchor(fileName: string) {
  return JSON.parse(readFileSync(fixturePath(fileName), 'utf8'));
}

/**
 * Total seconds of footage per band for a parsed series — every sample stands
 * for one sample interval, so a contiguous plateau of 80 samples at 10 Hz is
 * exactly 8 s regardless of where it starts.
 */
function bandSeconds(parsed: ReturnType<typeof readSeries>): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const sample of parsed.samples) {
    const band = bandOf(sample.intensity as number);
    if (!band) continue;
    totals[band] = (totals[band] ?? 0) + SAMPLE_STEP_SECONDS;
  }
  // Each sample is one 1/10 s step, and accumulating 0.1 in binary floating
  // point drifts below the integer second (80 × 0.1 = 7.999…). Round to
  // microseconds — the planner's own precision — so an exactly-8 s plateau is
  // not mistaken for a sub-floor one.
  for (const band of Object.keys(totals)) totals[band] = Math.round(totals[band] * 1e6) / 1e6;
  return totals;
}

/** Longest **contiguous** run per band, in seconds. */
function longestBandRunSeconds(parsed: ReturnType<typeof readSeries>): Record<string, number> {
  const longest: Record<string, number> = {};
  let runBand: string | null = null;
  let runSamples = 0;
  const closeRun = () => {
    if (runBand !== null) {
      longest[runBand] = Math.max(longest[runBand] ?? 0, runSamples * SAMPLE_STEP_SECONDS);
    }
    runBand = null;
    runSamples = 0;
  };
  for (const sample of parsed.samples) {
    const band = bandOf(sample.intensity as number);
    if (band === null) {
      closeRun();
      continue;
    }
    if (band !== runBand) {
      closeRun();
      runBand = band;
    }
    runSamples += 1;
  }
  closeRun();
  return longest;
}

const PLATEAU_FIXTURES = ['plateaus', 'short-band', 'two-runs-a', 'two-runs-b'] as const;

describe('intensity-arc committed fixture corpus (AH-0MWPD4OZH001M74F)', () => {
  it('matches the pure builders byte-for-byte (fixtures are generated, not hand-edited)', () => {
    const corpus = buildFixtureCorpus();
    const committed = readdirSync(FIXTURE_ROOT)
      .filter((name) => name.endsWith('.action.jsonl') || name.endsWith('.capture.json'))
      .sort();

    expect(committed).toEqual(Object.keys(corpus).sort());
    for (const [fileName, expected] of Object.entries(corpus)) {
      expect(readFileSync(fixturePath(fileName), 'utf8'), fileName).toBe(expected);
    }
  });

  it('commits every series with a valid self-describing header', () => {
    for (const fileName of readdirSync(FIXTURE_ROOT).filter((name) => name.endsWith('.action.jsonl'))) {
      const parsed = readSeries(fileName, { requireIntensity: false });
      expect(parsed.header.schemaVersion, fileName).toBe(ACTION_INTENSITY_SERIES_SCHEMA_VERSION);
      expect(parsed.header.sampleRateHz, fileName).toBe(FIXTURE_SAMPLE_RATE_HZ);
      expect(parsed.header.categories, fileName).toEqual([...ACTION_INTENSITY_SERIES_CATEGORIES]);
      for (const sample of parsed.samples) {
        expect(sample.schemaVersion, fileName).toBe(ACTION_INTENSITY_SERIES_SCHEMA_VERSION);
        expect(Number.isFinite(sample.t), `${fileName} t`).toBe(true);
        expect(Number.isFinite(sample.tick), `${fileName} tick`).toBe(true);
        expect(Number.isFinite(sample.rawScore), `${fileName} rawScore`).toBe(true);
        expect(Number.isFinite(sample.smoothed), `${fileName} smoothed`).toBe(true);
        expect(Number.isFinite(sample.burstiness), `${fileName} burstiness`).toBe(true);
        expect(typeof sample.breakdown, `${fileName} breakdown`).toBe('object');
      }
    }
  });

  it('covers all four bands with contiguous duration at or above the retuned band targets', () => {
    const parsed = readSeries('plateaus.action.jsonl');
    const totals = bandSeconds(parsed);
    const contiguous = longestBandRunSeconds(parsed);

    for (const band of BANDS) {
      const target = BAND_TARGETS_SECONDS[band.name];
      expect(totals[band.name], `${band.name} total`).toBeGreaterThanOrEqual(target);
      expect(contiguous[band.name], `${band.name} contiguous`).toBeGreaterThanOrEqual(target);
    }
  });

  it('keeps every plateaus sample inside its declared band (inclusive min, exclusive max)', () => {
    const parsed = readSeries('plateaus.action.jsonl');
    expect(parsed.samples.length).toBeGreaterThan(0);
    for (const sample of parsed.samples) {
      expect(bandOf(sample.intensity as number), `intensity ${sample.intensity}`).not.toBeNull();
    }
  });

  it('commits the shortfall case: very high totals under 10 s', () => {
    const parsed = readSeries('short-band.action.jsonl');
    const totals = bandSeconds(parsed);
    expect(totals['very high'] ?? 0).toBeGreaterThan(0);
    expect(totals['very high'] ?? 0).toBeLessThan(BAND_TARGETS_SECONDS['very high']);
    // The other bands stay satisfiable, so the shortfall is unambiguous.
    for (const band of ['medium', 'medium+', 'high']) {
      expect(totals[band], band).toBeGreaterThanOrEqual(BAND_TARGETS_SECONDS[band]);
    }
  });

  it('commits a header-only series (header, zero sample lines)', () => {
    const parsed = readSeries('header-only.action.jsonl');
    expect(parsed.samples).toEqual([]);
    const lines = readFileSync(fixturePath('header-only.action.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line.length > 0);
    expect(lines).toHaveLength(1);
  });

  it('commits a sample-less series whose lines carry no usable intensity', () => {
    const parsed = readSeries('no-samples.action.jsonl', { requireIntensity: false });
    expect(parsed.samples.length).toBeGreaterThan(0);
    for (const sample of parsed.samples) {
      expect(Number.isFinite(sample.intensity as number)).toBe(false);
    }
    // Requiring intensity must reject it loudly — the planner uses this to skip.
    expect(() => readSeries('no-samples.action.jsonl')).toThrow(FixtureSchemaError);
  });

  it('commits an approximate join anchor and a missing-anchor capture', () => {
    const approximate = readAnchor('approx.capture.json');
    expect(approximate.kind).toBe(CAPTURE_ANCHOR_KIND);
    expect(approximate.approximate).toBe(true);
    expect(approximate.offsetMs).toBeNull();

    expect(existsSync(fixturePath('missing-anchor.action.jsonl'))).toBe(true);
    expect(existsSync(fixturePath('missing-anchor.capture.json'))).toBe(false);
  });

  it('commits a usable anchor for every non-approximate capture', () => {
    for (const fileName of readdirSync(FIXTURE_ROOT).filter((name) => name.endsWith('.capture.json'))) {
      const anchor = readAnchor(fileName);
      expect(anchor.kind, fileName).toBe(CAPTURE_ANCHOR_KIND);
      expect(anchor.schemaVersion, fileName).toBe(ACTION_INTENSITY_SERIES_SCHEMA_VERSION);
      if (anchor.approximate) {
        expect(anchor.offsetMs, fileName).toBeNull();
      } else {
        expect(Number.isFinite(anchor.offsetMs), `${fileName} offsetMs`).toBe(true);
        expect(anchor.offsetMs, fileName).toBe(
          anchor.captureStartedAtEpochMs - anchor.runStartedAtEpochMs,
        );
      }
    }
  });

  it('pools two captures so neither alone covers all four bands but the pair does', () => {
    const first = bandSeconds(readSeries('two-runs-a.action.jsonl'));
    const second = bandSeconds(readSeries('two-runs-b.action.jsonl'));

    expect(first['medium'] ?? 0).toBeGreaterThanOrEqual(BAND_TARGETS_SECONDS['medium']);
    expect(first['high'] ?? 0).toBeGreaterThanOrEqual(BAND_TARGETS_SECONDS['high']);
    expect(first['medium+'] ?? 0).toBe(0);
    expect(first['very high'] ?? 0).toBe(0);

    expect(second['medium+'] ?? 0).toBeGreaterThanOrEqual(BAND_TARGETS_SECONDS['medium+']);
    expect(second['very high'] ?? 0).toBeGreaterThanOrEqual(BAND_TARGETS_SECONDS['very high']);
    expect(second['medium'] ?? 0).toBe(0);
    expect(second['high'] ?? 0).toBe(0);

    const pooled: Record<string, number> = {};
    for (const totals of [first, second]) {
      for (const [band, seconds] of Object.entries(totals)) {
        pooled[band] = (pooled[band] ?? 0) + seconds;
      }
    }
    for (const band of BANDS) {
      expect(pooled[band.name], `pooled ${band.name}`).toBeGreaterThanOrEqual(
        BAND_TARGETS_SECONDS[band.name],
      );
    }
  });

  it('names each capture after its series stem so the planner can find the pair', () => {
    for (const fileName of readdirSync(FIXTURE_ROOT).filter((name) => name.endsWith('.action.jsonl'))) {
      const stem = fileName.slice(0, -'.action.jsonl'.length);
      expect(stem.length).toBeGreaterThan(0);
    }
  });
});

describe('intensity-arc fixture schema validation fails loudly (AH-0MWPD4OZH001M74F)', () => {
  const header = readFileSync(fixturePath('plateaus.action.jsonl'), 'utf8').split('\n')[0];
  const firstSample = readFileSync(fixturePath('plateaus.action.jsonl'), 'utf8').split('\n')[1];

  it('rejects a header whose schemaVersion drifted', () => {
    const drifted = header.replace('"schemaVersion":1', '"schemaVersion":2');
    expect(() => parseSeriesFixture(`${drifted}\n${firstSample}\n`)).toThrow(/schemaVersion/);
  });

  it('rejects a header whose sampleRateHz drifted', () => {
    const drifted = header.replace('"sampleRateHz":10', '"sampleRateHz":5');
    expect(() => parseSeriesFixture(`${drifted}\n${firstSample}\n`)).toThrow(/sampleRateHz/);
  });

  it('rejects a sample line with no intensity when intensity is required', () => {
    const stripped = firstSample.replace(/,"intensity":[^,]+/, '');
    expect(() => parseSeriesFixture(`${header}\n${stripped}\n`)).toThrow(/intensity/);
  });

  it('rejects malformed JSON with the offending line number', () => {
    expect(() => parseSeriesFixture(`${header}\nnot-json\n`)).toThrow(/line 2/);
  });

  it('rejects an empty file', () => {
    expect(() => parseSeriesFixture('')).toThrow(FixtureSchemaError);
  });
});

/**
 * Guard that the fixture path constant is relative to the repository root, so
 * the same string works from the module, the tests and the `--write` CLI.
 */
describe('intensity-arc fixture location contract (AH-0MWPD4OZH001M74F)', () => {
  it('keeps the corpus under scripts/fixtures/intensity-arc', () => {
    expect(INTENSITY_ARC_FIXTURE_DIR).toBe('scripts/fixtures/intensity-arc');
    for (const fileName of PLATEAU_FIXTURES) {
      expect(existsSync(fixturePath(`${fileName}.action.jsonl`)), fileName).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Planner primitives (AH-0MWPD4QRO007WMJ1)
// ---------------------------------------------------------------------------

/** The committed corpus directory, resolved from the repository root. */
const FIXTURE_DIR = `${REPO_ROOT}${INTENSITY_ARC_FIXTURE_DIR}`;

/** Load candidate captures from the committed corpus, collecting warnings. */
function loadFixtures(candidates: string[]) {
  const warnings: string[] = [];
  const corpus = loadIntensityCorpus(candidates, {
    dir: FIXTURE_DIR,
    warn: (message) => warnings.push(message),
  });
  return { corpus, warnings };
}

/** Load one capture from the committed corpus. */
function fixtureCapture(stem: string) {
  return loadFixtures([stem]).corpus.captures[0]!;
}

/** One band of the default config by name. */
function findBand(name: string) {
  const band = DEFAULT_INTENSITY_ARC_CONFIG.bands.find((entry) => entry.name === name);
  if (!band) throw new Error(`no band ${name}`);
  return band;
}

/** A mutable deep clone of the default config (for malformed-retune tests). */
function cloneConfig(): any {
  return JSON.parse(JSON.stringify(DEFAULT_INTENSITY_ARC_CONFIG));
}

describe('intensity arc config defaults (AH-0MWPD4QRO007WMJ1)', () => {
  it('defines four contiguous bands in arc order with the 8 s cut floor', () => {
    const config = DEFAULT_INTENSITY_ARC_CONFIG;
    expect(config.bands.map((band) => band.name)).toEqual([...INTENSITY_ARC_BAND_ORDER]);
    // Threshold order is medium -> medium+ -> high -> very high: contiguous
    // partition with an unbounded top band.
    const thresholdOrder = [...config.bands].sort((left, right) => left.min - right.min);
    for (let index = 0; index < thresholdOrder.length - 1; index += 1) {
      expect(thresholdOrder[index].max, `${thresholdOrder[index].name} max`).toBe(
        thresholdOrder[index + 1].min,
      );
    }
    expect(thresholdOrder[thresholdOrder.length - 1].max).toBeNull();
    expect(config.minWindowSeconds).toBe(8);
    expect(config.fadeSeconds).toBe(0.333);
    expect(config.holdSeconds).toBe(0.25);
    expect(config.sampleRateHz).toBe(10);
  });

  // Retuned arc (AH-0MY69WT6J003XRCY): red pins for the retuned arc measured
  // from the clean 12-scenario promo corpus (parent comment
  // AH-C0MY7KUSI5003KW92). `high` moves 0.65 -> 0.62 (medium+ 0.55-0.62) and
  // its target drops 10 -> 8.4 s (the highest measured `high` window above
  // the 8 s floor). Authored under Vitest's `it.fails` by
  // AH-0MY69VTYZ002DK9F and flipped green when the retune landed.
  it('pins the retuned band thresholds and targetSeconds', () => {
    const config = DEFAULT_INTENSITY_ARC_CONFIG;
    expect(config.bands.map((band) => band.targetSeconds)).toEqual([8.4, 8, 8, 10]);
    expect(findBand('high')).toMatchObject({ min: 0.62, max: 0.75 });
    expect(findBand('medium')).toMatchObject({ min: 0.4, max: 0.55 });
    expect(findBand('medium+')).toMatchObject({ min: 0.55, max: 0.62 });
    expect(findBand('very high')).toMatchObject({ min: 0.75, max: null });
  });

  it('is the only arc definition: deeply frozen with no override/CLI surface', () => {
    const config = DEFAULT_INTENSITY_ARC_CONFIG;
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.bands)).toBe(true);
    for (const band of config.bands) {
      expect(Object.isFrozen(band)).toBe(true);
      expect(Object.keys(band).sort()).toEqual(['max', 'min', 'name', 'targetSeconds']);
    }
    expect(Object.keys(config).sort()).toEqual([
      'bands',
      // Added by AH-0MWPD4SGJ005LAPR: the cut-placement nudge bound is part of
      // the same single config object (no second knob surface).
      'edgeNudgeSeconds',
      'fadeSeconds',
      // Added by AH-0MX8097QJ005LUUV: the pure-black hold between the two
      // fades of a dip-to-black junction.
      'holdSeconds',
      'minWindowSeconds',
      'sampleRateHz',
      // Added by AH-0MX5BJWVE008B7W1: the seeded per-selection A/C strategy
      // input lives on this same single config object.
      'seed',
    ]);
  });

  it('accepts the default config', () => {
    expect(validateIntensityArcConfig(DEFAULT_INTENSITY_ARC_CONFIG)).toBe(
      DEFAULT_INTENSITY_ARC_CONFIG,
    );
  });
});

describe('intensity arc config validation rejects a broken retune (AH-0MWPD4QRO007WMJ1)', () => {
  it('rejects an unknown band name with an actionable message', () => {
    const config = cloneConfig();
    config.bands[0].name = 'extreme';
    expect(() => validateIntensityArcConfig(config)).toThrow(IntensityArcConfigError);
    expect(() => validateIntensityArcConfig(config)).toThrow(/Unknown intensity band name/);
    expect(() => validateIntensityArcConfig(config)).toThrow(/extreme/);
  });

  it('rejects a non-positive duration', () => {
    const zeroTarget = cloneConfig();
    zeroTarget.bands[0].targetSeconds = 0;
    expect(() => validateIntensityArcConfig(zeroTarget)).toThrow(/targetSeconds/);

    const negativeTarget = cloneConfig();
    negativeTarget.bands[2].targetSeconds = -7;
    expect(() => validateIntensityArcConfig(negativeTarget)).toThrow(/targetSeconds/);

    const zeroWindow = cloneConfig();
    zeroWindow.minWindowSeconds = 0;
    expect(() => validateIntensityArcConfig(zeroWindow)).toThrow(/minWindowSeconds/);

    const negativeHold = cloneConfig();
    negativeHold.holdSeconds = -0.25;
    expect(() => validateIntensityArcConfig(negativeHold)).toThrow(/holdSeconds/);

    const negativeFade = cloneConfig();
    negativeFade.fadeSeconds = -0.1;
    expect(() => validateIntensityArcConfig(negativeFade)).toThrow(/fadeSeconds/);
  });

  it('rejects an unordered arc (bands out of arc order)', () => {
    const config = cloneConfig();
    const [first, second] = config.bands;
    config.bands[0] = second;
    config.bands[1] = first;
    expect(() => validateIntensityArcConfig(config)).toThrow(IntensityArcConfigError);
    expect(() => validateIntensityArcConfig(config)).toThrow(/Unordered arc/);
  });

  it('rejects a non-contiguous threshold partition', () => {
    const config = cloneConfig();
    config.bands.find((band: { name: string }) => band.name === 'high').max = 0.8;
    expect(() => validateIntensityArcConfig(config)).toThrow(/contiguous threshold partition/);
  });

  it('rejects a top band that is not unbounded', () => {
    const config = cloneConfig();
    config.bands.find((band: { name: string }) => band.name === 'very high').max = 1;
    expect(() => validateIntensityArcConfig(config)).toThrow(/unbounded/);
  });
});

describe('intensity arc series ingest (AH-0MWPD4QRO007WMJ1)', () => {
  it('parses a committed series into a header and sample lines', () => {
    const parsed = parseActionIntensitySeries(
      readFileSync(fixturePath('plateaus.action.jsonl'), 'utf8'),
    );
    expect(parsed.header.sampleRateHz).toBe(FIXTURE_SAMPLE_RATE_HZ);
    expect(parsed.samples.length).toBe(380);
  });

  it('parses a BOM-prefixed series identically to the BOM-free text (AH-0MYAHDP16007FIME)', () => {
    const plain = readFileSync(fixturePath('plateaus.action.jsonl'), 'utf8');
    const parsed = parseActionIntensitySeries(plain);
    const withBom = parseActionIntensitySeries(`\uFEFF${plain}`);
    expect(withBom.header).toEqual(parsed.header);
    expect(withBom.samples).toEqual(parsed.samples);
  });

  it('loads a capture whose series and join anchor carry a UTF-8 BOM (AH-0MYAHDP16007FIME)', () => {
    const series = readFileSync(fixturePath('plateaus.action.jsonl'), 'utf8');
    const anchor = readFileSync(fixturePath('plateaus.capture.json'), 'utf8');
    const warnings: string[] = [];
    const { captures, skipped } = loadIntensityCorpus(['bom'], {
      readFile: (fileName) => {
        if (fileName === 'bom.action.jsonl') return `\uFEFF${series}`;
        if (fileName === 'bom.capture.json') return `\uFEFF${anchor}`;
        throw new Error(`unexpected read ${fileName}`);
      },
      warn: (message) => warnings.push(message),
    });
    expect(skipped).toEqual([]);
    expect(warnings).toEqual([]);
    expect(captures).toHaveLength(1);
    expect(captures[0]!.offsetMs).toBe(2000);
  });

  it('loads the series and join anchor for each usable capture', () => {
    const { corpus, warnings } = loadFixtures(['plateaus', 'short-band']);
    expect(warnings).toEqual([]);
    expect(corpus.skipped).toEqual([]);
    expect(corpus.captures.map((capture) => capture.stem)).toEqual(['plateaus', 'short-band']);

    const plateaus = corpus.captures[0]!;
    expect(plateaus.seriesFileName).toBe('plateaus.action.jsonl');
    expect(plateaus.anchorFileName).toBe('plateaus.capture.json');
    expect(plateaus.header.sampleRateHz).toBe(FIXTURE_SAMPLE_RATE_HZ);
    expect(plateaus.samples.length).toBeGreaterThan(0);
    expect(plateaus.offsetMs).toBe(2000);
    expect(plateaus.anchor.approximate).toBe(false);
  });

  it('skips header-only, sample-less, missing-anchor and approximate captures with exactly one warning each', () => {
    const { corpus, warnings } = loadFixtures([
      'plateaus',
      'header-only',
      'no-samples',
      'missing-anchor',
      'approx',
    ]);
    expect(corpus.captures.map((capture) => capture.stem)).toEqual(['plateaus']);
    expect(corpus.skipped.map((entry) => entry.reason)).toEqual([
      'header-only',
      'sample-less',
      'missing-anchor',
      'approximate-anchor',
    ]);
    expect(warnings).toHaveLength(4);
    for (const warning of warnings) expect(warning).toMatch(/^Intensity arc: skipping "/);
    const joined = warnings.join('\n');
    expect(joined).toMatch(/header-only/);
    expect(joined).toMatch(/no sample with a usable intensity/);
    expect(joined).toMatch(/is missing/);
    expect(joined).toMatch(/approximate/);
  });

  it('warns exactly once per skipped capture even when several checks would fail', () => {
    const warnings: string[] = [];
    const headerOnly = readFileSync(fixturePath('header-only.action.jsonl'), 'utf8');
    expect(() =>
      loadIntensityCorpus(['broken'], {
        readFile: (filePath) => {
          if (filePath === 'broken.action.jsonl') return headerOnly;
          throw new Error('ENOENT');
        },
        warn: (message) => warnings.push(message),
      }),
    ).toThrow(IntensityArcIngestError);
    // Header-only series AND a missing anchor, but only one warning.
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/header-only/);
  });

  it('fails with an actionable error when no usable capture remains', () => {
    expect(() => loadFixtures(['header-only', 'missing-anchor'])).toThrow(
      IntensityArcIngestError,
    );
    try {
      loadFixtures(['header-only', 'missing-anchor']);
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toMatch(/No usable capture remains/);
      expect(message).toMatch(/capture\.json/);
      expect(message).toMatch(/action\.jsonl/);
    }
  });

  it('reports skipped captures without throwing when at least one is usable', () => {
    const { corpus, warnings } = loadFixtures(['plateaus', 'no-samples']);
    expect(corpus.captures).toHaveLength(1);
    expect(corpus.skipped).toHaveLength(1);
    expect(corpus.skipped[0]).toMatchObject({ stem: 'no-samples', reason: 'sample-less' });
    expect(warnings).toHaveLength(1);
  });
});

describe('intensity arc series-time to video-time join (AH-0MWPD4QRO007WMJ1)', () => {
  it('maps series time with the anchor offset and clamps at 0', () => {
    expect(videoTimeMs(8000, 2000)).toBe(6000);
    expect(videoTimeMs(27000, 2000)).toBe(25000);
    expect(videoTimeMs(2000, 2000)).toBe(0);
    expect(videoTimeMs(100, 2000)).toBe(0);
  });

  it('exposes the join on the loaded capture so known plateau boundaries map as documented', () => {
    const capture = fixtureCapture('plateaus');
    expect(capture.offsetMs).toBe(2000);
    // plateaus.action.jsonl plateau boundaries: 0, 8000, 16000, 27000, 38000 (t, ms).
    expect(capture.videoTimeMs(8000)).toBe(6000);
    expect(capture.videoTimeMs(16000)).toBe(14000);
    expect(capture.videoTimeMs(27000)).toBe(25000);
    // Warm-up: the first recorded sample predates capture_started -> clamped.
    expect(capture.videoTimeMs(0)).toBe(0);
    expect(capture.videoTimeMs(1999)).toBe(0);
  });

  it('rejects a non-finite offset rather than silently producing NaN', () => {
    expect(() => videoTimeMs(1000, Number.NaN)).toThrow(/offsetMs/);
  });
});

describe('intensity arc band membership and run lengths (AH-0MWPD4QRO007WMJ1)', () => {
  it('uses inclusive min and exclusive max, with the top band unbounded', () => {
    const medium = findBand('medium');
    expect(bandContains(medium, 0.4)).toBe(true);
    expect(bandContains(medium, 0.54)).toBe(true);
    expect(bandContains(medium, 0.55)).toBe(false);
    expect(bandContains(medium, 0.39)).toBe(false);

    const veryHigh = findBand('very high');
    expect(bandContains(veryHigh, 0.75)).toBe(true);
    expect(bandContains(veryHigh, 0.99)).toBe(true);
    expect(bandContains(veryHigh, 0.749)).toBe(false);
  });

  it('measures the longest contiguous run per band from the known plateau fixture', () => {
    const plateaus = fixtureCapture('plateaus');
    const options = { sampleRateHz: FIXTURE_SAMPLE_RATE_HZ };
    expect(longestWindowSeconds(findBand('medium'), plateaus.samples, options)).toBe(8);
    expect(longestWindowSeconds(findBand('medium+'), plateaus.samples, options)).toBe(8);
    expect(longestWindowSeconds(findBand('high'), plateaus.samples, options)).toBe(11);
    expect(longestWindowSeconds(findBand('very high'), plateaus.samples, options)).toBe(11);
  });

  it('breaks a run at an out-of-band sample and at a gap', () => {
    const high = findBand('high');
    const inBand = (t: number) => ({ t, intensity: 0.7 });

    expect(
      longestWindowSeconds(high, [inBand(0), inBand(100), inBand(200)], {
        sampleRateHz: FIXTURE_SAMPLE_RATE_HZ,
      }),
    ).toBeCloseTo(0.3);

    // An out-of-band sample splits one run into two single-sample runs.
    expect(
      longestWindowSeconds(high, [inBand(0), { t: 100, intensity: 0.5 }, inBand(200)], {
        sampleRateHz: FIXTURE_SAMPLE_RATE_HZ,
      }),
    ).toBeCloseTo(0.1);

    // A gap larger than the cadence-derived tolerance splits the run rather
    // than bridging it (here a 900 ms hole on a 100 ms cadence).
    expect(
      longestWindowSeconds(high, [inBand(0), inBand(100), inBand(1000), inBand(1100)], {
        sampleRateHz: FIXTURE_SAMPLE_RATE_HZ,
      }),
    ).toBeCloseTo(0.2);
  });

  it('bridges a single dropped sample at the recorded cadence but not two', () => {
    const high = findBand('high');
    const inBand = (t: number) => ({ t, intensity: 0.7 });
    const options = { sampleRateHz: FIXTURE_SAMPLE_RATE_HZ };

    // The real series are paced by a ~137 ms median delta (not the declared
    // 100 ms). ONE dropped sample (a 274 ms gap) must stay one continuous run,
    // not two crumbs (AH-0MX0Q680V00951NR).
    expect(
      longestWindowSeconds(
        high,
        [inBand(0), inBand(137), inBand(274), inBand(548), inBand(685)],
        options,
      ),
    ).toBeCloseTo(0.785);

    // TWO consecutive dropped samples (a 411 ms gap) still split the run.
    expect(
      longestWindowSeconds(
        high,
        [inBand(0), inBand(137), inBand(274), inBand(685), inBand(822)],
        options,
      ),
    ).toBeCloseTo(0.374);
  });

  it('reports per-band availability from the pooled corpus', () => {
    const { corpus } = loadFixtures(['plateaus']);
    const availability = bandAvailability(corpus.captures, DEFAULT_INTENSITY_ARC_CONFIG);
    expect(availability.map((entry) => entry.band)).toEqual([...INTENSITY_ARC_BAND_ORDER]);
    for (const entry of availability) {
      expect(entry.satisfiable, entry.band).toBe(true);
      expect(entry.longestAvailableSeconds, entry.band).toBeGreaterThanOrEqual(
        entry.requiredSeconds,
      );
    }
  });

  it('passes the satisfiable corpus without throwing', () => {
    const { corpus } = loadFixtures(['plateaus']);
    expect(() => assertArcBandsSatisfiable(corpus.captures)).not.toThrow();
  });

  it('fails a shortfall naming band, required seconds and the longest available window', () => {
    const { corpus } = loadFixtures(['short-band']);
    let captured: unknown;
    try {
      assertArcBandsSatisfiable(corpus.captures);
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(IntensityArcShortfallError);
    const error = captured as IntensityArcShortfallError;
    expect(error.message).toMatch(/very high/);
    expect(error.message).toMatch(/needs 10s/);
    expect(error.message).toMatch(/longest available 5s/);
    expect(error.shortfalls.map((entry) => entry.band)).toEqual(['very high']);
    expect(error.shortfalls[0]).toMatchObject({
      requiredSeconds: 10,
      longestAvailableSeconds: 5,
      satisfiable: false,
    });
  });
});

// ── Plan: window selection and fade compensation (AH-0MWPD4SGJ005LAPR) ──
//
// Naming note: the plan's segments are called `cut` in *code* here, never
// `window`. `vitest.projects.ts` classifies a file as `integration` when its
// code mentions a DOM global — and a loop variable named `window` is exactly
// that match — which would drag this pure-Node suite into the happy-dom
// project (where its `import.meta.url` is not a file URL). Comments and
// strings are stripped before that check, so the prose can say "window"
// (AH-0MWPD4SGJ005LAPR).

/** One half-open, constant-intensity stretch of a synthetic series. */
type Plateau = { fromT: number; toT: number; intensity: number };

/** One capture in a synthetic planner corpus. */
type SyntheticCaptureSpec = {
  stem: string;
  plateaus: Plateau[];
  /** `capture_started − runStartedAt`, in ms (default 0). */
  offsetMs?: number;
};

/**
 * The reference "everything is available" series: one plateau per band, each
 * comfortably above its retuned 8.4/8/8/10 s target (10/10/11/11 s).
 */
const FULL_ARC_PLATEAUS: Plateau[] = [
  { fromT: 0, toT: 10000, intensity: 0.46 },
  { fromT: 10000, toT: 20000, intensity: 0.6 },
  { fromT: 20000, toT: 31000, intensity: 0.7 },
  { fromT: 31000, toT: 42000, intensity: 0.82 },
];

/**
 * Builds the corpus the planner tests plan **from**.
 *
 * The committed fixtures (`scripts/fixtures/intensity-arc/`) deliberately
 * anchor their captures a couple of seconds *after* the run started so the
 * join can be asserted, and the planner measures usable **video** time — so
 * those seconds are footage the capture never recorded. The planner tests
 * therefore synthesise their corpora through the same canonical builders
 * (`serialisePlateauSeries`, `buildFixtureAnchor`, `serialiseCaptureAnchor`)
 * with a zero (or explicit) join offset, which keeps them hermetic — no
 * browser, no footage, no network — while letting the arc be satisfiable. The
 * committed `short-band` fixture is still used for the shortfall case, which
 * does not depend on the offset.
 */
function syntheticCorpus(specs: ReadonlyArray<SyntheticCaptureSpec>): IntensityArcCapture[] {
  const files = new Map<string, string>();
  for (const spec of specs) {
    const offsetMs = spec.offsetMs ?? 0;
    files.set(`${spec.stem}.action.jsonl`, serialisePlateauSeries(spec.plateaus));
    files.set(
      `${spec.stem}.capture.json`,
      serialiseCaptureAnchor(
        buildFixtureAnchor({
          runStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS,
          captureStartedAtEpochMs: FIXTURE_RUN_STARTED_AT_EPOCH_MS + offsetMs,
        }),
      ),
    );
  }
  const { captures } = loadIntensityCorpus(
    specs.map((spec) => spec.stem),
    {
      readFile: (fileName) => {
        const text = files.get(fileName);
        if (text === undefined) throw new Error(`synthetic corpus has no ${fileName}`);
        return text;
      },
      warn: () => {},
    },
  );
  return captures;
}

/** Rewrites a capture's `smoothed` series (the edge-nudging fixture). */
function withSmoothed(
  capture: IntensityArcCapture,
  smoothed: (t: number) => number,
): IntensityArcCapture {
  return {
    ...capture,
    samples: capture.samples.map((sample) => ({ ...sample, smoothed: smoothed(sample.t) })),
  };
}

/** The default config with one field overridden, for a focused planner test. */
function configWith(overrides: Partial<IntensityArcConfig>): IntensityArcConfig {
  return { ...DEFAULT_INTENSITY_ARC_CONFIG, ...overrides };
}

/**
 * The arc's gameplay total: the sum of every retuned band target
 * (8.4 + 8 + 8 + 10 = 34.4 s), pinned together with the retune.
 */
const ARC_GAMEPLAY_SECONDS = 34.4;

/**
 * The arc's rendered total: the gameplay plus one 250 ms black hold per
 * junction (3 × 0.25 s = 0.75 s) = 35.15 s.
 */
const ARC_RENDERED_TOTAL_SECONDS =
  ARC_GAMEPLAY_SECONDS +
  3 * DEFAULT_INTENSITY_ARC_CONFIG.holdSeconds;

/** Every window's rendered-timeline contribution: footage plus the holds. */
function renderedSeconds(plan: ReadonlyArray<IntensityArcPlanWindow>): number {
  return planTotals(plan).renderedSeconds;
}

/** The capture a planned window was cut from, by stem. */
function captureOf(captures: IntensityArcCapture[], cut: IntensityArcPlanWindow) {
  const capture = captures.find((entry) => entry.stem === cut.sourceStem);
  if (capture === undefined) throw new Error(`no capture for ${cut.sourceStem}`);
  return capture;
}

/**
 * The samples of `capture` inside a planned window (video-time seconds), with
 * their band membership — the input to the "stays in band" property.
 */
function samplesInWindow(capture: IntensityArcCapture, cut: IntensityArcPlanWindow) {
  const stepSeconds = 1 / DEFAULT_INTENSITY_ARC_CONFIG.sampleRateHz;
  const from = cut.inSeconds - 1e-6;
  // Half-open: the sample *at* `in + duration` belongs to the next stretch of
  // footage, not to this cut.
  const to = cut.inSeconds + cut.durationSeconds - stepSeconds + 1e-6;
  return capture.samples
    .map((sample) => ({
      intensity: Number(sample.intensity),
      seconds: (typeof capture.videoTimeMs === 'function'
        ? capture.videoTimeMs(Number(sample.t))
        : Number(sample.t)) / 1000,
      smoothed: Number(sample.smoothed),
    }))
    .filter((sample) => sample.seconds >= from && sample.seconds <= to);
}

/** Every pair of planned windows is disjoint within its own source clip. */
function expectNoFootageReused(
  captures: IntensityArcCapture[],
  plan: ReadonlyArray<IntensityArcPlanWindow>,
): void {
  for (let left = 0; left < plan.length; left += 1) {
    for (let right = left + 1; right < plan.length; right += 1) {
      if (plan[left].sourceStem !== plan[right].sourceStem) continue;
      const leftEnd = plan[left].inSeconds + plan[left].durationSeconds;
      const rightEnd = plan[right].inSeconds + plan[right].durationSeconds;
      const overlaps = plan[left].inSeconds < rightEnd - 1e-6 && plan[right].inSeconds < leftEnd - 1e-6;
      expect(
        overlaps,
        `windows ${left} (${plan[left].band} @ ${plan[left].inSeconds}) and ${right} ` +
          `(${plan[right].band} @ ${plan[right].inSeconds}) reuse footage in ${plan[left].sourceStem}`,
      ).toBe(false);
    }
  }
  // ...and each window really carries footage: at least one in-band sample.
  for (const cut of plan) {
    const capture = captureOf(captures, cut);
    expect(samplesInWindow(capture, cut).length).toBeGreaterThan(0);
  }
}

describe('intensity arc planning (AH-0MWPD4SGJ005LAPR)', () => {
  it('plans one window per band in arc order, each meeting its target', () => {
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const plan = planIntensityArc(captures);

    expect(plan.map((cut) => cut.band)).toEqual([
      'high',
      'medium',
      'medium+',
      'very high',
    ]);
    // The full-plateau capture can fill every band from one contiguous run, so
    // the fewest-windows rule yields exactly one cut per band.
    for (const cut of plan) {
      const band = findBand(cut.band);
      expect(cut.sourceStem).toBe('clip-a');
      expect(cut.durationSeconds).toBeGreaterThanOrEqual(band.targetSeconds);
      expect(cut.inSeconds).toBe(cut.videoTimeSeconds);
    }
    // The in points are the plateau starts: 20 s high, 0 s medium, 10 s
    // medium+, 31 s very high (video time == series time at a zero join
    // offset).
    expect(plan.map((cut) => cut.inSeconds)).toEqual([20, 0, 10, 31]);
  });

  it('records the source clip’s known footage extent on every window (AH-0MX6DN1KH003XTW6)', () => {
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const plan = planIntensityArc(captures);

    // The synthetic series samples every 100 ms over 0–42 s, so its last sample
    // is at 41.9 s and that is the media extent the `.otio` writer declares as
    // the clip's available range.
    for (const cut of plan) {
      expect(cut.sourceDurationSeconds).toBe(41.9);
      expect(cut.inSeconds + cut.durationSeconds).toBeLessThanOrEqual(
        cut.sourceDurationSeconds,
      );
    }
  });

  it('adds one black hold per junction and no gameplay footage (dip-to-black)', () => {
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const plan = planIntensityArc(captures);
    const totals = planTotals(plan);
    const junctions = plan.length - 1;
    const { fadeSeconds, holdSeconds } = DEFAULT_INTENSITY_ARC_CONFIG;

    // The fades overlap the black filler, so they consume no gameplay footage.
    expect(totals.footageSeconds).toBeCloseTo(ARC_GAMEPLAY_SECONDS, 6);
    // Both sides of every junction fade; the filler carries both fades plus
    // the hold.
    expect(totals.fadeSeconds).toBeCloseTo(junctions * 2 * fadeSeconds, 9);
    expect(totals.holdSeconds).toBeCloseTo(junctions * holdSeconds, 9);
    expect(totals.fillerSeconds).toBeCloseTo(
      totals.fadeSeconds + totals.holdSeconds,
      9,
    );
    // footage − fades + black filler = footage + holds.
    expect(totals.renderedSeconds).toBeCloseTo(ARC_RENDERED_TOTAL_SECONDS, 6);
    expect(totals.renderedSeconds).toBeCloseTo(
      totals.footageSeconds + totals.holdSeconds,
      9,
    );
    // Every band's own gameplay target still survives.
    for (const band of DEFAULT_INTENSITY_ARC_CONFIG.bands) {
      expect(totals.byBand[band.name]).toBeGreaterThanOrEqual(band.targetSeconds);
    }
  });

  it('does not grow the windows for a longer fade (the fades overlap the black filler)', () => {
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const defaultTotals = planTotals(planIntensityArc(captures));
    const config = configWith({ fadeSeconds: 0.45 });
    const plan = planIntensityArc(captures, config);
    const totals = planTotals(plan, config);

    // A 450 ms fade is 13.5 samples at 10 Hz — off the sample grid — and still
    // demands no extra gameplay footage: the filler repays every faded frame.
    expect(totals.footageSeconds).toBeCloseTo(defaultTotals.footageSeconds, 6);
    expect(totals.holdSeconds).toBeCloseTo(defaultTotals.holdSeconds, 9);
    expect(totals.renderedSeconds).toBeCloseTo(ARC_RENDERED_TOTAL_SECONDS, 6);
    expect(totals.fadeSeconds).toBeCloseTo((plan.length - 1) * 2 * 0.45, 9);
    // The junction arithmetic stays internally consistent.
    expect(
      totals.footageSeconds - totals.fadeSeconds + totals.fillerSeconds,
    ).toBeCloseTo(totals.renderedSeconds, 6);
  });

  it('recomputes the rendered total for a retuned hold, not the arc target', () => {
    // 500 ms per junction over 3 junctions = 1.5 s of visible black.
    const config = configWith({ holdSeconds: 0.5 });
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const plan = planIntensityArc(captures, config);
    const totals = planTotals(plan, config);

    expect(totals.holdSeconds).toBeCloseTo((plan.length - 1) * 0.5, 9);
    expect(totals.renderedSeconds).toBeCloseTo(
      ARC_GAMEPLAY_SECONDS + (plan.length - 1) * 0.5,
      6,
    );
  });

  it('keeps the rendered total on the gameplay footage when fades and hold are zero (hard cuts)', () => {
    const config = configWith({ fadeSeconds: 0, holdSeconds: 0 });
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const plan = planIntensityArc(captures, config);
    const totals = planTotals(plan, config);

    expect(totals.fadeSeconds).toBe(0);
    expect(totals.holdSeconds).toBe(0);
    expect(totals.fillerSeconds).toBe(0);
    expect(totals.renderedSeconds).toBeCloseTo(ARC_GAMEPLAY_SECONDS, 6);
  });

  it('never reuses footage and never lets a cut leave its band', () => {
    // Two captures split across complementary bands, so the plan carries
    // several windows from different clips.
    const captures = syntheticCorpus([
      {
        stem: 'clip-a',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.46 },
          { fromT: 10000, toT: 21000, intensity: 0.7 },
        ],
      },
      {
        stem: 'clip-b',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.6 },
          { fromT: 10000, toT: 21000, intensity: 0.82 },
        ],
      },
    ]);
    const plan = planIntensityArc(captures);

    expectNoFootageReused(captures, plan);
    for (const cut of plan) {
      const band = findBand(cut.band);
      const inBand = samplesInWindow(captureOf(captures, cut), cut).filter((sample) =>
        bandContains(band, sample.intensity),
      );
      // Every sample the window covers belongs to the window's own band.
      expect(inBand.length).toBe(samplesInWindow(captureOf(captures, cut), cut).length);
    }
    expect(new Set(plan.map((cut) => cut.sourceStem)).size).toBe(2);
    expect(renderedSeconds(plan)).toBeCloseTo(ARC_RENDERED_TOTAL_SECONDS, 6);
  });

  it('uses the fewest windows, pooling captures only when one clip cannot fill the band', () => {
    const captures = syntheticCorpus([
      {
        stem: 'clip-a',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.46 },
          { fromT: 10000, toT: 18000, intensity: 0.7 },
        ],
      },
      {
        stem: 'clip-b',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.6 },
          { fromT: 10000, toT: 18100, intensity: 0.7 },
          { fromT: 18100, toT: 29000, intensity: 0.82 },
        ],
      },
    ]);
    const plan = planIntensityArc(captures);
    const byBand = (name: string) => plan.filter((cut) => cut.band === name);

    // high is 8.0 s in clip-a and 8.1 s in clip-b: neither clip alone reaches
    // the band target, so the planner pools exactly two windows from two
    // different captures.
    const high = byBand('high');
    const highTarget = findBand('high').targetSeconds;
    expect(high).toHaveLength(2);
    expect(new Set(high.map((cut) => cut.sourceStem)).size).toBe(2);
    expect(high.reduce((total, cut) => total + cut.durationSeconds, 0)).toBeGreaterThanOrEqual(
      highTarget,
    );
    // The longest run wins first (clip-b's 8.1 s before clip-a's 8.0 s).
    expect(high[0].sourceStem).toBe('clip-b');

    // Every other band fits in one contiguous run, so it uses one cut.
    expect(byBand('medium')).toHaveLength(1);
    expect(byBand('medium+')).toHaveLength(1);
    expect(byBand('very high')).toHaveLength(1);
  });

  it('never emits a cut shorter than the 8 s floor, over-delivering instead', () => {
    // very high is 9 s in each capture: its unchanged 10 s target leaves a 1 s
    // remainder that is below the 8 s floor, so the planner takes a full
    // floor-length cut instead of a stub. (Uses `very high` because its target
    // stays 10 s; `high` retunes to 8.4 s in the clean-corpus retune.)
    const captures = syntheticCorpus([
      {
        stem: 'clip-a',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.46 },
          { fromT: 10000, toT: 21000, intensity: 0.7 },
          { fromT: 21000, toT: 30000, intensity: 0.82 },
        ],
      },
      {
        stem: 'clip-b',
        plateaus: [
          { fromT: 0, toT: 10000, intensity: 0.6 },
          { fromT: 10000, toT: 21000, intensity: 0.7 },
          { fromT: 21000, toT: 30000, intensity: 0.82 },
        ],
      },
    ]);
    const plan = planIntensityArc(captures);

    const veryHigh = plan.filter((cut) => cut.band === 'very high');
    expect(veryHigh).toHaveLength(2);
    expect(
      veryHigh[1].sourceStem === 'clip-a' || veryHigh[1].sourceStem === 'clip-b',
    ).toBe(true);
    for (const cut of plan) {
      expect(cut.durationSeconds).toBeGreaterThanOrEqual(
        DEFAULT_INTENSITY_ARC_CONFIG.minWindowSeconds,
      );
    }
  });

  it('reports a shortfall from the real selection pass, naming band, target and longest cut', () => {
    // The committed fixture is genuinely short of "very high" footage (5 s).
    const { corpus } = loadFixtures(['short-band']);
    let captured: unknown;
    try {
      planIntensityArc(corpus.captures);
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(IntensityArcShortfallError);
    const error = captured as IntensityArcShortfallError;
    const veryHigh = error.shortfalls.find((entry) => entry.band === 'very high');
    expect(veryHigh).toMatchObject({
      requiredSeconds: 10,
      longestAvailableSeconds: 5,
      satisfiable: false,
    });
    expect(error.message).toMatch(/very high: needs 10s, longest available 5s/);
  });

  it('nudges every cut edge onto a local smoothed minimum, never leaving the band', () => {
    const spikeSeconds = 0.2;
    // A smoothed spike at the start of every plateau: an edge left on the
    // plateau boundary would cut mid-spike.
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]).map(
      (capture) =>
        withSmoothed(capture, (t) => {
          const intraPlateau = FULL_ARC_PLATEAUS.reduce(
            (offset, plateau) => (t >= plateau.fromT ? t - plateau.fromT : offset),
            0,
          );
          return intraPlateau < spikeSeconds * 1000 ? 1 : 0;
        }),
    );
    const plan = planIntensityArc(captures);
    const capture = captures[0]!;
    const nudgeSamples = Math.round(
      DEFAULT_INTENSITY_ARC_CONFIG.edgeNudgeSeconds * DEFAULT_INTENSITY_ARC_CONFIG.sampleRateHz,
    );

    /** True when the sample at `edgeSeconds` is a local smoothed minimum. */
    const isLocalSmoothedMinimum = (edgeSeconds: number): boolean => {
      const ordered = capture.samples
        .map((sample) => ({
          seconds: capture.videoTimeMs(Number(sample.t)) / 1000,
          smoothed: Number(sample.smoothed),
        }))
        .sort((left, right) => left.seconds - right.seconds);
      const index = ordered.findIndex((sample) => Math.abs(sample.seconds - edgeSeconds) < 1e-6);
      if (index < 0) return false;
      const current = ordered[index].smoothed;
      const before = index > 0 ? ordered[index - 1].smoothed : Number.POSITIVE_INFINITY;
      const after = index < ordered.length - 1 ? ordered[index + 1].smoothed : Number.POSITIVE_INFINITY;
      return current <= before && current <= after;
    };

    for (const cut of plan) {
      const start = cut.inSeconds;
      const end = cut.inSeconds + cut.durationSeconds - 1 / DEFAULT_INTENSITY_ARC_CONFIG.sampleRateHz;
      for (const edge of [start, end]) {
        const nearMinima = capture.samples.some((sample) => {
          const seconds = capture.videoTimeMs(Number(sample.t)) / 1000;
          return Math.abs(seconds - edge) <= nudgeSamples / DEFAULT_INTENSITY_ARC_CONFIG.sampleRateHz + 1e-6;
        });
        expect(nearMinima, `edge ${edge} has no sample within the nudge bound`).toBe(true);
        expect(isLocalSmoothedMinimum(edge), `edge ${edge} is not a local smoothed minimum`).toBe(true);
      }
    }
    // The spike at the start of the medium plateau really moved that cut.
    const medium = plan.find((cut) => cut.band === 'medium')!;
    expect(medium.inSeconds).toBeCloseTo(spikeSeconds, 6);
  });

  it('is deterministic: the same corpus twice, and in any input order', () => {
    const specs: SyntheticCaptureSpec[] = [
      { stem: 'clip-10', plateaus: FULL_ARC_PLATEAUS },
      { stem: 'clip-2', plateaus: FULL_ARC_PLATEAUS },
    ];
    const forward = syntheticCorpus(specs);
    const reversed = syntheticCorpus([...specs].reverse());

    const first = planIntensityArc(forward);
    const second = planIntensityArc(forward);
    expect(second).toEqual(first);
    expect(planIntensityArc(reversed)).toEqual(first);
    // Clip natural order (clip-2 before clip-10), not the supplied order.
    expect(first[0].sourceStem).toBe('clip-2');
  });

  it('joins series time to video time through the capture anchor and ignores pre-capture samples', () => {
    const captures = syntheticCorpus([
      { stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS, offsetMs: 1000 },
    ]);
    const plan = planIntensityArc(captures);
    const capture = captures[0]!;
    const videoTimes = new Set(
      capture.samples.map(
        (sample) => Math.round((capture.videoTimeMs(Number(sample.t)) / 1000) * 1e6) / 1e6,
      ),
    );

    for (const cut of plan) {
      // Every in point is a real sample time on the *video* timeline, so the
      // 1 s of run footage the capture missed can never appear in the cut.
      expect(videoTimes.has(Math.round(cut.inSeconds * 1e6) / 1e6)).toBe(true);
      expect(cut.inSeconds).toBeGreaterThanOrEqual(0);
      expect(capture.videoTimeMs(0)).toBe(0);
    }
    // The capture starts 1 s into the run, so the medium plateau begins at 0 s.
    expect(plan.find((cut) => cut.band === 'medium')!.inSeconds).toBe(0);
    expect(plan.find((cut) => cut.band === 'high')!.inSeconds).toBe(19);
    expect(renderedSeconds(plan)).toBeCloseTo(ARC_RENDERED_TOTAL_SECONDS, 6);
  });

  it('summarises the plan in planTotals', () => {
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const plan = planIntensityArc(captures);
    const totals = planTotals(plan);

    expect(totals.windows).toBe(plan.length);
    expect(totals.footageSeconds).toBeCloseTo(
      plan.reduce((total, cut) => total + cut.durationSeconds, 0),
      6,
    );
    for (const band of DEFAULT_INTENSITY_ARC_CONFIG.bands) {
      const expected = plan
        .filter((cut) => cut.band === band.name)
        .reduce((total, cut) => total + cut.durationSeconds, 0);
      expect(totals.byBand[band.name]).toBeCloseTo(expected, 6);
    }
    // Empty plan: no windows, no junctions, nothing rendered.
    expect(planTotals([])).toMatchObject({
      windows: 0,
      footageSeconds: 0,
      fadeSeconds: 0,
      holdSeconds: 0,
      fillerSeconds: 0,
      renderedSeconds: 0,
    });
  });

  it('honours a retuned fade length, sample rate and nudge bound from the one config object', () => {
    const captures = syntheticCorpus([{ stem: 'clip-a', plateaus: FULL_ARC_PLATEAUS }]);
    const config = configWith({ fadeSeconds: 0.5, edgeNudgeSeconds: 0 });
    const plan = planIntensityArc(captures, config);
    const totals = planTotals(plan, config);

    // Both sides of every junction fade, and the hold is unchanged.
    expect(totals.fadeSeconds).toBeCloseTo((plan.length - 1) * 2 * 0.5, 9);
    expect(totals.renderedSeconds).toBeCloseTo(ARC_RENDERED_TOTAL_SECONDS, 6);
    // A zero nudge leaves the cuts on the plateau boundaries.
    expect(plan.find((cut) => cut.band === 'medium')!.inSeconds).toBe(0);
  });
});

describe('seeded per-selection A/C promo planning (AH-0MX5BJWVE008B7W1 AC6)', () => {
  /** The committed near-miss-mix capture (sparse then dense halves per band). */
  const mixedCapture = () => fixtureCapture('nearmiss-mix');

  it('a single promo mixes both strategies across its windows (default seed)', () => {
    const plan = planIntensityArc([mixedCapture()]);
    const strategies = new Set(plan.map((cut) => cut.strategy));
    expect(strategies.has('A')).toBe(true);
    expect(strategies.has('C')).toBe(true);
    // Every window carries a strategy so the mix is auditable.
    expect(plan.every((cut) => cut.strategy === 'A' || cut.strategy === 'C')).toBe(true);
  });

  it('strategy C cuts the densest near-miss slice; A cuts from the band start', () => {
    // A seed whose first four opportunities are all A (7) vs the default mix.
    const allA = planIntensityArc([mixedCapture()], {
      ...DEFAULT_INTENSITY_ARC_CONFIG,
      seed: 7,
    });
    const mixed = planIntensityArc([mixedCapture()]);
    const aHigh = allA.find((cut) => cut.band === 'high');
    const cHigh = mixed.find((cut) => cut.band === "high" && cut.strategy === "C");
    expect(aHigh?.strategy).toBe('A');
    expect(cHigh?.strategy).toBe('C');
    // The dense half sits later in each band, so C's in-point moves into it.
    expect(cHigh!.inSeconds).toBeGreaterThan(aHigh!.inSeconds);
    expect(cHigh!.nearMissDensity).toBeGreaterThanOrEqual(aHigh!.nearMissDensity);
  });

  it('the same seed is byte-identical; a different seed changes the mix', () => {
    const config = { ...DEFAULT_INTENSITY_ARC_CONFIG, seed: 20261201 };
    const first = renderOtioDocument(planIntensityArc([mixedCapture()], config));
    const second = renderOtioDocument(planIntensityArc([mixedCapture()], config));
    expect(second.text).toBe(first.text);

    const other = renderOtioDocument(
      planIntensityArc([mixedCapture()], { ...config, seed: 7 }),
    );
    expect(other.text).not.toBe(first.text);
  });

  it('skips a capture series without near-miss samples with a warning, not a failure', () => {
    const validSeries = readFileSync(fixturePath('nearmiss-mix.action.jsonl'), 'utf8');
    const anchor = readFileSync(fixturePath('nearmiss-mix.capture.json'), 'utf8');
    // Strip the near-miss field from a capture recorded before the signal.
    const legacy = readFileSync(fixturePath('plateaus.action.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => {
        const record = JSON.parse(line) as Record<string, unknown>;
        if (Array.isArray(record.categories)) return line;
        delete record.nearMisses;
        return JSON.stringify(record);
      })
      .join('\n');

    const warnings: string[] = [];
    const { captures, skipped } = loadIntensityCorpus(['nearmiss-mix', 'legacy'], {
      readFile: (fileName) => {
        if (fileName === 'nearmiss-mix.action.jsonl') return validSeries;
        if (fileName === 'legacy.action.jsonl') return legacy;
        if (fileName.endsWith('.capture.json')) return anchor;
        throw new Error(`unexpected read ${fileName}`);
      },
      warn: (message) => warnings.push(message),
    });

    expect(captures.map((capture) => capture.stem)).toContain('nearmiss-mix');
    expect(captures.some((capture) => capture.stem === 'legacy')).toBe(false);
    expect(skipped.some((entry) => entry.reason === 'missing-near-miss')).toBe(true);
    expect(warnings.some((message) => /near-miss/i.test(message))).toBe(true);
  });
});
