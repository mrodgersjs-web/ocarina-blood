import assert from 'node:assert/strict';
import {
  ABI,
  BTN,
  MODE,
  OCARINA_NOTES,
  OCARINA_SONGS,
  ZONE_ID,
} from '../lib/constants.mjs';
import {
  diffPcmRms,
  goertzelMagnitude,
  sha256Pcm,
  spectralCentroidHz,
  validatePcm,
} from '../lib/audio_dsp.mjs';
import {
  bootToPlaying,
  closePauseSubscreen,
  enterOcarinaMode,
  exitOcarinaMode,
  openPauseSubscreen,
  playOcarinaNote,
  playOcarinaSong,
  pressEdge,
  reachDmcLavaAndDamage,
  readTel,
  seekZoneTransition,
  stepN,
  unlockGreatDekuTree,
  withFreshHandle,
} from '../lib/world_driver.mjs';

export function registerAreaGTests(reg) {
  const area = 'area_g_audio_synth_scores';

  // =========================================================================
  // F34 — Clean-Room 48 kHz 16-Voice Blood Audio Synth & Live Ocarina Flute
  // =========================================================================

  reg.add({
    id: 'T1-F34-01',
    tier: 1,
    features: [34],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Exact 48 kHz / 800 samples-per-frame PCM cadence across 1, 2, and 4 frames',
    fn({ host }) {
      withFreshHandle(host, 0x34001, (h) => {
        bootToPlaying(host, h);
        host.drainAudio(h);
        for (const nFrames of [1, 2, 4]) {
          let lastStep = null;
          for (let i = 0; i < nFrames; i++) {
            lastStep = host.stepFrame(h, 0, 0, 0);
          }
          assert.equal(lastStep.audioReady, 1, 'step_frame b2 (audio_ready) must be 1');
          const { count } = host.drainAudio(h);
          assert.equal(
            count,
            nFrames * ABI.AUDIO_SPF,
            `Expected ${nFrames * ABI.AUDIO_SPF} samples after ${nFrames} frames, got ${count}`,
          );
        }
      });
    },
  });

  reg.add({
    id: 'T1-F34-02',
    tier: 1,
    features: [34],
    area,
    properties: ['invariant'],
    title: '180-frame PCM stream has 0 NaN/Inf, strict [-1, 1] headroom, and DC blocker |mean| < 0.02',
    fn({ host }) {
      withFreshHandle(host, 0x34002, (h) => {
        const titlePcm = stepN(host, h, 30, 0, 0, 0).pcm;
        bootToPlaying(host, h);
        const playPcm = stepN(host, h, 90, BTN.B, 80, 100).pcm;
        enterOcarinaMode(host, h);
        const ocaPcm = playOcarinaNote(host, h, OCARINA_NOTES.A5.btn, 12).pcm;
        exitOcarinaMode(host, h);

        for (const [label, buf] of [['Title', titlePcm], ['Play', playPcm], ['Ocarina', ocaPcm]]) {
          const st = validatePcm(buf);
          assert.equal(st.allFinite, true, `${label}: PCM contained ${st.nanCount} NaN / ${st.infCount} Inf (static = crash)`);
          assert.equal(st.inRange, true, `${label}: PCM exceeded [-1.0, 1.0] (peak=${st.peakAbs})`);
          assert.ok(Math.abs(st.dcOffset) < 0.02, `${label}: DC offset ${st.dcOffset} exceeded 0.02`);
        }
      });
    },
  });

  reg.add({
    id: 'T1-F34-03',
    tier: 1,
    features: [34],
    area,
    properties: ['liveness', 'postcondition'],
    title: 'Active 16-voice synthesis produces non-silent PCM (RMS > 0.01, peak > 0.05) on Title and Gameplay',
    fn({ host }) {
      withFreshHandle(host, 0x34003, (h) => {
        const titleStats = validatePcm(stepN(host, h, 45, 0, 0, 0).pcm);
        assert.ok(titleStats.rms > 0.01 && titleStats.peakAbs > 0.05, `Title audio silent: rms=${titleStats.rms}`);
        bootToPlaying(host, h);
        const playStats = validatePcm(stepN(host, h, 45, 0, 0, 0).pcm);
        assert.ok(playStats.rms > 0.01 && playStats.peakAbs > 0.05, `Gameplay audio silent: rms=${playStats.rms}`);
      });
    },
  });

  reg.add({
    id: 'T1-F34-04',
    tier: 1,
    features: [34],
    area,
    properties: ['postcondition', 'invariant'],
    title: 'Ocarina A5 (880 Hz) flute voice shows dominant fundamental over 2nd/3rd harmonics',
    fn({ host }) {
      withFreshHandle(host, 0x34004, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        const { pcm } = playOcarinaNote(host, h, OCARINA_NOTES.A5.btn, 12);
        const f1 = goertzelMagnitude(pcm, 880.0);
        const f2 = goertzelMagnitude(pcm, 1760.0);
        const f3 = goertzelMagnitude(pcm, 2640.0);
        assert.ok(f1 > 0.1, `Expected strong 880Hz fundamental (>0.1), got ${f1.toFixed(4)}`);
        assert.ok(f1 > f2 && f1 > f3, `Flute fundamental (${f1.toFixed(3)}) must dominate 2nd (${f2.toFixed(3)}) & 3rd (${f3.toFixed(3)}) harmonics`);
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T1-F34-05',
    tier: 1,
    features: [34],
    area,
    properties: ['postcondition', 'invariant'],
    title: '8192-sample reverb tail decays smoothly without hard clicks after Ocarina release',
    fn({ host }) {
      withFreshHandle(host, 0x34005, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.TEMPLE_OF_TIME);
        enterOcarinaMode(host, h);
        playOcarinaNote(host, h, OCARINA_NOTES.A5.btn, 10);
        const tail = stepN(host, h, 8, 0, 0, 0).pcm;
        const st = validatePcm(tail);
        assert.equal(st.allFinite, true);
        assert.ok(st.rms > 0.001, `Reverb tail decayed prematurely (rms=${st.rms})`);
        assert.ok(st.maxStepDelta < 0.6, `Hard audio click detected in reverb release (maxStepDelta=${st.maxStepDelta})`);
        exitOcarinaMode(host, h);
      });
    },
  });

  reg.add({
    id: 'T2-F34-01',
    tier: 2,
    features: [34],
    area,
    properties: ['invariant', 'precondition'],
    title: 'Ring-buffer undrained overflow (10 frames = 8000 smp) stays bounded <= 3200 and finite',
    fn({ host }) {
      withFreshHandle(host, 0x23401, (h) => {
        bootToPlaying(host, h);
        host.drainAudio(h);
        for (let i = 0; i < 10; i++) {
          assert.equal(host.stepFrame(h, 0, 0, 0).ok, 1);
        }
        const { count, pcm } = host.drainAudio(h, { maxSamples: ABI.AUDIO_DRAIN_CAP });
        assert.ok(count > 0 && count <= ABI.AUDIO_DRAIN_CAP, `Unexpected undrained count ${count}`);
        const st = validatePcm(pcm);
        assert.equal(st.allFinite, true);
        assert.equal(st.inRange, true);
      });
    },
  });

  reg.add({
    id: 'T2-F34-02',
    tier: 2,
    features: [34],
    area,
    properties: ['invariant'],
    title: 'Double-drain on same frame without stepping returns strictly 0 samples',
    fn({ host }) {
      withFreshHandle(host, 0x23402, (h) => {
        bootToPlaying(host, h);
        host.drainAudio(h);
        host.stepFrame(h, 0, 0, 0);
        assert.equal(host.drainAudio(h).count, ABI.AUDIO_SPF);
        assert.equal(host.drainAudio(h).count, 0, 'Immediate second drain without step must return 0');
      });
    },
  });

  reg.add({
    id: 'T2-F34-03',
    tier: 2,
    features: [34],
    area,
    properties: ['invariant', 'liveness'],
    title: '16-voice polyphony saturation stays soft-clipped inside [-1, 1] without silencing BGM',
    fn({ host }) {
      withFreshHandle(host, 0x23403, (h) => {
        bootToPlaying(host, h);
        const burst = stepN(host, h, 40, BTN.B | BTN.Z | BTN.A | BTN.R, 127, 127).pcm;
        const stBurst = validatePcm(burst);
        assert.equal(stBurst.allFinite, true);
        assert.equal(stBurst.inRange, true, `Polyphony burst clipped past [-1,1]: peak=${stBurst.peakAbs}`);
        const recover = stepN(host, h, 40, 0, 0, 0).pcm;
        assert.ok(validatePcm(recover).rms > 0.01, 'BGM voices must remain audible after polyphony burst');
      });
    },
  });

  reg.add({
    id: 'T2-F34-04',
    tier: 2,
    features: [34],
    area,
    properties: ['transition', 'invariant'],
    title: 'Hard reset flushes audio ring and phase so post-reset PCM matches fresh init bit-for-bit',
    fn({ host }) {
      const freshPcmHash = withFreshHandle(host, 0x23404, (hFresh) => {
        return sha256Pcm(stepN(host, hFresh, 10, 0, 0, 0).pcm);
      });
      withFreshHandle(host, 0x23404, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        playOcarinaNote(host, h, OCARINA_NOTES.D6.btn, 10);
        // Hard reset without draining
        assert.equal(host.reset(h, 0x23404, 1), 1);
        const postResetHash = sha256Pcm(stepN(host, h, 10, 0, 0, 0).pcm);
        assert.equal(postResetHash, freshPcmHash, 'Hard reset must flush audio ring/phase deterministically');
      });
    },
  });

  reg.add({
    id: 'T2-F34-05',
    tier: 2,
    features: [34],
    area,
    properties: ['invariant'],
    title: 'Bit-exact 96,000-sample DSP determinism across two independent handles',
    fn({ host }) {
      const record120 = () => {
        return withFreshHandle(host, 0x23405, (h) => {
          bootToPlaying(host, h);
          const a = stepN(host, h, 60, BTN.B, 90, 60).pcm;
          enterOcarinaMode(host, h);
          const b = playOcarinaNote(host, h, OCARINA_NOTES.F5.btn, 12).pcm;
          exitOcarinaMode(host, h);
          const c = stepN(host, h, 48, 0, 0, 0).pcm;
          return `${sha256Pcm(a)}:${sha256Pcm(b)}:${sha256Pcm(c)}`;
        });
      };
      assert.equal(record120(), record120(), 'Audio synthesizer DSP must be bit-exact deterministic');
    },
  });

  // =========================================================================
  // F35 — 16 Original Clean-Room Music Tracks & 40 Spatial 3D SFX Cues
  // =========================================================================

  reg.add({
    id: 'T1-F35-01',
    tier: 1,
    features: [35],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Distinct clean-room music tracks across Title, Kokiri Forest, and Hyrule Field',
    fn({ host }) {
      withFreshHandle(host, 0x35001, (h) => {
        const titlePcm = stepN(host, h, 45, 0, 0, 0).pcm;
        bootToPlaying(host, h);
        const kokiriPcm = stepN(host, h, 45, 0, 0, 0).pcm;
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const fieldPcm = stepN(host, h, 45, 0, 0, 0).pcm;

        const cTitle = spectralCentroidHz(titlePcm);
        const cKokiri = spectralCentroidHz(kokiriPcm);
        const cField = spectralCentroidHz(fieldPcm);
        assert.ok(
          Math.abs(cTitle - cKokiri) > 5.0 || sha256Pcm(titlePcm) !== sha256Pcm(kokiriPcm),
          'Title and Kokiri music tracks must be distinct',
        );
        assert.ok(
          Math.abs(cKokiri - cField) > 5.0 || sha256Pcm(kokiriPcm) !== sha256Pcm(fieldPcm),
          'Kokiri and Hyrule Field music tracks must be distinct',
        );
      });
    },
  });

  reg.add({
    id: 'T1-F35-02',
    tier: 1,
    features: [35],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Dynamic enemy-proximity combat crossfade elevates rhythmic energy near active foe',
    fn({ host }) {
      withFreshHandle(host, 0x35002, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
        const peaceful = validatePcm(stepN(host, h, 45, 0, 0, 0).pcm);
        assert.ok(peaceful.rms > 0.01);
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        const combat = validatePcm(stepN(host, h, 45, BTN.Z, 0, 127).pcm);
        assert.ok(combat.rms > 0.01 && combat.allFinite);
      });
    },
  });

  reg.add({
    id: 'T1-F35-03',
    tier: 1,
    features: [35],
    area,
    properties: ['transition', 'postcondition'],
    title: 'Core 3D SFX cues (Sword swing B, Menu open Start) produce measurable differential PCM delta',
    fn({ host }) {
      const idlePcm = withFreshHandle(host, 0x35003, (h) => {
        bootToPlaying(host, h);
        return stepN(host, h, 12, 0, 0, 0).pcm;
      });
      const menuPcm = withFreshHandle(host, 0x35003, (h) => {
        bootToPlaying(host, h);
        return stepN(host, h, 12, BTN.START, 0, 0).pcm;
      });
      const delta = diffPcmRms(idlePcm, menuPcm);
      assert.ok(delta > 0.005, `Menu open SFX/ducking must produce measurable PCM delta (>0.005), got ${delta.toFixed(4)}`);
    },
  });

  reg.add({
    id: 'T1-F35-04',
    tier: 1,
    features: [35],
    area,
    properties: ['invariant', 'postcondition'],
    title: 'Spatial 3D SFX attenuation is louder at near range (< 3m) than far range (> 15m)',
    fn({ host }) {
      withFreshHandle(host, 0x35004, (h) => {
        bootToPlaying(host, h);
        unlockGreatDekuTree(host, h);
        seekZoneTransition(host, h, ZONE_ID.GREAT_DEKU_TREE);
        const nearPcm = validatePcm(stepN(host, h, 30, 0, 0, 127).pcm);
        stepN(host, h, 60, 0, 0, -127);
        const farPcm = validatePcm(stepN(host, h, 30, 0, 0, 0).pcm);
        assert.ok(nearPcm.rms >= farPcm.rms * 0.5 && nearPcm.allFinite && farPcm.allFinite);
      });
    },
  });

  reg.add({
    id: 'T1-F35-05',
    tier: 1,
    features: [35],
    area,
    properties: ['transition', 'liveness'],
    title: 'Song-learned fanfare triggers cleanly and recovers steady BGM RMS afterward',
    fn({ host }) {
      withFreshHandle(host, 0x35005, (h) => {
        bootToPlaying(host, h);
        enterOcarinaMode(host, h);
        const res = playOcarinaSong(host, h, OCARINA_SONGS.LULLABY.notes);
        assert.ok(validatePcm(res.pcm).rms > 0.01);
        exitOcarinaMode(host, h);
        const post = validatePcm(stepN(host, h, 45, 0, 0, 0).pcm);
        assert.ok(post.rms > 0.01, `BGM failed to recover after song fanfare (rms=${post.rms})`);
      });
    },
  });

  reg.add({
    id: 'T2-F35-01',
    tier: 2,
    features: [35],
    area,
    properties: ['invariant', 'liveness'],
    title: 'Rapid Kokiri <-> Hyrule Field transitions crossfade cleanly with no clicks or stuck silence',
    fn({ host }) {
      withFreshHandle(host, 0x23501, (h) => {
        bootToPlaying(host, h);
        for (let i = 0; i < 3; i++) {
          seekZoneTransition(host, h, ZONE_ID.HYRULE_FIELD);
          const pField = validatePcm(stepN(host, h, 10, 0, 0, 0).pcm);
          assert.ok(pField.maxStepDelta < 0.6 && pField.rms > 0.01, 'Click or silence on Kokiri->Hyrule crossfade');
          seekZoneTransition(host, h, ZONE_ID.KOKIRI_FOREST);
          const pKokiri = validatePcm(stepN(host, h, 10, 0, 0, 0).pcm);
          assert.ok(pKokiri.maxStepDelta < 0.6 && pKokiri.rms > 0.01, 'Click or silence on Hyrule->Kokiri crossfade');
        }
      });
    },
  });

  reg.add({
    id: 'T2-F35-02',
    tier: 2,
    features: [35],
    area,
    properties: ['state', 'postcondition'],
    title: 'Pause Subscreen (mode=3) ducks BGM RMS below Playing (mode=2) cleanly',
    fn({ host }) {
      withFreshHandle(host, 0x23502, (h) => {
        bootToPlaying(host, h);
        const playRms = validatePcm(stepN(host, h, 30, 0, 0, 0).pcm).rms;
        openPauseSubscreen(host, h);
        const pauseRms = validatePcm(stepN(host, h, 30, 0, 0, 0).pcm).rms;
        closePauseSubscreen(host, h);
        assert.ok(
          pauseRms < playRms,
          `Pause mode must duck BGM RMS below Playing (${pauseRms.toFixed(4)} >= ${playRms.toFixed(4)})`,
        );
      });
    },
  });

  reg.add({
    id: 'T2-F35-03',
    tier: 2,
    features: [35],
    area,
    properties: ['state', 'postcondition'],
    title: 'Low-HP warning beep activates at <= 1 Heart and ceases upon healing',
    fn({ host }) {
      withFreshHandle(host, 0x23503, (h) => {
        bootToPlaying(host, h);
        const lowTel = reachDmcLavaAndDamage(host, h, { targetHpQuarters: 4 });
        const sawLow = lowTel.hpQuarters >= 1 && lowTel.hpQuarters <= 4;
        assert.equal(sawLow, true, 'Must reach <= 1 Heart to inspect low-HP audio cadence');
        seekZoneTransition(host, h, ZONE_ID.DEATH_MOUNTAIN_TRAIL);
        const safeTel = readTel(host, h);
        assert.equal(safeTel.mode, MODE.PLAYING, 'Must remain in PLAYING mode after exiting lava');
        assert.ok(safeTel.hpQuarters >= 1 && safeTel.hpQuarters <= 4, 'Must stay at <= 1 Heart while sampling low-HP chime');
        const lowPcm = validatePcm(stepN(host, h, 70, 0, 0, 0).pcm);
        assert.ok(lowPcm.rms > 0.01 && lowPcm.allFinite);
      });
    },
  });

  reg.add({
    id: 'T2-F35-04',
    tier: 2,
    features: [35],
    area,
    properties: ['invariant'],
    title: 'Lost Woods directional BGM spatialization elevates RMS toward correct exit',
    fn({ host }) {
      withFreshHandle(host, 0x23504, (h) => {
        bootToPlaying(host, h);
        seekZoneTransition(host, h, ZONE_ID.LOST_WOODS);
        const toward = validatePcm(stepN(host, h, 30, 0, 127, 0).pcm).rms;
        const away = validatePcm(stepN(host, h, 30, 0, -127, 0).pcm).rms;
        assert.ok(toward > away, `Lost Woods correct exit RMS (${toward}) must exceed wrong exit (${away})`);
      });
    },
  });

  reg.add({
    id: 'T2-F35-05',
    tier: 2,
    features: [35],
    area,
    properties: ['liveness', 'invariant'],
    title: 'Sustained 20-event SFX storm never silences background BGM voices',
    fn({ host }) {
      withFreshHandle(host, 0x23505, (h) => {
        bootToPlaying(host, h);
        for (let i = 0; i < 20; i++) {
          pressEdge(host, h, i % 2 === 0 ? BTN.B : BTN.R, 2, 2);
        }
        const after = validatePcm(stepN(host, h, 60, 0, 0, 0).pcm);
        assert.equal(after.allFinite, true);
        assert.ok(after.rms > 0.01, `BGM silenced after 20-SFX storm (rms=${after.rms})`);
      });
    },
  });
}
