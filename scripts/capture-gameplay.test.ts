/**
 * Hermetic tests for the automated gameplay capture spike
 * (AH-0MUWMFF3C002WOBK).
 *
 * These cover the pure, testable halves of the capture tool — the
 * deterministic bot plan and the "is this clip non-trivial?" predicate —
 * without booting a browser or a Vite server. The browser/encode pipeline
 * itself is exercised by the opt-in `npm run capture` command (a real
 * recording cannot run in the vitest suite: `src/test/setup.ts` stubs the
 * canvas, so there is nothing real to record).
 *
 * ## Spawned-CLI tests and load
 *
 * The tests that spawn the real `capture-gameplay.mjs` CLI (the
 * `--list-scenarios` and the bad-config fail-fast tests) declare an explicit
 * per-test timeout (~60 s) instead of inheriting Vitest's 5 s default: under
 * a saturated shared host, spawning the Vite-SSR loader alone can exceed the
 * default, which used to surface as a misleading "Test timed out" flake
 * (AH-0MVE112BV006EDSZ, AH-0MVE466JU001HR8T, AH-0MVSAPI66009T6PU — family
 * of the load-remediation epic AH-0MVSBEIVK003XAFB). See
 * `docs/dev/test-suite-timing.md` §Per-file timing budgets.
 *
 * @vitest-environment node
 */

import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { cliSpawnEnv } from './cliChildEnv';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

import {
  AUDIO_SILENCE_PEAK_FLOOR,
  AUDIO_SILENCE_RMS_FLOOR,
  BASE_SWEEP_PATTERN,
  CAPTURE_MIME_CANDIDATES,
  DEFAULT_CAPTURE_DURATION_MS,
  MOVE_KEYS,
  MIN_EFFECTIVE_FPS,
  buildScriptedPlan,
  combineClipVerdict,
  evaluateAudioTrack,
  installGameAudioTap,
  isNonTrivialClip,
  planDurationMs,
  resolveCaptureMimeType,
} from './capture-bot.mjs';
import {
  estimateRemainingMs,
  formatAudioSummary,
  formatDuration,
  formatProgress,
  setupHint,
} from './capture-progress.mjs';
import {
  DEFAULT_CAPTURE_COUNT,
  RUN_ENDED_EVENT,
  RUN_ENDED_STATE_KEY,
  RUN_ENDED_STORE_KEY,
  COMPOSITE_CANVAS_ID,
  buildIterationRecord,
  buildRunEndedListenerPlan,
  buildScenarioCapturePlan,
  captureExitCode,
  captureStartKeys,
  captureStartPlan,
  captureUrl,
  describeScenario,
  findCapturedScenario,
  formatScenarioList,
  installRunEndedListener,
  listScenarios,
  loadBotTuningConfigFile,
  parseCaptureArgs,
  parseCaptureCount,
  planCaptureRun,
  planScenarioLaunch,
  readRunEndedSignal,
  renderScenarioListing,
  readDevTelemetryBuffer,
  resolveCaptureMode,
  evaluateHangarActivation,
  evaluateDemoActivation,
  evaluateSceneActivation,
  DEMO_SCENE_KEY,
  HANGAR_WAR_TRAVERSAL_SCENE_KEY,
  HANGAR_TRAVERSAL_HOLD_MS,
  HANGAR_TRAVERSAL_START_TIMEOUT_MS,
  buildHangarTraversalRequest,
  HANGAR_SCENE_KEY,
  buildHangarWarFlagPlan,
  installHangarWarFlag,
  FEATURE_FLAGS_STORAGE_KEY,
  HANGAR_WAR_FEATURE_FLAG,
  resolveOutputPaths,
  resolveScenesOutputPath,
  loadScenesForCapture,
  driveSceneSequence,
  installCaptureComposite,
  runCaptureIterations,
  runCaptureSession,
  readDevTelemetryBufferInChunks,
  readDevTelemetryChunk,
  TELEMETRY_READ_CHUNK_CHARS,
  summariseCaptureBatch,
  uniquifyOutputPath,
  START_KEY_GAP_MS,
  BOT_TUNING_STORAGE_KEY,
  installBotTuningConfig,
  writeCaptureSeriesArtifacts,
  explainMidRunFailure,
  watchForMidRunNavigation,
} from './capture-gameplay.mjs';
import {
  ACTION_INTENSITY_SERIES_SCHEMA_VERSION as SERIES_SCHEMA_VERSION,
  ACTION_INTENSITY_SERIES_CATEGORIES,
  CAPTURE_ANCHOR_KIND,
  actionIntensitySeriesFileName,
  buildCaptureJoinAnchor,
  captureAnchorFileName,
  extractActionIntensitySeriesFromRecords,
  serialiseActionIntensitySeries,
} from './capture-series.mjs';
import { loadIntensityCorpus } from './intensity-arc.mjs';
import {
  ACTION_INTENSITY_SERIES_SCHEMA_VERSION,
  parseActionIntensitySeries,
  serialiseActionIntensitySeries as serialiseActionIntensitySeriesTs,
} from '../src/scenes/core/actionIntensitySerialiser';
import {
  FEATURE_FLAGS_STORAGE_KEY as FEATURE_FLAGS_TS_KEY,
  resolveHangarWarEnabled,
  type FeatureFlagsRecord,
} from '../src/core/featureFlags';
import {
  CDP_PIPE_STRING_LIMIT_CHARS,
  addTransportOverflowHandler,
  createDiagnosticsTracker,
  createTransportTap,
  describePendingBuffers,
  diagnosticsPathFor,
  formatByteSize,
  formatDiagnosticsProgress,
  formatDiagnosticsSummary,
  percentile,
  readPendingBuffers,
  readTransportTapSnapshot,
  summariseChunkSizes,
  writeDiagnosticsArtifact,
} from './capture-diagnostics.mjs';
import { installRecorderChunkRetention } from './capture-recorder-page.mjs';
import { createChunkSink } from './capture-chunk-sink.mjs';
import {
  RECORDING_CHUNK_BINDING,
  createRecordingPipeline,
} from './capture-recording-pipeline.mjs';
import {
  failureSalvageLine,
  salvageFailedCapture,
} from './capture-salvage.mjs';
import { CAPTURE_SCENARIOS } from './capture-scenarios.mjs';
import type { CapturePromoScenario } from './capture-scenario-schema.mjs';
import { SCENE_FADE_MS, buildScenePlan } from './capture-scenes.mjs';
import {
  CAPTURE_PROBE_PREFIX_BUDGET_BYTES,
  CAPTURE_STARTED_EVENT,
  DEFAULT_CAPTURE_TAIL_MS,
  DEFAULT_MAX_CAPTURE_DURATION_MS,
  DEMO_GAME_OVER_DWELL_MS,
  MAX_CAPTURE_CHUNK_BYTES,
  buildCaptureStartedMarker,
  buildRunEndedDetail,
  capWasReachedWithoutSignal,
  computeStopTimeMs,
  decodeRunEndedDetail,
  evaluateRunStop,
  resolveDemoGameOverDwellMs,
  shouldDemoReturnToMenu,
  summariseCaptureRun,
  waitForRunEnd,
} from './capture-run-lifecycle.mjs'


describe('buildCaptureStartedMarker (AH-0MUZQG13S006KL8K)', () => {
  it('emits the epoch-ms marker at recording start', () => {
    expect(buildCaptureStartedMarker(1_700_000_000_000)).toEqual({
      event: CAPTURE_STARTED_EVENT,
      atEpochMs: 1_700_000_000_000,
    });
  });

  it('is dev-gated and rejects non-finite epochs', () => {
    expect(buildCaptureStartedMarker(1_700_000_000_000, false)).toBeNull();
    expect(buildCaptureStartedMarker(Number.NaN)).toBeNull();
    expect(buildCaptureStartedMarker(undefined)).toBeNull();
  });
});

