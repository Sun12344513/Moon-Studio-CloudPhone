import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { VmInstance } from '../../src/shared/types.js';

export const MIN_STREAM_FPS = 24;
export const MAX_STREAM_FPS = 120;
export const DEFAULT_STREAM_FPS = 30;
export const MJPEG_BOUNDARY = 'moonframe';

export type ScreenStreamMode = 'auto' | 'mjpeg' | 'jpg';
export type ScreenQuality = 'auto' | 'high' | 'balanced' | 'saver';
export type FrameCaptureSource = 'adb' | 'qmp' | 'none';

export interface CapturedFrameResult {
  ok: boolean;
  buffer: Buffer | null;
  contentType: 'image/jpeg' | 'image/png' | null;
  source: FrameCaptureSource;
  latencyMs: number;
  capturedAt: string | null;
  reason: string | null;
}

export interface StreamStatusPayload {
  vmId: string;
  status: VmInstance['status'];
  running: boolean;
  captureSource: FrameCaptureSource;
  ffmpegAvailable: boolean;
  qmpSocketReady: boolean;
  adbForwardActive: boolean;
  minFps: number;
  maxFps: number;
  defaultFps: number;
  supportedModes: ScreenStreamMode[];
  lastFrameAt: string | null;
  lastFrameBytes: number | null;
  lastCaptureLatencyMs: number | null;
  reason: string | null;
}

export function clampStreamFps(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_STREAM_FPS;
  return Math.max(MIN_STREAM_FPS, Math.min(MAX_STREAM_FPS, Math.round(num)));
}

export function normalizeStreamMode(raw: unknown): ScreenStreamMode {
  const value = String(raw || '').toLowerCase();
  if (value === 'mjpeg' || value === 'jpg' || value === 'auto') return value;
  return 'auto';
}

export function normalizeStreamQuality(raw: unknown): ScreenQuality {
  const value = String(raw || '').toLowerCase();
  if (value === 'high' || value === 'balanced' || value === 'saver' || value === 'auto') {
    return value;
  }
  return 'auto';
}

export function getFfmpegQualityArgs(quality: ScreenQuality): string[] {
  switch (quality) {
    case 'high':
      return ['-q:v', '3'];
    case 'balanced':
      return ['-q:v', '6'];
    case 'saver':
      return ['-vf', 'scale=min(540\\,iw):-2', '-q:v', '10'];
    case 'auto':
    default:
      return ['-q:v', '5'];
  }
}

export function buildMjpegFrameChunk(jpegBuffer: Buffer, boundary = MJPEG_BOUNDARY): Buffer {
  const header = Buffer.from(
    `--${boundary}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpegBuffer.length}\r\n\r\n`,
    'ascii',
  );
  return Buffer.concat([header, jpegBuffer, Buffer.from('\r\n', 'ascii')]);
}

export function parseQmpScreendumpOk(raw: string): boolean {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let sawOkReturn = false;
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as { return?: unknown; error?: unknown };
      if (parsed.error) return false;
      if (parsed.return && typeof parsed.return === 'object') {
        sawOkReturn = true;
      }
    } catch {
      // Ignore partial/non-JSON line
    }
  }
  return sawOkReturn;
}

const binaryCheckCache = new Map<string, { ok: boolean; checkedAt: number }>();

export function hasSystemBinary(name: string): boolean {
  const cached = binaryCheckCache.get(name);
  if (cached && Date.now() - cached.checkedAt < 30_000) return cached.ok;
  let ok = false;
  try {
    execFileSync('which', [name], { stdio: 'ignore', timeout: 1500 });
    ok = true;
  } catch {
    ok = false;
  }
  binaryCheckCache.set(name, { ok, checkedAt: Date.now() });
  return ok;
}

export function encodeImageToJpeg(
  inputBuffer: Buffer,
  quality: ScreenQuality,
  timeoutMs = 2500,
): Promise<Buffer | null> {
  if (!hasSystemBinary('ffmpeg') || inputBuffer.length === 0) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      ...getFfmpegQualityArgs(quality),
      '-f',
      'mjpeg',
      'pipe:1',
    ];
    const proc = execFile(
      'ffmpeg',
      args,
      {
        encoding: 'buffer',
        shell: false,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err || !Buffer.isBuffer(stdout) || stdout.length < 4) {
          resolve(null);
          return;
        }
        // Verify JPEG SOI marker (0xFF 0xD8)
        if (stdout[0] !== 0xff || stdout[1] !== 0xd8) {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
    proc.stdin?.on('error', () => {
      // Ignore EPIPE when ffmpeg exits early
    });
    proc.stdin?.end(inputBuffer);
  });
}

