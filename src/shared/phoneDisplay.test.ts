import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePhoneDisplayLayout,
  mapClientPointToNormalizedFrame,
} from './phoneDisplay.js';

describe('phoneDisplay layout & rotation', () => {
  it('defaults standard smartphone preset to 9:16 portrait and 16:9 landscape', () => {
    const portrait = computePhoneDisplayLayout({
      rotation: 'portrait',
      aspectPreset: 'standard',
      fitMode: 'contain',
      manualRotateQuarterTurns: 0,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    assert.equal(portrait.isPortraitFrame, true);
    assert.equal(portrait.frameAspectCss, '9 / 16');
    assert.equal(portrait.totalRotateDeg, 0);

    const landscape = computePhoneDisplayLayout({
      rotation: 'landscape',
      aspectPreset: 'standard',
      fitMode: 'contain',
      manualRotateQuarterTurns: 0,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    assert.equal(landscape.isPortraitFrame, false);
    assert.equal(landscape.frameAspectCss, '16 / 9');
    assert.equal(landscape.autoRotateDeg, 90);
    assert.equal(landscape.totalRotateDeg, 90);
    assert.equal(landscape.isQuarterRotated, true);
  });

  it('auto-rotates a landscape 800x600 stream into portrait when user selects portrait', () => {
    const layout = computePhoneDisplayLayout({
      rotation: 'portrait',
      aspectPreset: 'modern',
      fitMode: 'contain',
      manualRotateQuarterTurns: 0,
      streamSize: { width: 800, height: 600 },
      hasLiveFrame: true,
    });
    assert.equal(layout.frameAspectCss, '9 / 19.5');
    assert.equal(layout.autoRotateDeg, 90);
    assert.equal(layout.totalRotateDeg, 90);
    assert.equal(layout.isQuarterRotated, true);
    assert.equal(Number(layout.rotatedStreamAspect.toFixed(2)), 0.75);
  });

  it('supports manual quarter-turn overrides cycling cleanly through 0/90/180/270', () => {
    const l270 = computePhoneDisplayLayout({
      rotation: 'portrait',
      aspectPreset: 'standard',
      fitMode: 'contain',
      manualRotateQuarterTurns: 3,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    assert.equal(l270.totalRotateDeg, 270);
    assert.equal(l270.isQuarterRotated, true);
  });

  it('inverse-maps touch coordinates accurately across 0, 90, 180, and 270 degrees', () => {
    const rect = { left: 0, top: 0, width: 360, height: 640 };

    // 0 deg: top-left corner -> (0, 0)
    const l0 = computePhoneDisplayLayout({
      rotation: 'portrait',
      aspectPreset: 'standard',
      fitMode: 'contain',
      manualRotateQuarterTurns: 0,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    const p0 = mapClientPointToNormalizedFrame(0, 0, rect, l0, { width: 540, height: 960 });
    assert.equal(p0.nx, 0);
    assert.equal(p0.ny, 0);

    // 90 deg CW: visual top-right (u=1, v=0) maps back to guest top-left (nx=0, ny=0)
    const l90 = computePhoneDisplayLayout({
      rotation: 'landscape',
      aspectPreset: 'standard',
      fitMode: 'contain',
      manualRotateQuarterTurns: 0,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    const landRect = { left: 0, top: 0, width: 640, height: 360 };
    const p90 = mapClientPointToNormalizedFrame(640, 0, landRect, l90, { width: 540, height: 960 });
    assert.equal(p90.nx, 0);
    assert.equal(p90.ny, 0);

    // 180 deg: visual bottom-right (1,1) maps to guest (0,0)
    const l180 = computePhoneDisplayLayout({
      rotation: 'portrait',
      aspectPreset: 'standard',
      fitMode: 'contain',
      manualRotateQuarterTurns: 2,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    const p180 = mapClientPointToNormalizedFrame(360, 640, rect, l180, { width: 540, height: 960 });
    assert.equal(p180.nx, 0);
    assert.equal(p180.ny, 0);

    // 270 deg CW: visual bottom-left (u=0, v=1) maps back to guest top-left (nx=0, ny=0)
    const l270 = computePhoneDisplayLayout({
      rotation: 'landscape',
      aspectPreset: 'standard',
      fitMode: 'contain',
      manualRotateQuarterTurns: 2,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    const p270 = mapClientPointToNormalizedFrame(0, 360, landRect, l270, { width: 540, height: 960 });
    assert.equal(p270.nx, 0);
    assert.equal(p270.ny, 0);
  });

  it('handles cover cropping accurately without exceeding [0..1]', () => {
    const rect = { left: 10, top: 20, width: 360, height: 780 };
    const layout = computePhoneDisplayLayout({
      rotation: 'portrait',
      aspectPreset: 'modern',
      fitMode: 'cover',
      manualRotateQuarterTurns: 0,
      streamSize: { width: 540, height: 960 },
      hasLiveFrame: true,
    });
    const center = mapClientPointToNormalizedFrame(190, 410, rect, layout, { width: 540, height: 960 });
    assert.ok(Math.abs(center.nx - 0.5) < 0.01);
    assert.ok(Math.abs(center.ny - 0.5) < 0.01);

    const edge = mapClientPointToNormalizedFrame(10, 410, rect, layout, { width: 540, height: 960 });
    assert.ok(edge.nx > 0 && edge.nx < 0.2);
  });
});