describe('buildScriptedPlan', () => {
  it('covers the requested duration exactly and uses only movement keys', () => {
    const plan = buildScriptedPlan(3_000);

    expect(planDurationMs(plan)).toBe(3_000);
    expect(plan.length).toBeGreaterThan(0);
    for (const step of plan) {
      expect(MOVE_KEYS).toContain(step.key);
      expect(step.holdMs).toBeGreaterThan(0);
    }
  });

  it('is deterministic — the same duration yields the same plan', () => {
    expect(buildScriptedPlan(7_000)).toEqual(buildScriptedPlan(7_000));
  });

  it('cycles the base pattern in order', () => {
    const plan = buildScriptedPlan(planDurationMs([...BASE_SWEEP_PATTERN]));

    expect(plan).toEqual([...BASE_SWEEP_PATTERN]);
  });

  it('truncates the final step rather than overshooting the duration', () => {
    const plan = buildScriptedPlan(100);

    expect(plan).toEqual([{ key: BASE_SWEEP_PATTERN[0].key, holdMs: 100 }]);
    expect(planDurationMs(plan)).toBe(100);
  });

  it('defaults to the standard clip length', () => {
    expect(planDurationMs(buildScriptedPlan())).toBe(
      DEFAULT_CAPTURE_DURATION_MS,
    );
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'returns an empty plan for invalid duration %p',
    (duration) => {
      expect(buildScriptedPlan(duration)).toEqual([]);
    },
  );

  it('returns an empty plan for an empty pattern', () => {
    expect(buildScriptedPlan(1_000, [])).toEqual([]);
  });
});

describe('planDurationMs', () => {
  it('sums the hold times', () => {
    expect(
      planDurationMs([
        { key: 'ArrowLeft', holdMs: 120 },
        { key: 'ArrowRight', holdMs: 80 },
      ]),
    ).toBe(200);
  });

  it('is zero for an empty plan', () => {
    expect(planDurationMs([])).toBe(0);
  });
});

const HARDWARE_RENDERER =
  'ANGLE (AMD, Vulkan 1.4.335 (AMD Radeon Graphics (RADV RENOIR)), radv)';

describe('isNonTrivialClip', () => {
  const healthy = {
    bytes: 2_500_000,
    width: 960,
    height: 540,
    nonBlackFraction: 0.04,
    uniqueColours: 180,
    motion: 0.02,
  };

  it('accepts a decodable, colourful, moving clip', () => {
    expect(isNonTrivialClip(healthy)).toEqual({
      nonTrivial: true,
      reasons: [],
    });
  });

  it('rejects an empty recording', () => {
    const verdict = isNonTrivialClip({ ...healthy, bytes: 0 });
    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain('empty recording (0 bytes)');
  });

  it('rejects a clip with no decodable frames', () => {
    const verdict = isNonTrivialClip({ ...healthy, width: 0, height: 0 });
    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain('no decodable video frames');
  });

  it('rejects a black clip', () => {
    const verdict = isNonTrivialClip({ ...healthy, nonBlackFraction: 0 });
    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain('frame is essentially black');
  });

  it('rejects a static clip', () => {
    const verdict = isNonTrivialClip({ ...healthy, motion: 0 });
    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain(
      'sampled frames are static (no motion)',
    );
  });

  it('accepts a still screen when the capture targets a static screen (AH-0MVWMUQUC003WXF5)', () => {
    // `--hangar` records a player-facing UI screen: nothing on it moves, so a
    // still frame is expected — the render checks still decide the verdict.
    const still = { ...healthy, motion: 0, nonBlackFraction: 0.032 };
    expect(isNonTrivialClip(still, { allowStatic: true })).toEqual({
      nonTrivial: true,
      reasons: [],
      notes: ['static screen: no motion required'],
    });

    // A moving clip never grows a note, and the static allowance does not
    // weaken the blank / decode / fps checks.
    expect(isNonTrivialClip(healthy, { allowStatic: true })).toEqual({
      nonTrivial: true,
      reasons: [],
    });
    const blank = isNonTrivialClip(
      { ...still, nonBlackFraction: 0 },
      { allowStatic: true },
    );
    expect(blank.nonTrivial).toBe(false);
    expect(blank.reasons).toContain('frame is essentially black');
    const stalled = isNonTrivialClip(
      { ...still, effectiveFps: 4 },
      { allowStatic: true },
    );
    expect(stalled.nonTrivial).toBe(false);
    expect(stalled.reasons.join(' ')).toContain('stalled');
  });

  it('accepts a silent screen clip when audio is not required (AH-0MVWMUQUC003WXF5)', () => {
    const video = { nonTrivial: true, reasons: [] };
    const silent = {
      hasAudioTrack: true,
      nonSilent: false,
      reasons: ['audio track is silent (peak and RMS at or below the floor)'],
    };

    // A screen emits no audio of its own: the video verdict decides.
    expect(
      combineClipVerdict(video, silent, { requireAudio: false }),
    ).toEqual({ nonTrivial: true, reasons: [] });
    // The default (gameplay) contract is unchanged.
    const strict = combineClipVerdict(video, silent);
    expect(strict.nonTrivial).toBe(false);
    expect(strict.reasons).toContain(
      'audio track is silent (peak and RMS at or below the floor)',
    );
    // A missing audio verdict is also fine for a screen, never for gameplay.
    expect(
      combineClipVerdict(video, undefined, { requireAudio: false }),
    ).toEqual({ nonTrivial: true, reasons: [] });
    expect(combineClipVerdict(video, undefined).reasons).toContain(
      'missing audio verdict',
    );
    // A failed video verdict still fails a screen clip.
    expect(
      combineClipVerdict(
        { nonTrivial: false, reasons: ['frame is essentially black'] },
        silent,
        { requireAudio: false },
      ).nonTrivial,
    ).toBe(false);
  });

  it('rejects a starvation-level recording (effective fps below the floor)', () => {
    // AH-0MVTI3O650064IM7: at ~5 fps Phaser's delta cap makes game time crawl,
    // so scene windows contain almost no simulated time and scripted pay-offs
    // cannot happen — the clip must not pass as a good take.
    const verdict = isNonTrivialClip({ ...healthy, effectiveFps: 5.7 });
    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain(
      `recording is stalled (5.7 fps < ${MIN_EFFECTIVE_FPS} fps): the page rendered too slowly to record the scene — the WebGL backend (SwiftShader software rendering instead of the hardware GPU) and host load both starve the capture; check the capture log's renderer line (docs/dev/gameplay-capture.md) and re-record on an idle host`,
    );
  });

  it('accepts a recording at or above the fps floor', () => {
    expect(isNonTrivialClip({ ...healthy, effectiveFps: MIN_EFFECTIVE_FPS })).toEqual({
      nonTrivial: true,
      reasons: [],
    });
    expect(isNonTrivialClip({ ...healthy, effectiveFps: 60 })).toEqual({
      nonTrivial: true,
      reasons: [],
    });
  });

  it('does not judge an unknown effective fps (older probe sources)', () => {
    // Absent/unknown metrics must never invent a failure.
    expect(isNonTrivialClip(healthy)).toEqual({ nonTrivial: true, reasons: [] });
    expect(isNonTrivialClip({ ...healthy, effectiveFps: null })).toEqual({
      nonTrivial: true,
      reasons: [],
    });
  });

  it('rejects a clip with almost no colour variety', () => {
    const verdict = isNonTrivialClip({ ...healthy, uniqueColours: 2 });
    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain(
      'too few distinct colours (static/black)',
    );
  });

  it('rejects a missing probe', () => {
    expect(isNonTrivialClip(undefined).nonTrivial).toBe(false);
  });
});

describe('resolveCaptureMimeType', () => {
  const supportOnly = (supported: readonly string[]) =>
    (mimeType: string) => supported.includes(mimeType);

  it('prefers VP9 video with Opus audio when every candidate is supported', () => {
    const resolve = supportOnly([...CAPTURE_MIME_CANDIDATES]);
    expect(resolveCaptureMimeType(resolve)).toBe(
      'video/webm;codecs=vp9,opus',
    );
  });

  it('falls back to VP8 video with Opus audio when VP9+Opus is unsupported', () => {
    const resolve = supportOnly([
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ]);
    expect(resolveCaptureMimeType(resolve)).toBe(
      'video/webm;codecs=vp8,opus',
    );
  });

  it('falls back to a plain WebM container when no audio codec is supported', () => {
    expect(resolveCaptureMimeType(supportOnly(['video/webm']))).toBe(
      'video/webm',
    );
  });

  it('returns null when no WebM mime is supported', () => {
    expect(resolveCaptureMimeType(supportOnly([]))).toBeNull();
  });

  it('probes candidates richest-first and stops at the first supported one', () => {
    const seen: string[] = [];
    const result = resolveCaptureMimeType((mimeType) => {
      seen.push(mimeType);
      return mimeType === 'video/webm';
    });

    expect(result).toBe('video/webm');
    expect(seen).toEqual([...CAPTURE_MIME_CANDIDATES]);
  });

  it('returns null when the support probe is missing', () => {
    const missing = undefined as unknown as (mimeType: string) => boolean;
    expect(resolveCaptureMimeType(missing)).toBeNull();
  });

  it('treats a throwing support probe as unsupported and keeps looking', () => {
    const result = resolveCaptureMimeType((mimeType) => {
      if (mimeType === 'video/webm;codecs=vp9,opus') {
        throw new Error('probe failed');
      }
      return mimeType === 'video/webm;codecs=vp8,opus';
    });

    expect(result).toBe('video/webm;codecs=vp8,opus');
  });
});

describe('evaluateAudioTrack', () => {
  it('passes a present, non-silent track', () => {
    expect(evaluateAudioTrack({ trackCount: 1, peak: 0.4, rms: 0.1 })).toEqual({
      hasAudioTrack: true,
      nonSilent: true,
      reasons: [],
    });
  });

  it('reports no audio track when none was recorded', () => {
    const verdict = evaluateAudioTrack({ trackCount: 0, peak: 0.4, rms: 0.1 });

    expect(verdict.hasAudioTrack).toBe(false);
    expect(verdict.nonSilent).toBe(false);
    expect(verdict.reasons).toContain('no audio track in the recording');
  });

  it('reports silence when peak and RMS are at or below the floor', () => {
    const verdict = evaluateAudioTrack({
      trackCount: 1,
      peak: AUDIO_SILENCE_PEAK_FLOOR,
      rms: AUDIO_SILENCE_RMS_FLOOR,
    });

    expect(verdict.hasAudioTrack).toBe(true);
    expect(verdict.nonSilent).toBe(false);
    expect(verdict.reasons).toContain(
      'audio track is silent (peak and RMS at or below the floor)',
    );
  });

  it('passes sparse early-level SFX with a low but non-zero peak', () => {
    const verdict = evaluateAudioTrack({
      trackCount: 1,
      peak: AUDIO_SILENCE_PEAK_FLOOR * 4,
      rms: 0,
    });

    expect(verdict.hasAudioTrack).toBe(true);
    expect(verdict.nonSilent).toBe(true);
    expect(verdict.reasons).toEqual([]);
  });

  it('treats a missing audio probe as no track', () => {
    expect(evaluateAudioTrack(undefined)).toEqual({
      hasAudioTrack: false,
      nonSilent: false,
      reasons: ['no audio track in the recording'],
    });
  });

  it('reports a decode failure explicitly instead of silently passing', () => {
    const verdict = evaluateAudioTrack({
      trackCount: 1,
      peak: 0.4,
      rms: 0.1,
      decodeError: 'Unable to decode audio data',
    });

    expect(verdict.hasAudioTrack).toBe(true);
    expect(verdict.nonSilent).toBe(false);
    expect(verdict.reasons).toContain(
      'audio track could not be decoded (Unable to decode audio data); its level is unverified',
    );
  });
});

describe('combineClipVerdict', () => {
  const passingVideo = { nonTrivial: true, reasons: [] };
  const passingAudio = { hasAudioTrack: true, nonSilent: true, reasons: [] };

  it('passes only when both the video and audio verdicts pass', () => {
    expect(combineClipVerdict(passingVideo, passingAudio)).toEqual({
      nonTrivial: true,
      reasons: [],
    });
  });

  it('fails and keeps the video reasons when the video is trivial', () => {
    const verdict = combineClipVerdict(
      { nonTrivial: false, reasons: ['empty recording (0 bytes)'] },
      passingAudio,
    );

    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain('empty recording (0 bytes)');
  });

  it('fails and keeps the audio reasons when no track was recorded', () => {
    const verdict = combineClipVerdict(
      passingVideo,
      evaluateAudioTrack({ trackCount: 0 }),
    );

    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain('no audio track in the recording');
  });

  it('fails when the audio track is silent', () => {
    const verdict = combineClipVerdict(
      passingVideo,
      evaluateAudioTrack({ trackCount: 1, peak: 0, rms: 0 }),
    );

    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain(
      'audio track is silent (peak and RMS at or below the floor)',
    );
  });

  it('merges the reasons from both failing halves', () => {
    const verdict = combineClipVerdict(
      { nonTrivial: false, reasons: ['frame is essentially black'] },
      evaluateAudioTrack({ trackCount: 0 }),
    );

    expect(verdict.reasons).toContain('frame is essentially black');
    expect(verdict.reasons).toContain('no audio track in the recording');
  });

  it('fails safely when the video verdict is missing', () => {
    const verdict = combineClipVerdict(undefined, passingAudio);

    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain('missing video verdict');
  });

  it('fails safely when the audio verdict is missing', () => {
    const verdict = combineClipVerdict(passingVideo, undefined);

    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain('missing audio verdict');
  });

  it('fails the combined verdict when the audio could not be decoded', () => {
    const verdict = combineClipVerdict(
      passingVideo,
      evaluateAudioTrack({
        trackCount: 1,
        peak: 0.4,
        rms: 0.1,
        decodeError: 'boom',
      }),
    );

    expect(verdict.nonTrivial).toBe(false);
    expect(verdict.reasons).toContain(
      'audio track could not be decoded (boom); its level is unverified',
    );
  });
});

describe('formatAudioSummary', () => {
  it('reports a missing or empty track as none recorded', () => {
    expect(formatAudioSummary(undefined)).toBe('none recorded');
    expect(formatAudioSummary({ audioTrackCount: 0 })).toBe('none recorded');
  });

  it('renders the measured peak and RMS for a present track', () => {
    expect(
      formatAudioSummary({
        audioTrackCount: 1,
        audioPeak: 0.45,
        audioRms: 0.08,
      }),
    ).toBe('1 track(s), peak 0.4500, rms 0.0800');
  });

  it('appends the decode failure when the track could not be measured', () => {
    expect(
      formatAudioSummary({
        audioTrackCount: 2,
        audioPeak: 0,
        audioRms: 0,
        audioDecodeError: 'Unable to decode audio data',
      }),
    ).toBe(
      '2 track(s), peak 0.0000, rms 0.0000 (decode error: Unable to decode audio data)',
    );
  });
});

describe('capture progress helpers', () => {
  it('formats a duration in seconds to one decimal place', () => {
    expect(formatDuration(1_500)).toBe('1.5s');
    expect(formatDuration(15_000)).toBe('15.0s');
  });

  it('formats non-finite or negative durations as 0.0s', () => {
    expect(formatDuration(Number.NaN)).toBe('0.0s');
    expect(formatDuration(-1)).toBe('0.0s');
  });

  it('estimates the remaining time and clamps it to the duration', () => {
    expect(estimateRemainingMs(3_000, 10_000)).toBe(7_000);
    expect(estimateRemainingMs(0, 10_000)).toBe(10_000);
    expect(estimateRemainingMs(12_000, 10_000)).toBe(0);
    expect(estimateRemainingMs(-500, 10_000)).toBe(10_000);
  });

  it('returns 0 remaining when an input is not finite', () => {
    expect(estimateRemainingMs(Number.NaN, 10_000)).toBe(0);
    expect(estimateRemainingMs(1_000, Number.NaN)).toBe(0);
  });

  it('renders a heartbeat with a bar, percent, elapsed/total and ETA', () => {
    const line = formatProgress(5_000, 10_000, 10);

    expect(line).toContain('Recording [');
    expect(line).toContain(' 50%');
    expect(line).toContain('5.0s/10.0s');
    expect(line).toContain('ETA 5.0s');
    expect(line).toContain('#####-----');
  });

  it('shows 0% at the start and 100% once complete', () => {
    expect(formatProgress(0, 10_000)).toContain('  0%');
    const complete = formatProgress(10_000, 10_000);
    expect(complete).toContain('100%');
    expect(complete).toContain('ETA 0.0s');
  });

  it('clamps an over-running capture to 100%', () => {
    expect(formatProgress(25_000, 10_000)).toContain('100%');
  });

  it('never divides by zero when the total is unknown', () => {
    const line = formatProgress(2_000, 0);
    expect(line).toContain('  0%');
    expect(line).toContain('ETA 0.0s');
  });

  it('names the install command in the dependency setup hint', () => {
    const hint = setupHint();
    expect(hint).toContain('playwright');
    expect(hint).toContain('npm install && npm run capture:install');
  });
});

/**
 * Builds a minimal fake Web Audio graph so `installGameAudioTap` can be
 * exercised hermetically (no browser). Every call creates fresh classes so a
 * test never inherits another test's prototype wrapper.
 */
function makeAudioScope() {
  class FakeAudioNode {
    constructor(context: unknown) {
      this.context = context;
      this.connections = [];
    }

    connections: Array<{ destination: unknown; output?: number; input?: number }>;
    context: unknown;

    connect(destination: unknown, output?: number, input?: number) {
      this.connections.push({ destination, output, input });
      return destination;
    }
  }

  class FakeMediaStreamDestination {
    context: unknown;
    stream: { getAudioTracks: () => unknown[] };

    constructor(context: unknown) {
      this.context = context;
      this.stream = { getAudioTracks: () => [{ kind: 'audio' }] };
    }
  }

  class FakeAudioContext {
    state = 'suspended';
    destination: FakeAudioNode;
    streamDestinations: FakeMediaStreamDestination[] = [];

    constructor() {
      this.destination = new FakeAudioNode(this);
    }

    createMediaStreamDestination() {
      const destination = new FakeMediaStreamDestination(this);
      this.streamDestinations.push(destination);
      return destination;
    }
  }

  const scope = {
    AudioNode: FakeAudioNode,
    MediaStreamAudioDestinationNode: FakeMediaStreamDestination,
  };

  return { scope, FakeAudioNode, FakeAudioContext };
}

describe('installGameAudioTap', () => {
  it('returns null when the environment has no AudioNode to wrap', () => {
    expect(installGameAudioTap({})).toBeNull();
  });

  it('mirrors a connection to context.destination into a capture destination', () => {
    const { scope, FakeAudioNode, FakeAudioContext } = makeAudioScope();
    const tap = installGameAudioTap(scope)!;
    const context = new FakeAudioContext();
    const source = new FakeAudioNode(context);

    const returned = source.connect(context.destination);

    expect(returned).toBe(context.destination);
    expect(context.streamDestinations).toHaveLength(1);
    expect(source.connections.map((call) => call.destination)).toContain(
      context.streamDestinations[0],
    );
    expect(tap.audioTrackCount()).toBe(1);
  });

  it('leaves connections to non-destination nodes untapped', () => {
    const { scope, FakeAudioNode, FakeAudioContext } = makeAudioScope();
    const tap = installGameAudioTap(scope)!;
    const context = new FakeAudioContext();
    const source = new FakeAudioNode(context);
    const other = new FakeAudioNode(context);

    source.connect(other);

    expect(context.streamDestinations).toHaveLength(0);
    expect(tap.audioTrackCount()).toBe(0);
  });

  it('reuses one capture destination per context across sources', () => {
    const { scope, FakeAudioNode, FakeAudioContext } = makeAudioScope();
    const tap = installGameAudioTap(scope)!;
    const context = new FakeAudioContext();

    new FakeAudioNode(context).connect(context.destination);
    new FakeAudioNode(context).connect(context.destination);

    expect(context.streamDestinations).toHaveLength(1);
    expect(tap.audioTrackCount()).toBe(1);
  });

  it('is idempotent — installing twice keeps the original wrapper', () => {
    const { scope, FakeAudioNode, FakeAudioContext } = makeAudioScope();
    const first = installGameAudioTap(scope);
    const second = installGameAudioTap(scope);
    const context = new FakeAudioContext();

    new FakeAudioNode(context).connect(context.destination);

    expect(second).toBe(first);
    expect(context.streamDestinations).toHaveLength(1);
  });

  it('falls back to the MediaStreamAudioDestinationNode constructor', () => {
    const { scope, FakeAudioNode, FakeAudioContext } = makeAudioScope();
    const tap = installGameAudioTap(scope)!;
    const context = new FakeAudioContext();
    // Force the constructor path by removing the context factory.
    (context as { createMediaStreamDestination?: unknown }).createMediaStreamDestination =
      undefined;

    new FakeAudioNode(context).connect(context.destination);

    expect(tap.audioTrackCount()).toBe(1);
  });

  it('never throws and reports no audio when no capture destination can be built', () => {
    const { scope, FakeAudioNode } = makeAudioScope();
    (scope as { MediaStreamAudioDestinationNode?: unknown }).MediaStreamAudioDestinationNode =
      undefined;
    const tap = installGameAudioTap(scope)!;
    const context = { state: 'running' } as Record<string, unknown>;
    context.destination = new FakeAudioNode(context);

    expect(() =>
      new FakeAudioNode(context).connect(context.destination),
    ).not.toThrow();
    expect(tap.audioTrackCount()).toBe(0);
  });

  it('reports whether the shared context is running', () => {
    const { scope, FakeAudioNode, FakeAudioContext } = makeAudioScope();
    const tap = installGameAudioTap(scope)!;
    const context = new FakeAudioContext();

    new FakeAudioNode(context).connect(context.destination);
    expect(tap.isContextRunning()).toBe(false);

    context.state = 'running';
    expect(tap.isContextRunning()).toBe(true);
  });
});

describe('capture mode selection (AH-0MUX496IJ0041O3V)', () => {
  it('defaults to the in-game demo path', () => {
    expect(resolveCaptureMode()).toBe('demo');
    expect(resolveCaptureMode({})).toBe('demo');
    expect(resolveCaptureMode({ scripted: false })).toBe('demo');
  });

  it('selects the scripted fallback only when requested', () => {
    expect(resolveCaptureMode({ scripted: true })).toBe('scripted');
  });

  it('starts the demo through the normal menu input (Tab, Tab to Watch Demo, Enter)', () => {
    // Build Candidate D inserted the Hangar War control between Play Game and
    // Watch Demo, so the demo needs a second Tab; a single Tab lands on the
    // hangar screen and the capture would record its static loadout selector
    // (AH-0MVWMUQUC003WXF5).
    expect(captureStartKeys('demo')).toEqual(['Tab', 'Tab', 'Enter']);
  });

  it('starts the scripted plan with Enter on the focused Play Game', () => {
    expect(captureStartKeys('scripted')).toEqual(['Enter']);
  });

  it('waits a gap after each focus-moving Tab before activating Enter (AH-0MUXVVYWY009WT3X)', () => {
    const plan = captureStartPlan('demo');

    expect(plan).toEqual([
      { key: 'Tab', delayAfterMs: START_KEY_GAP_MS },
      { key: 'Tab', delayAfterMs: START_KEY_GAP_MS },
      { key: 'Enter', delayAfterMs: 0 },
    ]);
    // A zero gap would reproduce the flaky back-to-back dispatch.
    expect(START_KEY_GAP_MS).toBeGreaterThan(0);
  });

  it('carries no trailing delay for the single-key scripted start', () => {
    expect(captureStartPlan('scripted')).toEqual([
      { key: 'Enter', delayAfterMs: 0 },
    ]);
  });

  it('honours a custom inter-key gap', () => {
    expect(captureStartPlan('demo', 500)).toEqual([
      { key: 'Tab', delayAfterMs: 500 },
      { key: 'Tab', delayAfterMs: 500 },
      { key: 'Enter', delayAfterMs: 0 },
    ]);
  });

  it('parseCaptureArgs defaults to demo and recognises --scripted', () => {
    expect(parseCaptureArgs([]).scripted).toBe(false);
    expect(parseCaptureArgs(['--scripted']).scripted).toBe(true);
  });

  it('selects the dev scenario mode and starts Play Game (AH-0MUWZ5HCV0034H44)', () => {
    expect(resolveCaptureMode({ scenario: 'boss-four-hits' })).toBe('scenario');
    expect(captureStartKeys('scenario')).toEqual(['Enter']);
    expect(captureStartPlan('scenario')).toEqual([
      { key: 'Enter', delayAfterMs: 0 },
    ]);
    expect(parseCaptureArgs(['--scenario', 'boss-four-hits']).scenario).toBe(
      'boss-four-hits',
    );
    // An empty scenario string leaves the default demo path untouched.
    expect(resolveCaptureMode({ scenario: '' })).toBe('demo');
  });

  it('selects the Hangar War mode and navigates the menu to it (AH-0MVWMUQUC003WXF5)', () => {
    expect(resolveCaptureMode({ hangar: true })).toBe('hangar');
    // Tab moves focus from Play Game to the adjacent Hangar War control; the
    // same gap makes the FocusManager hand-off reliable.
    expect(captureStartKeys('hangar')).toEqual(['Tab', 'Enter']);
    expect(captureStartPlan('hangar')).toEqual([
      { key: 'Tab', delayAfterMs: START_KEY_GAP_MS },
      { key: 'Enter', delayAfterMs: 0 },
    ]);
    expect(parseCaptureArgs(['--hangar']).hangar).toBe(true);
    expect(parseCaptureArgs([]).hangar).toBe(false);
    // The hangar path is a screen, not a run: `--hangar` wins over the
    // PlayScene scripted fallback, while an explicit scenario still wins.
    expect(resolveCaptureMode({ hangar: true, scripted: true })).toBe('hangar');
    expect(resolveCaptureMode({ hangar: true, scenario: 'defeat' })).toBe(
      'scenario',
    );
  });

  it('proves the hangar screen activated before recording (AH-0MVWMUQUC003WXF5)', () => {
    expect(HANGAR_SCENE_KEY).toBe('HangarScene');
    expect(evaluateHangarActivation(['HangarScene'])).toEqual({
      active: true,
      reason: '',
    });
    // Extra active scenes do not matter: the hangar screen is running.
    expect(evaluateHangarActivation(['PlayScene', 'HangarScene']).active).toBe(true);

    // A lost tab/enter leaves the menu (or PlayScene) running: the capture
    // must fail rather than record the static menu.
    const lost = evaluateHangarActivation(['MenuScene']);
    expect(lost.active).toBe(false);
    expect(lost.reason).toContain('HangarScene');
    expect(lost.reason).toContain('MenuScene');

    // A director without the read-only snapshot (old build / failed
    // registration) is a loud failure too, never a silent pass.
    for (const value of [null, undefined, 'HangarScene', {}]) {
      const unknown = evaluateHangarActivation(value);
      expect(unknown.active).toBe(false);
      expect(unknown.reason.toLowerCase()).toContain('director');
    }
    expect(
      evaluateHangarActivation(['HexMapScene'], 'HexMapScene').active,
    ).toBe(true);
  });

  it('proves the default demo reached PlayScene (AH-0MVWMUQUC003WXF5)', () => {
    expect(DEMO_SCENE_KEY).toBe('PlayScene');
    expect(evaluateDemoActivation(['PlayScene'])).toEqual({
      active: true,
      reason: '',
    });

    // The exact regression the review rejected: the single-Tab gesture lands on
    // the Hangar War screen, which never emits a run end, so the clip rested on
    // the static loadout selector. The verdict must fail, and name both the
    // expected and the actual scene.
    const stuckInHangar = evaluateDemoActivation(['HangarScene']);
    expect(stuckInHangar.active).toBe(false);
    expect(stuckInHangar.reason).toContain(DEMO_SCENE_KEY);
    expect(stuckInHangar.reason).toContain('HangarScene');
    // ... and the failure explains the fix, not just the symptom.
    expect(stuckInHangar.reason).toContain('Tab → Tab → Enter');

    // A missing director snapshot is a loud failure, never a silent pass.
    for (const value of [null, undefined, 'PlayScene', 42]) {
      const unknown = evaluateDemoActivation(value);
      expect(unknown.active).toBe(false);
      expect(unknown.reason.toLowerCase()).toContain('director');
    }
  });

  it('generalises the activation proof over any expected scene key', () => {
    expect(evaluateSceneActivation(['A', 'B'], 'B').active).toBe(true);
    const missing = evaluateSceneActivation(['MenuScene'], 'HexMapScene', 'why');
    expect(missing.active).toBe(false);
    expect(missing.reason).toContain('HexMapScene');
    expect(missing.reason).toContain('MenuScene');
    expect(missing.reason).toContain('why');
  });

  it('builds the shipped Hangar War traversal start request (AH-0MVWMUQUC003WXF5)', () => {
    // The hub is the hex map — the same scene `MenuScene.startHangarWarDemo()`
    // starts in demo mode, so the capture never owns a traversal rule.
    expect(HANGAR_WAR_TRAVERSAL_SCENE_KEY).toBe('HexMapScene');
    expect(buildHangarTraversalRequest()).toEqual({
      key: 'HexMapScene',
      setup: { demo: true },
    });
    // A positive dwell override is forwarded; anything else keeps the shipped
    // default dwell.
    expect(buildHangarTraversalRequest(80).setup).toEqual({
      demo: true,
      demoDwellMs: 80,
    });
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildHangarTraversalRequest(invalid).setup).toEqual({ demo: true });
    }
    // A non-number value is ignored by the runtime guard (the CLI is plain JS).
    expect(
      buildHangarTraversalRequest('80' as unknown as number).setup,
    ).toEqual({ demo: true });
    // The lead-in hold leaves the traversal most of a short clip, and the
    // start check is bounded.
    expect(HANGAR_TRAVERSAL_HOLD_MS).toBeGreaterThan(0);
    expect(HANGAR_TRAVERSAL_START_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it('seeds the Hangar War flag ON before the game boots (AH-0MVWMUQUC003WXF5)', () => {
    const plan = buildHangarWarFlagPlan();

    // The seeded record must match the real flag store: the menu control only
    // exists when the flag resolves ON. The flag ships ON by default
    // (AH-0MVZ4S9ZU004GXUM); the capture pipeline still seeds it explicitly so
    // a profile carrying the kill switch (`hangarWar: false`) cannot break a
    // capture run.
    expect(FEATURE_FLAGS_STORAGE_KEY).toBe(FEATURE_FLAGS_TS_KEY);
    expect(HANGAR_WAR_FEATURE_FLAG).toBe('hangarWar');
    expect(plan.storageKey).toBe(FEATURE_FLAGS_TS_KEY);
    expect(
      resolveHangarWarEnabled(plan.record as unknown as FeatureFlagsRecord),
    ).toBe(true);
    // The persisted value is honoured in every build: there is no dev gate on
    // the effective value any more.
    expect(
      resolveHangarWarEnabled({ hangarWar: true, hullFillMineralChime: true }),
    ).toBe(true);
    expect(
      resolveHangarWarEnabled({ hangarWar: false, hullFillMineralChime: true }),
    ).toBe(false);

    // The init script writes the plan into the page's localStorage.
    const store = new Map<string, string>();
    const scope = {
      localStorage: {
        setItem: (key: string, value: string) => store.set(key, value),
      },
    };
    expect(installHangarWarFlag(plan, scope)).toEqual({ hangarWar: true });
    expect(store.get(FEATURE_FLAGS_TS_KEY)).toBe('{"hangarWar":true}');

    // No storage (SSR/privacy mode) is a null return, never a throw.
    expect(installHangarWarFlag(plan, {})).toBeNull();
    const throwing = {
      localStorage: {
        setItem: () => {
          throw new Error('quota');
        },
      },
    };
    expect(installHangarWarFlag(plan, throwing)).toBeNull();
  });

  it('captureUrl adds the scenario query only when requested', () => {
    const base = 'http://127.0.0.1:1234/';
    expect(captureUrl(base)).toBe(base);
    expect(captureUrl(base, { scenario: null })).toBe(base);
    expect(captureUrl(base, { scenario: 'boss-four-hits' })).toBe(
      `${base}?scenario=boss-four-hits`,
    );
    // A query already on the URL is appended with `&` and the value encoded.
    expect(captureUrl('http://x/?a=1', { scenario: 'a b' })).toBe(
      'http://x/?a=1&scenario=a%20b',
    );
  });

  it('parseCaptureArgs still parses the existing flags', () => {
    const options = parseCaptureArgs([
      '--duration',
      '2000',
      '--warmup',
      '500',
      '--scripted',
    ]);
    expect(options.durationMs).toBe(2000);
    expect(options.warmupMs).toBe(500);
    expect(options.scripted).toBe(true);
  });
});

describe('run-end signal payload helpers (AH-0MUXZ49PY0065K2O)', () => {
  it('builds a victory payload carrying the score', () => {
    expect(buildRunEndedDetail(true, 1234)).toEqual({ won: true, score: 1234 });
  });

  it('builds a defeat payload with a zero score', () => {
    expect(buildRunEndedDetail(false, 0)).toEqual({ won: false, score: 0 });
  });

  it('normalises a non-true win to a defeat and an invalid score to zero', () => {
    expect(buildRunEndedDetail('yes', 'not-a-number')).toEqual({
      won: false,
      score: 0,
    });
  });

  it('clamps a negative or fractional score to a non-negative integer', () => {
    expect(buildRunEndedDetail(true, -5)).toEqual({ won: true, score: 0 });
    expect(buildRunEndedDetail(true, 12.9)).toEqual({ won: true, score: 12 });
  });

  it('round-trips the built payload through the decoder for both outcomes', () => {
    for (const won of [true, false]) {
      expect(decodeRunEndedDetail(buildRunEndedDetail(won, 42))).toEqual({
        won,
        score: 42,
      });
    }
  });

  it('decodes both the event detail and the window flag shapes', () => {
    expect(decodeRunEndedDetail({ won: true, score: 10 })).toEqual({
      won: true,
      score: 10,
    });
    expect(decodeRunEndedDetail({ ended: true, won: false, score: 0 })).toEqual({
      won: false,
      score: 0,
    });
  });

  it('rejects missing, non-object and malformed payloads', () => {
    expect(decodeRunEndedDetail(undefined)).toBeNull();
    expect(decodeRunEndedDetail(null)).toBeNull();
    expect(decodeRunEndedDetail('aihell:run-ended')).toBeNull();
    expect(decodeRunEndedDetail({ score: 10 })).toBeNull();
    expect(decodeRunEndedDetail({ won: 'yes', score: 10 })).toBeNull();
    expect(decodeRunEndedDetail({ won: true })).toBeNull();
    expect(decodeRunEndedDetail({ won: true, score: 'many' })).toBeNull();
    expect(decodeRunEndedDetail({ won: true, score: Number.NaN })).toBeNull();
  });

  it('rejects an explicit not-ended flag', () => {
    expect(
      decodeRunEndedDetail({ ended: false, won: true, score: 10 }),
    ).toBeNull();
  });
});

describe('run tail and safety cap helpers (AH-0MUXZ49PY0065K2O)', () => {
  it('exposes single-source defaults sized for a full run', () => {
    expect(DEFAULT_CAPTURE_TAIL_MS).toBe(5_000);
    expect(DEFAULT_MAX_CAPTURE_DURATION_MS).toBeGreaterThan(
      DEFAULT_CAPTURE_TAIL_MS,
    );
  });

  it('stops the recording one tail after the signal', () => {
    expect(computeStopTimeMs(10_000, 5_000, 60_000)).toBe(15_000);
  });

  it('clamps the stop time to the cap when the tail would overrun it', () => {
    expect(computeStopTimeMs(58_000, 5_000, 60_000)).toBe(60_000);
  });

  it('never stops for non-finite arithmetic inputs', () => {
    expect(computeStopTimeMs(Number.NaN, 5_000, 60_000)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(computeStopTimeMs(10_000, Number.NaN, 60_000)).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it('treats a negative tail as no tail', () => {
    expect(computeStopTimeMs(10_000, -5_000, 60_000)).toBe(10_000);
  });

  it('reports the cap reached only when no signal arrived', () => {
    expect(capWasReachedWithoutSignal(10_000, 60_000, 60_000)).toBe(false);
    expect(capWasReachedWithoutSignal(null, 59_999, 60_000)).toBe(false);
    expect(capWasReachedWithoutSignal(null, 60_000, 60_000)).toBe(true);
    expect(capWasReachedWithoutSignal(undefined, 60_001, 60_000)).toBe(true);
  });

  it('does not report a stop or cap hit before the cap is reached', () => {
    const decision = evaluateRunStop({
      elapsedMs: 59_000,
      signalTimeMs: null,
      tailMs: 5_000,
      maxDurationMs: 60_000,
    });

    expect(decision).toEqual({
      done: false,
      reason: null,
      stopTimeMs: 60_000,
      capHit: false,
    });
  });

  it('reports an explicit cap hit when the cap is reached without a signal', () => {
    const decision = evaluateRunStop({
      elapsedMs: 60_000,
      signalTimeMs: null,
      tailMs: 5_000,
      maxDurationMs: 60_000,
    });

    expect(decision.done).toBe(true);
    expect(decision.reason).toBe('cap');
    expect(decision.capHit).toBe(true);
    expect(decision.stopTimeMs).toBe(60_000);
  });

  it('stops at signal + tail when the signal arrived within the cap', () => {
    const beforeTail = evaluateRunStop({
      elapsedMs: 14_999,
      signalTimeMs: 10_000,
      tailMs: 5_000,
      maxDurationMs: 60_000,
    });
    expect(beforeTail.done).toBe(false);
    expect(beforeTail.capHit).toBe(false);

    const atTail = evaluateRunStop({
      elapsedMs: 15_000,
      signalTimeMs: 10_000,
      tailMs: 5_000,
      maxDurationMs: 60_000,
    });
    expect(atTail).toEqual({
      done: true,
      reason: 'signal',
      stopTimeMs: 15_000,
      capHit: false,
    });
  });

  it('treats a signal near the cap as a signal stop, not a cap hit', () => {
    const decision = evaluateRunStop({
      elapsedMs: 60_000,
      signalTimeMs: 58_000,
      tailMs: 5_000,
      maxDurationMs: 60_000,
    });

    expect(decision.reason).toBe('signal');
    expect(decision.capHit).toBe(false);
    expect(decision.stopTimeMs).toBe(60_000);
  });

  it('falls back to safe defaults for missing or invalid state', () => {
    const decision = evaluateRunStop();

    expect(decision.done).toBe(false);
    expect(decision.capHit).toBe(false);
    expect(decision.stopTimeMs).toBe(DEFAULT_MAX_CAPTURE_DURATION_MS);
  });
});

// ── Next-demo decision contract (test-first, AH-0MXHE461H002ICA2) ───
// `resolveDemoKindAfterAdvance` is introduced by F2 (AH-0MXHE49WH007A1VN) in
// the existing lifecycle module. Load it through a non-literal dynamic import
// so a missing export cannot break `tsc --noEmit`/build while F1 lands first.
// F2 (AH-0MXHE49WH007A1VN) has landed the helper, so the cases are green `it`.
const DEMO_LIFECYCLE_MODULE = './capture-run-lifecycle.mjs';

interface DemoKindDecision {
  kind: 'arcade' | 'hangarWar';
  cycleIndex: number;
}

interface DemoLifecycleContract {
  resolveDemoKindAfterAdvance(
    cycleIndex: number,
    hangarWarEnabled: boolean,
  ): DemoKindDecision;
}

async function loadDemoLifecycle(): Promise<DemoLifecycleContract> {
  return (await import(DEMO_LIFECYCLE_MODULE)) as DemoLifecycleContract;
}

describe('demo game-over dwell helpers (AH-0MUXZ49PY0065K2O)', () => {
  it('keeps the default dwell at or above the capture tail', () => {
    expect(DEMO_GAME_OVER_DWELL_MS).toBeGreaterThanOrEqual(
      DEFAULT_CAPTURE_TAIL_MS,
    );
    expect(resolveDemoGameOverDwellMs()).toBe(DEMO_GAME_OVER_DWELL_MS);
  });

  it('honours a configured dwell above the minimum', () => {
    expect(resolveDemoGameOverDwellMs(8_000)).toBe(8_000);
  });

  it('clamps a configured dwell below the capture tail up to the minimum', () => {
    expect(resolveDemoGameOverDwellMs(1_000)).toBe(DEFAULT_CAPTURE_TAIL_MS);
    expect(resolveDemoGameOverDwellMs(0)).toBe(DEFAULT_CAPTURE_TAIL_MS);
  });

  it('allows an explicit minimum override for short/zero test dwells', () => {
    expect(resolveDemoGameOverDwellMs(0, 0)).toBe(0);
    expect(resolveDemoGameOverDwellMs(250, 0)).toBe(250);
  });

  it('falls back to the documented default for invalid input', () => {
    expect(resolveDemoGameOverDwellMs(Number.NaN)).toBe(
      DEMO_GAME_OVER_DWELL_MS,
    );
    expect(resolveDemoGameOverDwellMs(-1)).toBe(DEMO_GAME_OVER_DWELL_MS);
  });

  it('returns to the menu only once the dwell has elapsed', () => {
    expect(shouldDemoReturnToMenu(4_999, 5_000)).toBe(false);
    expect(shouldDemoReturnToMenu(5_000, 5_000)).toBe(true);
    expect(shouldDemoReturnToMenu(6_000, 5_000)).toBe(true);
  });

  it('returns immediately for a zero dwell and never for invalid input', () => {
    expect(shouldDemoReturnToMenu(0, 0)).toBe(true);
    expect(shouldDemoReturnToMenu(Number.NaN, 5_000)).toBe(false);
    expect(shouldDemoReturnToMenu(5_000, Number.NaN)).toBe(false);
  });

  it(
    'alternates arcade -> hangarWar -> arcade with the hangar flag ON',
    async () => {
      const { resolveDemoKindAfterAdvance } = await loadDemoLifecycle();

      const first = resolveDemoKindAfterAdvance(0, true);
      const second = resolveDemoKindAfterAdvance(first.cycleIndex, true);
      const third = resolveDemoKindAfterAdvance(second.cycleIndex, true);

      expect(first).toEqual({ kind: 'arcade', cycleIndex: 1 });
      expect(second).toEqual({ kind: 'hangarWar', cycleIndex: 2 });
      expect(third).toEqual({ kind: 'arcade', cycleIndex: 3 });
    },
  );

  it(
    'always yields arcade with the hangar flag OFF while advancing the index by one',
    async () => {
      const { resolveDemoKindAfterAdvance } = await loadDemoLifecycle();

      let cycleIndex = 0;
      for (let call = 0; call < 4; call += 1) {
        const decision = resolveDemoKindAfterAdvance(cycleIndex, false);
        expect(decision).toEqual({
          kind: 'arcade',
          cycleIndex: cycleIndex + 1,
        });
        cycleIndex = decision.cycleIndex;
      }

      expect(cycleIndex).toBe(4);
    },
  );

  it('falls back to a fresh arcade cycle for an invalid index or unknown flag', async () => {
    const { resolveDemoKindAfterAdvance } = await loadDemoLifecycle();

    expect(resolveDemoKindAfterAdvance(Number.NaN, true)).toEqual({
      kind: 'arcade',
      cycleIndex: 1,
    });
    expect(resolveDemoKindAfterAdvance(-3, true)).toEqual({
      kind: 'arcade',
      cycleIndex: 1,
    });
    // A non-boolean flag value is treated as the OFF kill switch.
    expect(
      resolveDemoKindAfterAdvance(1, 'yes' as unknown as boolean),
    ).toEqual({ kind: 'arcade', cycleIndex: 2 });
  });
});

/**
 * Minimal fake `window` for the run-end listener: records handlers per event
 * type and lets a test dispatch a plain event object at them, matching the
 * browser's `addEventListener`/`dispatchEvent` surface the listener uses.
 */
function makeWindowScope() {
  const listeners = new Map<
    string,
    Array<(event: { type: string; detail?: unknown }) => void>
  >();
  const scope = {
    addEventListener(
      type: string,
      handler: (event: { type: string; detail?: unknown }) => void,
    ) {
      const existing = listeners.get(type) ?? [];
      existing.push(handler);
      listeners.set(type, existing);
    },
    dispatchEvent(event: { type: string; detail?: unknown }) {
      for (const handler of listeners.get(event.type) ?? []) handler(event);
    },
  };
  return { scope, listeners };
}

describe('full-run capture arguments (AH-0MUXZ4CNS009RV40)', () => {
  it('defaults to the full-run demo with the standard tail and cap', () => {
    const options = parseCaptureArgs([]);

    expect(options.fixedDuration).toBe(false);
    expect(options.tailMs).toBe(DEFAULT_CAPTURE_TAIL_MS);
    expect(options.maxDurationMs).toBe(DEFAULT_MAX_CAPTURE_DURATION_MS);
  });

  it('parses --tail and --max-duration without leaving the full-run path', () => {
    const options = parseCaptureArgs([
      '--tail',
      '2500',
      '--max-duration',
      '120000',
    ]);

    expect(options.tailMs).toBe(2500);
    expect(options.maxDurationMs).toBe(120000);
    expect(options.fixedDuration).toBe(false);
  });

  it('marks an explicit --duration as the legacy fixed-length mode', () => {
    const options = parseCaptureArgs(['--duration', '8000']);

    expect(options.durationMs).toBe(8000);
    expect(options.fixedDuration).toBe(true);
  });

  it('parses --bot-config into a file path (default null)', () => {
    expect(parseCaptureArgs([]).botConfig).toBeNull();
    expect(parseCaptureArgs(['--bot-config', 'bot-tuning.json']).botConfig).toBe(
      'bot-tuning.json',
    );
  });
});

describe('run-end listener (AH-0MUXZ4CNS009RV40)', () => {
  it('names the event, flag and store the game and capture share', () => {
    expect(buildRunEndedListenerPlan()).toEqual({
      eventName: RUN_ENDED_EVENT,
      stateKey: RUN_ENDED_STATE_KEY,
      storeKey: RUN_ENDED_STORE_KEY,
    });
    expect(RUN_ENDED_EVENT).toBe('aihell:run-ended');
    expect(RUN_ENDED_STATE_KEY).toBe('__aiHellRunState');
  });

  it('captures an event dispatched after installation', () => {
    const { scope } = makeWindowScope();

    installRunEndedListener(undefined, scope);
    scope.dispatchEvent({
      type: RUN_ENDED_EVENT,
      detail: { won: true, score: 12 },
    });

    expect(readRunEndedSignal(undefined, scope)).toEqual({
      won: true,
      score: 12,
    });
  });

  it('installs the store under the plan key the reader looks up', () => {
    const { scope } = makeWindowScope();
    const plan = buildRunEndedListenerPlan();

    installRunEndedListener(plan, scope);

    expect((scope as Record<string, unknown>)[plan.storeKey]).toBeDefined();
  });

  it('falls back to the window flag when the event was missed', () => {
    const { scope } = makeWindowScope();

    installRunEndedListener(undefined, scope);
    (scope as Record<string, unknown>).__aiHellRunState = {
      ended: true,
      won: false,
      score: 0,
    };

    expect(readRunEndedSignal(undefined, scope)).toEqual({
      ended: true,
      won: false,
      score: 0,
    });
  });

  it('returns null before any signal and prefers the event over the flag', () => {
    const { scope } = makeWindowScope();

    installRunEndedListener(undefined, scope);
    expect(readRunEndedSignal(undefined, scope)).toBeNull();

    (scope as Record<string, unknown>).__aiHellRunState = {
      ended: true,
      won: false,
      score: 0,
    };
    scope.dispatchEvent({
      type: RUN_ENDED_EVENT,
      detail: { won: true, score: 99 },
    });

    expect(readRunEndedSignal(undefined, scope)).toEqual({
      won: true,
      score: 99,
    });
  });

  it('is inert on a scope that cannot listen', () => {
    expect(installRunEndedListener(undefined, {})).toBeNull();
  });
});

describe('dev telemetry buffer reader (AH-0MVIRYGD1000JVY3)', () => {
  it('reads the run out of the dev-gated page accessor', () => {
    const scope = {
      __aiHellTelemetry: { read: () => '{"kind":"run_header"}\n' },
    };

    expect(readDevTelemetryBuffer(scope)).toBe('{"kind":"run_header"}\n');
  });

  it('returns an empty string when the accessor is absent or empty', () => {
    expect(readDevTelemetryBuffer({})).toBe('');
    expect(readDevTelemetryBuffer({ __aiHellTelemetry: { read: () => null } })).toBe('');
    expect(readDevTelemetryBuffer({ __aiHellTelemetry: {} })).toBe('');
  });

  it('never throws on a page-side read failure', () => {
    const scope = {
      __aiHellTelemetry: {
        read: () => {
          throw new Error('boom');
        },
      },
    };

    expect(readDevTelemetryBuffer(scope)).toBe('');
  });
});

describe('chunked telemetry read (AH-0MVNVGP55002G0KH, AH-0MY7TW3810021I59)', () => {
  type SliceRequest = { offset: number; chunkChars: number; snapshotId?: string };
  type SliceResult = {
    total: number;
    chunk: string;
    ok?: boolean;
    error?: string;
    changed?: boolean;
  };

  /** A fake `page.evaluate` that runs the serialised reader against `scope`. */
  function fakeEvaluate(
    scope: object,
    seen: SliceRequest[] = [],
  ): (fn: (args: SliceRequest, s?: object) => SliceResult, arg: SliceRequest) => Promise<SliceResult> {
    return async (fn, arg) => {
      seen.push(arg);
      return fn(arg, scope);
    };
  }

  it('assembles the buffer from bounded slices, byte-for-byte, with one snapshot read', async () => {
    const content = '{"kind":"tick","tick":1}\n'.repeat(5);
    let reads = 0;
    const scope = {
      __aiHellTelemetry: {
        read: () => {
          reads += 1;
          return content;
        },
      },
    };
    const seen: SliceRequest[] = [];

    await expect(
      readDevTelemetryBufferInChunks(fakeEvaluate(scope, seen), { chunkChars: 16 }),
    ).resolves.toBe(content);

    // Every request is a slice of at most `chunkChars` chars — this is what
    // keeps the resulting CDP message independent of the run's length.
    expect(seen.length).toBe(Math.ceil(content.length / 16));
    expect(seen.map((call) => call.offset)).toEqual(
      seen.map((_, index) => index * 16),
    );
    expect(seen.every((call) => call.chunkChars === 16)).toBe(true);
    // AH-0MY7TW3810021I59: the whole NDJSON is built ONCE per read, never per
    // chunk, and every slice request shares the one snapshot id.
    expect(reads).toBe(1);
    expect(new Set(seen.map((call) => call.snapshotId)).size).toBe(1);
  });

  it('reads a whole small buffer in one slice without an extra call', async () => {
    const content = '{"kind":"run_header"}\n';
    const scope = { __aiHellTelemetry: { read: () => content } };
    const seen: SliceRequest[] = [];

    await expect(
      readDevTelemetryBufferInChunks(fakeEvaluate(scope, seen)),
    ).resolves.toBe(content);
    expect(seen.length).toBe(1);
  });

  it('returns an empty string for a page without the accessor or an empty buffer', async () => {
    const seen: SliceRequest[] = [];
    await expect(
      readDevTelemetryBufferInChunks(fakeEvaluate({}, seen)),
    ).resolves.toBe('');
    expect(seen.length).toBe(1);

    const empty = { __aiHellTelemetry: { read: () => '' } };
    await expect(readDevTelemetryBufferInChunks(fakeEvaluate(empty))).resolves.toBe('');
  });

  it('discards and surfaces a failed later chunk instead of returning a partial prefix', async () => {
    const content = '{"kind":"tick","tick":1}\n'.repeat(5);
    const scope = { __aiHellTelemetry: { read: () => content } };
    let calls = 0;
    const evaluate = async (
      fn: (args: SliceRequest, s?: object) => SliceResult,
      arg: SliceRequest,
    ): Promise<SliceResult> => {
      calls += 1;
      if (calls === 2) {
        return { total: 0, chunk: '', ok: false, error: 'page-side read failed' };
      }
      return fn(arg, scope);
    };

    await expect(
      readDevTelemetryBufferInChunks(evaluate, { chunkChars: 16 }),
    ).rejects.toThrow(/page-side read failed/);
  });

  it('discards and surfaces an evaluate rejection mid-read', async () => {
    const content = '{"kind":"tick","tick":1}\n'.repeat(5);
    const scope = { __aiHellTelemetry: { read: () => content } };
    let calls = 0;
    const evaluate = async (
      fn: (args: SliceRequest, s?: object) => SliceResult,
      arg: SliceRequest,
    ): Promise<SliceResult> => {
      calls += 1;
      if (calls === 2) throw new Error('Target closed');
      return fn(arg, scope);
    };

    await expect(
      readDevTelemetryBufferInChunks(evaluate, { chunkChars: 16 }),
    ).rejects.toThrow(/read failed at offset 16.*Target closed/i);
  });

  it('surfaces a page-side accessor error instead of an empty series', async () => {
    const scope = {
      __aiHellTelemetry: {
        read: () => {
          throw new Error('buffer exploded');
        },
      },
    };

    await expect(
      readDevTelemetryBufferInChunks(fakeEvaluate(scope), { chunkChars: 16 }),
    ).rejects.toThrow(/buffer exploded/);
  });

  it('reports an explicit error from the in-page reader on a read failure', () => {
    const scope = {
      __aiHellTelemetry: {
        read: () => {
          throw new Error('boom');
        },
      },
    };

    const result = readDevTelemetryChunk(
      { offset: 0, chunkChars: 16, snapshotId: 's1' },
      scope,
    );
    expect(result.ok).toBe(false);
    expect(result.total).toBe(0);
    expect(result.error).toMatch(/boom/);
  });

  it('discards rather than mixing two runs when the buffer resets mid-read', async () => {
    // The first slice sees the ended run; the game then starts a new one and
    // the buffer is shorter. Mixing them would corrupt the series, so the read
    // is discarded and surfaced.
    let size = 64;
    const scope = {
      __aiHellTelemetry: {
        read: () => 'x'.repeat(size),
        byteLength: () => size,
      },
    };
    let calls = 0;
    const evaluate = async (
      fn: (args: SliceRequest, s?: object) => SliceResult,
      arg: SliceRequest,
    ): Promise<SliceResult> => {
      const result = fn(arg, scope);
      calls += 1;
      if (calls === 1) size = 16;
      return result;
    };

    await expect(
      readDevTelemetryBufferInChunks(evaluate, { chunkChars: 32 }),
    ).rejects.toThrow(/changed during read/);
  });

  it('never returns a partial prefix when the reported total changes mid-read', async () => {
    const scope = { __aiHellTelemetry: { read: () => 'x'.repeat(64) } };
    let calls = 0;
    const evaluate = async (
      fn: (args: SliceRequest, s?: object) => SliceResult,
      arg: SliceRequest,
    ): Promise<SliceResult> => {
      const result = fn(arg, scope);
      calls += 1;
      if (calls === 2) return { total: 16, chunk: 'x'.repeat(16), ok: true };
      return result;
    };

    await expect(
      readDevTelemetryBufferInChunks(evaluate, { chunkChars: 32 }),
    ).rejects.toThrow(/changed during read/);
  });

  it('exports a long (>8 MiB) buffer spanning the whole run with one snapshot read', async () => {
    const content = 'x'.repeat(8 * 1024 * 1024 + 123);
    let reads = 0;
    const scope = {
      __aiHellTelemetry: {
        read: () => {
          reads += 1;
          return content;
        },
      },
    };
    const seen: SliceRequest[] = [];

    const assembled = await readDevTelemetryBufferInChunks(
      fakeEvaluate(scope, seen),
    );

    expect(assembled).toBe(content);
    expect(assembled.length).toBe(content.length);
    expect(seen.length).toBe(
      Math.ceil(content.length / TELEMETRY_READ_CHUNK_CHARS),
    );
    expect(reads).toBe(1);
  });

  it('keeps the default slice well inside the 8 MiB upload cap', async () => {
    // The slice carries the buffer text; the surrounding CDP message inflates
    // it by escaping (measured ~2.4×), so the default must leave headroom.
    expect(TELEMETRY_READ_CHUNK_CHARS).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(TELEMETRY_READ_CHUNK_CHARS * 2.5).toBeLessThan(8 * 1024 * 1024);
  });

  it('clamps an oversized slice request to the default ceiling', async () => {
    const content = 'x'.repeat(8);
    const scope = { __aiHellTelemetry: { read: () => content } };
    const seen: SliceRequest[] = [];

    await readDevTelemetryBufferInChunks(fakeEvaluate(scope, seen), {
      chunkChars: 64 * 1024 * 1024,
    });

    expect(seen[0].chunkChars).toBe(TELEMETRY_READ_CHUNK_CHARS);
  });
});

describe('full-run wait loop (AH-0MUXZ4CNS009RV40)', () => {
  /** A deterministic fake clock advanced by the injected sleep. */
  function makeClock(start = 0) {
    let now = start;
    return {
      now: () => now,
      advance: (ms: number) => {
        now += ms;
        return now;
      },
    };
  }

  it('stops one tail after the signal and reports the outcome', async () => {
    const clock = makeClock();
    const signalAtMs = 10_000;
    const decision = await waitForRunEnd({
      now: clock.now,
      readSignal: () =>
        clock.now() >= signalAtMs ? { won: true, score: 321 } : null,
      sleep: (ms) => clock.advance(ms),
      pollMs: 250,
      tailMs: 5_000,
      maxDurationMs: 60_000,
    });

    expect(decision.done).toBe(true);
    expect(decision.reason).toBe('signal');
    expect(decision.capHit).toBe(false);
    expect(decision.signal).toEqual({ won: true, score: 321 });
    expect(decision.signalTimeMs).toBe(signalAtMs);
    expect(decision.runLengthMs).toBe(signalAtMs);
    expect(decision.elapsedMs).toBe(signalAtMs + 5_000);
    expect(decision.stopTimeMs).toBe(signalAtMs + 5_000);
  });

  it('awaits an async signal reader (the capture passes a page.evaluate promise)', async () => {
    const clock = makeClock();
    const decision = await waitForRunEnd({
      now: clock.now,
      readSignal: async () =>
        clock.now() >= 1_000 ? { won: true, score: 7 } : null,
      sleep: (ms) => clock.advance(ms),
      pollMs: 250,
      tailMs: 1_000,
      maxDurationMs: 60_000,
    });

    expect(decision.reason).toBe('signal');
    expect(decision.signal).toEqual({ won: true, score: 7 });
  });

  it('decodes a window-flag defeat payload the same way', async () => {
    const clock = makeClock();
    const decision = await waitForRunEnd({
      now: clock.now,
      readSignal: () =>
        clock.now() >= 1_000 ? { ended: true, won: false, score: 0 } : null,
      sleep: (ms) => clock.advance(ms),
      pollMs: 500,
      tailMs: 2_000,
      maxDurationMs: 60_000,
    });

    expect(decision.signal).toEqual({ won: false, score: 0 });
    expect(decision.reason).toBe('signal');
  });

  it('stops at the safety cap and marks the run incomplete without a signal', async () => {
    const clock = makeClock();
    const decision = await waitForRunEnd({
      now: clock.now,
      readSignal: () => null,
      sleep: (ms) => clock.advance(ms),
      pollMs: 250,
      tailMs: 5_000,
      maxDurationMs: 3_000,
    });

    expect(decision.done).toBe(true);
    expect(decision.reason).toBe('cap');
    expect(decision.capHit).toBe(true);
    expect(decision.signal).toBeNull();
    expect(decision.signalTimeMs).toBeNull();
    expect(decision.elapsedMs).toBeGreaterThanOrEqual(3_000);
  });

  it('clamps the tail to the cap when the signal lands near the cap', async () => {
    const clock = makeClock();
    const decision = await waitForRunEnd({
      now: clock.now,
      readSignal: () =>
        clock.now() >= 2_800 ? { won: true, score: 1 } : null,
      sleep: (ms) => clock.advance(ms),
      pollMs: 100,
      tailMs: 5_000,
      maxDurationMs: 3_000,
    });

    expect(decision.reason).toBe('signal');
    expect(decision.capHit).toBe(false);
    expect(decision.stopTimeMs).toBe(3_000);
  });

  it('reports ascending progress heartbeats against the cap', async () => {
    const clock = makeClock();
    const progress: number[] = [];
    await waitForRunEnd({
      now: clock.now,
      readSignal: () =>
        clock.now() >= 1_000 ? { won: true, score: 1 } : null,
      sleep: (ms) => clock.advance(ms),
      pollMs: 250,
      tailMs: 500,
      maxDurationMs: 60_000,
      onProgress: ({ elapsedMs, maxDurationMs }) => {
        expect(maxDurationMs).toBe(60_000);
        progress.push(elapsedMs);
      },
    });

    expect(progress.length).toBeGreaterThan(0);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });
});

/**
 * Integration over the pieces the browser path wires together: the run-end
 * wait loop (with a stubbed signal source and fake clock) feeding the reported
 * run summary and the process exit code. No browser boots
 * (AH-0MUXZ4D0M001IWW1).
 */
describe('full-run capture integration (AH-0MUXZ4D0M001IWW1)', () => {
  function makeClock(start = 0) {
    let now = start;
    return {
      now: () => now,
      advance: (ms: number) => {
        now += ms;
        return now;
      },
    };
  }

  async function captureWith(options: {
    signalAt: number | null;
    won: boolean;
    score: number;
    tailMs: number;
    maxDurationMs: number;
  }) {
    const { signalAt, won, score, tailMs, maxDurationMs } = options;
    const clock = makeClock();
    const wait = await waitForRunEnd({
      now: clock.now,
      readSignal: () =>
        signalAt !== null && clock.now() >= signalAt ? { won, score } : null,
      sleep: (ms) => clock.advance(ms),
      pollMs: 250,
      tailMs,
      maxDurationMs,
    });
    return {
      wait,
      summary: summariseCaptureRun({ fullRun: true, wait, recordingMs: 0 }),
    };
  }

  it('stops the recording exactly one tail after a victory signal', async () => {
    const tailMs = 5_000;
    const { wait, summary } = await captureWith({
      signalAt: 12_000,
      won: true,
      score: 500,
      tailMs,
      maxDurationMs: 60_000,
    });

    expect(wait.elapsedMs).toBe(12_000 + tailMs);
    expect(summary.complete).toBe(true);
    expect(summary.capHit).toBe(false);
    expect(summary.runOutcome).toEqual({ won: true, score: 500 });
    expect(summary.runLengthMs).toBe(12_000);
    expect(captureExitCode({ ...summary, nonTrivial: true })).toBe(0);
  });

  it('stops one tail after a defeat signal too', async () => {
    const tailMs = 2_000;
    const { wait, summary } = await captureWith({
      signalAt: 4_000,
      won: false,
      score: 0,
      tailMs,
      maxDurationMs: 60_000,
    });

    expect(wait.elapsedMs).toBe(4_000 + tailMs);
    expect(summary.complete).toBe(true);
    expect(summary.runOutcome).toEqual({ won: false, score: 0 });
    expect(captureExitCode({ ...summary, nonTrivial: true })).toBe(0);
  });

  it('reports an incomplete clip and exits non-zero when the cap is hit', async () => {
    const { wait, summary } = await captureWith({
      signalAt: null,
      won: false,
      score: 0,
      tailMs: 5_000,
      maxDurationMs: 3_000,
    });

    expect(wait.capHit).toBe(true);
    expect(summary.complete).toBe(false);
    expect(summary.capHit).toBe(true);
    expect(summary.runOutcome).toBeNull();
    expect(summary.runLengthMs).toBe(wait.elapsedMs);
    expect(captureExitCode({ ...summary, nonTrivial: true })).toBe(1);
  });

  it('does not fail a complete fixed-length capture on the cap check', () => {
    const fixed = summariseCaptureRun({
      fullRun: false,
      recordingMs: 15_000,
    });

    expect(fixed.complete).toBeNull();
    expect(fixed.capHit).toBe(false);
    expect(fixed.runLengthMs).toBe(15_000);
    expect(captureExitCode({ ...fixed, nonTrivial: true })).toBe(0);
  });

  it('fails non-zero for a trivial clip regardless of completeness', async () => {
    const { summary } = await captureWith({
      signalAt: 1_000,
      won: true,
      score: 1,
      tailMs: 500,
      maxDurationMs: 60_000,
    });

    expect(captureExitCode({ ...summary, nonTrivial: false })).toBe(1);
  });

  it('holds the demo game-over screen for at least the captured tail', async () => {
    const { wait } = await captureWith({
      signalAt: 3_000,
      won: true,
      score: 42,
      tailMs: DEFAULT_CAPTURE_TAIL_MS,
      maxDurationMs: 60_000,
    });
    const capturedTailMs = wait.elapsedMs - (wait.signalTimeMs ?? 0);

    expect(capturedTailMs).toBe(DEFAULT_CAPTURE_TAIL_MS);
    expect(resolveDemoGameOverDwellMs()).toBeGreaterThanOrEqual(capturedTailMs);
    expect(
      shouldDemoReturnToMenu(capturedTailMs - 1, resolveDemoGameOverDwellMs()),
    ).toBe(false);
    expect(
      shouldDemoReturnToMenu(capturedTailMs, resolveDemoGameOverDwellMs()),
    ).toBe(true);
  });
});

describe('--count parsing and multi-output naming (AH-0MUYTK941005E2M4)', () => {
  it('defaults count to 1 so a single clip is unchanged', () => {
    expect(DEFAULT_CAPTURE_COUNT).toBe(1);
    expect(parseCaptureArgs([]).count).toBe(1);
  });

  it('parses --count and the -n alias as positive integers', () => {
    expect(parseCaptureArgs(['--count', '3']).count).toBe(3);
    expect(parseCaptureArgs(['-n', '5']).count).toBe(5);
    // Last flag wins, matching the parser's last-write-wins behaviour.
    expect(parseCaptureArgs(['--count', '2', '-n', '4']).count).toBe(4);
  });

  it('rejects non-positive and non-numeric counts with a clear message', () => {
    for (const value of ['0', '-2', 'abc', '', '1.5']) {
      expect(() => parseCaptureCount(value)).toThrow(/Invalid --count value/);
      expect(() => parseCaptureArgs(['--count', value])).toThrow(
        /Invalid --count value/,
      );
      expect(() => parseCaptureArgs(['-n', value])).toThrow(
        /Invalid --count value/,
      );
    }
  });

  it('fails fast when --count has no value', () => {
    expect(() => parseCaptureArgs(['--count'])).toThrow(/Missing value/);
    expect(() => parseCaptureArgs(['-n'])).toThrow(/Missing value/);
  });

  it('keeps the default single-clip output path unchanged', () => {
    const [single] = resolveOutputPaths(null, 1);
    const [omitted] = resolveOutputPaths(null);

    expect(basename(single)).toMatch(/^gameplay-.*\.webm$/);
    expect(basename(single)).not.toMatch(/-\d+\.webm$/);
    // An omitted count resolves to the same single-clip shape.
    expect(basename(omitted)).toMatch(/^gameplay-.*\.webm$/);
    expect(basename(omitted)).not.toMatch(/-\d+\.webm$/);
  });

  it('honours an explicit --output for a single clip', () => {
    const [single] = resolveOutputPaths('clips/demo.webm', 1);
    expect(single).toBe(resolve(process.cwd(), 'clips/demo.webm'));
  });

  it('infers an indexed suffix before the extension for --output with --count > 1', () => {
    const paths = resolveOutputPaths('clips/demo.webm', 3);

    expect(paths).toHaveLength(3);
    expect(paths.map((path) => basename(path))).toEqual([
      'demo-1.webm',
      'demo-2.webm',
      'demo-3.webm',
    ]);
    // Distinct paths guarantee no two iterations collide.
    expect(new Set(paths).size).toBe(3);
  });

  it('appends the iteration index to default names for --count > 1', () => {
    const names = resolveOutputPaths(null, 2).map((path) => basename(path));

    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/^gameplay-.*-1\.webm$/);
    expect(names[1]).toMatch(/^gameplay-.*-2\.webm$/);
    expect(new Set(names).size).toBe(2);
  });

  it('indexes an --output path that carries no extension', () => {
    const names = resolveOutputPaths('clips/demo', 2).map((path) =>
      basename(path),
    );
    expect(names).toEqual(['demo-1', 'demo-2']);
  });
});

describe('multi-iteration capture loop and batch JSON (AH-0MUYTK941005E2M4)', () => {
  const clip = (overrides = {}) => ({
    output: '/tmp/demo-1.webm',
    bytes: 1000,
    durationMs: 5000,
    nonTrivial: true,
    capHit: false,
    complete: true,
    reasons: [],
    pageErrors: [],
    ...overrides,
  });

  it('records one clip per output path, in order, from a single loop', async () => {
    const seen: Array<{ index: number; outputPath: string }> = [];
    const batch = await runCaptureIterations({
      outputPaths: ['/tmp/a-1.webm', '/tmp/a-2.webm', '/tmp/a-3.webm'],
      captureOne: async ({ index, outputPath }) => {
        seen.push({ index, outputPath });
        return clip({ output: outputPath });
      },
    });

    expect(seen).toEqual([
      { index: 1, outputPath: '/tmp/a-1.webm' },
      { index: 2, outputPath: '/tmp/a-2.webm' },
      { index: 3, outputPath: '/tmp/a-3.webm' },
    ]);
    expect(batch).toMatchObject({ count: 3, succeeded: 3, failed: 0 });
    expect(batch.iterations.map((it) => it.output)).toEqual([
      '/tmp/a-1.webm',
      '/tmp/a-2.webm',
      '/tmp/a-3.webm',
    ]);
    expect(batch.iterations.every((it) => it.ok)).toBe(true);
  });

  it('continues after a failed iteration and attributes the failure', async () => {
    const calls: number[] = [];
    const batch = await runCaptureIterations({
      outputPaths: ['/tmp/b-1.webm', '/tmp/b-2.webm', '/tmp/b-3.webm'],
      captureOne: async ({ index, outputPath }) => {
        calls.push(index);
        if (index === 2) throw new Error('codec exploded');
        return clip({ output: outputPath });
      },
    });

    // The iteration after the failure still ran (continue-on-failure).
    expect(calls).toEqual([1, 2, 3]);
    expect(batch).toMatchObject({ count: 3, succeeded: 2, failed: 1 });
    expect(batch.iterations[1]).toMatchObject({
      index: 2,
      output: '/tmp/b-2.webm',
      ok: false,
      error: 'codec exploded',
    });
    // Any failed iteration makes the batch exit non-zero.
    expect(captureExitCode(batch)).toBe(1);
  });

  it('marks a trivial clip iteration as not ok and fails the batch', async () => {
    const batch = await runCaptureIterations({
      outputPaths: ['/tmp/c-1.webm', '/tmp/c-2.webm'],
      captureOne: async ({ index, outputPath }) =>
        clip({
          output: outputPath,
          nonTrivial: index === 1,
          reasons: index === 1 ? [] : ['static'],
        }),
    });

    expect(batch.succeeded).toBe(1);
    expect(batch.failed).toBe(1);
    expect(batch.iterations[1]).toMatchObject({ ok: false, nonTrivial: false });
    expect(captureExitCode(batch)).toBe(1);
  });

  it('surfaces per-iteration results through the onIteration hook', async () => {
    const observed: Array<{ index: number; ok: boolean }> = [];
    await runCaptureIterations({
      outputPaths: ['/tmp/d-1.webm', '/tmp/d-2.webm'],
      captureOne: async ({ index, outputPath }) =>
        clip({ output: outputPath, nonTrivial: index !== 2 }),
      onIteration: (record) => observed.push(record),
    });

    expect(observed.map((record) => [record.index, record.ok])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it('summariseCaptureBatch tallies records and preserves them in order', () => {
    const summary = summariseCaptureBatch([
      { index: 1, output: 'a', ok: true },
      { index: 2, output: 'b', ok: false, error: 'x' },
      { index: 3, output: 'c', ok: true },
    ]);

    expect(summary).toMatchObject({ count: 3, succeeded: 2, failed: 1 });
    expect(summary.iterations.map((it) => it.output)).toEqual(['a', 'b', 'c']);
  });

  it('buildIterationRecord carries index, path and ok/error status', () => {
    expect(buildIterationRecord(2, clip({ output: '/tmp/x-2.webm' }))).toMatchObject(
      {
        index: 2,
        output: '/tmp/x-2.webm',
        ok: true,
        exitCode: 0,
      },
    );
  });

  it('buildIterationRecord surfaces a degraded series export', () => {
    const record = buildIterationRecord(
      1,
      clip({
        output: '/tmp/x-1.webm',
        seriesExportError: 'Telemetry buffer read failed at offset 0: boom',
      }),
    );
    expect(record.seriesExportError).toBe(
      'Telemetry buffer read failed at offset 0: boom',
    );
  });

  it('captureExitCode is 0 for a clean batch and 1 when any iteration fails', () => {
    expect(
      captureExitCode(
        summariseCaptureBatch([{ index: 1, output: 'a', ok: true }]),
      ),
    ).toBe(0);
    expect(captureExitCode({ iterations: [] })).toBe(0);
    expect(captureExitCode({ iterations: [{ ok: true }, { ok: false }] })).toBe(
      1,
    );
  });
});

describe('--count batch end-to-end pure pipeline (AH-0MV1CVDA50028H2A)', () => {
  it('resolves, writes and reports a 3-clip batch with distinct indexed files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aihell-capture-batch-'));
    try {
      const outputPaths = resolveOutputPaths(join(dir, 'demo.webm'), 3);

      const batch = await runCaptureIterations({
        outputPaths,
        captureOne: async ({ outputPath }) => {
          writeFileSync(outputPath, Buffer.alloc(2048, 7));
          return {
            output: outputPath,
            bytes: 2048,
            durationMs: 2000,
            nonTrivial: true,
            capHit: false,
            complete: true,
            reasons: [],
            pageErrors: [],
          };
        },
      });

      // 3 distinct, index-ordered files actually exist on disk.
      expect(outputPaths.map((path) => basename(path))).toEqual([
        'demo-1.webm',
        'demo-2.webm',
        'demo-3.webm',
      ]);
      expect(new Set(outputPaths).size).toBe(3);
      for (const outputPath of outputPaths) {
        expect(existsSync(outputPath)).toBe(true);
      }

      // The aggregate reports one entry per iteration with its path and status.
      expect(batch).toMatchObject({ count: 3, succeeded: 3, failed: 0 });
      expect(batch.iterations.map((it) => it.output)).toEqual(outputPaths);
      expect(batch.iterations.map((it) => it.index)).toEqual([1, 2, 3]);
      expect(batch.iterations.every((it) => it.ok)).toBe(true);
      expect(captureExitCode(batch)).toBe(0);

      // The aggregate round-trips through JSON (the --json contract).
      const payload = JSON.parse(JSON.stringify(batch));
      expect(payload.iterations[2]).toMatchObject({
        index: 3,
        output: outputPaths[2],
        ok: true,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('--list-scenarios (AH-0MV6JGELV001FAX1)', () => {
  it('parseCaptureArgs recognises --list-scenarios as a pure listing flag', () => {
    expect(parseCaptureArgs([]).listScenarios).toBe(false);
    expect(parseCaptureArgs(['--list-scenarios']).listScenarios).toBe(true);
    // The flag takes no value and coexists with existing flags.
    expect(
      parseCaptureArgs(['--list-scenarios', '--json']).listScenarios,
    ).toBe(true);
    expect(parseCaptureArgs(['--list-scenarios', '--json']).json).toBe(true);
  });

  it('listScenarios returns the shared registry contents as fresh copies', () => {
    const listed = listScenarios();
    expect(listed).not.toBe(CAPTURE_SCENARIOS);
    expect(listed.map((scenario) => scenario.name)).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.name),
    );
    expect(listed.map((scenario) => scenario.effect)).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.effect),
    );

    // Fresh copies: mutating a returned entry cannot touch the frozen registry.
    listed[0].effect = 'mutated in test';
    expect(CAPTURE_SCENARIOS[0].effect).not.toBe('mutated in test');
  });

  it('formatScenarioList prints every registered name with its one-line effect', () => {
    const text = formatScenarioList();
    expect(text).toContain('Implemented dev capture scenarios:');

    for (const { name, effect } of CAPTURE_SCENARIOS) {
      expect(text).toContain(name);
      expect(text).toContain(effect);
    }

    // One line per scenario in registry order, value before effect.
    const lines = text
      .split('\n')
      .filter((line) => line.startsWith('  '));
    expect(lines).toHaveLength(CAPTURE_SCENARIOS.length);
    expect(lines[0]).toMatch(`  ${CAPTURE_SCENARIOS[0].name} — `);
  });

  it('renderScenarioListing emits a machine-readable array under --json', () => {
    const rendered = renderScenarioListing({ json: true });
    const parsed = JSON.parse(rendered);

    // Additive metadata (AH-0MVSDMAC0006DS25): the original `name`/`effect`
    // fields are still present, plus the registry kind every entry declares.
    expect(parsed).toHaveLength(CAPTURE_SCENARIOS.length);
    for (const [index, scenario] of CAPTURE_SCENARIOS.entries()) {
      expect(parsed[index]).toMatchObject({
        name: scenario.name,
        effect: scenario.effect,
        kind: scenario.kind,
      });
    }
  });

  it('renderScenarioListing favours the human form without --json', () => {
    const rendered = renderScenarioListing({});
    for (const { name } of CAPTURE_SCENARIOS) {
      expect(rendered).toContain(name);
    }
  });

  it('lists the full promo catalogue with its metadata (AH-0MVSDMBU60018JOE, AC4)', () => {
    const parsed = JSON.parse(renderScenarioListing({ json: true })) as Array<
      Record<string, unknown>
    >;

    // Registry order, every entry, no drift.
    expect(parsed.map((entry) => entry.name)).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.name),
    );

    const promos = CAPTURE_SCENARIOS.filter(
      (scenario) => scenario.kind === 'promo',
    );
    expect(promos.length).toBeGreaterThanOrEqual(10);
    for (const scenario of promos) {
      expect(
        parsed.find((entry) => entry.name === scenario.name),
        `${scenario.name} must be listed with its promo metadata`,
      ).toMatchObject({
        kind: 'promo',
        preset: scenario.preset,
        promoLevel: scenario.promoLevel,
        categories: [...scenario.categories],
        ...(scenario.seed === undefined ? {} : { seed: scenario.seed }),
      });
    }
  });

  it('the spawned CLI lists every scenario, exits 0 and boots no browser or server', { timeout: 60_000 }, () => {
    // Instrumentation of the real `main()` entry point: spawn the CLI with
    // --list-scenarios and assert the listing within the child's own 30 s
    // execFileSync bound. The per-test timeout is generous (60 s) because a
    // loaded vitest run can spend >5 s just spawning the Vite-SSR loader
    // (load flake, AH-0MVE112BV006EDSZ); if `main` ever reached `runCapture`,
    // the child would start Vite + Chromium and record a full run — far
    // beyond the 30 s bound — and the test fails with a timeout instead of a
    // listing.
    const script = resolve(process.cwd(), 'scripts/capture-gameplay.mjs');

    const human = execFileSync(
      process.execPath,
      [script, '--list-scenarios'],
      { encoding: 'utf8', timeout: 30_000, env: cliSpawnEnv() },
    );
    for (const { name, effect } of CAPTURE_SCENARIOS) {
      expect(human).toContain(name);
      expect(human).toContain(effect);
    }

    const jsonOutput = execFileSync(
      process.execPath,
      [script, '--list-scenarios', '--json'],
      { encoding: 'utf8', timeout: 30_000, env: cliSpawnEnv() },
    );
    const parsed = JSON.parse(jsonOutput) as Array<{ name: string }>;
    expect(parsed.map((scenario) => scenario.name)).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.name),
    );
    expect(parsed).not.toHaveProperty('iterations');
  });

  it('installBotTuningConfig writes the exported state into localStorage', () => {
    const entries = new Map<string, string>();
    const scope = {
      localStorage: {
        setItem: (key: string, value: string) => entries.set(key, value),
      },
    };
    const state = { version: 1, current: 'Aggro', configs: [] };

    const result = installBotTuningConfig(state, BOT_TUNING_STORAGE_KEY, scope);

    expect(result).toBe(state);
    expect(entries.get(BOT_TUNING_STORAGE_KEY)).toBe(JSON.stringify(state));
  });

  it('is a no-op when the scope cannot hold localStorage', () => {
    const state = { version: 1, current: 'Default', configs: [] as Array<{ name: string; values: unknown }> };
    expect(installBotTuningConfig(state, BOT_TUNING_STORAGE_KEY, {})).toBeNull();
  });

  it('loadBotTuningConfigFile reads a valid exported store state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bot-tuning-'));
    const file = join(dir, 'bot-tuning.json');
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        current: 'Default',
        configs: [{ name: 'Default', values: { competent: {}, human: {} } }],
      }),
    );
    try {
      const state = loadBotTuningConfigFile(file);
      expect(state.current).toBe('Default');
      expect(state.configs[0].name).toBe('Default');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loadBotTuningConfigFile fails fast on a missing file', () => {
    expect(() => loadBotTuningConfigFile(join(tmpdir(), 'definitely-missing.json'))).toThrow(
      /--bot-config/,
    );
  });

  it('loadBotTuningConfigFile fails fast on an invalid blob', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bot-tuning-'));
    const file = join(dir, 'bad.json');
    writeFileSync(file, JSON.stringify({ nope: true }));
    try {
      expect(() => loadBotTuningConfigFile(file)).toThrow(/version|configs/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('loadBotTuningConfigFile fails fast on invalid config entries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bot-tuning-'));
    const file = join(dir, 'bad-configs.json');
    writeFileSync(file, JSON.stringify({ version: 1, current: 'X', configs: [{ name: '' }] }));
    try {
      expect(() => loadBotTuningConfigFile(file)).toThrow(/configs/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
describe('promo scenario CLI support (AH-0MVSDMAC0006DS25)', () => {
  // A valid promo registry entry (the catalogue item fills the real registry
  // later): the CLI must plan/list it generically, from its `kind`, before
  // any promo entry exists.
  const promoEntry: CapturePromoScenario = Object.freeze({
    name: 'promo-hook',
    effect: 'Dense opening swarm to hook the promo.',
    kind: 'promo',
    preset: 'Aggro',
    promoLevel: 'promo-hook',
    categories: Object.freeze(['enemies', 'pickups']) as unknown as CapturePromoScenario['categories'],
    seed: 42,
  });
  const withPromo = [...CAPTURE_SCENARIOS, promoEntry];

  it('findCapturedScenario matches like the resolver (trim + lowercase)', () => {
    expect(findCapturedScenario('boss', withPromo)?.name).toBe('boss');
    expect(findCapturedScenario('  PROMO-Hook ', withPromo)?.name).toBe(
      'promo-hook',
    );
    expect(findCapturedScenario('not-registered', withPromo)).toBeNull();
    expect(findCapturedScenario('', withPromo)).toBeNull();
    expect(findCapturedScenario(null, withPromo)).toBeNull();
  });

  it('listScenarios carries the registry kind and promo metadata', () => {
    const listed = listScenarios(withPromo);
    const promo = listed.find((entry) => entry.name === 'promo-hook');

    expect(promo).toEqual({
      name: 'promo-hook',
      effect: 'Dense opening swarm to hook the promo.',
      kind: 'promo',
      preset: 'Aggro',
      promoLevel: 'promo-hook',
      categories: ['enemies', 'pickups'],
      seed: 42,
    });
    // Existing entries keep their additive shape (no promo-only fields).
    const bossEntry = CAPTURE_SCENARIOS.find(
      (scenario) => scenario.name === 'boss',
    )!;
    const boss = listed.find((entry) => entry.name === 'boss');
    expect(boss).toEqual({
      name: 'boss',
      effect: bossEntry.effect,
      kind: 'boss',
    });
    // The JSON projection is a fresh copy: mutating it cannot touch the
    // registry (or the shared frozen categories array).
    promo!.categories!.push('weapons');
    expect(promoEntry.categories).toEqual(['enemies', 'pickups']);
  });

  it('describeScenario adds preset/categories to a promo line only', () => {
    const bossEntry = CAPTURE_SCENARIOS.find(
      (scenario) => scenario.name === 'boss',
    )!;
    expect(describeScenario(bossEntry)).toBe(
      `${bossEntry.name} — ${bossEntry.effect}`,
    );
    expect(describeScenario(promoEntry)).toBe(
      'promo-hook — Dense opening swarm to hook the promo. '
        + '[promo: preset Aggro; categories enemies, pickups]',
    );
  });

  it('formatScenarioList shows every promo with its category/preset on one line', () => {
    const text = formatScenarioList(listScenarios(withPromo));
    const lines = text
      .split('\n')
      .filter((line) => line.startsWith('  '));

    expect(lines).toHaveLength(withPromo.length);
    const promoLine = lines.find((line) => line.includes('promo-hook'));
    expect(promoLine).toContain('preset Aggro');
    expect(promoLine).toContain('categories enemies, pickups');
  });

  it('renderScenarioListing --json keeps every registry entry, promo metadata included', () => {
    const parsed = JSON.parse(
      renderScenarioListing({ json: true }, listScenarios(withPromo)),
    ) as Array<Record<string, unknown>>;

    expect(parsed.map((entry) => entry.name)).toEqual(
      withPromo.map((entry) => entry.name),
    );
    expect(parsed.find((entry) => entry.name === 'promo-hook')).toMatchObject({
      kind: 'promo',
      preset: 'Aggro',
      promoLevel: 'promo-hook',
      categories: ['enemies', 'pickups'],
      seed: 42,
    });
  });

  it('plans the demo lifecycle for a promo scenario (no release, waits for run-ended)', () => {
    const plan = planScenarioLaunch({ scenario: 'promo-hook' }, withPromo);

    expect(plan.mode).toBe('scenario');
    expect(plan.kind).toBe('promo');
    expect(plan.lifecycle).toBe('promo');
    expect(plan.scenario).toBe('promo-hook');
    // Ordinary Play Game activation (the game forces demo-mode flight).
    expect(plan.startPlan).toEqual([{ key: 'Enter', delayAfterMs: 0 }]);
    // Continuous bot run: record until run-ended/cap, never a release step.
    expect(plan.waitsForRunEnd).toBe(true);
    expect(plan.releaseScenarioHandle).toBe(false);
    expect(plan.botFlown).toBe(true);
  });

  it('keeps the jump lifecycle and release step for boss/defeat (AC4)', () => {
    for (const name of ['boss', 'boss-four-hits', 'defeat']) {
      const plan = planScenarioLaunch({ scenario: name });
      expect(plan.mode).toBe('scenario');
      expect(plan.kind).toBe(name === 'defeat' ? 'defeat' : 'boss');
      expect(plan.lifecycle).toBe('jump');
      expect(plan.startPlan).toEqual([{ key: 'Enter', delayAfterMs: 0 }]);
      expect(plan.waitsForRunEnd).toBe(true);
      expect(plan.releaseScenarioHandle).toBe(true);
      // A jump scenario is a frozen scripted display, not a bot-flown run.
      expect(plan.botFlown).toBe(false);
    }
  });

  it('plans a fixed-length hangar window with no run-ended wait (AH-0MVWMUQUC003WXF5)', () => {
    const hangar = planScenarioLaunch({ hangar: true });

    expect(hangar.mode).toBe('hangar');
    expect(hangar.kind).toBeNull();
    expect(hangar.lifecycle).toBe('hangar');
    expect(hangar.scenario).toBeNull();
    expect(hangar.startPlan).toEqual([
      { key: 'Tab', delayAfterMs: START_KEY_GAP_MS },
      { key: 'Enter', delayAfterMs: 0 },
    ]);
    // A static screen never emits a run end: the window must stay fixed.
    expect(hangar.waitsForRunEnd).toBe(false);
    expect(hangar.releaseScenarioHandle).toBe(false);
    expect(hangar.botFlown).toBe(false);

    // `--duration` does not change the verdict; it is already fixed-length.
    expect(planScenarioLaunch({ hangar: true, fixedDuration: true }).waitsForRunEnd)
      .toBe(false);
    // The demo path still waits for the run end: only the hangar changed.
    expect(planScenarioLaunch({}).waitsForRunEnd).toBe(true);
  });

  it('leaves the scripted plan unchanged and keeps the demo on Watch Demo', () => {
    const demo = planScenarioLaunch({});
    expect(demo.mode).toBe('demo');
    expect(demo.kind).toBeNull();
    expect(demo.lifecycle).toBe('demo');
    // Tab → Tab → Enter: Play Game → Hangar War → Watch Demo
    // (AH-0MVWMUQUC003WXF5).
    expect(demo.startPlan).toEqual([
      { key: 'Tab', delayAfterMs: START_KEY_GAP_MS },
      { key: 'Tab', delayAfterMs: START_KEY_GAP_MS },
      { key: 'Enter', delayAfterMs: 0 },
    ]);
    expect(demo.waitsForRunEnd).toBe(true);
    expect(demo.releaseScenarioHandle).toBe(false);

    const scripted = planScenarioLaunch({ scripted: true });
    expect(scripted.mode).toBe('scripted');
    expect(scripted.lifecycle).toBe('scripted');
    expect(scripted.waitsForRunEnd).toBe(false);
    expect(scripted.startPlan).toEqual([{ key: 'Enter', delayAfterMs: 0 }]);
  });

  it('honours --duration and keeps the legacy path for an unknown name', () => {
    // `--duration` keeps the legacy fixed-length behaviour for every kind.
    expect(
      planScenarioLaunch({ scenario: 'promo-hook', fixedDuration: true }, withPromo)
        .waitsForRunEnd,
    ).toBe(false);
    expect(
      planScenarioLaunch({ scenario: 'boss', fixedDuration: true })
        .waitsForRunEnd,
    ).toBe(false);

    // An unregistered name keeps the previous jump/release path so the game
    // ignores it and the recorder reports the actionable error.
    const unknown = planScenarioLaunch({ scenario: 'nope' }, withPromo);
    expect(unknown.kind).toBeNull();
    expect(unknown.lifecycle).toBe('jump');
    expect(unknown.scenario).toBe('nope');
    expect(unknown.releaseScenarioHandle).toBe(true);
  });

  it('buildScenarioCapturePlan includes promo entries with their metadata (AC3)', () => {
    const items = buildScenarioCapturePlan({
      scenarios: listScenarios(withPromo),
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });

    expect(items).toHaveLength(withPromo.length);
    expect(items.map((item) => item.scenario)).toEqual(
      withPromo.map((entry) => entry.name),
    );
    expect(items.find((item) => item.scenario === 'promo-hook')).toMatchObject({
      kind: 'promo',
      preset: 'Aggro',
      promoLevel: 'promo-hook',
      categories: ['enemies', 'pickups'],
      seed: 42,
    });
    // Non-promo items keep the shape they had before (plus the additive kind).
    const bossItem = items.find((item) => item.scenario === 'boss')!;
    expect(bossItem).toMatchObject({
      scenario: 'boss',
      kind: 'boss',
    });
    expect(bossItem).not.toHaveProperty('preset');
  });
});


describe('--all-scenarios batch capture (AH-0MV6JGQFK007MXGX)', () => {
  it('parseCaptureArgs recognises --all-scenarios (takes no value)', () => {
    expect(parseCaptureArgs([]).allScenarios).toBe(false);
    expect(parseCaptureArgs(['--all-scenarios']).allScenarios).toBe(true);
    // Coexists with the shared flags; the value is a boolean, not a path.
    const options = parseCaptureArgs([
      '--all-scenarios',
      '--json',
      '--output',
      'clips',
    ]);
    expect(options.allScenarios).toBe(true);
    expect(options.json).toBe(true);
    expect(options.output).toBe('clips');
  });

  it('buildScenarioCapturePlan yields one item per registered scenario, in order, no demo', () => {
    const items = buildScenarioCapturePlan({
      timestamp: 'STAMP',
      exists: () => false,
    });

    expect(items.map((item) => item.scenario)).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.name),
    );
    expect(items).toHaveLength(CAPTURE_SCENARIOS.length);
    expect(items.map((item) => item.index)).toEqual(
      CAPTURE_SCENARIOS.map((_, index) => index + 1),
    );
    // No default no-scenario demo item: every item names a registered scenario.
    for (const item of items) {
      expect(CAPTURE_SCENARIOS.map((scenario) => scenario.name)).toContain(
        item.scenario,
      );
      expect(item.effect).toBeTruthy();
    }
  });

  it('default names are deterministic, timestamped and collision-free', () => {
    const a = buildScenarioCapturePlan({ timestamp: 'STAMP', exists: () => false });
    const b = buildScenarioCapturePlan({ timestamp: 'STAMP', exists: () => false });

    expect(a.map((item) => item.outputPath)).toEqual(
      b.map((item) => item.outputPath),
    );
    expect(new Set(a.map((item) => item.outputPath)).size).toBe(a.length);
    for (const item of a) {
      expect(basename(item.outputPath)).toBe(`${item.scenario}-STAMP.webm`);
    }
  });

  it('treats --output as a directory for a batch', () => {
    const items = buildScenarioCapturePlan({
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });

    for (const item of items) {
      expect(dirname(item.outputPath)).toBe(resolve(process.cwd(), 'clips'));
    }
    expect(items.map((item) => basename(item.outputPath))).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => `${scenario.name}.webm`),
    );
  });

  it('never silently overwrites an existing file (a taken name gets -n), and not even a different item collides', () => {
    const items = buildScenarioCapturePlan({
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });
    const taken = new Set([items[0].outputPath, items[1].outputPath]);

    const second = buildScenarioCapturePlan({
      output: 'clips',
      timestamp: 'STAMP',
      exists: (path) => taken.has(path),
    });

    // The taken names moved; the free third name is untouched; all distinct.
    expect(second.map((item) => item.outputPath)).not.toContain(
      items[0].outputPath,
    );
    expect(second.map((item) => item.outputPath)).not.toContain(
      items[1].outputPath,
    );
    expect(basename(second[0].outputPath)).toBe(
      `${CAPTURE_SCENARIOS[0].name}-2.webm`,
    );
    expect(basename(second[1].outputPath)).toBe(
      `${CAPTURE_SCENARIOS[1].name}-2.webm`,
    );
    expect(basename(second[2].outputPath)).toBe(
      `${CAPTURE_SCENARIOS[2].name}.webm`,
    );
    expect(new Set(second.map((item) => item.outputPath)).size).toBe(
      second.length,
    );
  });

  it('uniquifyOutputPath inserts -n before the extension (and handles no extension)', () => {
    const taken = new Set(['/x/demo.webm', '/x/demo-2.webm']);
    expect(uniquifyOutputPath('/x/demo.webm', (p) => taken.has(p))).toBe(
      '/x/demo-3.webm',
    );
    expect(uniquifyOutputPath('/x/demo.webm', () => false)).toBe(
      '/x/demo.webm',
    );
    expect(uniquifyOutputPath('/x/demo', () => false)).toBe('/x/demo');
    const taken2 = new Set(['/x/demo']);
    expect(uniquifyOutputPath('/x/demo', (p) => taken2.has(p))).toBe(
      '/x/demo-2',
    );
  });

  it('planCaptureRun expands the registry for --all-scenarios and keeps the single path unchanged', () => {
    const all = planCaptureRun(
      { allScenarios: true, count: 1, output: 'clips', scenario: null },
      { exists: () => false },
    );
    expect(all.allScenarios).toBe(true);
    expect(all.batch).toBe(true);
    expect(all.items.map((item) => item.scenario)).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.name),
    );

    const single = planCaptureRun(
      { allScenarios: false, count: 1, output: null, scenario: 'defeat' },
      { exists: () => false },
    );
    expect(single.batch).toBe(false);
    expect(single.allScenarios).toBe(false);
    expect(single.items).toHaveLength(1);
    expect(single.items[0].scenario).toBe('defeat');
  });

  it('combines --count with --all-scenarios into N repeats per scenario (scenario-major order)', () => {
    const plan = planCaptureRun(
      { allScenarios: true, count: 3, output: 'clips' },
      { exists: () => false },
    );

    expect(plan.allScenarios).toBe(true);
    expect(plan.batch).toBe(true);
    // N x all (AH-0MV6JGQSA0054CYY): every registered scenario appears
    // exactly N times — all repeats of scenario 1, then all of scenario 2, …
    // (scenario-major order), one clip each.
    const expected = CAPTURE_SCENARIOS.flatMap((scenario) =>
      [1, 2, 3].map(() => scenario.name),
    );
    expect(plan.items.map((item) => item.scenario)).toEqual(expected);
    expect(plan.items).toHaveLength(CAPTURE_SCENARIOS.length * 3);
    // 1-based plan positions run across the whole combined batch.
    expect(plan.items.map((item) => item.index)).toEqual(
      Array.from(
        { length: CAPTURE_SCENARIOS.length * 3 },
        (_, i) => i + 1,
      ),
    );
    // Every item names a registered scenario and carries its effect.
    for (const item of plan.items) {
      expect(CAPTURE_SCENARIOS.map((scenario) => scenario.name)).toContain(
        item.scenario,
      );
      expect(item.effect).toBeTruthy();
    }
  });

  it('names N x all items deterministically per scenario and iteration (collision-free)', () => {
    const items = buildScenarioCapturePlan({
      count: 2,
      timestamp: 'STAMP',
      exists: () => false,
    });

    expect(items.map((item) => basename(item.outputPath))).toEqual(
      CAPTURE_SCENARIOS.flatMap((scenario) => [
        `${scenario.name}-STAMP-1.webm`,
        `${scenario.name}-STAMP-2.webm`,
      ]),
    );
    expect(new Set(items.map((item) => item.outputPath)).size).toBe(
      items.length,
    );
  });

  it('treats --output as a directory for N x all, with a per-scenario iteration suffix', () => {
    const items = buildScenarioCapturePlan({
      count: 2,
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });

    for (const item of items) {
      expect(dirname(item.outputPath)).toBe(resolve(process.cwd(), 'clips'));
    }
    expect(items.map((item) => basename(item.outputPath))).toEqual(
      CAPTURE_SCENARIOS.flatMap((scenario) => [
        `${scenario.name}-1.webm`,
        `${scenario.name}-2.webm`,
      ]),
    );
  });

  it('count = 1 keeps the plain --all-scenarios naming byte-identical', () => {
    const single = buildScenarioCapturePlan({
      count: 1,
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });
    const baseline = buildScenarioCapturePlan({
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });

    expect(single.map((item) => item.outputPath)).toEqual(
      baseline.map((item) => item.outputPath),
    );
  });

  it('aggregates a combined N x all run per iteration with scenario attribution', async () => {
    const items = buildScenarioCapturePlan({
      count: 2,
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });

    const batch = await runCaptureIterations({
      outputPaths: items.map((item) => item.outputPath),
      items,
      captureOne: async ({ outputPath, item }) => ({
        output: outputPath,
        scenario: item.scenario,
        bytes: 1024,
        durationMs: 1000,
        nonTrivial: true,
        capHit: false,
        reasons: [],
        pageErrors: [],
      }),
    });

    expect(batch).toMatchObject({
      count: items.length,
      succeeded: items.length,
      failed: 0,
    });
    expect(batch.iterations.map((it) => it.scenario)).toEqual(
      CAPTURE_SCENARIOS.flatMap((scenario) => [
        scenario.name,
        scenario.name,
      ]),
    );
    expect(batch.iterations[0]).toMatchObject({ index: 1, ok: true });
    expect(captureExitCode(batch)).toBe(0);
  });

  it('runCaptureSession boots exactly one server and one browser, with a fresh page per item', async () => {
    let serverBoots = 0;
    let browserLaunches = 0;
    const pages: Array<{ id: number }> = [];
    const items = buildScenarioCapturePlan({
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });

    const fakeServer = {
      listen: async () => {},
      httpServer: { address: () => ({ port: 4321 }) },
      close: async () => {},
    };
    const fakeBrowser = {
      newPage: async () => {
        const page = {
          id: pages.length + 1,
          evaluate: async () => HARDWARE_RENDERER,
          close: async () => {},
        };
        pages.push(page);
        return page;
      },
      close: async () => {},
    };

    const seen: Array<{
      scenario: string | null;
      outputPath: string;
      pageId: number;
    }> = [];
    const { batch } = await runCaptureSession({
      items,
      options: {},
      reporter: { step() {}, progress() {}, done() {} },
      createViteServer: async () => {
        serverBoots += 1;
        return fakeServer;
      },
      launchBrowser: async () => {
        browserLaunches += 1;
        return fakeBrowser;
      },
      captureOne: async ({ item, outputPath, page }) => {
        seen.push({
          scenario: item.scenario,
          outputPath,
          pageId: (page as { id: number }).id,
        });
        return {
          output: outputPath,
          scenario: item.scenario,
          bytes: 1024,
          durationMs: 1000,
          nonTrivial: true,
          capHit: false,
          reasons: [],
          pageErrors: [],
        };
      },
    });

    // AC2/AC5 instrumentation: one Vite server and one Chromium per batch.
    expect(serverBoots).toBe(1);
    expect(browserLaunches).toBe(1);
    expect(seen).toHaveLength(items.length);
    expect(seen.map((entry) => entry.scenario)).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.name),
    );
    // A fresh page per item — no reuse, no shared state channel.
    expect(new Set(seen.map((entry) => entry.pageId)).size).toBe(items.length);
    expect(batch).toMatchObject({
      count: items.length,
      succeeded: items.length,
      failed: 0,
    });
    expect(captureExitCode(batch)).toBe(0);
  });

  it('launches on the hardware GPU and falls back to SwiftShader when the GPU launch fails (AH-0MY7A8715005UJBZ)', async () => {
    const attempted: Array<{ headless: boolean; args: string[] }> = [];
    const steps: string[] = [];
    const fakeServer = {
      listen: async () => {},
      httpServer: { address: () => ({ port: 4321 }) },
      close: async () => {},
    };
    const fakeBrowser = {
      newPage: async () => ({
        evaluate: async () =>
          'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
        close: async () => {},
      }),
      close: async () => {},
    };

    const { rendererBackend } = await runCaptureSession({
      items: [{ index: 1, scenario: null, outputPath: join(tmpdir(), 'capture-gpu-fallback.webm') }],
      options: {},
      reporter: { step: (message: string) => steps.push(message), progress() {}, done() {} },
      createViteServer: async () => fakeServer,
      launchBrowser: async (options: { headless: boolean; args: string[] }) => {
        attempted.push(options);
        if (attempted.length === 1) throw new Error('GPU process failed to launch');
        return fakeBrowser;
      },
      captureOne: async ({ outputPath }) => ({
        output: outputPath,
        bytes: 1,
        durationMs: 1,
        nonTrivial: true,
        reasons: [],
        pageErrors: [],
      }),
    });

    expect(attempted).toHaveLength(2);
    expect(attempted[0].args).toContain('--use-angle=vulkan');
    expect(attempted[0].args).not.toContain('--enable-unsafe-swiftshader');
    expect(attempted[1].args).toContain('--enable-unsafe-swiftshader');
    expect(attempted[1].args).not.toContain('--use-angle=vulkan');
    expect(rendererBackend).toBe('software');
    expect(
      steps.some((message) => /falling back to the software \(SwiftShader\)/.test(message)),
    ).toBe(true);
  });

  it('continues after a failed scenario and exits non-zero when any item fails or hits the cap', async () => {
    const items = buildScenarioCapturePlan({
      output: 'clips',
      timestamp: 'STAMP',
      exists: () => false,
    });
    const attempted: Array<string | null> = [];
    const fakeServer = {
      listen: async () => {},
      httpServer: { address: () => ({ port: 4321 }) },
      close: async () => {},
    };
    const fakeBrowser = {
      newPage: async () => ({
        evaluate: async () => HARDWARE_RENDERER,
        close: async () => {},
      }),
      close: async () => {},
    };

    const { batch } = await runCaptureSession({
      items,
      options: {},
      reporter: { step() {}, progress() {}, done() {} },
      createViteServer: async () => fakeServer,
      launchBrowser: async () => fakeBrowser,
      captureOne: async ({ item, outputPath, index }) => {
        attempted.push(item.scenario);
        if (index === 2) throw new Error('codec exploded');
        if (index === items.length) {
          // The last scenario runs but hits the cap without a run-end signal.
          return {
            output: outputPath,
            scenario: item.scenario,
            bytes: 1,
            durationMs: 1,
            nonTrivial: true,
            fullRun: true,
            capHit: true,
            reasons: [],
            pageErrors: [],
          };
        }
        return {
          output: outputPath,
          scenario: item.scenario,
          bytes: 1024,
          durationMs: 1000,
          nonTrivial: true,
          capHit: false,
          reasons: [],
          pageErrors: [],
        };
      },
    });

    // A single-item failure did NOT abort the remaining items.
    expect(attempted).toEqual(
      CAPTURE_SCENARIOS.map((scenario) => scenario.name),
    );
    // The thrown item and the capped item both count as failures.
    expect(batch.failed).toBeGreaterThanOrEqual(2);
    expect(batch.iterations[1]).toMatchObject({
      scenario: CAPTURE_SCENARIOS[1].name,
      ok: false,
      error: 'codec exploded',
    });
    // The capped item is the last registered scenario, wherever the catalogue
    // ends (the catalogue grew to 10+ entries in AH-0MVSDMBU60018JOE).
    const lastIndex = items.length - 1;
    expect(batch.iterations[lastIndex]).toMatchObject({
      scenario: CAPTURE_SCENARIOS[lastIndex].name,
      ok: false,
      capHit: true,
    });
    expect(captureExitCode(batch)).toBe(1);
  });

  it('writes one distinct file per scenario and round-trips scenario names through JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aihell-all-scenarios-e2e-'));
    try {
      const items = buildScenarioCapturePlan({
        output: dir,
        timestamp: 'STAMP',
        exists: () => false,
      });
      const fakeServer = {
        listen: async () => {},
        httpServer: { address: () => ({ port: 4321 }) },
        close: async () => {},
      };
      const fakeBrowser = {
        newPage: async () => ({
        evaluate: async () => HARDWARE_RENDERER,
        close: async () => {},
      }),
        close: async () => {},
      };

      const { batch } = await runCaptureSession({
        items,
        options: {},
        reporter: { step() {}, progress() {}, done() {} },
        createViteServer: async () => fakeServer,
        launchBrowser: async () => fakeBrowser,
        captureOne: async ({ item, outputPath }) => {
          writeFileSync(outputPath, Buffer.alloc(256, 1));
          return {
            output: outputPath,
            scenario: item.scenario,
            bytes: 256,
            durationMs: 100,
            nonTrivial: true,
            capHit: false,
            reasons: [],
            pageErrors: [],
          };
        },
      });

      expect(new Set(items.map((item) => basename(item.outputPath))).size).toBe(
        items.length,
      );
      for (const item of items) expect(existsSync(item.outputPath)).toBe(true);
      expect(batch).toMatchObject({
        count: items.length,
        succeeded: items.length,
        failed: 0,
      });
      const payload = JSON.parse(JSON.stringify(batch));
      expect(
        payload.iterations.map(
          (it: { scenario?: string | null }) => it.scenario,
        ),
      ).toEqual(CAPTURE_SCENARIOS.map((scenario) => scenario.name));
      expect(captureExitCode(batch)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('keeps a single --scenario invocation byte-for-byte unchanged (backwards compat)', () => {
    const options = parseCaptureArgs(['--scenario', 'defeat']);
    const plan = planCaptureRun(options, { exists: () => false });

    expect(plan.batch).toBe(false);
    expect(plan.allScenarios).toBe(false);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].scenario).toBe('defeat');
    expect(captureUrl('http://127.0.0.1:1/', options)).toBe(
      'http://127.0.0.1:1/?scenario=defeat',
    );

    // The single-clip output resolution is untouched by the new flags.
    const [single] = resolveOutputPaths(null, 1);
    expect(basename(single)).toMatch(/^gameplay-.*\.webm$/);
  });
});