function isPngBuffer(buf: Buffer): boolean {
  return (
    buf.length > 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

export function captureAdbScreencapPng(
  adbBin: string,
  adbPort: number,
  timeoutMs = 2200,
): Promise<Buffer | null> {
  return new Promise((resolve) => {
    execFile(
      adbBin,
      ['-s', `127.0.0.1:${adbPort}`, 'exec-out', 'screencap', '-p'],
      {
        encoding: 'buffer',
        shell: false,
        timeout: timeoutMs,
        maxBuffer: 24 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err || !Buffer.isBuffer(stdout) || !isPngBuffer(stdout)) {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export function captureQmpScreendumpPpm(
  qmpSocketPath: string,
  ppmPath: string,
  timeoutMs = 2200,
): Promise<Buffer | null> {
  if (!qmpSocketPath || !fs.existsSync(qmpSocketPath)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    let raw = '';
    let step: 'greeting' | 'caps' | 'dump' = 'greeting';
    const socket = net.createConnection(qmpSocketPath);

    const finish = (buf: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        // Ignore
      }
      resolve(buf);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.on('error', () => finish(null));

    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (step === 'greeting' && raw.includes('"QMP"')) {
        step = 'caps';
        raw = '';
        socket.write(`${JSON.stringify({ execute: 'qmp_capabilities' })}\n`);
      } else if (step === 'caps' && raw.includes('"return"')) {
        step = 'dump';
        raw = '';
        socket.write(
          `${JSON.stringify({ execute: 'screendump', arguments: { filename: ppmPath } })}\n`,
        );
      } else if (step === 'dump' && (raw.includes('"return"') || raw.includes('"error"'))) {
        if (!parseQmpScreendumpOk(raw)) {
          finish(null);
          return;
        }
        try {
          const ppmBuf = fs.readFileSync(ppmPath);
          if (ppmBuf.length > 16 && ppmBuf[0] === 0x50 && ppmBuf[1] === 0x36) {
            finish(ppmBuf);
            return;
          }
        } catch {
          // Fall through
        }
        finish(null);
      }
    });
  });
}

interface CachedFrameState {
  result: CapturedFrameResult;
  capturedAtMs: number;
  quality: ScreenQuality;
  ppmDigest?: string;
}

function computeFastPpmDigest(buf: Buffer): string {
  const len = buf.length;
  if (len <= 128) return `${len}:${buf.toString('hex')}`;
  // Sample head, middle, tail plus length for near-zero-cost change detection
  const mid = Math.floor(len / 2);
  let h = 2166136261;
  const stride = Math.max(1, Math.floor(len / 2048));
  for (let i = 0; i < len; i += stride) {
    h ^= buf[i];
    h = Math.imul(h, 16777619);
  }
  h ^= buf[mid];
  h = Math.imul(h, 16777619);
  return `${len}:${(h >>> 0).toString(16)}`;
}

function getQmpMinIntervalMs(): number {
  const envFps = Number(process.env.QMP_MAX_FPS);
  if (Number.isFinite(envFps) && envFps >= 1 && envFps <= 15) {
    return Math.round(1000 / envFps);
  }
  // Safe default: max ~4 QMP screendumps/sec so QEMU TCG threads keep >85% CPU for Android boot & touch
  return 250;
}

export interface CaptureOptions {
  adbForwardActive: boolean;
  adbAvailable: boolean;
  adbBin: string;
  qmpSocketPath: string | null;
  quality: ScreenQuality;
  fps: number;
  requireJpeg?: boolean;
}

export class ScreenStreamService {
  private cache = new Map<string, CachedFrameState>();
  private inFlight = new Map<string, Promise<CapturedFrameResult>>();
  private inputPriorityUntil = new Map<string, number>();
  private meta = new Map<
    string,
    {
      lastFrameAt: string | null;
      lastFrameBytes: number | null;
      lastCaptureLatencyMs: number | null;
      lastSource: FrameCaptureSource;
      lastReason: string | null;
    }
  >();

  public markInputActivity(vmId: string, pauseMs = 140): void {
    this.inputPriorityUntil.set(vmId, Date.now() + Math.max(40, Math.min(400, pauseMs)));
  }

  public clearVm(vmId: string): void {
    this.cache.delete(vmId);
    this.inFlight.delete(vmId);
    this.inputPriorityUntil.delete(vmId);
    this.meta.delete(vmId);
  }

  public getStatus(
    vm: VmInstance,
    options: Pick<CaptureOptions, 'adbForwardActive' | 'adbAvailable' | 'qmpSocketPath'>,
  ): StreamStatusPayload {
    const ffmpegAvailable = hasSystemBinary('ffmpeg');
    const qmpSocketReady = Boolean(options.qmpSocketPath && fs.existsSync(options.qmpSocketPath));
    const adbForwardActive = Boolean(options.adbAvailable && options.adbForwardActive && vm.adbPort);
    const saved = this.meta.get(vm.id);
    const running = vm.status === 'running';
    let captureSource: FrameCaptureSource = saved?.lastSource ?? 'none';
    if (captureSource === 'none') {
      if (adbForwardActive) captureSource = 'adb';
      else if (qmpSocketReady) captureSource = 'qmp';
    }

    let reason: string | null = saved?.lastReason ?? null;
    if (!running) {
      reason = 'Máy ảo chưa ở trạng thái đang chạy.';
    } else if (!adbForwardActive && !qmpSocketReady) {
      reason = 'Chưa có kênh ADB forward hoặc socket QMP từ tiến trình QEMU.';
    } else if (!ffmpegAvailable && !adbForwardActive) {
      reason = 'Thiếu ffmpeg để chuyển đổi khung hình QMP sang JPG/MJPEG.';
    }

    return {
      vmId: vm.id,
      status: vm.status,
      running,
      captureSource: running ? captureSource : 'none',
      ffmpegAvailable,
      qmpSocketReady,
      adbForwardActive,
      minFps: MIN_STREAM_FPS,
      maxFps: MAX_STREAM_FPS,
      defaultFps: DEFAULT_STREAM_FPS,
      supportedModes: ['auto', 'mjpeg', 'jpg'],
      lastFrameAt: saved?.lastFrameAt ?? null,
      lastFrameBytes: saved?.lastFrameBytes ?? null,
      lastCaptureLatencyMs: saved?.lastCaptureLatencyMs ?? null,
      reason,
    };
  }

  public async captureFrame(
    vm: VmInstance,
    vmRootDir: string,
    options: CaptureOptions,
  ): Promise<CapturedFrameResult> {
    if (vm.status !== 'running') {
      return {
        ok: false,
        buffer: null,
        contentType: null,
        source: 'none',
        latencyMs: 0,
        capturedAt: null,
        reason: 'Máy ảo chưa ở trạng thái đang chạy.',
      };
    }

    const fps = clampStreamFps(options.fps);
    const usingQmpOnly = !(options.adbAvailable && options.adbForwardActive && vm.adbPort);
    const ttlMs = usingQmpOnly
      ? Math.max(getQmpMinIntervalMs(), Math.floor(1000 / fps) - 2)
      : Math.max(6, Math.floor(1000 / fps) - 2);
    const cached = this.cache.get(vm.id);
    const priorityUntil = this.inputPriorityUntil.get(vm.id) ?? 0;
    const withinInputPause = usingQmpOnly && Date.now() < priorityUntil;
    if (
      cached &&
      cached.result.ok &&
      cached.quality === options.quality &&
      (Date.now() - cached.capturedAtMs <= ttlMs || withinInputPause) &&
      (!options.requireJpeg || cached.result.contentType === 'image/jpeg')
    ) {
      return cached.result;
    }

    const inflight = this.inFlight.get(vm.id);
    if (inflight) {
      return inflight;
    }

    const task = this.doCapture(vm, vmRootDir, options).finally(() => {
      this.inFlight.delete(vm.id);
    });
    this.inFlight.set(vm.id, task);
    return task;
  }

  private async doCapture(
    vm: VmInstance,
    vmRootDir: string,
    options: CaptureOptions,
  ): Promise<CapturedFrameResult> {
    const startMs = Date.now();
    const ffmpegAvailable = hasSystemBinary('ffmpeg');

    // 1. Preferred: real Android framebuffer via ADB screencap
    if (options.adbAvailable && options.adbForwardActive && vm.adbPort) {
      const pngBuf = await captureAdbScreencapPng(options.adbBin, vm.adbPort);
      if (pngBuf) {
        if (ffmpegAvailable) {
          const jpgBuf = await encodeImageToJpeg(pngBuf, options.quality);
          if (jpgBuf) {
            return this.recordSuccess(vm.id, jpgBuf, 'image/jpeg', 'adb', Date.now() - startMs, options.quality);
          }
        }
        if (!options.requireJpeg) {
          return this.recordSuccess(vm.id, pngBuf, 'image/png', 'adb', Date.now() - startMs, options.quality);
        }
      }
    }

    // 2. Fallback: QEMU QMP screendump (works even when -netdev user has no hostfwd!)
    if (options.qmpSocketPath && fs.existsSync(options.qmpSocketPath)) {
      const ppmPath = path.join(vmRootDir, 'screen.ppm');
      const ppmBuf = await captureQmpScreendumpPpm(options.qmpSocketPath, ppmPath);
      if (ppmBuf) {
        const digest = computeFastPpmDigest(ppmBuf);
        const cached = this.cache.get(vm.id);
        if (
          cached &&
          cached.result.ok &&
          cached.quality === options.quality &&
          cached.ppmDigest === digest &&
          cached.result.buffer &&
          cached.result.contentType === 'image/jpeg'
        ) {
          // Reuse encoded JPEG without spawning ffmpeg when guest framebuffer is unchanged
          return this.recordSuccess(
            vm.id,
            cached.result.buffer,
            'image/jpeg',
            'qmp',
            Date.now() - startMs,
            options.quality,
            digest,
          );
        }
        const jpgBuf = await encodeImageToJpeg(ppmBuf, options.quality);
        if (jpgBuf) {
          return this.recordSuccess(vm.id, jpgBuf, 'image/jpeg', 'qmp', Date.now() - startMs, options.quality, digest);
        }
        return this.recordFailure(
          vm.id,
          Date.now() - startMs,
          'Đã lấy framebuffer từ QMP nhưng thiếu ffmpeg để mã hóa sang JPG/MJPEG.',
        );
      }
    }

    return this.recordFailure(
      vm.id,
      Date.now() - startMs,
      'Chưa nhận được khung hình thật từ Android (ADB/QMP). Máy ảo có thể vẫn đang khởi động.',
    );
  }

  private recordSuccess(
    vmId: string,
    buffer: Buffer,
    contentType: 'image/jpeg' | 'image/png',
    source: FrameCaptureSource,
    latencyMs: number,
    quality: ScreenQuality,
    ppmDigest?: string,
  ): CapturedFrameResult {
    const capturedAt = new Date().toISOString();
    const result: CapturedFrameResult = {
      ok: true,
      buffer,
      contentType,
      source,
      latencyMs,
      capturedAt,
      reason: null,
    };
    this.cache.set(vmId, { result, capturedAtMs: Date.now(), quality, ppmDigest });
    this.meta.set(vmId, {
      lastFrameAt: capturedAt,
      lastFrameBytes: buffer.length,
      lastCaptureLatencyMs: latencyMs,
      lastSource: source,
      lastReason: null,
    });
    return result;
  }

  private recordFailure(vmId: string, latencyMs: number, reason: string): CapturedFrameResult {
    const prev = this.meta.get(vmId);
    this.meta.set(vmId, {
      lastFrameAt: prev?.lastFrameAt ?? null,
      lastFrameBytes: prev?.lastFrameBytes ?? null,
      lastCaptureLatencyMs: latencyMs,
      lastSource: 'none',
      lastReason: reason,
    });
    return {
      ok: false,
      buffer: null,
      contentType: null,
      source: 'none',
      latencyMs,
      capturedAt: null,
      reason,
    };
  }
}

export const screenStreamService = new ScreenStreamService();
