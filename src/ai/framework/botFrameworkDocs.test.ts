/**
 * Docs guard for the bot framework (AC7).
 *
 * The framework's extension contract lives in `docs/BOT_FRAMEWORK.md`: the
 * overview, how goals/behaviours are structured, the commitment rules, and a
 * worked "add a goal" example. This guard fails if that document — or the key
 * content the acceptance criteria require — is removed or weakened.
 *
 * Like the sibling docs guards (`aoeDocs.test.ts`, `gymParityDocs.test.ts`,
 * `actionIntensityDocs.test.ts`), this is a deliberate docs grep: it asserts
 * the canonical documentation text, not source behaviour.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const DOC_PATH = path.resolve(process.cwd(), 'docs/BOT_FRAMEWORK.md');
const README_PATH = path.resolve(process.cwd(), 'README.md');
const WORK_ITEM_ID = 'AH-0MUY08WKB002N1N6';
const EPIC_ID = 'AH-0MUY089KR003F8S4';

describe('Bot framework is documented (AH-0MUY08WKB002N1N6)', () => {
  it('the framework document exists (AC7)', () => {
    expect(fs.existsSync(DOC_PATH)).toBe(true);
  });

  const doc = fs.existsSync(DOC_PATH) ? fs.readFileSync(DOC_PATH, 'utf8') : '';

  it('documents the retired wallMargin without advertising it as a tunable (AH-0MVT2W3RS009ZB2X)', () => {
    // The retirement is explained (the edges are a wrap, not a wall) but the
    // live tuning table no longer offers the knob.
    expect(doc).toMatch(/`wallMargin` retired/i);
    const tuning = doc.slice(doc.indexOf('## 12. Tuning the bot live'));
    expect(tuning).not.toMatch(/wallMargin/i);
  });

  it('documents the measured opportunistic-collection effect and its harness (AH-0MWXMI93200916Z7)', () => {
    expect(doc).toContain(
      '#### Measured campaign effect (AH-0MWXMI93200916Z7 · AC1/AC5/AC6)',
    );
    expect(doc).toContain('node scripts/bot-churn.mjs --pre-change');
    expect(doc).toContain('node scripts/bot-churn.mjs --compare');
    expect(doc).toContain('CHURN_TURN_COUNTER_TOLERANCE');
    // The before/after figures stay recorded rather than being restated.
    expect(doc).toContain('| Power-ups collected | 23.33 | **23.67** |');
    expect(doc).toContain('| Goal-switch rate (per s) | 0.1545 | **0.0711** |');
    expect(doc).toContain('| Mean committed hold (s) | 6.34 | **13.80** |');
  });

  it('documents the wrap-aware (torus) model (AH-0MVMISF0Q00314LG)', () => {
    expect(doc).toContain('### 9.11 Wrap-aware (torus) model');
    expect(doc).toContain('src/utils/wrapGeometry.ts');
    expect(doc).toContain('src/ai/framework/wrapGeometry.ts');
    expect(doc).toContain('chooseWrappedRoute');
    expect(doc).toMatch(/near-tie hysteresis/i);
    expect(doc).toMatch(/wrap, not a wall/i);
  });

  it('documents the framework overview and all four pieces (AC1–AC7)', () => {
    for (const heading of [
      '## 1. Why a framework',
      '## 2. World model',
      '## 3. Goals and behaviours',
      '## 4. Commitment / hysteresis',
      '## 5. Brain / policy',
      '## 6. Determinism',
      '## 7. Legacy adapter',
      '## 8. Adding a goal and behaviour',
    ]) {
      expect(doc).toContain(heading);
    }
  });

  it('names the framework API goals/behaviours plug into (AC1–AC4)', () => {
    for (const symbol of [
      'BotBrain',
      'BotPolicy',
      'buildBotWorld',
      'selectCommittedGoal',
      'BOT_COMMITMENT_TUNABLES',
      'createLegacyBotPolicy',
      'BotGoal',
      'BotBehaviour',
      'createGoalRegistry',
      'createBehaviourRegistry',
    ]) {
      expect(doc).toContain(symbol);
    }
  });

  it('explains the commitment release rules and the registry contract', () => {
    expect(doc).toMatch(/invalid/);
    expect(doc).toMatch(/achieved/);
    expect(doc).toMatch(/switchMargin/);
    expect(doc).toMatch(/minCommitSeconds/);
    expect(doc).toMatch(/without an edit to the core|no core file changes|No core file changes/i);
  });

  it('references the work item and its parent epic', () => {
    expect(doc).toContain(WORK_ITEM_ID);
    expect(doc).toContain(EPIC_ID);
  });

  it('documents the bot-tuning gym (AH-0MV4D7LAD009XYR0)', () => {
    expect(doc).toContain('## 12. Tuning the bot live (the bot-tuning gym)');
    for (const symbol of [
      'GymBotTuning',
      'src/ai/tuningFields.ts',
      'src/core/botTuningStore.ts',
      'src/utils/randomLevel.ts',
    ]) {
      expect(doc).toContain(symbol);
    }
  });

  it('is cross-linked from the README', () => {
    const readme = fs.readFileSync(README_PATH, 'utf8');
    expect(readme).toContain('docs/BOT_FRAMEWORK.md');
  });

  it('documents the class-shaped hazard motion model (AH-0MWLUIOH9001XBJ3)', () => {
    // The epic's user-facing contract: a reader can explain, per movement
    // class, how the bot predicts a hazard, what the knobs do and what the
    // disabled path guarantees. Pinned here so the model cannot be
    // undocumented silently.
    expect(doc).toContain('### 9.10 Predictive hazard avoidance');
    for (const symbol of [
      'advanceHazardMotion',
      'predictMinimumSeparation',
      'hazardMotionModelEnabled',
      'hazardClassHorizonScale',
      'hazardMotionSweep.test.ts',
      'botSteering.integration.test.ts',
    ]) {
      expect(doc).toContain(symbol);
    }
    // One table row per implemented movement class.
    for (const movementClass of ['`chaser`', '`diver`', '`patroller`', '`formation`', '`roamer`']) {
      expect(doc).toContain(movementClass);
    }
    // The disabled/unknown/stationary fallbacks are bit-identical to the
    // pre-motion-model predictor.
    expect(doc).toMatch(/disabled-path guarantee/i);
    expect(doc).toMatch(/bit-for-bit/);
  });

  it('documents the aim solve, the adaptive aim-error knobs and the accuracy harness (AH-0MWR05J320041SAA · AC7)', () => {
    // Section 9.8 must describe the shipped solve: the tracked-estimate
    // precedence, the class-sampled intercept and the adaptive aim error.
    expect(doc).toContain('### 9.8 Rotation skills (AH-0MV1DUSM2005HL98)');
    for (const symbol of [
      'interceptPoint',
      'aimLeadFromTracker',
      'advanceHazardMotion',
      'aimErrorRad',
      'aimErrorDecay',
      'aimErrorResetDistance',
      'aimErrorRad = 0',
    ]) {
      expect(doc).toContain(symbol);
    }
    // The tracked → snapshot → current-position precedence is named.
    expect(doc).toMatch(/bot-side tracker/i);
    expect(doc).toMatch(/repositioning move/i);
    // The accuracy harness is documented with its location, seeds and metrics.
    for (const symbol of [
      'src/ai/eval/aimAccuracy.test.ts',
      'src/ai/eval/aimAccuracy.baseline.json',
      'aimErrorRad = 0',
      'mean miss distance',
      'aimLeadFromTracker: false',
    ]) {
      expect(doc).toContain(symbol);
    }
    // The recorded before/after pooled numbers are in the document.
    expect(doc).toContain('0.5624');
    expect(doc).toContain('0.5099');
  });

  it('documents the reverse reflex-vs-cadence split (AH-0MWPD1IH8005GHSK)', () => {
    // Section 9.7 records that the reverse *request* is a per-tick reflex (like
    // forward thrust) while the press duration and the committed bearing are
    // the human-like elements. A cadence assertion therefore projects out both
    // fast-reflex fields, not just `thrust`.
    expect(doc).toContain('### 9.7 Reverse thrust');
    expect(doc).toMatch(/Reflex vs\. cadence/);
    expect(doc).toMatch(/reverse \*request\* is a fast/i);
    expect(doc).toMatch(/same `else if \(typeof/i);
    for (const symbol of ['`thrust`', '`reverse`', '`reactionTimeMs`', '`dirX`/`dirY`']) {
      expect(doc).toContain(symbol);
    }
  });

  it('documents the oscillation damping and its harnesses (AH-0MWT4BBYO0085CN8 · RAC5)', () => {
    // The three damping controls and what `0`/off restores.
    for (const symbol of [
      'aimDampingEnabled',
      'aimTurnHoldMs',
      'engagementRangeHysteresis',
    ]) {
      expect(doc).toContain(symbol);
    }
    // The producer's symptom and the two mechanisms are named.
    expect(doc).toMatch(/oscillat/i);
    expect(doc).toMatch(/left\/right/i);
    expect(doc).toMatch(/forward\/reverse|forward and reverse|forward\/backward/i);
    // Both harnesses, their fixtures and the folded metrics are documented.
    for (const symbol of [
      'src/ai/eval/oscillation.ts',
      'src/ai/eval/oscillation.test.ts',
      'src/ai/eval/oscillation.baseline.json',
      'runAimOscillation',
      'measureControlInputs',
      'liveControlContext',
      'aimOscillation.baseline.json',
      'drive sign flips',
    ]) {
      expect(doc).toContain(symbol);
    }
    // The shipped preset carries the damping; the factory defaults stay off so
    // pre-change harness baselines remain byte-identical.
    expect(doc).toMatch(/shipped `Default` preset/i);
    expect(doc).toMatch(/factory defaults\s+stay off/i);
  });

  it('documents the reverse-press emission carry and the restored arena cap (AH-0MY31G8EY009XSAU)', () => {
    // The retro-thruster flicker is *explained* (a held press is carried
    // through the alignment gate, band-gated on the turn-press cadence) and
    // the arena reverse cap is back at its measured 1.7 /s, so a future
    // chatter regression reads as a failure rather than an accepted number.
    expect(doc).toMatch(/reverse-press emission carry/i);
    expect(doc).toContain('humanTurnPressBandEnabled()');
    expect(doc).toContain('resolveReversePress');
    // The measured figure with the restored cap replaces the 5.0 /s re-base.
    expect(doc).toContain(
      '| Arena oscillation `reverseTransitionsPerSecond` (cap) | 0.627 (cap 1.7) | **0.9844 (cap 1.7)** |',
    );
    expect(doc).not.toMatch(/cap 5\.0/);
    // The flicker is no longer described as an open follow-up.
    expect(doc).not.toMatch(/tracked as the linked follow-up/i);
    // Every shipped-preset measure the carry moved is recorded before/after
    // rather than silently re-snapped.
    for (const figure of ['0.4876', '0.8622', '0.2114']) {
      expect(doc).toContain(figure);
    }
  });

  it('documents the activity model and its regression guard (AH-0MX8U1V56001IOD6)', () => {
    // The three activities, the idle definition, the hold-station exclusion
    // and the lifecycle posture are stated once, and the guard that locks the
    // invariant in is named with its baselines and tolerances (AC3/AC4).
    expect(doc).toContain(
      '### 9.19 Activity model and the activity invariant guard (AH-0MX8U1V56001IOD6)',
    );
    for (const text of [
      'collecting minerals',
      'collecting pickups',
      'shooting at enemies',
      'Hold-station',
      'src/ai/eval/activityGuard.ts',
      'src/ai/eval/activityGuard.test.ts',
      'idleWhileActionableTicks',
      'IDLE_REACTION_WINDOW_SECONDS',
      'NOTHING_ACTIONABLE_IDLE_SHARE_MAX',
      'ENGAGED_SHARE_TOLERANCE',
      'HIT_RATE_TOLERANCE',
      'SHOTS_AT_NOTHING_TOLERANCE_RATIO',
      'runActivity',
      'runInterWaveActivity',
      'runEngagement',
      'lifecyclePatrolEnabled',
      'engagementPostureEnabled',
    ]) {
      expect(doc).toContain(text);
    }
  });
});