// ── Capture Vite isolation and mid-run reload diagnosis (AH-0MVTEKPM6003R5NW) ──

describe('capture Vite isolation (AH-0MVTEKPM6003R5NW)', () => {
  const silentReporter = { step() {}, progress() {}, done() {} };

  function fakeSessionDeps(onServerOptions?: (options: any) => void) {
    const fakeServer = {
      listen: async () => {},
      httpServer: { address: () => ({ port: 4321 }) },
      waitForRequestsIdle: async () => {},
      close: async () => {},
    };
    const fakeBrowser = {
      newPage: async () => ({
        evaluate: async () => HARDWARE_RENDERER,
        close: async () => {},
      }),
      close: async () => {},
    };
    return {
      createViteServer: async (options: any) => {
        if (onServerOptions) onServerOptions(options);
        return fakeServer;
      },
      launchBrowser: async () => fakeBrowser,
    };
  }

  const item = () => [
    {
      index: 1,
      scenario: null,
      outputPath: join(tmpdir(), 'capture-vite-isolation.webm'),
    },
  ];

  it('gives the capture server a private per-run dependency cache (never the shared workspace cache)', async () => {
    const seen: any[] = [];
    const deps = fakeSessionDeps((options) => seen.push(options));

    const runOnce = () =>
      runCaptureSession({
        items: item(),
        options: {},
        reporter: silentReporter,
        ...deps,
        captureOne: async ({ outputPath }) => ({
          output: outputPath,
          bytes: 1,
          durationMs: 1,
          nonTrivial: true,
          reasons: [],
          pageErrors: [],
        }),
      });

    await runOnce();
    await runOnce();

    expect(seen).toHaveLength(2);
    const [first, second] = seen;
    // A per-run temp cache: nothing else in the environment can invalidate the
    // running page's optimised deps (the shared `node_modules/.vite` cache is
    // written by every Vite instance in every worktree).
    for (const options of seen) {
      expect(typeof options.cacheDir).toBe('string');
      expect(options.cacheDir).not.toContain(join('node_modules', '.vite'));
      expect(options.cacheDir.startsWith(tmpdir())).toBe(true);
      // No HMR / file watching: a file change must never reload the page
      // while the single MediaRecorder is running.
      expect(options.server).toMatchObject({ hmr: false, watch: null });
    }
    expect(first.cacheDir).not.toBe(second.cacheDir);
  });

  it('removes its private cache directory after the run, and leaves a caller-supplied one alone', async () => {
    let created: string | null = null;
    const deps = fakeSessionDeps((options) => {
      created = options.cacheDir;
      mkdirSync(options.cacheDir, { recursive: true });
      writeFileSync(join(options.cacheDir, 'marker'), 'x');
    });
    const captureOne = async ({ outputPath }: { outputPath: string }) => ({
      output: outputPath,
      bytes: 1,
      durationMs: 1,
      nonTrivial: true,
      reasons: [],
      pageErrors: [],
    });

    await runCaptureSession({
      items: item(),
      options: {},
      reporter: silentReporter,
      ...deps,
      captureOne,
    });
    expect(created).not.toBeNull();
    expect(existsSync(created as unknown as string)).toBe(false);

    // A caller-specified cacheDir is honoured and never deleted.
    const owned = mkdtempSync(join(tmpdir(), 'aihell-capture-cachedir-'));
    try {
      let specified: string | null = null;
      await runCaptureSession({
        items: item(),
        options: { cacheDir: owned },
        reporter: silentReporter,
        ...fakeSessionDeps((options) => (specified = options.cacheDir)),
        captureOne,
      });
      expect(specified).toBe(owned);
      expect(existsSync(owned)).toBe(true);
    } finally {
      rmSync(owned, { recursive: true, force: true });
    }
  });

  it('exposes a dependency-settle callback to the capture so the graph is warm before recording', async () => {
    let settled = 0;
    const fakeServer = {
      listen: async () => {},
      httpServer: { address: () => ({ port: 4321 }) },
      waitForRequestsIdle: async () => {
        settled += 1;
      },
      close: async () => {},
    };
    const fakeBrowser = {
      newPage: async () => ({
        evaluate: async () => HARDWARE_RENDERER,
        close: async () => {},
      }),
      close: async () => {},
    };
    let session: any = null;

    await runCaptureSession({
      items: item(),
      options: {},
      reporter: silentReporter,
      createViteServer: async () => fakeServer,
      launchBrowser: async () => fakeBrowser,
      captureOne: async ({ outputPath, session: s }) => {
        session = s;
        return {
          output: outputPath,
          bytes: 1,
          durationMs: 1,
          nonTrivial: true,
          reasons: [],
          pageErrors: [],
        };
      },
    });

    expect(typeof session.waitForDeps).toBe('function');
    await session.waitForDeps();
    expect(settled).toBe(1);
  });
});

