import type { RotationMode } from './types';

export type PhoneAspectPreset = 'standard' | 'modern' | 'original';
export type PhoneFitMode = 'contain' | 'cover';
export type RotationDegrees = 0 | 90 | 180 | 270;

export interface FrameSize {
  width: number;
  height: number;
}

export interface PhoneDisplayLayout {
  isPortraitFrame: boolean;
  frameAspectW: number;
  frameAspectH: number;
  frameAspectCss: string;
  basePhoneWidthPx: number;
  autoRotateDeg: RotationDegrees;
  totalRotateDeg: RotationDegrees;
  fitMode: PhoneFitMode;
  streamAspect: number;
  rotatedStreamAspect: number;
  isQuarterRotated: boolean;
}

export interface NormalizedTouchPoint {
  /** Normalized X coordinate in [0..1] on the raw guest framebuffer */
  nx: number;
  /** Normalized Y coordinate in [0..1] on the raw guest framebuffer */
  ny: number;
  /** Display X percentage in [0..100] inside the screen container */
  viewXPercent: number;
  /** Display Y percentage in [0..100] inside the screen container */
  viewYPercent: number;
  /** Pixel X coordinate in guest resolution */
  guestX: number;
  /** Pixel Y coordinate in guest resolution */
  guestY: number;
}

function normalizeDegrees(raw: number): RotationDegrees {
  const mod = ((Math.round(raw / 90) * 90) % 360 + 360) % 360;
  if (mod === 90) return 90;
  if (mod === 180) return 180;
  if (mod === 270) return 270;
  return 0;
}

export function computePhoneDisplayLayout(params: {
  rotation: RotationMode;
  aspectPreset: PhoneAspectPreset;
  fitMode: PhoneFitMode;
  manualRotateQuarterTurns: number;
  streamSize: FrameSize | null;
  hasLiveFrame: boolean;
}): PhoneDisplayLayout {
  const { rotation, aspectPreset, fitMode, manualRotateQuarterTurns, streamSize, hasLiveFrame } = params;

  const validStream =
    hasLiveFrame && streamSize && streamSize.width > 0 && streamSize.height > 0
      ? streamSize
      : null;

  const isStreamLandscape = validStream ? validStream.width > validStream.height : false;

  // Frame orientation always follows the user's explicit rotation choice.
  // In 'auto' mode, match the live stream orientation if available; otherwise default portrait.
  const isPortraitFrame =
    rotation === 'portrait'
      ? true
      : rotation === 'landscape'
        ? false
        : validStream
          ? !isStreamLandscape
          : true;

  // Auto-rotate the inner frame 90deg whenever the guest stream orientation disagrees with the chosen phone orientation.
  let autoRotateDeg: RotationDegrees = 0;
  if (validStream && rotation !== 'auto') {
    if (isPortraitFrame && isStreamLandscape) {
      autoRotateDeg = 90;
    } else if (!isPortraitFrame && !isStreamLandscape) {
      autoRotateDeg = 90;
    }
  }

  const totalRotateDeg = normalizeDegrees(autoRotateDeg + manualRotateQuarterTurns * 90);
  const isQuarterRotated = totalRotateDeg === 90 || totalRotateDeg === 270;

  const rawW = validStream ? validStream.width : 540;
  const rawH = validStream ? validStream.height : 960;
  const streamAspect = rawW / rawH;
  const rotatedStreamAspect = isQuarterRotated ? rawH / rawW : rawW / rawH;

  let frameAspectW: number;
  let frameAspectH: number;

  if (aspectPreset === 'original' && validStream) {
    frameAspectW = isQuarterRotated ? rawH : rawW;
    frameAspectH = isQuarterRotated ? rawW : rawH;
  } else if (aspectPreset === 'modern') {
    frameAspectW = isPortraitFrame ? 9 : 19.5;
    frameAspectH = isPortraitFrame ? 19.5 : 9;
  } else {
    // 'standard' — everyday smartphone 9:16 portrait / 16:9 landscape
    frameAspectW = isPortraitFrame ? 9 : 16;
    frameAspectH = isPortraitFrame ? 16 : 9;
  }

  const basePhoneWidthPx = isPortraitFrame
    ? aspectPreset === 'original' && validStream && !isQuarterRotated && validStream.width > validStream.height
      ? 520
      : 348
    : 640;

  return {
    isPortraitFrame,
    frameAspectW,
    frameAspectH,
    frameAspectCss: `${frameAspectW} / ${frameAspectH}`,
    basePhoneWidthPx,
    autoRotateDeg,
    totalRotateDeg,
    fitMode,
    streamAspect,
    rotatedStreamAspect,
    isQuarterRotated,
  };
}

/**
 * Inverse-maps a pointer coordinate inside the rendered screen container back to normalized
 * [0..1] x [0..1] coordinates on the raw Android guest framebuffer, accounting for:
 *  - object-contain letterboxing OR object-cover cropping
 *  - 0 / 90 / 180 / 270 degree CSS display rotation
 */
export function mapClientPointToNormalizedFrame(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  layout: PhoneDisplayLayout,
  streamSize: FrameSize | null,
): NormalizedTouchPoint {
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);

  // Determine the rendered bounding box of the (possibly rotated) image inside the container.
  const imgRatio = layout.rotatedStreamAspect;
  const boxRatio = width / height;

  let drawW = width;
  let drawH = height;

  if (layout.fitMode === 'cover') {
    if (imgRatio > boxRatio) {
      drawH = height;
      drawW = height * imgRatio;
    } else {
      drawW = width;
      drawH = width / imgRatio;
    }
  } else {
    if (imgRatio > boxRatio) {
      drawW = width;
      drawH = width / imgRatio;
    } else {
      drawH = height;
      drawW = height * imgRatio;
    }
  }

  const drawLeft = rect.left + (width - drawW) / 2;
  const drawTop = rect.top + (height - drawH) / 2;

  // Normalized coords in the rotated visual space [0..1]
  const u = Math.min(1, Math.max(0, (clientX - drawLeft) / Math.max(1, drawW)));
  const v = Math.min(1, Math.max(0, (clientY - drawTop) / Math.max(1, drawH)));

  // Invert clockwise CSS rotate(deg) around center:
  // CSS rotate(90deg)  maps guest (nx, ny) -> view (1 - ny, nx)   => guest (nx = v,     ny = 1 - u)
  // CSS rotate(180deg) maps guest (nx, ny) -> view (1 - nx, 1 - ny) => guest (nx = 1 - u, ny = 1 - v)
  // CSS rotate(270deg) maps guest (nx, ny) -> view (ny, 1 - nx)   => guest (nx = 1 - v, ny = u)
  let nx = u;
  let ny = v;
  if (layout.totalRotateDeg === 90) {
    nx = v;
    ny = 1 - u;
  } else if (layout.totalRotateDeg === 180) {
    nx = 1 - u;
    ny = 1 - v;
  } else if (layout.totalRotateDeg === 270) {
    nx = 1 - v;
    ny = u;
  }

  const guestW = streamSize && streamSize.width > 0 ? streamSize.width : layout.isPortraitFrame ? 540 : 960;
  const guestH = streamSize && streamSize.height > 0 ? streamSize.height : layout.isPortraitFrame ? 960 : 540;

  return {
    nx,
    ny,
    viewXPercent: Math.min(100, Math.max(0, ((clientX - rect.left) / width) * 100)),
    viewYPercent: Math.min(100, Math.max(0, ((clientY - rect.top) / height) * 100)),
    guestX: Math.round(nx * guestW),
    guestY: Math.round(ny * guestH),
  };
}
