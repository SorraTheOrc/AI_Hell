/**
 * Docs guard for the structured competent bot (AH-0MUY08WX3000ZEVO, AC8).
 *
 * The competent decision model is documented in `docs/BOT_FRAMEWORK.md`
 * (section 9). This guard fails if that section — or the key content the
 * acceptance criteria require — is removed or weakened.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { COMPETENT_GOAL_IDS } from './goals';

const DOC_PATH = path.resolve(process.cwd(), 'docs/BOT_FRAMEWORK.md');
const WORK_ITEM_ID = 'AH-0MUY08WX3000ZEVO';

describe('competent bot is documented (AH-0MUY08WX3000ZEVO)', () => {
  it('the framework document exists (AC8)', () => {
    expect(fs.existsSync(DOC_PATH)).toBe(true);
  });

  const doc = fs.existsSync(DOC_PATH) ? fs.readFileSync(DOC_PATH, 'utf8') : '';

  it('documents the competent decision model (AC1–AC5)', () => {
    for (const heading of [
      '## 9. The structured competent bot',
      '### 9.1 Goals and priorities',
      '### 9.2 Behaviours',
      '### 9.3 Survival is a hard constraint',
      '### 9.4 Single-sourced tuning',
    ]) {
      expect(doc).toContain(heading);
    }
  });

  it('names every competent goal and behaviour id', () => {
    // Derived from the goal registry, so a new goal id (e.g. `engage-boss`,
    // AH-0MVBMESIE003YQ68) must be documented or this guard fails — the
    // deliberate docs-guard update for the boss band.
    for (const id of Object.values(COMPETENT_GOAL_IDS)) {
      expect(doc).toContain(id);
    }
  });

  it('names the competent API and single-source tunables', () => {
    for (const symbol of [
      'createCompetentBotBrain',
      'COMPETENT_BOT_TUNABLES',
      'planSteering',
      'engagementRange',
    ]) {
      expect(doc).toContain(symbol);
    }
  });

  it('records the priority order and the hard-constraint survival model', () => {
    expect(doc).toMatch(/minerals > power-ups > enemies > asteroids/);
    expect(doc).toMatch(/hard constraint/i);
    expect(doc).toMatch(/path-around|path around/i);
  });

  it('references the work item', () => {
    expect(doc).toContain(WORK_ITEM_ID);
  });

  it('documents the never-idle sweep invariant (AH-0MX8U1T4T006UYOG)', () => {
    // The idle fallback's validity tightening and the sweep/patrol behaviour
    // are documented where the bands and behaviours live, and the two sweep
    // knobs are named on the tuning surface (AC1/AC2/AC4).
    expect(doc).toContain('AH-0MX8U1T4T006UYOG');
    expect(doc).toMatch(/Never idle while a target is actionable/i);
    expect(doc).toContain('hasActionableTarget');
    expect(doc).toContain('IDLE_REACTION_WINDOW_SECONDS');
    expect(doc).toContain('patrolRadius');
    expect(doc).toContain('patrolAngularSpeed');
    expect(doc).toMatch(/sweep fallback/i);
  });

  it('documents the lifecycle posture (AH-0MX8U1UHA008Y0OQ)', () => {
    // The documented precedence, the snapshot-only inputs, the inter-wave
    // measurement and the designer-facing toggle must all be on the page, so
    // a later edit cannot quietly drop one of them.
    expect(doc).toContain('AH-0MX8U1UHA008Y0OQ');
    expect(doc).toMatch(/No dead time between waves and during spawns/i);
    expect(doc).toContain('resolveLifecyclePosture');
    expect(doc).toContain('farthestSpawnRegion');
    expect(doc).toContain('lifecyclePatrolEnabled');
    expect(doc).toContain('INTER_WAVE_SCENARIO');
    expect(doc).toContain('runInterWaveActivity');
    expect(doc).toContain('wave.spawning');
    // The precedence is stated in order: leftover sweep, then patrol, then
    // the centre drift.
    const sweep = doc.indexOf('Leftover sweep');
    const patrol = doc.indexOf('Spawn-region patrol');
    const drift = doc.indexOf('Centre drift');
    expect(sweep).toBeGreaterThan(-1);
    expect(patrol).toBeGreaterThan(sweep);
    expect(drift).toBeGreaterThan(patrol);
  });

  it('documents the shared class-shaped hazard prediction (AH-0MWLUIOH9001XBJ3)', () => {
    // The competent bot's prediction half lives in section 9.10; the epic's
    // motion model must stay documented there, including its disabled path.
    expect(doc).toContain('### 9.10 Predictive hazard avoidance');
    expect(doc).toContain('advanceHazardMotion');
    expect(doc).toContain('predictMinimumSeparation');
    expect(doc).toMatch(/disabled-path guarantee/i);
  });

  it('documents the standing engagement posture (AH-0MX8U1TT60084LW7)', () => {
    // The bot shoots at enemies as its standing posture: the target choice, the
    // posture toggle and the recorded engagement baseline must stay documented
    // with their measured numbers (AC1/AC2/AC3).
    expect(doc).toContain('### 9.17 Shoot at enemies: engagement posture and aim');
    expect(doc).toContain('engagementPostureEnabled');
    expect(doc).toContain('src/ai/eval/engagement.ts');
    expect(doc).toContain('engagement.baseline.json');
    expect(doc).toMatch(/nearest hittable/i);
    expect(doc).toMatch(/engaged share/i);
    expect(doc).toContain('57.84');
  });

  it('documents the weapon-aware engagement distance (AH-0MXLUFS5T001G8DJ)', () => {
    // The engage standoff is derived from the active weapon loadout: the
    // coverage-count rule, its per-weapon-reach snapshot seam, the clamp and
    // the toggle must stay documented in section 9.22 (AH-0MXLUFUAU0085UMF).
    expect(doc).toContain('### 9.22 Weapon-aware engagement distance');
    expect(doc).toContain('weaponAwareEngagementEnabled');
    expect(doc).toContain('weaponReaches');
    expect(doc).toContain('getWeaponReaches');
    expect(doc).toContain('src/ai/framework/competent/behaviours.ts');
    expect(doc).toContain('AH-0MXLUFS5T001G8DJ');
    expect(doc).toMatch(/coverage/i);
    expect(doc).toMatch(/clamped/i);
    expect(doc).toMatch(/single-weapon loadout/i);
  });

  it('documents the on-route diversion bonus (AH-0MXLSW8A6009B3KE)', () => {
    // A pickup on the ship→engaged-enemy route earns a diversion not capped by
    // opportunisticRange: the route reference, the alignment corridor, the
    // kill switch and the measured figure must stay documented in §9.1/§9.20.
    expect(doc).toContain('AH-0MXLSW8A6009B3KE');
    expect(doc).toContain('engagedEnemyTarget');
    expect(doc).toContain('onRouteAlignmentFactor');
    expect(doc).toContain('onRouteDiversionWeight');
    expect(doc).toContain('onRouteCorridorWidth');
    expect(doc).toContain('onRouteBeyondEnemyWindow');
    expect(doc).toMatch(/on-route/i);
    // Review follow-up: the slow reverse retreat into minerals behind the ship
    // and its tunables are documented alongside the hold-station posture.
    expect(doc).toContain('reverseIntoMineralsTarget');
    expect(doc).toContain('reverseIntoMineralsRange');
    expect(doc).toContain('reverseIntoMineralsCorridorWidth');
    expect(doc).toContain('reverseIntoMineralsRangeMargin');
    expect(doc).toContain('reverseIntoMineralsSpeed');
  });

  it('documents the thin-screen collection licence (AH-0MY6201HX008YXIR)', () => {
    expect(doc).toContain('AH-0MY6201HX008YXIR');
    expect(doc).toContain('collectionLicenceActive');
    expect(doc).toContain('collectionLicenceBodyThreshold');
    expect(doc).toContain('collectionLicenceMinPlentyTime');
    expect(doc).toContain('collectionLicenceRelaxation');
    expect(doc).toContain('collectionLicenceMinHoldSeconds');
    expect(doc).toContain('permitsCollectionBreakOff');
    // The measured campaign-effect table records the before/after figures.
    expect(doc).toContain('Shipped Default preset (candidate)');
    expect(doc).toContain('500.67');
  });

  it('documents the activity model and its regression guard (AH-0MX8U1V56001IOD6)', () => {
    // The competent bot's activity model (the three activities, idle
    // definition, hold-station exclusion and lifecycle posture) and the guard
    // that locks it in are documented in section 9.19 (parent AC5/AC6).
    expect(doc).toContain(
      '### 9.19 Activity model and the activity invariant guard (AH-0MX8U1V56001IOD6)',
    );
    expect(doc).toContain('src/ai/eval/activityGuard.test.ts');
    expect(doc).toContain('idleWhileActionableTicks');
    expect(doc).toContain('lifecyclePatrolEnabled');
    expect(doc).toContain('engagementPostureEnabled');
    expect(doc).toMatch(/collecting minerals/i);
    expect(doc).toMatch(/collecting pickups/i);
    expect(doc).toMatch(/shooting at enemies/i);
  });
});