describe('mid-run page navigation (AH-0MVTEKPM6003R5NW)', () => {
  it('records main-frame navigations only', () => {
    const handlers: Array<(frame: unknown) => void> = [];
    const page = { on: (event: string, handler: (frame: unknown) => void) => {
      if (event === 'framenavigated') handlers.push(handler);
    } };

    const navigations = watchForMidRunNavigation(page, () => 42);
    expect(navigations).toEqual([]);

    handlers[0]({ url: () => 'http://127.0.0.1:1/', mainFrame: () => null });
    expect(navigations).toEqual([{ url: 'http://127.0.0.1:1/', atMs: 42 }]);
  });

  it('tolerates a page that cannot be watched', () => {
    expect(watchForMidRunNavigation(null)).toEqual([]);
    expect(watchForMidRunNavigation({})).toEqual([]);
  });

  it('turns a mid-recording reload into an actionable error instead of the opaque fade TypeError', () => {
    const original = new TypeError("Cannot read properties of undefined (reading 'fadeTo')");
    const explained = explainMidRunFailure(
      original,
      [{ url: 'http://127.0.0.1:43127/', atMs: 39_000 }],
      { sceneCount: 7 },
    );

    expect(explained).not.toBe(original);
    expect(explained.message).toContain('reloaded');
    expect(explained.message).toContain('39.0s');
    expect(explained.message).toContain('private');
    expect(explained.message).toContain('Vite');
    // The original failure stays visible as the cause.
    expect(explained.message).toContain("reading 'fadeTo'");
  });

  it('leaves an unrelated failure untouched when the page never navigated', () => {
    const original = new Error('codec exploded');
    expect(explainMidRunFailure(original, [], { sceneCount: 7 })).toBe(original);
  });
});

// ── Action-intensity series export (AH-0MVDV4DMY001Z7CU) ─────────────

function actionSample(
  rawScore: number,
  intensity: number,
  smoothed: number,
  burstiness: number,
) {
  return {
    rawScore,
    intensity,
    smoothed,
    burstiness,
    breakdown: {
      playerBullets: 4,
      enemyBullets: 11,
      enemies: 6,
      asteroids: 0,
      drops: 1,
      enemyExplosions: 0,
      bossExplosions: 0,
      playerExplosions: 0,
      bosses: 0,
    },
  };
}

function telemetryRunHeader(runSeed = 123456789, startedAt = 1_700_000_000_000) {
  return {
    schemaVersion: 1,
    kind: 'run_header',
    runSeed,
    build: { appVersion: '0.0.0-dev', commit: 'unknown' },
    startedAt,
  };
}

function telemetryTick(tick: number, actionIntensity: object, recordedAt?: number) {
  const record: Record<string, unknown> = {
    schemaVersion: 1,
    kind: 'tick',
    tick,
    state: { actionIntensity },
    input: null,
  };
  // A legacy capture predates the tick wall clock (§7.2): omit the field so
  // the exporter's documented grid fallback stays exercised.
  if (recordedAt !== undefined) record.recordedAt = recordedAt;
  return record;
}

describe('actionIntensitySeriesFileName / captureAnchorFileName (AC1/AC4)', () => {
  it('maps a WebM basename to a matching .action.jsonl and .capture.json', () => {
    expect(actionIntensitySeriesFileName('gameplay-2026-10-18T10-00-00-000Z.webm')).toBe(
      'gameplay-2026-10-18T10-00-00-000Z.action.jsonl',
    );
    expect(captureAnchorFileName('gameplay-2026-10-18T10-00-00-000Z.webm')).toBe(
      'gameplay-2026-10-18T10-00-00-000Z.capture.json',
    );
  });

  it('keeps indexed/count suffixes and absolute paths intact', () => {
    expect(actionIntensitySeriesFileName('clips/demo-2.webm')).toBe('demo-2.action.jsonl');
    expect(actionIntensitySeriesFileName('/tmp/x/gameplay-a.webm')).toBe('gameplay-a.action.jsonl');
  });

  it('leaves a no-extension path unchanged (no phantom stem)', () => {
    expect(actionIntensitySeriesFileName('demo')).toBe('demo.action.jsonl');
    expect(captureAnchorFileName('demo')).toBe('demo.capture.json');
  });

  it('maps a derived seekable/partial clip onto the base capture series', () => {
    // The promo renders the duration-bearing `<stem>.seekable.webm` while still
    // pairing it with `<stem>.action.jsonl` (AH-0MX0RJJJ7003C44O).
    expect(actionIntensitySeriesFileName('clips/demo-2.seekable.webm')).toBe('demo-2.action.jsonl');
    expect(captureAnchorFileName('/x/gameplay-a.seekable.webm')).toBe('gameplay-a.capture.json');
    expect(actionIntensitySeriesFileName('demo.partial.webm')).toBe('demo.action.jsonl');
  });
});

describe('serialiseActionIntensitySeries (AC1/AC4) — canonical-format parity', () => {
  const samples = [
    { t: 0, tick: 0, actionIntensity: actionSample(8, 0.21, 0.21, 0) },
    { t: 100, tick: 6, actionIntensity: actionSample(13.5, 0.31, 0.24, 0.07) },
  ];
  const input = { runSeed: 123456789, sampleRateHz: 10, samples };

  it('is byte-identical to the canonical TS serialiser for the same input', () => {
    const tsOutput = serialiseActionIntensitySeriesTs(input);
    expect(serialiseActionIntensitySeries(input)).toBe(tsOutput);
  });

  it('round-trips through the canonical TS parser with header + 2 samples', () => {
    const parsed = parseActionIntensitySeries(serialiseActionIntensitySeries(input));
    expect(parsed.header).not.toBeNull();
    expect(parsed.header?.runSeed).toBe(123456789);
    expect(parsed.header?.sampleRateHz).toBe(10);
    expect(parsed.header?.categories).toEqual([...ACTION_INTENSITY_SERIES_CATEGORIES]);
    expect(parsed.samples).toHaveLength(2);
    expect(parsed.samples[0].t).toBe(0);
    expect(parsed.samples[1].t).toBe(100);
    expect(parsed.samples[1].tick).toBe(6);
  });

  it('writes a header-only file for an empty run (partial-run tolerance, AC3)', () => {
    const output = serialiseActionIntensitySeries({ runSeed: 7, sampleRateHz: 10, samples: [] });
    const lines = output.trimEnd().split('\n');
    expect(lines).toHaveLength(1);
    const header = JSON.parse(lines[0]);
    expect(header.schemaVersion).toBe(ACTION_INTENSITY_SERIES_SCHEMA_VERSION);
    expect(header.runSeed).toBe(7);
  });
});

describe('extractActionIntensitySeriesFromRecords (AC1/AC4)', () => {
  const runHeader = telemetryRunHeader();

  it('extracts the run seed/startedAt and one sample per distinct tick', () => {
    const records = [
      runHeader,
      telemetryTick(0, actionSample(8, 0.21, 0.21, 0)),
      telemetryTick(1, actionSample(8, 0.21, 0.21, 0)), // duplicate reuse — collapsed
      telemetryTick(6, actionSample(13.5, 0.31, 0.24, 0.07)),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);

    expect(series.runSeed).toBe(123456789);
    expect(series.startedAt).toBe(1_700_000_000_000);
    expect(series.samples).toHaveLength(2);
    expect(series.samples[0].t).toBe(0);
    expect(series.samples[0].tick).toBe(0);
    expect(series.samples[1].t).toBe(100); // 10 Hz grid
    expect(series.samples[1].tick).toBe(6);
    expect(series.samples[1].actionIntensity.rawScore).toBe(13.5);
  });

  it('keeps real time on the t axis when identical samples are deduped (regression)', () => {
    // The metric is computed on a 10 Hz sampler and reused between its ticks,
    // so a run emits long runs of identical consecutive values. Collapsing
    // those must NOT compress the timeline onto the collapsing counter: the
    // tick wall clock (`recordedAt`) is the source of `t` (AH-0MVFI5OQN008XGBV).
    const startedAt = 1_700_000_000_000;
    const records = [
      telemetryRunHeader(123456789, startedAt),
      telemetryTick(0, actionSample(8, 0.21, 0.21, 0), startedAt + 20),
      // Identical values 5 s later — collapsed, but time must still advance.
      telemetryTick(31, actionSample(8, 0.21, 0.21, 0), startedAt + 5_000),
      telemetryTick(38, actionSample(8, 0.21, 0.21, 0), startedAt + 6_200),
      telemetryTick(70, actionSample(13.5, 0.31, 0.24, 0.07), startedAt + 11_400),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);

    expect(series.samples).toHaveLength(2);
    expect(series.samples.map((sample) => sample.t)).toEqual([20, 11_400]);
    expect(series.samples[1].tick).toBe(70);
  });

  it('anchors the clock at the first sample when the run header omits startedAt', () => {
    const records = [
      { schemaVersion: 1, kind: 'run_header', runSeed: 5, build: {}, startedAt: null },
      telemetryTick(0, actionSample(8, 0.21, 0.21, 0), 1_700_000_000_500),
      telemetryTick(40, actionSample(9, 0.22, 0.21, 0.01), 1_700_000_008_000),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);

    expect(series.startedAt).toBeNull();
    expect(series.samples.map((sample) => sample.t)).toEqual([0, 7_500]);
  });

  it('falls back to the sample grid for legacy ticks without a wall clock', () => {
    const records = [
      telemetryRunHeader(),
      telemetryTick(0, actionSample(8, 0.21, 0.21, 0)),
      telemetryTick(1, actionSample(8, 0.21, 0.21, 0)), // collapsed duplicate
      telemetryTick(6, actionSample(13.5, 0.31, 0.24, 0.07)),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);

    expect(series.samples.map((sample) => sample.t)).toEqual([0, 100]);
  });

  it('clamps a clock that predates the run header to zero and stays monotonic', () => {
    const startedAt = 1_700_000_000_000;
    const records = [
      telemetryRunHeader(123456789, startedAt),
      telemetryTick(0, actionSample(8, 0.21, 0.21, 0), startedAt - 250),
      telemetryTick(10, actionSample(9, 0.22, 0.21, 0.01), startedAt + 900),
      // A non-monotonic clock (clock adjustment) must not rewind the series.
      telemetryTick(20, actionSample(10, 0.23, 0.22, 0.02), startedAt + 400),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);

    expect(series.samples.map((sample) => sample.t)).toEqual([0, 900, 900]);
  });

  it('restarts the clock origin at a new run header', () => {
    const records = [
      telemetryRunHeader(111, 1_000_000_000_000),
      telemetryTick(0, actionSample(1, 0.1, 0.1, 0), 1_000_000_001_000),
      telemetryRunHeader(222, 1_000_000_100_000),
      telemetryTick(0, actionSample(7, 0.55, 0.4, 0.15), 1_000_000_105_000),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);

    expect(series.samples).toHaveLength(1);
    expect(series.samples[0].t).toBe(5_000);
  });

  it('tolerates a telemetry-less sink: null run identity and no samples', () => {
    const series = extractActionIntensitySeriesFromRecords([]);
    expect(series.runSeed).toBeNull();
    expect(series.startedAt).toBeNull();
    expect(series.samples).toEqual([]);
  });

  it('skips malformed/partial tick records instead of failing', () => {
    const records = [
      runHeader,
      { schemaVersion: 1, kind: 'tick', tick: 0, state: { actionIntensity: null }, input: null },
      { schemaVersion: 1, kind: 'event', tick: 0, event: 'wave_start', payload: {} },
      telemetryTick(3, actionSample(0, 0.05, 0.02, 0.03)),
      telemetryTick(6, actionSample(13.5, 0.31, 0.24, 0.07)),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);
    expect(series.samples).toHaveLength(2);
    expect(series.samples[0].tick).toBe(3);
  });

  it('describes the LAST run when the sink holds several (batch isolation)', () => {
    const records = [
      telemetryRunHeader(111, 1_000_000_000_000),
      telemetryTick(0, actionSample(1, 0.1, 0.1, 0)),
      telemetryTick(6, actionSample(2, 0.2, 0.15, 0.05)),
      // A second run in the same sink:
      telemetryRunHeader(222, 1_000_000_000_500),
      telemetryTick(0, actionSample(7, 0.55, 0.4, 0.15)),
    ];
    const series = extractActionIntensitySeriesFromRecords(records);
    expect(series.runSeed).toBe(222);
    expect(series.startedAt).toBe(1_000_000_000_500);
    expect(series.samples).toHaveLength(1);
    expect(series.samples[0].actionIntensity.rawScore).toBe(7);
    expect(series.samples[0].t).toBe(0);
  });
});

describe('buildCaptureJoinAnchor (AC2/AC4)', () => {
  it('computes offsetMs from both epoch inputs and is exact', () => {
    const anchor = buildCaptureJoinAnchor({
      captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_500 },
      runStartedAtEpochMs: 1_700_000_000_000,
    });
    expect(anchor.kind).toBe(CAPTURE_ANCHOR_KIND);
    expect(anchor.captureStartedAtEpochMs).toBe(1_700_000_000_500);
    expect(anchor.runStartedAtEpochMs).toBe(1_700_000_000_000);
    expect(anchor.offsetMs).toBe(500);
    expect(anchor.approximate).toBe(false);
  });

  it('flags the join approximate when either epoch is missing', () => {
    expect(buildCaptureJoinAnchor({ runStartedAtEpochMs: 1_700_000_000_000 }).approximate).toBe(true);
    expect(
      buildCaptureJoinAnchor({
        captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_500 },
      }).approximate,
    ).toBe(true);
    expect(
      buildCaptureJoinAnchor({
        captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: Number.NaN },
        runStartedAtEpochMs: 1_700_000_000_000,
      }).approximate,
    ).toBe(true);
    expect(buildCaptureJoinAnchor({ runStartedAtEpochMs: 1_700_000_000_000 }).offsetMs).toBeNull();
  });

  it('treats a null runStartedAtEpochMs as absent instead of coercing it to epoch 0', () => {
    // AH-0MY7KUFU50063YV2: `Number.isFinite(Number(null))` is true, so the
    // pre-fix anchor emitted `runStartedAtEpochMs: 0` (epoch), a huge
    // positive `offsetMs` and `approximate: false` for a headerless/evicted
    // run — an anchor that looked exact but mapped every sample to negative
    // video time.
    const anchor = buildCaptureJoinAnchor({
      captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_500 },
      runStartedAtEpochMs: null,
    });
    expect(anchor.runStartedAtEpochMs).toBeNull();
    expect(anchor.offsetMs).toBeNull();
    expect(anchor.approximate).toBe(true);

    // Any non-finite value stays absent too (NaN/Infinity were already
    // correct — the fix must not regress them).
    for (const raw of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const nonFinite = buildCaptureJoinAnchor({
        captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_500 },
        runStartedAtEpochMs: raw,
      });
      expect(nonFinite.runStartedAtEpochMs).toBeNull();
      expect(nonFinite.approximate).toBe(true);
    }

    // The capture-start epoch is coerced the same way: an explicit null there
    // is absent, never epoch 0.
    const nullCapture = buildCaptureJoinAnchor({
      captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: null as unknown as number },
      runStartedAtEpochMs: 1_700_000_000_000,
    });
    expect(nullCapture.captureStartedAtEpochMs).toBeNull();
    expect(nullCapture.offsetMs).toBeNull();
    expect(nullCapture.approximate).toBe(true);
  });

  it('rejects a negative join offset (telemetry run started after capture_started)', () => {
    // AH-0MY73UAV4005U4BB: a negative offset means the buffer holds a LATER
    // run than the clip recorded — structurally impossible for the recorded
    // run and never exportable silently.
    expect(() =>
      buildCaptureJoinAnchor({
        captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_000 },
        runStartedAtEpochMs: 1_700_000_052_436,
      }),
    ).toThrow(/later run/i);
    // Exact boundary (run started at capture_started, offset 0) stays valid.
    expect(
      buildCaptureJoinAnchor({
        captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_000 },
        runStartedAtEpochMs: 1_700_000_000_000,
      }).offsetMs,
    ).toBe(0);
  });

  it('exposes the whole anchor under the documented sidecar key', () => {
    const anchor = buildCaptureJoinAnchor({
      captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 18 },
      runStartedAtEpochMs: 6,
    });
    expect(JSON.parse(JSON.stringify(anchor))).toEqual({
      schemaVersion: SERIES_SCHEMA_VERSION,
      kind: CAPTURE_ANCHOR_KIND,
      captureStartedAtEpochMs: 18,
      runStartedAtEpochMs: 6,
      offsetMs: 12,
      approximate: false,
    });
  });
});

describe('writeCaptureSeriesArtifacts (AC1/AC2/AC4)', () => {
  const freshWritten = () => ({} as Record<string, string>);
  let written = freshWritten();
  const mkdir = () => undefined;
  const writeFile = (path: string, content: string) => {
    written[path] = content;
  };

  it('writes a matching-basename series + anchor next to the WebM', () => {
    written = freshWritten();
    const exportData = writeCaptureSeriesArtifacts({
      jsonl: [
        JSON.stringify(telemetryRunHeader()),
        JSON.stringify(telemetryTick(0, actionSample(8, 0.21, 0.21, 0))),
        JSON.stringify(telemetryTick(6, actionSample(13.5, 0.31, 0.24, 0.07))),
      ].join('\n'),
      outputPath: '/out/capture-output/gameplay-2026-10-18T10-00-00-000Z.webm',
      captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_500 },
      mkdir,
      writeFile,
    });

    const seriesPath = '/out/capture-output/gameplay-2026-10-18T10-00-00-000Z.action.jsonl';
    const anchorPath = '/out/capture-output/gameplay-2026-10-18T10-00-00-000Z.capture.json';
    expect(exportData.seriesOutput).toBe(seriesPath);
    expect(exportData.anchorOutput).toBe(anchorPath);
    expect(Object.keys(written)).toEqual([seriesPath, anchorPath]);
    expect(exportData.seriesSampleCount).toBe(2);
    expect(exportData.anchorApproximate).toBe(false);

    // The series round-trips through the canonical parser (format reuse).
    expect(parseActionIntensitySeries(written[seriesPath]).samples).toHaveLength(2);
    const anchor = JSON.parse(written[anchorPath]);
    expect(anchor.kind).toBe(CAPTURE_ANCHOR_KIND);
    expect(anchor.offsetMs).toBe(500);
  });

  it('writes a header-only series and an approximate anchor for a bare sink', () => {
    written = freshWritten();
    const exportData = writeCaptureSeriesArtifacts({
      jsonl: '',
      outputPath: 'capture-output/gameplay-x.webm',
      captureStarted: null,
      mkdir,
      writeFile,
    });
    expect(exportData.seriesSampleCount).toBe(0);
    expect(exportData.seriesRunSeed).toBeNull();
    expect(exportData.anchorApproximate).toBe(true);
    const parsed = parseActionIntensitySeries(written['capture-output/gameplay-x.action.jsonl']);
    expect(parsed.header).not.toBeNull();
    expect(parsed.samples).toEqual([]);
    expect(JSON.parse(written['capture-output/gameplay-x.capture.json']).approximate).toBe(true);
  });

  it('rejects a wrong-run buffer (run started after capture_started) before writing anything', () => {
    written = freshWritten();
    const jsonl = [
      JSON.stringify(telemetryRunHeader(222, 1_700_000_052_436)),
      JSON.stringify(telemetryTick(0, actionSample(8, 0.21, 0.21, 0))),
    ].join('\n');
    expect(() =>
      writeCaptureSeriesArtifacts({
        jsonl,
        outputPath: '/out/capture-output/promo-blitz-hook.webm',
        captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_000 },
        mkdir,
        writeFile,
      }),
    ).toThrow(/later run/i);
    // Nothing was written: no series and no anchor carrying offsetMs < 0.
    expect(Object.keys(written)).toEqual([]);
  });

  it('enforces the wrong-run rejection identically for promo and demo outputs (shared path)', () => {
    const wrongRunJsonl = [
      JSON.stringify(telemetryRunHeader(333, 1_700_000_039_175)),
      JSON.stringify(telemetryTick(0, actionSample(2, 0.12, 0.1, 0.02))),
    ].join('\n');
    const goodJsonl = [
      JSON.stringify(telemetryRunHeader(444, 1_699_999_997_461)),
      JSON.stringify(telemetryTick(0, actionSample(4, 0.18, 0.15, 0.03))),
    ].join('\n');
    for (const outputPath of [
      '/out/capture-output/promo-blitz-hook.webm',
      '/out/capture-output/gameplay-demo.webm',
    ]) {
      written = freshWritten();
      expect(() =>
        writeCaptureSeriesArtifacts({
          jsonl: wrongRunJsonl,
          outputPath,
          captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_000 },
          mkdir,
          writeFile,
        }),
      ).toThrow(/later run/i);
      expect(Object.keys(written)).toEqual([]);

      const exported = writeCaptureSeriesArtifacts({
        jsonl: goodJsonl,
        outputPath,
        captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_000_000 },
        mkdir,
        writeFile,
      });
      expect(exported.anchorApproximate).toBe(false);
      const anchor = JSON.parse(written[exported.anchorOutput!]);
      expect(anchor.offsetMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('never names a sidecar after the canonical captured-artefact long form', () => {
    // The historical capture output dir is git-ignored and lives under
    // `capture-output/`; ensuring the sidecar path stays in the same dir.
    written = freshWritten();
    const exportData = writeCaptureSeriesArtifacts({
      jsonl: '',
      outputPath: 'capture-output/run.webm',
      mkdir,
      writeFile,
    });
    expect(dirname(exportData.seriesOutput!)).toBe('capture-output');
    expect(basename(exportData.seriesOutput!)).toBe('run.action.jsonl');
  });

  it('flags a headerless (evicted-run) export approximate so the arc ingest cannot use it (AH-0MY7KUFU50063YV2)', () => {
    written = freshWritten();
    const exportData = writeCaptureSeriesArtifacts({
      jsonl: [
        // A long run whose run_header was evicted from the telemetry buffer:
        // only tick records survive.
        JSON.stringify(
          telemetryTick(0, { ...actionSample(8, 0.21, 0.21, 0), nearMisses: 2 }, 1_000),
        ),
        JSON.stringify(
          telemetryTick(6, { ...actionSample(13.5, 0.31, 0.24, 0.07), nearMisses: 1 }, 2_000),
        ),
      ].join('\n'),
      outputPath: '/out/capture-output/promo-long.webm',
      captureStarted: { event: CAPTURE_STARTED_EVENT, atEpochMs: 1_700_000_050_000 },
      mkdir,
      writeFile,
    });

    expect(exportData.seriesRunSeed).toBeNull();
    expect(exportData.seriesStartedAtEpochMs).toBeNull();
    expect(exportData.anchorApproximate).toBe(true);
    const anchor = JSON.parse(written[exportData.anchorOutput!]);
    // The pre-fix coercion turned the absent run start into epoch 0 (a huge
    // positive offset); it must stay an explicit null.
    expect(anchor.runStartedAtEpochMs).toBeNull();
    expect(anchor.offsetMs).toBeNull();
    expect(anchor.approximate).toBe(true);

    // The combined defect: such a clip must never be ingested as usable
    // in-band footage — the ingest skips it as an approximate anchor
    // (loadIntensityCorpus admits only exact, non-approximate anchors).
    const files: Record<string, string> = {
      [exportData.seriesOutput!]: written[exportData.seriesOutput!],
      [exportData.anchorOutput!]: written[exportData.anchorOutput!],
    };
    expect(() =>
      loadIntensityCorpus(['/out/capture-output/promo-long.webm'], {
        dir: '/out/capture-output',
        readFile: (path: string) => {
          if (!Object.prototype.hasOwnProperty.call(files, path)) {
            throw new Error(`ENOENT: no such file, open '${path}'`);
          }
          return files[path] as string;
        },
        warn: () => undefined,
      }),
    ).toThrow(/approximate-anchor/);
  });
});

// ── Multi-scene capture driver (AH-0MVFC70GT000B96J) ─────────────────

describe('multi-scene capture arguments and config (AH-0MVFC70GT000B96J)', () => {
  it('parseCaptureArgs recognises --config and the --scenes alias', () => {
    expect(parseCaptureArgs([]).scenesConfig).toBeNull();
    expect(parseCaptureArgs(['--config', 'scenes.json']).scenesConfig).toBe(
      'scenes.json',
    );
    expect(parseCaptureArgs(['--scenes', 'alt.json']).scenesConfig).toBe(
      'alt.json',
    );
    expect(
      parseCaptureArgs(['--scenes', 'a.json', '--json']).json,
    ).toBe(true);
  });

  it('fails fast when --config/--scenes has no value', () => {
    expect(() => parseCaptureArgs(['--config'])).toThrow(/Missing value/);
    expect(() => parseCaptureArgs(['--scenes'])).toThrow(/Missing value/);
  });

  it('resolveScenesOutputPath defaults under capture-output and honours --output', () => {
    expect(basename(resolveScenesOutputPath(null, 'STAMP'))).toBe(
      'scenes-STAMP.webm',
    );
    expect(dirname(resolveScenesOutputPath(null, 'STAMP'))).toContain(
      'capture-output',
    );
    expect(resolveScenesOutputPath('clips/x.webm', 'STAMP')).toBe(
      resolve(process.cwd(), 'clips/x.webm'),
    );
  });

  it('loadScenesForCapture returns null without a config and validates one before any boot', () => {
    expect(loadScenesForCapture({})).toBeNull();

    const readFile = () =>
      JSON.stringify({
        scenes: [{ target: 'GymPlayer', playMs: 2000, captureMs: 2000 }],
      });
    const scenes = loadScenesForCapture(
      { scenesConfig: 'scenes.json' },
      readFile,
    );

    expect(scenes).not.toBeNull();
    expect(scenes!).toHaveLength(1);
    expect(scenes![0].target).toBe('GymPlayer');
  });

  it('maps a malformed or missing config to a typed SceneConfigError (pre-boot fail-fast)', () => {
    const badJson = () => '{ nope';
    let error: unknown = null;
    try {
      loadScenesForCapture({ scenesConfig: 'bad.json' }, badJson);
    } catch (caught) {
      error = caught;
    }
    expect((error as { message?: string }).message).toMatch(/not valid JSON/);

    const missingFile = () => {
      const err = new Error('ENOENT: no such file') as Error & {
        code?: string;
      };
      err.code = 'ENOENT';
      throw err;
    };
    let missingError: unknown = null;
    try {
      loadScenesForCapture({ scenesConfig: 'missing.json' }, missingFile);
    } catch (caught) {
      missingError = caught;
    }
    expect((missingError as { code?: string }).code).toBe('missing-file');
  });

  it(
    'the spawned CLI fails fast and non-zero on a bad config without booting anything',
    // The real `main()` spawn must complete (exit 1) before vitest's default
    // 5 s deadline — under a saturated shared host just spawning the Vite-SSR
    // loader for capture-gameplay.mjs can exceed it (recorded 5889 ms,
    // load flake AH-0MVSAPI66009T6PU; same family as the --list-scenarios
    // spawn test above — AH-0MVE112BV006EDSZ / AH-0MVE466JU001HR8T — and the
    // 5.5–6.5 s eval-AI tests, AH-0MVR8QM89004OQZQ). The 60 s bound mirrors
    // the --list-scenarios spawn test; the child's own 30 s spawnSync time
    // still keeps the fail-fast contract honest (exceeding it is a failure,
    // not a pass).
    { timeout: 60_000 },
    () => {
      // A missing config must exit 1 with an actionable message and must never
      // reach the Vite/Chromium boot stage (that would exceed the bound).
      const script = resolve(process.cwd(), 'scripts/capture-gameplay.mjs');
      const result = spawnSync(
        process.execPath,
        [script, '--config', '/definitely/not/here.json'],
        { encoding: 'utf8', timeout: 30_000, env: cliSpawnEnv() },
      );

      // Surface a spawned-child failure (ENOENT / kill / 30 s ETIMEDOUT) as
      // a clear message instead of a bare `status: null` expectation
      // mismatch, so under host saturation this is trivially distinguishable
      // from a real fail-fast contract break.
      if (result.error) {
        throw new Error(
          `spawn failed: ${result.error.message}; status=${result.status}; stderr=${result.stderr}`,
        );
      }

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/scene config error/i);
      expect(result.stderr).toContain('/definitely/not/here.json');
      expect(result.stdout).not.toContain('Starting Vite');
    },
  );
});

describe('driveSceneSequence (AH-0MVFC70GT000B96J AC3)', () => {
  const plan = buildScenePlan([
    { target: 'GymPlayer', playMs: 3000, captureMs: 2000, label: null },
    { target: 'GymWeapons', playMs: 3000, captureMs: 2000, label: null },
    { target: 'GymMinerals', playMs: 3000, captureMs: 2000, label: null },
  ]);

  it('starts each scene once and fades 0.25 s between windows, in order', async () => {
    const calls: string[] = [];
    const waits: number[] = [];
    const fades: Array<[number, number]> = [];

    await driveSceneSequence({
      plan,
      startScene: async (key) => {
        calls.push(`start:${key}`);
      },
      fade: async (alpha, ms) => {
        fades.push([alpha, ms]);
      },
      wait: async (ms) => {
        waits.push(ms);
      },
      onScene: ({ index, total, scene }) => {
        calls.push(`scene:${index}/${total}`);
        expect(total).toBe(3);
        expect(scene.target).toBeTruthy();
      },
    });

    // One recorder spans every scene: each scene starts exactly once, in
    // config order, with its play window then its capture window. The next
    // scene starts behind the black during the transition, so `onScene` for
    // its play window is reported after the fade-from-black completes.
    expect(calls).toEqual([
      'scene:1/3',
      'start:GymPlayer',
      'start:GymWeapons',
      'scene:2/3',
      'start:GymMinerals',
      'scene:3/3',
    ]);
    expect(waits).toEqual([3000, 2000, 3000, 2000, 3000, 2000]);
    // Between consecutive scenes exactly two fades: to black (1) then from
    // black (0), each SCENE_FADE_MS (0.25 s) long.
    expect(fades).toEqual([
      [1, SCENE_FADE_MS],
      [0, SCENE_FADE_MS],
      [1, SCENE_FADE_MS],
      [0, SCENE_FADE_MS],
    ]);
    expect(SCENE_FADE_MS).toBe(250);
  });

  it('is a no-op for an empty or non-array plan', async () => {
    const effects: string[] = [];
    await driveSceneSequence({
      plan: [],
      startScene: async () => effects.push('start'),
      fade: async () => effects.push('fade'),
      wait: async () => effects.push('wait'),
    });
    expect(effects).toEqual([]);
  });

  it('rejects a plan driven without the required callbacks', async () => {
    await expect(
      driveSceneSequence({
        plan,
        startScene: async () => {},
        fade: undefined as unknown as () => Promise<void>,
        wait: async () => {},
      }),
    ).rejects.toThrow(/startScene, fade and wait callbacks/);
  });

  it('records the wall-clock start of every scene window', async () => {
    const starts: number[] = [];
    const before = Date.now();
    await driveSceneSequence({
      plan,
      startScene: async () => {},
      fade: async () => {},
      wait: async () => {},
      onScene: ({ index }) => {
        starts[index - 1] = Date.now();
      },
    });

    expect(starts).toHaveLength(3);
    expect(starts[0]).toBeGreaterThanOrEqual(before);
    expect(starts[1]).toBeGreaterThanOrEqual(starts[0]);
    expect(starts[2]).toBeGreaterThanOrEqual(starts[1]);
  });
});

describe('installCaptureComposite (AH-0MVFC70GT000B96J AC3)', () => {
  /** Fake DOM around a 960×540 game canvas with a pumpable rAF queue. */
  function makeCompositeScope() {
    const fills: string[] = [];
    const draws: unknown[][] = [];
    const rafQueue: Array<(ts: number) => void> = [];

    const ctx = {
      clearRect: () => {},
      drawImage: (...args: unknown[]) => draws.push(args),
      fillRect: () => fills.push(ctx.fillStyle as string),
      fillStyle: '',
    };
    const composite: Record<string, unknown> = {
      id: '',
      width: 0,
      height: 0,
      style: {},
      getContext: () => ctx,
    };
    const gameCanvas = {
      width: 960,
      height: 540,
      getBoundingClientRect: () => ({ left: 4, top: 8, width: 960, height: 540 }),
    };
    const appended: unknown[] = [];

    const scope: Record<string, unknown> = {
      document: {
        querySelector: (selector: string) =>
          selector === '#game-container canvas' ? gameCanvas : null,
        createElement: (tag: string) => (tag === 'canvas' ? composite : {}),
        body: { appendChild: (el: unknown) => appended.push(el) },
      },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        rafQueue.push(cb);
      },
    };

    const pump = (ts: number) => {
      const pending = rafQueue.splice(0);
      for (const cb of pending) cb(ts);
    };

    return { scope, composite, gameCanvas, appended, fills, draws, pump };
  }

  it('installs an overlay canvas over the game canvas and mirrors frames', () => {
    const { scope, composite, gameCanvas, appended, draws, pump } =
      makeCompositeScope();

    const result = installCaptureComposite(scope);

    expect(result).toEqual({
      id: COMPOSITE_CANVAS_ID,
      width: 960,
      height: 540,
    });
    expect(composite.id).toBe(COMPOSITE_CANVAS_ID);
    expect(composite.width).toBe(960);
    expect(composite.height).toBe(540);
    expect(appended).toContain(composite);

    // One pumped frame must mirror the game canvas into the overlay — the
    // overlay is what the recorder captures.
    pump(0);
    expect(draws.length).toBeGreaterThan(0);
    expect(draws[0][0]).toBe(gameCanvas);
  });

  it('fades to black over the requested duration and snaps back', async () => {
    const { scope, fills, pump } = makeCompositeScope();
    installCaptureComposite(scope);
    const fade = scope.__aiHellFade as {
      fadeTo: (alpha: number, ms: number) => Promise<number>;
      alpha: () => number;
    };

    expect(fade.alpha()).toBe(0);
    let resolved = false;
    const fading = fade.fadeTo(1, 250).then(() => {
      resolved = true;
    });
    for (let ts = 0; ts <= 256 && !resolved; ts += 16) pump(ts);
    await fading;

    expect(fade.alpha()).toBe(1);
    // The final frame the recorder streamed was fully black.
    expect(fills[fills.length - 1]).toBe('rgba(0, 0, 0, 1.0000)');

    resolved = false;
    const clearing = fade.fadeTo(0, 250).then(() => {
      resolved = true;
    });
    for (let ts = 0; ts <= 256 && !resolved; ts += 16) pump(ts);
    await clearing;
    expect(fade.alpha()).toBe(0);
  });

  it('clamps the target alpha, snaps instantly and ignores invalid input', async () => {
    const { scope, pump } = makeCompositeScope();
    installCaptureComposite(scope);
    const fade = scope.__aiHellFade as {
      fadeTo: (alpha: unknown, ms: unknown) => Promise<number>;
      alpha: () => number;
    };

    // Same-target and zero-duration fades resolve immediately.
    await expect(fade.fadeTo(0, 0)).resolves.toBe(0);
    expect(fade.alpha()).toBe(0);

    // A target above 1 clamps to 1.
    let done = false;
    const clamped = fade.fadeTo(2, 100).then(() => {
      done = true;
    });
    for (let ts = 0; ts <= 128 && !done; ts += 16) pump(ts);
    await clamped;
    expect(fade.alpha()).toBe(1);

    // A non-numeric target leaves the current alpha untouched.
    await expect(fade.fadeTo('x', 100)).resolves.toBe(1);
    expect(fade.alpha()).toBe(1);
  });

  it('returns null when the game canvas is not available', () => {
    expect(
      installCaptureComposite({ document: { querySelector: () => null } }),
    ).toBeNull();
    expect(
      installCaptureComposite({
        document: {
          querySelector: () => ({ width: 0, height: 0, getBoundingClientRect: () => ({}) }),
        },
      }),
    ).toBeNull();
    expect(installCaptureComposite({})).toBeNull();
  });
});

describe('capture diagnostics (AH-0MVNT25JI004OVKQ)', () => {
  it('is off by default and only enabled by --diagnostics (AC4)', () => {
    expect(parseCaptureArgs([]).diagnostics).toBe(false);
    expect(parseCaptureArgs(['--diagnostics']).diagnostics).toBe(true);
    // The flag takes no value: everything after it still parses normally.
    const parsed = parseCaptureArgs(['--diagnostics', '--count', '2']);
    expect(parsed.diagnostics).toBe(true);
    expect(parsed.count).toBe(2);
  });

  it('summarises chunk sizes with count/max/mean/p50/p95 (AC1)', () => {
    expect(summariseChunkSizes([])).toEqual({
      count: 0,
      totalBytes: 0,
      maxBytes: 0,
      meanBytes: 0,
      p50Bytes: 0,
      p95Bytes: 0,
    });

    expect(summariseChunkSizes([10, 40])).toEqual({
      count: 2,
      totalBytes: 50,
      maxBytes: 40,
      meanBytes: 25,
      p50Bytes: 25,
      p95Bytes: 38.5,
    });

    // A steady one-chunk-per-second capture: every sample is the same size.
    const steady = summariseChunkSizes(Array.from({ length: 407 }, () => 1_354_000));
    expect(steady.count).toBe(407);
    expect(steady.maxBytes).toBe(1_354_000);
    expect(steady.p50Bytes).toBe(1_354_000);
    expect(steady.p95Bytes).toBe(1_354_000);
    expect(steady.totalBytes).toBe(407 * 1_354_000);
  });

  it('computes interpolated percentiles with clamped inputs', () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5], 0)).toBe(1);
    expect(percentile([1, 2, 3, 4, 5], 100)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5], -10)).toBe(1);
    expect(percentile([1, 2, 3, 4, 5], 150)).toBe(5);
    expect(percentile([1, Number.NaN, 3], 50)).toBe(2);
  });

  it('formats byte sizes with binary units', () => {
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(-1)).toBe('0 B');
    expect(formatByteSize(Number.NaN)).toBe('0 B');
    expect(formatByteSize(999)).toBe('999 B');
    expect(formatByteSize(1536)).toBe('1.50 KiB');
    expect(formatByteSize(CDP_PIPE_STRING_LIMIT_CHARS)).toBe('512.00 MiB');
  });

  it('resolves the diagnostics artefact next to the clip (AC6)', () => {
    expect(diagnosticsPathFor('capture-output/clip.webm')).toBe(
      'capture-output/clip.diagnostics.json',
    );
    expect(diagnosticsPathFor('/tmp/a.b/clip.webm')).toBe('/tmp/a.b/clip.diagnostics.json');
    // A path without an extension still gets the documented suffix.
    expect(diagnosticsPathFor('/tmp/clip')).toBe('/tmp/clip.diagnostics.json');
  });

  it('records nothing and builds no summary when disabled (AC4)', () => {
    const tracker = createDiagnosticsTracker();
    expect(tracker.enabled).toBe(false);
    expect(tracker.recordChunk('AAAA')).toBe(0);
    expect(tracker.sampleRss()).toBe(0);
    expect(tracker.chunkCount).toBe(0);
    expect(tracker.snapshot()).toBeNull();
    expect(tracker.buildSummary({ clip: { output: '/tmp/clip.webm' } })).toBeNull();
    expect(tracker.elapsedMs()).toBe(0);
  });

  it('records chunk sizes, heartbeat RSS and page heap for the run (AC1/AC2)', () => {
    let clock = 1_000;
    const rss = [100, 300, 200];
    const tracker = createDiagnosticsTracker({
      enabled: true,
      now: () => {
        clock += 10;
        return clock;
      },
      readRss: () => rss.shift() ?? 0,
    });

    tracker.recordChunk('A'.repeat(40));
    tracker.recordChunk('B'.repeat(10));
    tracker.sampleRss();
    tracker.sampleRss();
    tracker.sampleRss();
    tracker.recordPageMetrics({ source: 'Runtime.getHeapUsage', heapUsedBytes: 5_000 });
    tracker.recordTransport({ installed: true, maxPendingBytes: 64 });
    tracker.note('tapped');

    const snapshot = tracker.snapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot?.chunkCount).toBe(2);
    expect(snapshot?.totalBase64Bytes).toBe(50);
    expect(snapshot?.maxBase64Bytes).toBe(40);
    expect(snapshot?.peakRssBytes).toBe(300);

    const summary = tracker.buildSummary({
      clip: { output: '/tmp/clip.webm', bytes: 12_345, durationMs: 407_500 },
    });
    expect(summary).not.toBeNull();
    if (!summary) throw new Error('expected a summary');
    expect(summary.chunks.count).toBe(2);
    expect(summary.chunks.totalBytes).toBe(50);
    expect(summary.chunks.maxBytes).toBe(40);
    expect(summary.chunks.p50Bytes).toBe(25);
    expect(summary.chunks.p95Bytes).toBe(38.5);
    expect(summary.chunks.maxChunk).toEqual({ atMs: 10, base64Bytes: 40 });
    expect(summary.chunks.timeline).toHaveLength(2);
    expect(summary.chunks.cdpPipeStringLimitChars).toBe(CDP_PIPE_STRING_LIMIT_CHARS);
    expect(summary.chunks.cumulativeFractionOfCdpStringLimit).toBeCloseTo(
      50 / CDP_PIPE_STRING_LIMIT_CHARS,
      12,
    );
    expect(summary.node.peakRssBytes).toBe(300);
    expect(summary.node.sampleCount).toBe(3);
    expect(summary.node.samples).toHaveLength(3);
    expect(summary.page).toEqual({
      source: 'Runtime.getHeapUsage',
      heapUsedBytes: 5_000,
    });
    expect(summary.transport).toEqual({ installed: true, maxPendingBytes: 64 });
    // Bytes on disk and the chunk count are recorded with the clip (AC2).
    expect(summary.clip.bytes).toBe(12_345);
    expect(summary.clip.chunkCount).toBe(2);
    expect(summary.notes).toEqual(['tapped']);
  });

  it('renders the heartbeat suffix and report block from the recorded numbers', () => {
    const tracker = createDiagnosticsTracker({
      enabled: true,
      now: () => 0,
      readRss: () => 812 * 1024 * 1024,
    });
    tracker.recordChunk('A'.repeat(4 * 1024 * 1024));
    tracker.recordChunk('B'.repeat(10));
    tracker.sampleRss();
    tracker.recordPageMetrics({ source: 'performance.memory', heapUsedBytes: 4_096 });

    const progress = formatDiagnosticsProgress(tracker.snapshot());
    expect(progress).toContain('diag chunks=2');
    expect(progress).toContain('max=4.00 MiB');
    expect(progress).toContain('of CDP limit');
    expect(progress).toContain('rss=812.00 MiB');

    const summary = tracker.buildSummary({
      clip: { output: '/tmp/clip.webm', bytes: 1, durationMs: 1 },
    });
    const block = formatDiagnosticsSummary(summary);
    expect(block).toContain('p50');
    expect(block).toContain('p95');
    expect(block).toContain('peak');
    expect(block).toContain('performance.memory');
    expect(block).toContain('512.00 MiB string limit');
    expect(formatDiagnosticsProgress(null)).toBe('');
    expect(formatDiagnosticsSummary(null)).toBe('');
  });

  it('writes the artefact next to the clip and never fails the clip (AC6)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'capture-diagnostics-'));
    try {
      const outputPath = join(dir, 'clip.webm');
      const tracker = createDiagnosticsTracker({ enabled: true, now: () => 0 });
      tracker.recordChunk('AAAA');
      const summary = tracker.buildSummary({
        clip: { output: outputPath, bytes: 3, durationMs: 1_000 },
      });
      if (!summary) throw new Error('expected a summary');
      summary.artifactPath = diagnosticsPathFor(outputPath);

      const written = writeDiagnosticsArtifact({ outputPath, summary });
      expect(written.error).toBeNull();
      expect(written.path).toBe(join(dir, 'clip.diagnostics.json'));
      const stored = JSON.parse(readFileSync(written.path, 'utf8'));
      expect(stored.clip.output).toBe(outputPath);
      expect(stored.chunks.count).toBe(1);
      expect(stored.artifactPath).toBe(written.path);

      // A failing write is reported, not thrown.
      const failed = writeDiagnosticsArtifact({
        outputPath,
        summary,
        writeFile: () => {
          throw new Error('read-only file system');
        },
      });
      expect(failed.path).toBe(written.path);
      expect(failed.error).toContain('read-only file system');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('describes pending transport buffers and classifies the message (AC3)', () => {
    const buffer = Buffer.from(
      JSON.stringify({
        id: 7,
        method: 'Runtime.bindingCalled',
        params: { name: '__aiHellCaptureChunk', payload: 'AAAA' },
      }),
    );
    const described = describePendingBuffers({ buffers: [buffer, Buffer.from('BBBB')] });
    expect(described.count).toBe(2);
    expect(described.bytes).toBe(buffer.length + 4);
    expect(described.method).toBe('Runtime.bindingCalled');
    expect(described.bindingName).toBe('__aiHellCaptureChunk');
    expect(described.innerBindingName).toBeNull();
    expect(described.messageClass).toBe(
      'Runtime.bindingCalled (__aiHellCaptureChunk)',
    );
    expect(described.prefix.startsWith('{"id":7,"method":"Runtime.bindingCalled"')).toBe(true);

    // Playwright's real envelope nests the exposed function name in the
    // escaped payload: the class names both the CDP binding and the page
    // function the payload carries.
    const nested = describePendingBuffers([
      Buffer.from(
        '{"method":"Runtime.bindingCalled","params":{"name":"__playwright__binding__","payload":"{\\"name\\":\\"__aiHellCaptureChunk\\",\\"seq\\":4,\\"serializedArgs\\":[\\"AAAA\\"]}"}',
      ),
    ]);
    expect(nested.bindingName).toBe('__playwright__binding__');
    expect(nested.innerBindingName).toBe('__aiHellCaptureChunk');
    expect(nested.messageClass).toBe(
      'Runtime.bindingCalled (__playwright__binding__ → __aiHellCaptureChunk)',
    );

    // Control bytes (the \0 delimiter included) never leak into the prefix.
    const withNul = describePendingBuffers([Buffer.from('{"a":1}\0\u0001tail')]);
    expect(withNul.prefix).not.toContain('\0');
    expect(withNul.prefix).toContain('·');
    expect(withNul.messageClass).toBe('unrecognised (no JSON method in prefix)');

    expect(describePendingBuffers([])).toEqual({
      count: 0,
      bytes: 0,
      prefix: '',
      method: null,
      bindingName: null,
      innerBindingName: null,
      messageClass: 'empty',
    });
  });

  it('reads both Playwright pipe transport buffer shapes', () => {
    const buffers = [Buffer.from('ab')];
    expect(readPendingBuffers({ _pendingBuffers: buffers }).buffers).toHaveLength(1);
    expect(readPendingBuffers({ _pendingBuffers: buffers }).data).toBeNull();
    expect(readPendingBuffers({ _data: Buffer.from('cd') }).data?.length).toBe(2);
    expect(readPendingBuffers(null)).toEqual({ buffers: [], data: null });
    expect(readPendingBuffers({})).toEqual({ buffers: [], data: null });
  });

  it('taps the transport and captures the overflowing message class (AC3)', async () => {
    const events: string[] = [];
    const messages: Array<string | null> = [];

    class FakePipeTransport {
      // Mirrors the real Chromium CDP transport's pending-buffer property.
      _pendingBuffers: Buffer[] = [];
      readonly limit: number;
      constructor(limit: number) {
        this.limit = limit;
      }
      _dispatch(buffer: Buffer): void {
        this._pendingBuffers.push(buffer);
        const total = this._pendingBuffers.reduce(
          (sum, part) => sum + part.length,
          0,
        );
        if (total > this.limit) throw new RangeError('Cannot create a string longer');
        // Delivered: the pending buffer is drained.
        this._pendingBuffers = [];
      }
    }

    const tap = await createTransportTap({
      loadPipeTransport: async () => ({ PipeTransport: FakePipeTransport }),
      logger: (message) => events.push(message),
    });
    expect(tap.installed).toBe(true);
    expect(readTransportTapSnapshot().installed).toBe(true);

    const removeHandler = addTransportOverflowHandler((overflow) => {
      messages.push(overflow?.messageClass ?? null);
    });

    const payload = Buffer.from(
      JSON.stringify({
        id: 1,
        method: 'Runtime.bindingCalled',
        params: { name: '__aiHellCaptureChunk', payload: 'A'.repeat(120) },
      }),
    );

    // Under the limit: the tap observes the pending bytes but does not throw.
    const small = new FakePipeTransport(payload.length + 10);
    small._dispatch(payload);
    expect(readTransportTapSnapshot().lastPendingBytes).toBe(0);
    expect(readTransportTapSnapshot().overflow).toBeNull();

    // A delimited message records its true CDP message size and class.
    const delimitedMessage = '{"method":"Runtime.consoleAPICalled"}';
    const delimited = new FakePipeTransport(1_024);
    delimited._dispatch(
      Buffer.concat([Buffer.from(delimitedMessage), Buffer.from([0])]),
    );
    expect(readTransportTapSnapshot().maxMessageBytes).toBe(delimitedMessage.length);
    expect(readTransportTapSnapshot().maxMessageSample?.messageClass).toBe(
      'Runtime.consoleAPICalled',
    );

    // Over the limit: the original error propagates and the class is recorded.
    const small2 = new FakePipeTransport(10);
    expect(() => small2._dispatch(payload)).toThrow(/Cannot create a string longer/);
    const snapshot = readTransportTapSnapshot();
    expect(snapshot.overflow?.bytes).toBe(payload.length);
    expect(snapshot.overflow?.count).toBe(1);
    expect(snapshot.overflow?.messageClass).toBe(
      'Runtime.bindingCalled (__aiHellCaptureChunk)',
    );
    expect(snapshot.maxPendingBytes).toBe(payload.length);
    expect(messages).toEqual(['Runtime.bindingCalled (__aiHellCaptureChunk)']);
    expect(events.join('\n')).toContain('CDP pipe dispatch overflow');
    expect(events.join('\n')).toContain('Runtime.bindingCalled (__aiHellCaptureChunk)');

    removeHandler();
  });

  it('exposes undelimited accumulation across dispatches (framing loss) (AC3)', async () => {
    class DesyncPipeTransport {
      // Mirrors the real Chromium CDP transport's pending-buffer property.
      _pendingBuffers: Buffer[] = [];
      _dispatch(buffer: Buffer): void {
        // A lost `\0` terminator: every message accumulates and is never
        // dispatched, exactly the state that precedes the pipe overflow.
        this._pendingBuffers.push(buffer);
      }
    }

    await createTransportTap({
      loadPipeTransport: async () => ({ PipeTransport: DesyncPipeTransport }),
    });
    const transport = new DesyncPipeTransport();
    const message = Buffer.from(
      '{"method":"Runtime.bindingCalled","params":{"name":"__playwright__binding__","payload":"{\\"name\\":\\"__aiHellCaptureChunk\\"}"}',
    );
    for (let i = 0; i < 3; i += 1) transport._dispatch(message);

    const snapshot = readTransportTapSnapshot();
    expect(snapshot.lastPendingBytes).toBe(message.length * 3);
    expect(snapshot.lastPendingBuffers).toBe(3);
    expect(snapshot.maxPendingBytes).toBe(message.length * 3);
    expect(snapshot.overflow).toBeNull();
    expect(snapshot.maxPendingSample?.messageClass).toContain('__aiHellCaptureChunk');
  });

  it('degrades to an explicit reason when the transport cannot be tapped', async () => {
    const noLoader = await createTransportTap();
    expect(noLoader.installed).toBe(false);
    expect(noLoader.reason).toContain('loader');

    const unloadable = await createTransportTap({
      loadPipeTransport: async () => {
        throw new Error('ERR_PACKAGE_PATH_NOT_EXPORTED');
      },
    });
    expect(unloadable.installed).toBe(false);
    expect(unloadable.reason).toContain('not loadable');

    const unrecognised = await createTransportTap({
      loadPipeTransport: async () => ({ notATransport: true }),
    });
    expect(unrecognised.installed).toBe(false);
    expect(unrecognised.reason).toContain('unrecognised');
  });
});

/**
 * Fake page scope + recorder wiring for the bounded Blob retention controller
 * (`installRecorderChunkRetention`, AH-0MVNT274M009XRJ1).
 *
 * The controller is installed with `page.addInitScript` before the game boots
 * (like `installGameAudioTap`), so it must be self-contained and read its
 * environment from the scope argument. These tests drive that single function
 * with a fake scope and a fake recorder whose `ondataavailable` fires the same
 * handler `startRecording` wires into the page — no browser (AC2/AC3).
 */
interface RetentionTestChunk {
  size: number;
  payload?: Uint8Array;
  arrayBuffer: () => Promise<ArrayBuffer>;
  [key: string]: unknown;
}

function makeRetentionChunk(size: number, fill = 0, second = -1): RetentionTestChunk {
  const payload = new Uint8Array(Math.max(0, size));
  payload.fill(fill);
  if (second >= 0 && payload.length >= 2) payload[1] = second;
  return {
    size,
    payload,
    arrayBuffer: async () => payload.buffer,
  };
}

/** The base64 forward path `startRecording` installs in the page. */
function makePageForward(seen: string[]) {
  return async (_chunk: unknown) => {
    const chunk = _chunk as RetentionTestChunk;
    const bytes = new Uint8Array(await chunk.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(
        null,
        Array.from(bytes.subarray(i, i + 0x8000)),
      );
    }
    seen.push(btoa(binary));
  };
}

/**
 * A complete recorder state for the oversized-payload guard
 * (AH-0MVNT27XR0080I3C): an oversized chunk is only sliced when the recorder
 * can be described in the error, so the page always passes this.
 */
function makeRecorderState(overrides: Record<string, unknown> = {}) {
  return {
    trackCount: 1,
    mimeType: 'video/webm;codecs=vp9,opus',
    startedAtEpochMs: Date.now() - 1_000,
    ...overrides,
  };
}

describe('installRecorderChunkRetention (AH-0MVNT274M009XRJ1)', () => {
  it('returns null on a scope that cannot hold the controller', () => {
    expect(installRecorderChunkRetention({}, null as never)).toBeNull();
    expect(installRecorderChunkRetention({}, 42 as never)).toBeNull();
  });

  it('is idempotent — installing twice keeps the original controller', () => {
    const scope: Record<string, unknown> = {};
    const first = installRecorderChunkRetention({ budgetBytes: 5 }, scope);
    const second = installRecorderChunkRetention({ budgetBytes: 99 }, scope);

    expect(second).toBe(first);
    expect((first as NonNullable<typeof first>).stats().budgetBytes).toBe(5);
  });

  it('forwards every chunk to the sink exactly once and never retains beyond the budget (AC3)', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 10 }, scope)!;
    const forwardedBase64: string[] = [];
    const forward = makePageForward(forwardedBase64);

    // A long synthetic chunk stream whose cumulative total (600 bytes over
    // 300 chunks) dwarfs the 10-byte budget — page heap must stay bounded
    // while the node sink still sees every chunk, in order, exactly once.
    for (let i = 0; i < 300; i += 1) {
      // Two payload bytes carry the full index (300 > one byte's 256 values).
      await retention.handle(makeRetentionChunk(2, i >> 8, i & 0xff), forward);
      expect(retention.stats().retainedBytes).toBeLessThanOrEqual(10);
    }

    const stats = retention.stats();
    expect(stats.retainedBytes).toBe(10);
    expect(stats.retainedChunkCount).toBe(5);
    expect(stats.droppedChunks).toBe(295);
    expect(stats.truncated).toBe(true);
    // Fully forwarded once: all 300 payloads, in order, each distinct.
    expect(forwardedBase64).toHaveLength(300);
    expect(forwardedBase64[0]).toBe(btoa(String.fromCharCode(0, 0)));
    expect(forwardedBase64[299]).toBe(
      btoa(String.fromCharCode(299 >> 8, 299 & 0xff)),
    );
    expect(new Set(forwardedBase64).size).toBe(300);
    // The retained set is the run's prefix (the oldest chunks), so the probe's
    // `new Blob(chunks)` is the file's header + first segment.
    const retained = retention.retainedChunks();
    expect(retained).toHaveLength(5);
    for (let i = 0; i < retained.length; i += 1) {
      expect(retained[i].size).toBe(2);
    }
  });

  it('applies the budget at byte granularity, not chunk count', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 6 }, scope)!;
    const seen: string[] = [];
    const forward = makePageForward(seen);

    for (const size of [1, 2, 3, 4, 5]) {
      await retention.handle(makeRetentionChunk(size, size), forward);
    }

    const stats = retention.stats();
    expect(stats.retainedBytes).toBe(6); // 1 + 2 + 3 fit; 4 would exceed
    expect(stats.retainedChunkCount).toBe(3);
    expect(stats.droppedChunks).toBe(2);
    expect(stats.droppedBytes).toBe(9); // 4 + 5
    // Forwarding is independent of retention — every chunk still reached the
    // sink even after the budget was exhausted.
    expect(seen).toHaveLength(5);
  });

  it('never drops a whole recording from retention silently: truncated stays false until the cap is hit', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 100 }, scope)!;

    await retention.handle(makeRetentionChunk(40));
    expect(retention.stats().truncated).toBe(false);
    await retention.handle(makeRetentionChunk(60));
    expect(retention.stats().retainedBytes).toBe(100);
    expect(retention.stats().truncated).toBe(false);
    await retention.handle(makeRetentionChunk(1));
    expect(retention.stats().truncated).toBe(true);
    expect(retention.stats().droppedChunks).toBe(1);
    expect(retention.stats().retainedBytes).toBe(100);
  });

  it('supports budget 0 as the drained mode: forward everything, retain nothing', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 0 }, scope)!;
    const seen: string[] = [];
    const forward = makePageForward(seen);

    for (let i = 0; i < 50; i += 1) {
      await retention.handle(makeRetentionChunk(3, i), forward);
    }

    const stats = retention.stats();
    expect(stats.retainedBytes).toBe(0);
    expect(stats.retainedChunkCount).toBe(0);
    expect(stats.droppedChunks).toBe(50);
    expect(seen).toHaveLength(50); // the node sink still got everything
  });

  it('ignores empty or missing chunks without forwarding or retaining', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 10 }, scope)!;
    const seen: string[] = [];
    const forward = makePageForward(seen);

    await retention.handle(makeRetentionChunk(0), forward);
    await retention.handle({ size: 0, arrayBuffer: async () => new Uint8Array(0).buffer }, forward);
    await retention.handle(null as never, forward);
    await retention.handle(undefined as never, forward);

    const stats = retention.stats();
    expect(stats.totalChunks).toBe(0);
    expect(stats.retainedBytes).toBe(0);
    expect(seen).toHaveLength(0);
  });

  it('flushes queued non-awaited chunks so the probe sees final stats (AC4)', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 3 }, scope)!;
    const seen: string[] = [];
    const forward = makePageForward(seen);

    // The recorder never awaits `ondataavailable`; fire all of them without
    // awaiting (as the page does), then `flush()` before reading stats.
    for (let i = 0; i < 10; i += 1) {
      void retention.handle(makeRetentionChunk(1, i), forward);
    }
    expect(seen).toHaveLength(0); // nothing settled yet

    await retention.flush();
    expect(seen).toHaveLength(10);
    const stats = retention.stats();
    expect(stats.retainedBytes).toBe(3);
    expect(stats.retainedChunkCount).toBe(3);
    expect(stats.droppedChunks).toBe(7);
  });

  it('defaults to the documented prefix budget when none is supplied', () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({}, scope)!;

    expect(retention.stats().budgetBytes).toBe(32 * 1024 * 1024);
    expect(retention.stats().retainedBytes).toBe(0);
    expect(retention.stats().retainedChunkCount).toBe(0);
  });

  it('keeps the chain alive when a forward fails and reports it in stats', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 10 }, scope)!;

    await expect(
      retention.handle(makeRetentionChunk(4), async () => {
        throw new Error('sink refused chunk');
      }),
    ).rejects.toThrow('sink refused chunk');

    // The failing forward did not poison the queue: the next chunk is still
    // forwarded and retained normally. The failed chunk's 4 bytes stay in the
    // retained prefix (retention precedes forwarding in the chain), so the
    // prefix holds 4 + 2 bytes.
    const seen: string[] = [];
    const forward = makePageForward(seen);
    await retention.handle(makeRetentionChunk(2), forward);

    expect(seen).toHaveLength(1);
    const stats = retention.stats();
    expect(stats.failedForwards).toBe(1);
    expect(stats.firstForwardError).toContain('sink refused chunk');
    expect(stats.retainedBytes).toBe(6);
    expect(stats.retainedChunkCount).toBe(2);
  });
});

/**
 * Payload slicing + oversized-chunk guard for the CDP pipe
 * (`installRecorderChunkRetention` with `maxPayloadBytes`, AH-0MVNT27XR0080I3C,
 * parent AC4). A stalled or retried recorder can emit one `dataavailable`
 * Blob far above the normal ~1 MiB cadence; before this guard the whole Blob
 * became a single base64 string handed to the `__aiHellCaptureChunk` CDP
 * binding, the exact class of message that overflows
 * `PipeTransport._dispatch` with `ERR_STRING_TOO_LONG`. The controller now
 * slices oversized Blobs at or below the cap (one binding call per slice) and
 * rejects unsplittable payloads before any byte reaches the pipe, with an
 * actionable error naming the size, the cap and the recorder state.
 */
describe('payload slicing and oversized-chunk guard (AH-0MVNT27XR0080I3C)', () => {
  it('slices an oversized Blob into ceil(size/cap) binding calls whose concatenation equals the input (AC1/AC3a)', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention(
      { budgetBytes: 1024, maxPayloadBytes: 8 },
      scope,
    )!;
    const forwarded: string[] = [];
    const payload = new Uint8Array(20);
    for (let i = 0; i < payload.length; i += 1) payload[i] = i;
    const chunk = new Blob([payload]);

    await retention.handle(chunk as never, makePageForward(forwarded), makeRecorderState());

    // ceil(20 / 8) = 3 binding calls, sliced at or below the cap. Decoded and
    // concatenated in order, they are byte-identical to the single whole Blob.
    expect(forwarded).toHaveLength(Math.ceil(20 / 8));
    const rebuilt: number[] = [];
    for (const base64 of forwarded) {
      const sliceBytes = Buffer.from(base64, 'base64');
      expect(sliceBytes.length).toBeGreaterThan(0);
      expect(sliceBytes.length).toBeLessThanOrEqual(8);
      for (const byte of sliceBytes) rebuilt.push(byte);
    }
    expect(rebuilt).toEqual(Array.from(payload));

    const stats = retention.stats();
    expect(stats.sliceCount).toBe(3);
    expect(stats.failedForwards).toBe(0);
    // Retention is unchanged by slicing: the whole chunk is retained, not its
    // slices, so the probe's `new Blob(chunks)` still sees the recording head.
    expect(stats.retainedChunkCount).toBe(1);
    expect(stats.retainedBytes).toBe(20);
  });

  it('forwards a chunk at or below the cap as a single binding call', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention(
      { budgetBytes: 10, maxPayloadBytes: 4 },
      scope,
    )!;
    const seen: string[] = [];

    await retention.handle(makeRetentionChunk(4, 7), makePageForward(seen));

    expect(seen).toHaveLength(1);
    expect(retention.stats().sliceCount).toBe(1);
    expect(retention.stats().retainedBytes).toBe(4);
  });

  it('rejects an oversized unsplittable payload before the pipe, naming size, cap and recorder state (AC2/AC3b)', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention(
      { budgetBytes: 1024, maxPayloadBytes: 4 },
      scope,
    )!;
    const forwarded: string[] = [];
    const recorderState = {
      trackCount: 2,
      mimeType: 'video/webm;codecs=vp9,opus',
      // Five seconds before the failure instant: the controller reports the
      // elapsed recording time in the error.
      startedAtEpochMs: Date.now() - 5_000,
    };
    // A chunk with size > cap but no `slice` method cannot be split.
    const chunk = { size: 9, arrayBuffer: async () => new Uint8Array(9).buffer };

    const error = (await retention
      .handle(chunk as never, makePageForward(forwarded), recorderState)
      .catch((caught: unknown) => caught)) as Error & {
      sizeBytes?: number;
      capBytes?: number;
    };

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('9 B'); // payload size
    expect(error.message).toContain('4 B'); // configured cap
    expect(error.message).toContain('2 audio tracks'); // recorder state
    expect(error.message).toContain('video/webm'); // recorder mime
    expect(error.message).toMatch(/elapsed \d+ ms/); // recorder elapsed
    expect(error.sizeBytes).toBe(9);
    expect(error.capBytes).toBe(4);
    // Nothing reached the pipe: no binding call was made for this chunk.
    expect(forwarded).toHaveLength(0);
  });

  it('treats a slice that is itself above the cap as unsplittable (AC2)', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention(
      { budgetBytes: 1024, maxPayloadBytes: 4 },
      scope,
    )!;
    const seen: string[] = [];
    // Pathological `slice` that returns a piece larger than the cap: the
    // guard must not hand that slice to the pipe.
    const chunk = {
      size: 10,
      slice: () => ({ size: 9, arrayBuffer: async () => new Uint8Array(9).buffer }),
    };

    const error = (await retention
      .handle(
        chunk as never,
        makePageForward(seen),
        makeRecorderState({ trackCount: 1 }),
      )
      .catch((caught: unknown) => caught)) as Error;

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('a produced slice');
    expect(error.message).toContain('cannot be split');
    expect(seen).toHaveLength(0);
  });

  it('rejects an oversized payload whose recorder state is unusable, naming size, cap and state (AC2)', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention(
      { budgetBytes: 1024, maxPayloadBytes: 4 },
      scope,
    )!;
    const seen: string[] = [];
    // A perfectly sliceable Blob, but the recorder cannot be described (no
    // mime / start time), so the error could not be actionable.
    const chunk = new Blob([new Uint8Array(9)]);

    const error = (await retention
      .handle(chunk as never, makePageForward(seen), { trackCount: 0 })
      .catch((caught: unknown) => caught)) as Error;

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('9 B');
    expect(error.message).toContain('4 B');
    expect(error.message).toContain('the recorder state is unusable');
    expect(error.message).toContain('mime type');
    expect(error.message).toContain('recording start time');
    expect(seen).toHaveLength(0);
  });

  it('defaults the slice cap to the single-sourced MAX_CAPTURE_CHUNK_BYTES and keeps the queue alive after a rejection (AC4)', async () => {
    const scope: Record<string, unknown> = {};
    const retention = installRecorderChunkRetention({ budgetBytes: 1 }, scope)!;

    // The fallback used when the capture tool does not pass the cap explicitly
    // must equal the shared constant, so the page never slices at a size the
    // sink would reject (AC4: no duplicated literal drifting out of sync).
    expect(retention.stats().maxPayloadBytes).toBe(MAX_CAPTURE_CHUNK_BYTES);

    const secondScope: Record<string, unknown> = {};
    const explicit = installRecorderChunkRetention(
      { maxPayloadBytes: 3 },
      secondScope,
    )!;
    expect(explicit.stats().maxPayloadBytes).toBe(3);

    // An unsplittable rejection must not poison later chunks (parity with the
    // forward-failure path): the next in-cap chunk is still forwarded.
    const seen: string[] = [];
    const forward = makePageForward(seen);
    await explicit
      .handle(makeRetentionChunk(9, 5), forward, makeRecorderState())
      .catch(() => undefined);
    await explicit.handle(makeRetentionChunk(2, 6), forward, makeRecorderState());
    expect(seen).toHaveLength(1);
    expect(explicit.stats().sliceCount).toBe(1);
  });
});

describe('graceful failure with salvage of streamed bytes (AH-0MVNT29MC008BQPY)', () => {
  it('keeps the partial bytes, emits one actionable message and exits non-zero (AC1-AC4)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aihell-capture-failure-'));
    try {
      const outputPath = join(dir, 'gameplay-5.webm');
      const sink = createChunkSink({ outputPath });
      const streamed = Buffer.from(
        'video recorded before the browser-side failure',
        'utf8',
      );
      // Chunks already streamed to the sink before the failure.
      sink.appendBase64(streamed.toString('base64'));

      const batch = await runCaptureIterations({
        outputPaths: [outputPath],
        // Hermetic injection of a browser-side failure mid-recording: the
        // recorder's CDP binding rejected, which `captureClip`'s catch turns
        // into a salvage error. No real browser is needed.
        captureOne: async () => {
          throw salvageFailedCapture({
            sink,
            outputPath,
            error: new Error(
              'browser has been closed (CDP pipe transport overflow)',
            ),
          });
        },
      });

      const [record] = batch.iterations;
      expect(record.ok).toBe(false);
      // AC1: the streamed bytes survive at the documented `.partial.webm`
      // path and the finished-clip path is absent.
      expect(record.partialPath).toBe(join(dir, 'gameplay-5.partial.webm'));
      expect(record.salvagedBytes).toBe(streamed.length);
      expect(existsSync(outputPath)).toBe(false);
      expect(readFileSync(record.partialPath as string)).toEqual(streamed);

      // AC2: exactly one actionable message, naming the failure, the bytes,
      // the path and the next action.
      const lines = batch.iterations
        .map((iteration) => failureSalvageLine(iteration))
        .filter((line): line is string => line !== null);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('browser has been closed');
      expect(lines[0]).toContain(`${streamed.length} B`);
      expect(lines[0]).toContain('gameplay-5.partial.webm');
      expect(lines[0]).toContain('re-run the capture');

      // AC3: the failure is attributed in the batch result (additive fields),
      // the success shape is unchanged, and the exit code is non-zero.
      expect(batch).toMatchObject({ count: 1, succeeded: 0, failed: 1 });
      expect(captureExitCode(batch)).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Shared recording pipeline (AH-0MVNT2AFI00639N3, parent AC7): both the
 * single/batch clip path and the `--scenes` path obtain their chunk sink,
 * payload guard and probe source from one helper, so the fix cannot drift into
 * two divergent copies. The behaviour tests drive the pipeline with a fake
 * page and an injected sink filesystem (no browser); the duplication guard is
 * a static-source assertion over `capture-gameplay.mjs` (parent AC2).
 */
describe('shared recording pipeline (AH-0MVNT2AFI00639N3)', () => {
  function fakePipePage() {
    const initScripts: Array<{ script: unknown; arg: unknown }> = [];
    const boundNames: string[] = [];
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    return {
      page: {
        async addInitScript(script: unknown, arg?: unknown) {
          initScripts.push({ script, arg });
        },
        async exposeFunction(name: string, callback: (...args: never[]) => unknown) {
          boundNames.push(name);
          handlers.set(name, callback as (...args: unknown[]) => unknown);
        },
      },
      initScripts,
      boundNames,
      handlerFor(name: string): ((...args: unknown[]) => unknown) | undefined {
        return handlers.get(name);
      },
    };
  }

  function fakeSinkFs() {
    const written: Buffer[] = [];
    return {
      written,
      seams: {
        mkdir: () => undefined,
        open: () => 1,
        write: (_fd: number, buffer: Buffer) => {
          written.push(Buffer.from(buffer));
          return buffer.length;
        },
        close: () => undefined,
        rename: () => undefined,
        remove: () => undefined,
      },
    };
  }

  it('binds the guard and the chunk sink in one install, exactly like both capture paths use it (AC1)', async () => {
    const pipe = fakePipePage();
    const fsSeams = fakeSinkFs();
    const outputPath = '/out/clip.webm';
    const recordedPayloads: string[] = [];
    const diagnostics = { recordChunk: (base64: string) => recordedPayloads.push(base64) };

    const recording = createRecordingPipeline({
      page: pipe.page as never,
      outputPath,
      diagnostics,
      sinkOptions: fsSeams.seams as never,
    });

    expect(recording.isInstalled()).toBe(false);
    await recording.install();
    expect(recording.isInstalled()).toBe(true);

    // Exactly one page-side retention guard, installed with the single-sourced
    // constants (payload guard, AC1/AC4): budget bytes and the per-message cap
    // the page never slices at a size the sink would reject.
    expect(pipe.initScripts).toHaveLength(1);
    expect(pipe.initScripts[0].script).toBe(installRecorderChunkRetention);
    expect(pipe.initScripts[0].arg).toEqual({
      budgetBytes: CAPTURE_PROBE_PREFIX_BUDGET_BYTES,
      maxPayloadBytes: MAX_CAPTURE_CHUNK_BYTES,
    });

    // Exactly one chunk binding call site, under the shared binding name.
    expect(pipe.boundNames).toEqual([RECORDING_CHUNK_BINDING]);

    // A second install is a no-op: no double binding and no second guard.
    await recording.install();
    expect(pipe.initScripts).toHaveLength(1);
    expect(pipe.boundNames).toEqual([RECORDING_CHUNK_BINDING]);

    // The bound handler records the payload for diagnostics and appends it to
    // the sink — the single decode/append path, byte-identical.
    const chunk = Buffer.from('recorded video bytes from the page');
    const base64 = chunk.toString('base64');
    const handler = pipe.handlerFor(RECORDING_CHUNK_BINDING)!;
    handler(base64);

    expect(recordedPayloads).toEqual([base64]);
    expect(recording.stats().bytesWritten).toBe(chunk.length);
    expect(Buffer.concat(fsSeams.written)).toEqual(chunk);

    recording.close();
  });

  it('provides the probe source (size/paths) and delegates finalise to the sink (AC1)', async () => {
    const pipe = fakePipePage();
    const fsSeams = fakeSinkFs();
    const outputPath = '/out/clip.webm';
    const recording = createRecordingPipeline({
      page: pipe.page as never,
      outputPath,
      sinkOptions: fsSeams.seams as never,
    });
    await recording.install();
    const chunk = Buffer.from('probe sees the streamed size');
    const handler = pipe.handlerFor(RECORDING_CHUNK_BINDING)!;
    handler(chunk.toString('base64'));

    const source = recording.probeSource({ baseUrl: 'http://localhost:4173' });
    expect(source.bytesAvailable()).toBe(chunk.length);
    expect(source.outputPath).toBe(outputPath);
    expect(source.partialPath).toBe('/out/clip.partial.webm');
    // The streamed-file probe needs the dev-server base URL the file is
    // served from; both capture paths pass it through here.
    expect(source.baseUrl).toBe('http://localhost:4173');

    // finalise delegates to the shared sink (rename policy stays in the sink).
    const outcome = recording.finalise({ success: true });
    expect(outcome.finalised).toBe(true);
    expect(outcome.bytesWritten).toBe(chunk.length);

    // Without a base URL the probe source is still complete for the in-page
    // probe source selection (no baseUrl key at all).
    const noBase = recording.probeSource();
    expect(noBase.bytesAvailable()).toBe(chunk.length);
    expect('baseUrl' in noBase).toBe(false);

    recording.close();
  });

  it('rejects pages without the Playwright contract it depends on', () => {
    const fsSeams = fakeSinkFs();
    expect(() =>
      createRecordingPipeline({
        page: { addInitScript: async () => undefined } as never,
        outputPath: '/out/clip.webm',
        sinkOptions: fsSeams.seams as never,
      }),
    ).toThrow(/exposeFunction/);
  });

  /**
   * The shapes that must not reappear outside the shared pipeline. Each one is
   * a piece of the duplicated plumbing this item removed, so a match means a
   * second copy of the recording path has crept back (parent AC2).
   */
  const DUPLICATION_PATTERNS: Array<{ what: string; pattern: RegExp }> = [
    {
      what: 'a second __aiHellCaptureChunk binding call site',
      pattern: /exposeFunction\(\s*['"]__aiHellCaptureChunk['"]/g,
    },
    { what: 'an in-memory concat of recorder chunks', pattern: /Buffer\.concat\(/g },
    { what: 'a second bounded chunk sink', pattern: /createChunkSink\(/g },
    { what: 'a second decode/append call', pattern: /\.appendBase64\(/g },
    {
      what: 'a direct page-side retention install',
      // Both call styles (`addInitScript(installRecorderChunkRetention, …)` and
      // a direct call) reference the installer followed by `,` or `)`; a prose
      // mention inside a comment does not.
      pattern: /installRecorderChunkRetention\s*[,)]/g,
    },
  ];

  it('keeps the chunk binding and decode/append write path out of capture-gameplay.mjs (AC2 guard)', () => {
    const gameplay = readFileSync(
      new URL('./capture-gameplay.mjs', import.meta.url),
      'utf8',
    );
    const pipeline = readFileSync(
      new URL('./capture-recording-pipeline.mjs', import.meta.url),
      'utf8',
    );

    // The duplicated plumbing is gone: no `exposeFunction` binding, no second
    // sink construction, no second decode/append call, no in-memory
    // `Buffer.concat` of recorder chunks, no direct retention install.
    for (const { what, pattern } of DUPLICATION_PATTERNS) {
      expect(gameplay.match(pattern) ?? [], `capture-gameplay.mjs must not hold ${what}`).toHaveLength(0);
    }

    // The one binding call site and the one decode/append path live in the
    // shared pipeline module (single-source rule).
    expect(pipeline.match(/exposeFunction\(\s*RECORDING_CHUNK_BINDING/g) ?? []).toHaveLength(1);
    expect(pipeline.match(/sink\.appendBase64\(/g) ?? []).toHaveLength(1);
  });

  it('the duplication guard bites on the shape this item removed (AC2 self-check)', () => {
    // Representative of the plumbing that existed twice before the shared
    // pipeline (a binding call site, a sink, an in-memory concatenation and a
    // guard reinstall). A guard that cannot fail is worse than no guard, so
    // each pattern must still match the removed shape.
    const removedShape = [
      "await page.exposeFunction('__aiHellCaptureChunk', (base64) => {",
      '  sink.appendBase64(base64);',
      '});',
      'const duplicateSink = createChunkSink({ outputPath });',
      'await page.addInitScript(installRecorderChunkRetention, {',
      '  budgetBytes: CAPTURE_PROBE_PREFIX_BUDGET_BYTES,',
      '});',
      'const joined = Buffer.concat(chunks);',
    ].join('\n');

    for (const { what, pattern } of DUPLICATION_PATTERNS) {
      expect(removedShape.match(pattern) ?? [], `the guard must still detect ${what}`).not.toHaveLength(0);
    }
  });

  it('snapshots the telemetry buffer before the clip is stopped and probed (AH-0MY73UAV4005U4BB)', () => {
    const source = readFileSync(
      new URL('./capture-gameplay.mjs', import.meta.url),
      'utf8',
    );
    const clipSlice = source.slice(
      source.indexOf('function captureClip('),
      source.indexOf('async function captureScenes('),
    );
    const stopAt = clipSlice.indexOf('stopRecordingAndProbe(');
    expect(stopAt).toBeGreaterThan(-1);
    // Exactly one telemetry-buffer read before the stop/probe can take
    // seconds: the snapshot taken at run end, so a game restart during the
    // probe cannot replace the recorded run's buffer.
    expect(
      clipSlice.slice(0, stopAt).match(/readDevTelemetryBufferInChunks\(/g) ?? [],
    ).toHaveLength(1);
  });

  it('has exactly one pipeline construction per capture path (AC1/AC2)', () => {
    const source = readFileSync(
      new URL('./capture-gameplay.mjs', import.meta.url),
      'utf8',
    );
    const clipSlice = source.slice(
      source.indexOf('function captureClip('),
      source.indexOf('async function captureScenes('),
    );
    const scenesSlice = source.slice(source.indexOf('async function captureScenes('));

    // Each path constructs the shared pipeline exactly once — a third copy is
    // a regression the guard must fail.
    expect(clipSlice.match(/createRecordingPipeline\(/g) ?? []).toHaveLength(1);
    expect(scenesSlice.match(/createRecordingPipeline\(/g) ?? []).toHaveLength(1);
    expect(source.match(/createRecordingPipeline\(/g) ?? []).toHaveLength(2);
  });
});

describe('driveSceneSequence forwards PlayScene launch data (AH-0MVTNTIPI002X5G6)', () => {
  it('passes the bot flag, seed, campaign position, start position and setup', async () => {
    const setup = {
      player: { weapons: ['spread'], timedWeapons: [], weaponLevels: { rapid: 2 } },
      powerUps: { magnet: 1 },
      mineralReward: 'mineral_scoop',
      bossHitsRemaining: 12,
    };
    const plan = buildScenePlan([
      {
        target: 'PlayScene',
        playMs: 10,
        captureMs: 10,
        label: 'boss beat',
        seed: 4242,
        level: 10,
        startWave: 10,
        startBoss: true,
        minWaves: 1,
        maxCaptureMs: 10,
        setup,
      },
    ]);
    const calls: Array<{ key: string; data: unknown }> = [];

    await driveSceneSequence({
      plan,
      startScene: async (key, data) => {
        calls.push({ key, data });
      },
      fade: async () => {},
      wait: async () => {},
    });

    expect(calls).toEqual([
      {
        key: 'PlayScene',
        data: {
          demo: true,
          seed: 4242,
          startLevel: 10,
          startWave: 10,
          startBoss: true,
          setup,
        },
      },
    ]);
  });

  it('omits an absent start position and setup (unchanged launch data)', async () => {
    const plan = buildScenePlan([
      { target: 'PlayScene', playMs: 10, captureMs: 10, label: null, seed: 5, level: 3 },
    ]);
    const calls: Array<{ data: unknown }> = [];

    await driveSceneSequence({
      plan,
      startScene: async (_key, data) => {
        calls.push({ data });
      },
      fade: async () => {},
      wait: async () => {},
    });

    expect(calls[0].data).toEqual({ demo: true, seed: 5, startLevel: 3 });
  });
});

describe('driveSceneSequence forwards scene setups (AH-0MVNW8UCZ004CY0R)', () => {
  const setup = {
    startWave: 1,
    player: { weapons: ['spread'], timedWeapons: [], weaponLevels: {} },
    powerUps: {},
    seed: 7,
  };
  const plan = buildScenePlan([
    { target: 'GymPlayer', playMs: 10, captureMs: 10, label: null },
    { target: 'GymPlayer', playMs: 10, captureMs: 10, label: null, setup },
  ]);

  it('passes each entry\'s setup to startScene alongside its key', async () => {
    const calls: Array<{ key: string; setup: unknown }> = [];

    await driveSceneSequence({
      plan,
      startScene: async (key, sceneSetup) => {
        calls.push({ key, setup: sceneSetup });
      },
      fade: async () => {},
      wait: async () => {},
    });

    expect(calls).toEqual([
      { key: 'GymPlayer', setup: undefined },
      { key: 'GymPlayer', setup },
    ]);
  });
});
