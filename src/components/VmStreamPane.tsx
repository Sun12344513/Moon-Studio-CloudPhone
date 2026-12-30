import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  ChevronLeft,
  Circle,
  Keyboard,
  LifeBuoy,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Power,
  RectangleHorizontal,
  RectangleVertical,
  RotateCw,
  Smartphone,
  Square,
  Vibrate,
  Volume1,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { RotationMode, VmInstance } from '../shared/types';
import {
  computePhoneDisplayLayout,
  mapClientPointToNormalizedFrame,
  type PhoneAspectPreset,
  type PhoneFitMode,
} from '../shared/phoneDisplay';
import { isEditableElementTag } from '../shared/validation';
import { useLanguage } from '../lib/i18n';

export interface StreamInputPayload {
  type:
    | 'tap'
    | 'double_tap'
    | 'long_press'
    | 'swipe'
    | 'pinch'
    | 'pointer_down'
    | 'pointer_move'
    | 'pointer_up'
    | 'key'
    | 'text';
  pointerId?: number;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  nx?: number;
  ny?: number;
  nx2?: number;
  ny2?: number;
  scale?: number;
  key?: string;
  text?: string;
}

export interface SensorCommandPayload {
  action: 'shake' | 'multi_shake' | 'vibrate' | 'accelerometer' | 'orientation';
  count?: number;
  intensity?: number;
  intervalMs?: number;
  durationMs?: number;
  repeat?: number;
  x?: number;
  y?: number;
  z?: number;
  azimuth?: number;
  pitch?: number;
  roll?: number;
}

interface VmStreamPaneProps {
  vm: VmInstance;
  wsConnected: boolean;
  localKeyboardDefault?: boolean;
  localKeyboardGlobalDefault?: boolean;
  onSendInput: (payload: StreamInputPayload) => void;
  onSendRotation: (rotation: RotationMode) => void;
  onSendSensor: (sensor: SensorCommandPayload) => void;
  onCreateSupportForVm?: (displayId: string) => void;
  lastAckMessage: string | null;
}

type MediaState = 'idle' | 'requesting' | 'active' | 'denied' | 'unsupported' | 'error';

interface ActivePointer {
  x: number;
  y: number;
  nx01: number;
  ny01: number;
  nx: number; // 0..100 for overlay indicator
  ny: number;
  downAt: number;
}

export function VmStreamPane({
  vm,
  wsConnected,
  localKeyboardDefault = false,
  localKeyboardGlobalDefault = false,
  onSendInput,
  onSendRotation,
  onSendSensor,
  onCreateSupportForVm,
  lastAckMessage,
}: VmStreamPaneProps) {
  const { tr } = useLanguage();
  const [zoom, setZoom] = useState(1);
  const [quality, setQuality] = useState<'auto' | 'high' | 'balanced' | 'saver'>('auto');
  const [streamMode, setStreamMode] = useState<'auto' | 'mjpeg' | 'jpg'>('auto');
  const [effectiveMode, setEffectiveMode] = useState<'mjpeg' | 'jpg'>('mjpeg');
  const [targetFps, setTargetFps] = useState<number>(30);
  const [mjpegNonce, setMjpegNonce] = useState(0);
  const [mjpegLoaded, setMjpegLoaded] = useState(false);
  const [jpgUrl, setJpgUrl] = useState<string | null>(null);
  const jpgUrlRef = useRef<string | null>(null);
  const [frameSource, setFrameSource] = useState<'adb' | 'qmp' | 'none' | null>(null);
  const [frameLatencyMs, setFrameLatencyMs] = useState<number | null>(null);
  const [actualFps, setActualFps] = useState<number | null>(null);
  const [streamHint, setStreamHint] = useState<string | null>(null);
  const [waitingSec, setWaitingSec] = useState(0);
  const fpsWindowRef = useRef<number[]>([]);
  const [fullscreen, setFullscreen] = useState(false);
  const [rotation, setRotation] = useState<RotationMode>(vm.sensors?.rotation || 'portrait');
  const [aspectPreset, setAspectPreset] = useState<PhoneAspectPreset>('standard');
  const [fitMode, setFitMode] = useState<PhoneFitMode>('contain');
  const [manualRotateQuarterTurns, setManualRotateQuarterTurns] = useState(0);
  const [shaking, setShaking] = useState(false);
  const [streamSize, setStreamSize] = useState<{ width: number; height: number } | null>(null);
  const [surfaceBox, setSurfaceBox] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  const clampFps = (value: number) => Math.max(24, Math.min(120, Math.round(value)));

  // Multi-touch tracking
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const [visiblePointers, setVisiblePointers] = useState<Array<{ id: number; nx: number; ny: number }>>([]);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pinchBaseDistRef = useRef<number | null>(null);
  const [lastCoords, setLastCoords] = useState<string | null>(null);

  // Local keyboard state (lives in Right Control Rail + transparent IME bridge)
  const [kbdEnabled, setKbdEnabled] = useState(localKeyboardDefault);
  const [kbdGlobal, setKbdGlobal] = useState(localKeyboardGlobalDefault);
  const [screenFocused, setScreenFocused] = useState(false);
  const [lastKeyLabel, setLastKeyLabel] = useState<string | null>(null);
  const imeRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);

  // Expanded Shake & Vibration state
  const [shakeCountInput, setShakeCountInput] = useState(5);
  const [shakeIntensity, setShakeIntensity] = useState(6);
  const [shakeIntervalMs, setShakeIntervalMs] = useState(280);
  const [shakeProgress, setShakeProgress] = useState<{ current: number; total: number } | null>(null);
  const shakeTimerRef = useRef<number | null>(null);

  const [vibrateDurationMs, setVibrateDurationMs] = useState(300);

  // Sensors state
  const [accelX, setAccelX] = useState(vm.sensors?.accelX ?? 0);
  const [accelY, setAccelY] = useState(vm.sensors?.accelY ?? 9.8);
  const [accelZ, setAccelZ] = useState(vm.sensors?.accelZ ?? 0);
  const [azimuth, setAzimuth] = useState(vm.sensors?.orientationAzimuth ?? 0);
  const [pitch, setPitch] = useState(vm.sensors?.orientationPitch ?? 0);
  const [roll, setRoll] = useState(vm.sensors?.orientationRoll ?? 0);

  // Camera & Mic passthrough (explicit permission only, zero recording/saving)
  const [camState, setCamState] = useState<MediaState>('idle');
  const [micState, setMicState] = useState<MediaState>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const camStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fsStageRef = useRef<HTMLDivElement | null>(null);
  const enteredNativeFsRef = useRef(false);

  useEffect(() => {
    if (vm.sensors?.rotation) {
      setRotation(vm.sensors.rotation);
    }
  }, [vm.sensors?.rotation]);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      setSurfaceBox((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullscreen, rotation, aspectPreset, zoom]);

  useEffect(() => {
    const onFs = () => {
      const isNativeFs = Boolean(document.fullscreenElement);
      if (isNativeFs) {
        enteredNativeFsRef.current = true;
        setFullscreen(true);
      } else if (enteredNativeFsRef.current) {
        enteredNativeFsRef.current = false;
        setFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    if (!fullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreen(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [fullscreen]);

  // Cleanup camera & microphone tracks on unmount
  const stopCamera = useCallback(() => {
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamState('idle');
  }, []);

  const stopMicrophone = useCallback(() => {
    if (micRafRef.current) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setMicLevel(0);
    setMicState('idle');
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
      stopMicrophone();
      if (jpgUrlRef.current) {
        URL.revokeObjectURL(jpgUrlRef.current);
        jpgUrlRef.current = null;
      }
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
    };
  }, [stopCamera, stopMicrophone]);

  // Keep effectiveMode aligned when user explicitly picks MJPEG or JPG
  useEffect(() => {
    if (streamMode === 'jpg') {
      setEffectiveMode('jpg');
      setMjpegLoaded(false);
    } else if (streamMode === 'mjpeg') {
      setEffectiveMode('mjpeg');
      setMjpegLoaded(false);
      setMjpegNonce((n) => n + 1);
    } else {
      setEffectiveMode('mjpeg');
      setMjpegLoaded(false);
      setMjpegNonce((n) => n + 1);
    }
  }, [streamMode, vm.id]);

  // Track elapsed wait time & clear stale frame when VM stops
  useEffect(() => {
    if (vm.status !== 'running') {
      setWaitingSec(0);
      setMjpegLoaded(false);
      setActualFps(null);
      setFrameLatencyMs(null);
      setStreamHint(null);
      setStreamSize(null);
      fpsWindowRef.current = [];
      if (jpgUrlRef.current) {
        URL.revokeObjectURL(jpgUrlRef.current);
        jpgUrlRef.current = null;
        setJpgUrl(null);
      }
      return;
    }

    const hasLive = (effectiveMode === 'mjpeg' && mjpegLoaded) || (effectiveMode === 'jpg' && Boolean(jpgUrl));
    if (hasLive) {
      setWaitingSec(0);
      return;
    }

    const timer = window.setInterval(() => {
      setWaitingSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [vm.status, effectiveMode, mjpegLoaded, jpgUrl]);

  // Poll honest backend stream readiness status
  useEffect(() => {
    if (vm.status !== 'running') return;
    let cancelled = false;
    const pollStatus = async () => {
      try {
        const resp = await fetch(`/api/vms/${encodeURIComponent(vm.id)}/stream/status`, {
          credentials: 'same-origin',
        });
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as {
          captureSource?: 'adb' | 'qmp' | 'none';
          reason?: string | null;
          lastCaptureLatencyMs?: number | null;
        };
        if (cancelled) return;
        if (data.captureSource) setFrameSource(data.captureSource);
        if (typeof data.lastCaptureLatencyMs === 'number') {
          setFrameLatencyMs(data.lastCaptureLatencyMs);
        }
        if (data.reason && !mjpegLoaded && !jpgUrlRef.current) {
          setStreamHint(data.reason);
        }
      } catch {
        // Non-fatal
      }
    };
    void pollStatus();
    const id = window.setInterval(() => {
      void pollStatus();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [vm.id, vm.status, mjpegLoaded]);

  // JPG Snapshot polling mode (fallback when MJPEG fails or user selects JPG)
  useEffect(() => {
    if (vm.status !== 'running' || effectiveMode !== 'jpg') return;
    let cancelled = false;
    let timerId: number | null = null;
    let activeAbort: AbortController | null = null;
    let consecutiveFails = 0;

    const intervalMs = Math.max(8, Math.round(1000 / clampFps(targetFps)));

    const tick = async () => {
      if (cancelled) return;
      const started = performance.now();
      activeAbort = new AbortController();
      try {
        const url = `/api/vms/${encodeURIComponent(vm.id)}/stream/frame.jpg?quality=${quality}&fps=${clampFps(targetFps)}&t=${Date.now()}`;
        const resp = await fetch(url, {
          credentials: 'same-origin',
          signal: activeAbort.signal,
          cache: 'no-store',
        });
        if (cancelled) return;
        if (resp.ok) {
          consecutiveFails = 0;
          const srcHdr = resp.headers.get('X-Moon-Frame-Source');
          if (srcHdr === 'adb' || srcHdr === 'qmp') setFrameSource(srcHdr);
          const latHdr = Number(resp.headers.get('X-Moon-Frame-Latency-Ms'));
          if (Number.isFinite(latHdr) && latHdr >= 0) setFrameLatencyMs(Math.round(latHdr));
          const blob = await resp.blob();
          if (cancelled) return;
          const nextUrl = URL.createObjectURL(blob);
          if (jpgUrlRef.current) URL.revokeObjectURL(jpgUrlRef.current);
          jpgUrlRef.current = nextUrl;
          setJpgUrl(nextUrl);
          setStreamHint(null);

          const now = performance.now();
          fpsWindowRef.current = [...fpsWindowRef.current.filter((t) => now - t <= 1000), now];
          setActualFps(fpsWindowRef.current.length);
        } else {
          consecutiveFails += 1;
          setActualFps(0);
          try {
            const payload = (await resp.json()) as { reason?: string };
            if (payload.reason) setStreamHint(payload.reason);
          } catch {
            // Keep prior hint
          }
        }
      } catch {
        if (!cancelled) {
          consecutiveFails += 1;
        }
      }

      if (cancelled) return;
      const elapsed = performance.now() - started;
      const nextDelay =
        consecutiveFails > 0
          ? Math.min(2000, 600 + consecutiveFails * 250)
          : Math.max(4, intervalMs - elapsed);
      timerId = window.setTimeout(() => {
        void tick();
      }, nextDelay);
    };

    void tick();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      activeAbort?.abort();
    };
  }, [vm.id, vm.status, effectiveMode, quality, targetFps]);

  const toggleCamera = async () => {
    if (camState === 'active' || camState === 'requesting') {
      stopCamera();
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCamState('unsupported');
      return;
    }
    setCamState('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      camStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCamState('active');
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      setCamState(name === 'NotAllowedError' || name === 'PermissionDeniedError' ? 'denied' : 'error');
    }
  };

  const toggleMicrophone = async () => {
    if (micState === 'active' || micState === 'requesting') {
      stopMicrophone();
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicState('unsupported');
      return;
    }
    setMicState('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micStreamRef.current = stream;
      setMicState('active');

      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        const ctx = new AudioCtor();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((sum, v) => sum + v, 0) / data.length;
          setMicLevel(Math.min(100, Math.round((avg / 128) * 100)));
          micRafRef.current = requestAnimationFrame(tick);
        };
        tick();
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      setMicState(name === 'NotAllowedError' || name === 'PermissionDeniedError' ? 'denied' : 'error');
    }
  };

  // Attach video stream after re-render when camState transitions to active
  useEffect(() => {
    if (camState === 'active' && videoRef.current && camStreamRef.current) {
      if (videoRef.current.srcObject !== camStreamRef.current) {
        videoRef.current.srcObject = camStreamRef.current;
        void videoRef.current.play().catch(() => {});
      }
    }
  }, [camState]);

  // Local keyboard listener — strictly skips editable website fields and avoids duplicate IME sends
  useEffect(() => {
    if (!kbdEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const isImeBridge = active?.getAttribute('data-moon-ime') === 'true';
      if (!isImeBridge && active && isEditableElementTag(active.tagName, active.isContentEditable)) {
        return;
      }
      if (!kbdGlobal && !screenFocused && !isImeBridge) {
        return;
      }
      if (e.isComposing || composingRef.current || e.key === 'Process') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const specialMap: Record<string, string> = {
        Backspace: 'backspace',
        Delete: 'backspace',
        Enter: 'enter',
        Escape: 'back',
        Tab: 'tab',
        ' ': 'space',
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
      };

      if (specialMap[e.key]) {
        e.preventDefault();
        setLastKeyLabel(e.key === ' ' ? 'Space' : e.key);
        onSendInput({ type: 'key', key: specialMap[e.key] });
      } else if (!isImeBridge && e.key.length === 1) {
        // When IME textarea is focused, its onChange/compositionEnd handles text cleanly without double-send
        e.preventDefault();
        setLastKeyLabel(e.key);
        onSendInput({ type: 'text', text: e.key });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kbdEnabled, kbdGlobal, screenFocused, onSendInput]);

  const toggleFullscreen = async () => {
    if (fullscreen) {
      setFullscreen(false);
      if (document.fullscreenElement) {
        await document.exitFullscreen?.().catch(() => {});
      }
      return;
    }
    setFullscreen(true);
    window.requestAnimationFrame(() => {
      const target = fsStageRef.current;
      if (target && typeof target.requestFullscreen === 'function' && !document.fullscreenElement) {
        target.requestFullscreen().catch(() => {
          // Graceful fallback: CSS fixed 100dvh stage stays active
        });
      }
    });
  };

  const hasLiveFrame =
    vm.status === 'running' &&
    ((effectiveMode === 'mjpeg' && mjpegLoaded) || (effectiveMode === 'jpg' && Boolean(jpgUrl)));

  const displayLayout = computePhoneDisplayLayout({
    rotation,
    aspectPreset,
    fitMode,
    manualRotateQuarterTurns,
    streamSize,
    hasLiveFrame,
  });

  const toAndroidCoords = (clientX: number, clientY: number, rect: DOMRect) => {
    const pt = mapClientPointToNormalizedFrame(clientX, clientY, rect, displayLayout, streamSize);
    return {
      x: pt.guestX,
      y: pt.guestY,
      nx01: pt.nx,
      ny01: pt.ny,
      nx: pt.viewXPercent,
      ny: pt.viewYPercent,
    };
  };

  const syncVisiblePointers = () => {
    const arr: Array<{ id: number; nx: number; ny: number }> = [];
    pointersRef.current.forEach((p, id) => {
      arr.push({ id, nx: p.nx, ny: p.ny });
    });
    setVisiblePointers(arr);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setScreenFocused(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = toAndroidCoords(e.clientX, e.clientY, rect);
    const now = Date.now();
    pointersRef.current.set(e.pointerId, { ...pt, downAt: now });
    syncVisiblePointers();

    onSendInput({ type: 'pointer_down', pointerId: e.pointerId, x: pt.x, y: pt.y, nx: pt.nx01, ny: pt.ny01 });

    if (pointersRef.current.size === 1) {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = window.setTimeout(() => {
        const cur = pointersRef.current.get(e.pointerId);
        if (cur && pointersRef.current.size === 1) {
          setLastCoords(`long_press (${cur.x}, ${cur.y})`);
          onSendInput({
            type: 'long_press',
            pointerId: e.pointerId,
            x: cur.x,
            y: cur.y,
            nx: cur.nx01,
            ny: cur.ny01,
          });
        }
      }, 550);
    } else if (pointersRef.current.size === 2) {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      const pts = Array.from(pointersRef.current.values());
      pinchBaseDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointersRef.current.get(e.pointerId);
    if (!start) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = toAndroidCoords(e.clientX, e.clientY, rect);
    if (Math.hypot(pt.x - start.x, pt.y - start.y) > 25 && longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }
    pointersRef.current.set(e.pointerId, { ...start, ...pt });
    syncVisiblePointers();
    onSendInput({ type: 'pointer_move', pointerId: e.pointerId, x: pt.x, y: pt.y });

    if (pointersRef.current.size === 2 && pinchBaseDistRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const scale = Number((dist / Math.max(1, pinchBaseDistRef.current)).toFixed(2));
      setLastCoords(`pinch ×${scale}`);
      onSendInput({ type: 'pinch', scale, x: pts[0].x, y: pts[0].y, x2: pts[1].x, y2: pts[1].y });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    const start = pointersRef.current.get(e.pointerId);
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchBaseDistRef.current = null;
    }
    syncVisiblePointers();
    if (!start) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const end = toAndroidCoords(e.clientX, e.clientY, rect);
    onSendInput({ type: 'pointer_up', pointerId: e.pointerId, x: end.x, y: end.y, nx: end.nx01, ny: end.ny01 });

    const dist = Math.hypot(end.x - start.x, end.y - start.y);
    const heldMs = Date.now() - start.downAt;
    if (dist < 30 && heldMs < 550) {
      const now = Date.now();
      const prev = lastTapRef.current;
      if (prev && now - prev.time < 320 && Math.hypot(end.x - prev.x, end.y - prev.y) < 60) {
        setLastCoords(`double_tap (${end.x}, ${end.y})`);
        onSendInput({
          type: 'double_tap',
          pointerId: e.pointerId,
          x: end.x,
          y: end.y,
          nx: end.nx01,
          ny: end.ny01,
        });
        lastTapRef.current = null;
      } else {
        setLastCoords(`tap (${end.x}, ${end.y})`);
        onSendInput({
          type: 'tap',
          pointerId: e.pointerId,
          x: end.x,
          y: end.y,
          nx: end.nx01,
          ny: end.ny01,
        });
        lastTapRef.current = { time: now, x: end.x, y: end.y };
      }
      if (kbdEnabled) {
        imeRef.current?.focus({ preventScroll: true });
      }
    } else if (dist >= 30) {
      setLastCoords(`swipe (${start.x},${start.y}) → (${end.x},${end.y})`);
      onSendInput({
        type: 'swipe',
        pointerId: e.pointerId,
        x: start.x,
        y: start.y,
        x2: end.x,
        y2: end.y,
        nx: start.nx01,
        ny: start.ny01,
        nx2: end.nx01,
        ny2: end.ny01,
      });
    }
  };

  const handleWheelPinch = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const scale = e.deltaY < 0 ? 1.15 : 0.87;
    setLastCoords(`pinch ×${scale}`);
    onSendInput({ type: 'pinch', scale });
  };

  const stopShakeSequence = useCallback(() => {
    if (shakeTimerRef.current) {
      clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = null;
    }
    setShaking(false);
    setShakeProgress(null);
  }, []);

  const triggerShakeSequence = (countRaw: number) => {
    stopShakeSequence();
    const total = Math.max(1, Math.min(50, Math.round(countRaw)));
    const interval = Math.max(80, Math.min(5000, Math.round(shakeIntervalMs)));
    setLastCoords(total > 1 ? `shake (×${total})` : 'shake (×1)');
    onSendSensor({
      action: total > 1 ? 'multi_shake' : 'shake',
      count: total,
      intensity: shakeIntensity,
      intervalMs: interval,
    });

    const stepShake = (idx: number) => {
      setShakeProgress({ current: idx, total });
      setShaking(true);
      window.setTimeout(() => setShaking(false), Math.min(260, Math.max(100, interval - 40)));
      if (idx < total) {
        shakeTimerRef.current = window.setTimeout(() => stepShake(idx + 1), interval);
      } else {
        shakeTimerRef.current = window.setTimeout(() => {
          setShakeProgress(null);
          shakeTimerRef.current = null;
        }, Math.min(350, interval));
      }
    };
    stepShake(1);
  };

  const triggerVibrate = (repeat: number, durationMs = vibrateDurationMs) => {
    const dur = Math.max(50, Math.min(10000, Math.round(durationMs)));
    const rep = Math.max(1, Math.min(20, Math.round(repeat)));
    setLastCoords(`vm_vibrate ${rep}×${dur}ms`);
    onSendSensor({ action: 'vibrate', repeat: rep, durationMs: dur });
  };

  const triggerRotation = (next: RotationMode) => {
    setRotation(next);
    setManualRotateQuarterTurns(0);
    setLastCoords(`rotate → ${next}`);
    onSendRotation(next);
  };

  const togglePortraitLandscape = () => {
    const nextOrientation: RotationMode = displayLayout.isPortraitFrame ? 'landscape' : 'portrait';
    setRotation(nextOrientation);
    setManualRotateQuarterTurns(0);
    setLastCoords(`rotate → ${nextOrientation}`);
    onSendRotation(nextOrientation);
  };

  const rotateQuarterTurn = () => {
    const nextTurns = (manualRotateQuarterTurns + 1) % 4;
    setManualRotateQuarterTurns(nextTurns);
    const nextDeg = (displayLayout.autoRotateDeg + nextTurns * 90) % 360;
    setLastCoords(`rotate → ${nextDeg}°`);
  };

  const mediaStatusLabel = (state: MediaState) => {
    switch (state) {
      case 'requesting':
        return tr('Đang xin quyền...', 'Requesting permission...');
      case 'active':
        return tr('Đang truyền trực tiếp', 'Streaming live');
      case 'denied':
        return tr('Bị từ chối quyền', 'Permission denied');
      case 'unsupported':
        return tr('Trình duyệt không hỗ trợ', 'Unsupported by browser');
      case 'error':
        return tr('Không thể truy cập thiết bị', 'Unable to access device');
      default:
        return tr('Chưa bật', 'Off');
    }
  };

  const isLandscape = !displayLayout.isPortraitFrame;

  const runtimeLabel =
    vm.runtimeMode === 'qemu-tcg'
      ? tr('Chế độ tương thích', 'Compatibility Mode')
      : vm.runtimeMode === 'qemu-kvm'
        ? tr('Tăng tốc phần cứng', 'Hardware Accelerated')
        : vm.runtimeMode === 'external-worker'
          ? tr('Worker kết nối', 'Connected Worker')
          : tr('Đang chờ môi trường', 'Waiting for runtime');

  const phoneWidthPx = Math.round(displayLayout.basePhoneWidthPx * zoom);
  const rotatedImgStyle = displayLayout.isQuarterRotated && surfaceBox.width > 0 && surfaceBox.height > 0
    ? {
        position: 'absolute' as const,
        left: '50%',
        top: '50%',
        width: `${surfaceBox.height}px`,
        height: `${surfaceBox.width}px`,
        maxWidth: 'none',
        maxHeight: 'none',
        transform: `translate(-50%, -50%) rotate(${displayLayout.totalRotateDeg}deg)`,
      }
    : displayLayout.totalRotateDeg !== 0
      ? {
          transform: `rotate(${displayLayout.totalRotateDeg}deg)`,
        }
      : undefined;
  const imgFitClass = displayLayout.fitMode === 'cover' ? 'object-cover' : 'object-contain';

  const renderScreenSurface = (inFullscreenStage: boolean) => (
    <div
      ref={surfaceRef}
      role="application"
      tabIndex={0}
      aria-label={tr(`Màn hình CloudPhone ${vm.name} (${vm.displayId})`, `CloudPhone screen ${vm.name} (${vm.displayId})`)}
      onFocus={() => setScreenFocused(true)}
      onBlur={() => setScreenFocused(false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheelPinch}
      style={{ touchAction: 'none', aspectRatio: displayLayout.frameAspectCss }}
      className={`relative flex w-full select-none flex-col items-center justify-center overflow-hidden rounded-[6px] bg-black px-4 py-5 text-center text-white cursor-crosshair outline-none ${
        screenFocused ? 'ring-2 ring-[#0A66FF]' : ''
      } ${inFullscreenStage ? 'max-h-full' : ''}`}
    >
      {/* Real MJPEG stream (hidden until first frame loads) */}
      {vm.status === 'running' && effectiveMode === 'mjpeg' && (
        <img
          key={`mjpeg-${vm.id}-${mjpegNonce}-${targetFps}-${quality}-${inFullscreenStage ? 'fs' : 'inline'}`}
          src={`/api/vms/${encodeURIComponent(vm.id)}/stream/mjpeg?fps=${clampFps(targetFps)}&quality=${quality}&v=${mjpegNonce}`}
          alt={tr(`Luồng màn hình CloudPhone ${vm.name}`, `CloudPhone screen stream ${vm.name}`)}
          draggable={false}
          style={rotatedImgStyle}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setStreamSize({ width: img.naturalWidth, height: img.naturalHeight });
            }
            setMjpegLoaded(true);
            setStreamHint(null);
          }}
          onError={() => {
            setMjpegLoaded(false);
            setEffectiveMode('jpg');
            setStreamHint(
              tr(
                'Luồng MJPEG chưa sẵn sàng — đã tự động chuyển sang chế độ chụp JPG.',
                'MJPEG stream unavailable — automatically switched to JPG snapshot mode.',
              ),
            );
          }}
          className={`pointer-events-none ${
            displayLayout.isQuarterRotated ? '' : 'absolute inset-0 h-full w-full'
          } bg-black ${imgFitClass} transition-opacity duration-200 ${
            mjpegLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Real JPG snapshot stream */}
      {vm.status === 'running' && effectiveMode === 'jpg' && jpgUrl && (
        <img
          src={jpgUrl}
          alt={tr(`Khung hình JPG CloudPhone ${vm.name}`, `CloudPhone JPG frame ${vm.name}`)}
          draggable={false}
          style={rotatedImgStyle}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setStreamSize({ width: img.naturalWidth, height: img.naturalHeight });
            }
          }}
          className={`pointer-events-none ${
            displayLayout.isQuarterRotated ? '' : 'absolute inset-0 h-full w-full'
          } bg-black ${imgFitClass}`}
        />
      )}

      {/* Multi-touch active rings */}
      {visiblePointers.map((p) => (
        <span
          key={p.id}
          className="pointer-events-none absolute z-20 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0A66FF] bg-[#0A66FF]/20"
          style={{ left: `${p.nx}%`, top: `${p.ny}%` }}
        />
      ))}

      {/* Honest Runtime Display when no live frame is rendered yet */}
      {!(
        vm.status === 'running' &&
        ((effectiveMode === 'mjpeg' && mjpegLoaded) ||
          (effectiveMode === 'jpg' && Boolean(jpgUrl)))
      ) && (
        <div className="relative z-10 space-y-2.5 px-2">
          <p className="font-mono text-[10px] uppercase tracking-wider text-white/50">
            {vm.androidVersion} · {vm.displayId}
          </p>
          <p className="font-display text-base font-semibold leading-snug text-white">
            {vm.status === 'running'
              ? effectiveMode === 'jpg'
                ? tr('Đang chờ khung hình JPG...', 'Waiting for JPG frames...')
                : tr('Đang chờ luồng MJPEG...', 'Waiting for MJPEG stream...')
              : vm.status === 'starting'
                ? tr('Đang khởi động máy ảo...', 'Starting virtual device...')
                : vm.status === 'error'
                  ? tr('Không thể khởi động CloudPhone', 'Unable to start CloudPhone')
                  : tr('Máy ảo đang tắt', 'Virtual device is stopped')}
          </p>
          <p className="text-[11px] leading-relaxed text-white/65">
            {vm.status === 'error'
              ? tr(
                  `Vui lòng thử lại hoặc liên hệ hỗ trợ. Mã lỗi: ${vm.lastErrorCode || 'MS-VM-001'}.`,
                  `Please try again or contact support. Error code: ${vm.lastErrorCode || 'MS-VM-001'}.`,
                )
              : vm.status === 'running' && streamHint
                ? streamHint
                : vm.runtimeMode === 'unavailable'
                  ? tr(
                      'Môi trường ảo hóa chưa sẵn sàng trên máy chủ này. Bạn vẫn có thể kiểm tra đa chạm, xoay màn hình, cảm biến và bàn phím.',
                      'The virtualization runtime is not ready on this server yet. You can still test multi-touch, rotation, sensors, and keyboard controls.',
                    )
                  : kbdEnabled
                    ? tr(
                        'Chế độ Bàn phím đang BẬT — chạm vào màn hình để mở bàn phím thiết bị và gõ trực tiếp.',
                        'Keyboard mode is ON — tap the screen to open your device keyboard and type directly.',
                      )
                    : tr(
                        'Chạm, giữ, vuốt, đa chạm (Ctrl+Cuộn để pinch) để điều khiển qua WebSocket.',
                        'Tap, hold, swipe, multi-touch (Ctrl+Scroll to pinch) to control over WebSocket.',
                      )}
          </p>

          {vm.status === 'running' && (
            <div className="space-y-2 pt-1">
              <p className="font-mono text-[10px] text-white/45">
                {effectiveMode.toUpperCase()} · {clampFps(targetFps)} FPS
                {waitingSec > 0 ? tr(` · Đã chờ ${waitingSec}s`, ` · Waiting ${waitingSec}s`) : ''}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setStreamMode('jpg');
                    setEffectiveMode('jpg');
                  }}
                  className="rounded-full bg-[#0A66FF] px-3 py-1 text-[10px] font-medium text-white hover:bg-[#0052D6]"
                >
                  {tr('Chụp JPG', 'JPG mode')}
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setStreamMode('mjpeg');
                    setEffectiveMode('mjpeg');
                    setMjpegLoaded(false);
                    setMjpegNonce((n) => n + 1);
                  }}
                  className="rounded-full bg-white/15 px-3 py-1 text-[10px] font-medium text-white hover:bg-white/25"
                >
                  {tr('Thử MJPEG', 'Try MJPEG')}
                </button>
              </div>
            </div>
          )}

          {vm.status === 'error' && onCreateSupportForVm && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onCreateSupportForVm(vm.displayId);
              }}
              className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-3.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#0052D6]"
            >
              <LifeBuoy className="h-3.5 w-3.5" />
              <span>{tr('Tạo vé hỗ trợ ngay', 'Create support ticket')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  // Authentic everyday Android smartphone chassis: thin bezel, earpiece + front camera in bezel,
  // clickable side Volume/Power buttons, and classic 3-button bottom navigation bar (Back / Home / Recents).
  const renderPhoneChassis = (inFullscreenStage: boolean) => {
    const isPort = !isLandscape;
    const widthStyle = inFullscreenStage
      ? {
          width: isPort
            ? `min(100%, 460px, calc((100dvh - 11.5rem) * ${displayLayout.frameAspectW} / ${displayLayout.frameAspectH}))`
            : `min(100%, 960px, calc((100dvh - 10rem) * ${displayLayout.frameAspectW} / ${displayLayout.frameAspectH}))`,
        }
      : { width: `${phoneWidthPx}px`, maxWidth: '100%' };

    return (
      <div
        data-testid={inFullscreenStage ? 'phone-fullscreen-frame' : 'phone-frame'}
        style={widthStyle}
        className={`relative mx-auto flex max-h-full max-w-full transition-[width,padding] duration-300 ease-out ${
          isPort
            ? 'flex-col rounded-[36px] px-2.5 pt-3 pb-2'
            : 'flex-row rounded-[32px] px-2.5 py-2.5'
        } border border-white/15 bg-gradient-to-b from-[#1E2430] via-[#131720] to-[#0C1017] shadow-[0_24px_60px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.14)] ring-1 ring-black/40 ${
          shaking ? 'animate-moon-shake' : ''
        }`}
      >
        {/* Physical Side Hardware Buttons (Volume Up, Volume Down, Power) */}
        {isPort ? (
          <>
            <button
              type="button"
              aria-label={tr('Tăng âm lượng', 'Volume up')}
              title={tr('Tăng âm lượng', 'Volume up')}
              onClick={() => onSendInput({ type: 'key', key: 'vol_up' })}
              className="absolute -right-[4px] top-20 h-10 w-[4px] rounded-r-sm bg-[#2D3545] transition-colors hover:bg-[#0A66FF]"
            />
            <button
              type="button"
              aria-label={tr('Giảm âm lượng', 'Volume down')}
              title={tr('Giảm âm lượng', 'Volume down')}
              onClick={() => onSendInput({ type: 'key', key: 'vol_down' })}
              className="absolute -right-[4px] top-32 h-10 w-[4px] rounded-r-sm bg-[#2D3545] transition-colors hover:bg-[#0A66FF]"
            />
            <button
              type="button"
              aria-label={tr('Phím nguồn', 'Power button')}
              title={tr('Phím nguồn', 'Power button')}
              onClick={() => onSendInput({ type: 'key', key: 'power' })}
              className="absolute -right-[4px] top-48 h-12 w-[4px] rounded-r-sm bg-[#3B4457] transition-colors hover:bg-[#EF4444]"
            />
          </>
        ) : (
          <>
            <button
              type="button"
              aria-label={tr('Tăng âm lượng', 'Volume up')}
              title={tr('Tăng âm lượng', 'Volume up')}
              onClick={() => onSendInput({ type: 'key', key: 'vol_up' })}
              className="absolute -top-[4px] left-24 h-[4px] w-10 rounded-t-sm bg-[#2D3545] transition-colors hover:bg-[#0A66FF]"
            />
            <button
              type="button"
              aria-label={tr('Giảm âm lượng', 'Volume down')}
              title={tr('Giảm âm lượng', 'Volume down')}
              onClick={() => onSendInput({ type: 'key', key: 'vol_down' })}
              className="absolute -top-[4px] left-36 h-[4px] w-10 rounded-t-sm bg-[#2D3545] transition-colors hover:bg-[#0A66FF]"
            />
            <button
              type="button"
              aria-label={tr('Phím nguồn', 'Power button')}
              title={tr('Phím nguồn', 'Power button')}
              onClick={() => onSendInput({ type: 'key', key: 'power' })}
              className="absolute -top-[4px] left-52 h-[4px] w-12 rounded-t-sm bg-[#3B4457] transition-colors hover:bg-[#EF4444]"
            />
          </>
        )}

        {/* Top/Left Earpiece Speaker & Front Camera Bezel (never blocks live Android UI) */}
        <div
          className={`flex shrink-0 items-center justify-center gap-2 ${
            isPort ? 'mb-2 h-4 w-full flex-row' : 'mr-2 w-4 flex-col'
          }`}
        >
          <span
            className={`rounded-full bg-[#2A3140] ring-1 ring-white/10 ${
              isPort ? 'h-1 w-11' : 'h-11 w-1'
            }`}
          />
          <span className="h-2.5 w-2.5 rounded-full bg-[#090C12] ring-1 ring-white/20">
            <span className="m-[2.5px] block h-1 w-1 rounded-full bg-[#1F3A68]" />
          </span>
        </div>

        {/* Display Panel */}
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-[8px] bg-black ring-1 ring-white/10">
          {renderScreenSurface(inFullscreenStage)}
        </div>

        {/* Classic Everyday Android 3-Button Navigation Bar inside bottom/right chin */}
        <div
          aria-label={tr('Thanh điều hướng Android', 'Android navigation bar')}
          className={`flex shrink-0 items-center justify-around text-white/75 ${
            isPort ? 'mt-1.5 h-9 w-full flex-row px-4' : 'ml-1.5 w-9 flex-col py-4'
          }`}
        >
          <button
            type="button"
            aria-label={tr('Quay lại', 'Back')}
            title="Back"
            onClick={() => onSendInput({ type: 'key', key: 'back' })}
            className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10 hover:text-white active:bg-white/20"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={tr('Màn hình chính', 'Home')}
            title="Home"
            onClick={() => onSendInput({ type: 'key', key: 'home' })}
            className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10 hover:text-white active:bg-white/20"
          >
            <Circle className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={tr('Đa nhiệm', 'Recents')}
            title={tr('Đa nhiệm', 'Recents')}
            onClick={() => onSendInput({ type: 'key', key: 'recents' })}
            className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10 hover:text-white active:bg-white/20"
          >
            <Square className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  const renderNavControls = (inFullscreen: boolean) => {
    const btnClass = inFullscreen
      ? 'inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#111827] shadow-[0_1px_4px_rgba(17,24,39,0.08)] hover:bg-[#E5E7EB] sm:px-3.5 sm:py-2 sm:text-xs dark:bg-white/12 dark:text-white dark:shadow-none dark:hover:bg-white/20 dark:active:bg-white/25'
      : 'inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-3.5 py-2 text-xs font-medium text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-100 dark:hover:bg-white/15';
    const iconBtnClass = inFullscreen
      ? 'shrink-0 rounded-full bg-white p-1.5 text-[#111827] shadow-[0_1px_4px_rgba(17,24,39,0.08)] hover:bg-[#E5E7EB] sm:p-2 dark:bg-white/12 dark:text-white dark:shadow-none dark:hover:bg-white/20 dark:active:bg-white/25'
      : 'rounded-full bg-[#F3F4F6] p-2 text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-100';
    return (
      <>
        <button
          type="button"
          onClick={() => onSendInput({ type: 'key', key: 'back' })}
          className={btnClass}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>
        <button
          type="button"
          onClick={() => onSendInput({ type: 'key', key: 'home' })}
          className={btnClass}
        >
          <Circle className="h-3.5 w-3.5" />
          <span>Home</span>
        </button>
        <button
          type="button"
          onClick={() => onSendInput({ type: 'key', key: 'recents' })}
          className={btnClass}
        >
          <Square className="h-3 w-3" />
          <span>{tr('Đa nhiệm', 'Recents')}</span>
        </button>
        <button
          type="button"
          aria-label={tr('Giảm âm lượng', 'Volume down')}
          onClick={() => onSendInput({ type: 'key', key: 'vol_down' })}
          className={iconBtnClass}
        >
          <Volume1 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={tr('Tăng âm lượng', 'Volume up')}
          onClick={() => onSendInput({ type: 'key', key: 'vol_up' })}
          className={iconBtnClass}
        >
          <Volume2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={tr('Phím nguồn', 'Power button')}
          onClick={() => onSendInput({ type: 'key', key: 'power' })}
          className={iconBtnClass}
        >
          <Power className="h-4 w-4" />
        </button>
      </>
    );
  };

  return (
    <div ref={containerRef} className="grid min-w-0 max-w-full gap-6 lg:grid-cols-12">
      {/* Dedicated Mobile-First Fullscreen Stage (100dvh, safe-area aware, follows Light/Dark theme) */}
      {fullscreen && (
        <div
          ref={fsStageRef}
          data-testid="phone-fullscreen-stage"
          role="dialog"
          aria-modal="true"
          aria-label={tr(`Toàn màn hình ${vm.name}`, `Fullscreen ${vm.name}`)}
          className="fixed inset-0 z-[9999] flex h-[100dvh] w-[100dvw] flex-col items-center justify-between overflow-hidden bg-[#F5F5F7] px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-[#111827] dark:bg-[#090D16] dark:text-white"
        >
          <div className="relative z-20 flex w-full shrink-0 items-center justify-between gap-2 pb-1">
            <div className="flex min-w-0 items-center gap-2 text-xs text-[#6B7280] dark:text-white/80">
              <span className="truncate font-mono font-semibold text-[#111827] dark:text-white">{vm.displayId}</span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0 font-mono text-[#0A66FF] dark:text-[#60A5FA]">
                {effectiveMode.toUpperCase()} {clampFps(targetFps)}fps
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label={tr('Xoay màn hình', 'Rotate screen')}
                onClick={togglePortraitLandscape}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#111827] shadow-[0_1px_4px_rgba(17,24,39,0.08)] hover:bg-[#E5E7EB] dark:bg-white/12 dark:text-white dark:shadow-none dark:hover:bg-white/20"
              >
                <RotateCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={tr('Thoát toàn màn hình', 'Exit fullscreen')}
                onClick={() => void toggleFullscreen()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-medium text-[#111827] shadow-[0_1px_4px_rgba(17,24,39,0.08)] hover:bg-[#E5E7EB] dark:bg-white/15 dark:text-white dark:shadow-none dark:hover:bg-white/25"
              >
                <Minimize2 className="h-4 w-4" />
                <span>{tr('Thoát', 'Exit')}</span>
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden py-2">
            {renderPhoneChassis(true)}
          </div>

          <div
            data-testid="phone-fullscreen-nav"
            className="relative z-20 flex w-full shrink-0 items-center justify-center gap-1 overflow-x-auto pt-2 sm:gap-2"
          >
            {renderNavControls(true)}
          </div>
        </div>
      )}

      {/* Screen Frame */}
      <div className="moon-card flex min-w-0 max-w-full flex-col items-center justify-start rounded-[28px] p-4 sm:p-6 lg:col-span-8">
        <div
          data-testid="phone-toolbar"
          className="relative z-20 mb-4 flex w-full shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-[#6B7280] dark:text-slate-400"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={
                wsConnected
                  ? 'font-medium text-[#15803D] dark:text-emerald-400'
                  : 'font-medium text-[#B45309] dark:text-amber-400'
              }
            >
              WebSocket: {wsConnected ? tr('Đã kết nối', 'Connected') : tr('Đang kết nối lại...', 'Reconnecting...')}
            </span>
            <span aria-hidden="true">·</span>
            <span>{runtimeLabel}</span>
            {vm.status === 'running' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[#0A66FF] dark:text-[#60A5FA]">
                  {effectiveMode.toUpperCase()} {clampFps(targetFps)}fps
                  {actualFps !== null && effectiveMode === 'jpg' ? ` (${actualFps})` : ''}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[#111827] dark:text-slate-200">{vm.displayId}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1 rounded-xl bg-[#F3F4F6] p-1 dark:bg-white/10">
            <button
              type="button"
              data-testid="phone-rotate-btn"
              aria-label={tr('Xoay màn hình dọc / ngang', 'Rotate portrait / landscape')}
              title={tr('Xoay dọc / ngang (90°)', 'Rotate portrait / landscape (90°)')}
              onClick={togglePortraitLandscape}
              className="rounded-lg p-1.5 hover:bg-white dark:hover:bg-white/15"
            >
              <RotateCw className="h-4 w-4 text-[#111827] dark:text-slate-200" />
            </button>
            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-black/10 dark:bg-white/15" />
            <button
              type="button"
              data-testid="phone-zoom-out"
              aria-label={tr('Thu nhỏ màn hình', 'Zoom out screen')}
              onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.1).toFixed(1))))}
              className="rounded-lg p-1.5 hover:bg-white dark:hover:bg-white/15"
            >
              <ZoomOut className="h-4 w-4 text-[#111827] dark:text-slate-200" />
            </button>
            <span
              data-testid="phone-zoom-value"
              className="w-11 text-center font-mono text-[11px] font-semibold tabular-nums text-[#111827] dark:text-white"
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              data-testid="phone-zoom-in"
              aria-label={tr('Phóng to màn hình', 'Zoom in screen')}
              onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(1))))}
              className="rounded-lg p-1.5 hover:bg-white dark:hover:bg-white/15"
            >
              <ZoomIn className="h-4 w-4 text-[#111827] dark:text-slate-200" />
            </button>
            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-black/10 dark:bg-white/15" />
            <button
              type="button"
              data-testid="phone-fullscreen-btn"
              aria-label={fullscreen ? tr('Thoát toàn màn hình', 'Exit fullscreen') : tr('Toàn màn hình', 'Fullscreen')}
              onClick={() => void toggleFullscreen()}
              className="rounded-lg p-1.5 hover:bg-white dark:hover:bg-white/15"
            >
              {fullscreen ? (
                <Minimize2 className="h-4 w-4 text-[#111827] dark:text-slate-200" />
              ) : (
                <Maximize2 className="h-4 w-4 text-[#111827] dark:text-slate-200" />
              )}
            </button>
          </div>
        </div>

        {/* Layout-safe device viewport: authentic everyday smartphone frame */}
        {!fullscreen && (
          <div className="relative z-0 flex min-w-0 max-w-full w-full justify-center overflow-x-auto px-2 pb-2">
            {renderPhoneChassis(false)}
          </div>
        )}

        {/* Hardware & Android Nav Controls — strictly below phone flow, zero overlap */}
        <div
          data-testid="phone-nav-controls"
          className="relative z-10 mt-5 flex w-full shrink-0 flex-wrap items-center justify-center gap-2"
        >
          {renderNavControls(false)}
        </div>

        {/* Transparent native IME bridge — never occupies screen space below the phone */}
        <textarea
          ref={imeRef}
          data-moon-ime="true"
          aria-label={tr('Cầu nối bàn phím thiết bị cho CloudPhone', 'Device keyboard bridge for CloudPhone')}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          tabIndex={kbdEnabled ? 0 : -1}
          onFocus={() => setScreenFocused(true)}
          onBlur={() => setScreenFocused(false)}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            composingRef.current = false;
            const txt = e.currentTarget.value;
            if (kbdEnabled && txt) {
              setLastKeyLabel(txt);
              onSendInput({ type: 'text', text: txt });
            }
            e.currentTarget.value = '';
          }}
          onChange={(e) => {
            if (!kbdEnabled || composingRef.current) return;
            const txt = e.target.value;
            if (txt) {
              setLastKeyLabel(txt);
              onSendInput({ type: 'text', text: txt });
              e.target.value = '';
            }
          }}
          className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0"
        />
      </div>

      {/* Right Control Rail */}
      <div className="min-w-0 max-w-full space-y-5 lg:col-span-4">
        {/* Session Telemetry */}
        <div className="moon-card rounded-[24px] p-5">
          <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
            {tr('Thông tin phiên điều khiển', 'Session Info')}
          </h3>
          <dl className="mt-3 space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-[#6B7280] dark:text-slate-400">Display ID</dt>
              <dd className="font-mono font-semibold text-[#111827] dark:text-white">{vm.displayId}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#6B7280] dark:text-slate-400">ADB Port</dt>
              <dd className="font-mono tabular-nums text-[#111827] dark:text-white">{vm.adbPort ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#6B7280] dark:text-slate-400">CPU / RAM</dt>
              <dd className="font-mono tabular-nums text-[#111827] dark:text-white">
                {vm.cpuCores}C · {vm.ramMb} MB
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#6B7280] dark:text-slate-400">{tr('Sự kiện gần nhất', 'Latest event')}</dt>
              <dd className="font-mono text-[#111827] dark:text-white">{lastCoords ?? '—'}</dd>
            </div>
          </dl>
          {lastAckMessage && (
            <p className="mt-3 rounded-xl bg-[#F5F5F7] px-3 py-2 text-[11px] text-[#4B5563] dark:bg-white/[0.05] dark:text-slate-300">
              {lastAckMessage}
            </p>
          )}
        </div>

        {/* Keyboard Control (Right Control Rail) */}
        <div className="moon-card rounded-[24px] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-[#111827] dark:text-white">
              <Keyboard className="h-4 w-4 text-[#0A66FF]" aria-hidden="true" />
              <span>{tr('Bàn phím (Keyboard)', 'Keyboard')}</span>
            </h3>
            <button
              type="button"
              aria-pressed={kbdEnabled}
              onClick={() => {
                const next = !kbdEnabled;
                setKbdEnabled(next);
                if (next) {
                  window.setTimeout(() => imeRef.current?.focus({ preventScroll: true }), 40);
                }
              }}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                kbdEnabled
                  ? 'bg-[#0A66FF] text-white'
                  : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
              }`}
            >
              {kbdEnabled ? tr('Đang BẬT', 'ON') : tr('TẮT', 'OFF')}
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5 text-[#4B5563] dark:text-slate-300">
              <input
                type="checkbox"
                checked={kbdGlobal}
                disabled={!kbdEnabled}
                onChange={(e) => setKbdGlobal(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#0A66FF]"
              />
              <span>{tr('Lắng nghe toàn cục', 'Global capture')}</span>
            </label>
            {kbdEnabled && (
              <button
                type="button"
                onClick={() => imeRef.current?.focus({ preventScroll: true })}
                className="rounded-lg bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-medium text-[#0A66FF] hover:bg-[#DBEAFE] dark:bg-[#0A66FF]/20 dark:text-[#60A5FA]"
              >
                {tr('Mở bàn phím', 'Open keyboard')}
              </button>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-[#6B7280] dark:text-slate-400">
            {tr(
              'Khi bật, chạm vào màn hình CloudPhone sẽ focus bàn phím thiết bị (Gboard/iOS) và hỗ trợ gõ tiếng Việt IME. Không chặn ô nhập liệu website.',
              'When enabled, tapping the CloudPhone screen focuses your device keyboard (Gboard/iOS) with full IME support. Website input fields are never blocked.',
            )}
            {lastKeyLabel ? tr(` Phím gần nhất: "${lastKeyLabel}"`, ` Last key: "${lastKeyLabel}"`) : ''}
          </p>
        </div>

        {/* Rotation, Phone Aspect Style, Shake, Vibration & Sensors */}
        <div className="moon-card rounded-[24px] p-5 space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-[#111827] dark:text-white">
                <RotateCw className="h-4 w-4 text-[#0A66FF]" aria-hidden="true" />
                <span>{tr('Xoay màn hình & Kiểu máy', 'Rotation & Display')}</span>
              </h3>
              <button
                type="button"
                onClick={rotateQuarterTurn}
                className="inline-flex items-center gap-1 rounded-lg bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-medium text-[#0A66FF] hover:bg-[#DBEAFE] dark:bg-[#0A66FF]/20 dark:text-[#60A5FA]"
              >
                <RotateCw className="h-3 w-3" />
                <span>90°</span>
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['portrait', tr('Dọc', 'Portrait'), RectangleVertical],
                  ['landscape', tr('Ngang', 'Landscape'), RectangleHorizontal],
                  ['auto', tr('Tự động', 'Auto'), Smartphone],
                ] as const
              ).map(([mode, label, Icon]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => triggerRotation(mode)}
                  className={`inline-flex items-center justify-center gap-1 rounded-xl py-1.5 text-xs font-medium transition-colors ${
                    rotation === mode
                      ? 'bg-[#0A66FF] text-white'
                      : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-[#6B7280] dark:text-slate-400">
                {tr('Kiểu màn hình', 'Screen Style')}
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['standard', tr('Phổ thông', 'Standard')],
                    ['modern', tr('Tràn viền', 'Modern')],
                    ['original', tr('Gốc', 'Original')],
                  ] as const
                ).map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAspectPreset(preset)}
                    className={`rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
                      aspectPreset === preset
                        ? 'bg-[#111827] text-white dark:bg-white dark:text-[#111827]'
                        : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                {(
                  [
                    ['contain', tr('Vừa khung (Fit)', 'Fit screen')],
                    ['cover', tr('Đầy màn (Fill)', 'Fill screen')],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setFitMode(mode)}
                    className={`rounded-xl py-1.5 text-[11px] font-medium transition-colors ${
                      fitMode === mode
                        ? 'bg-[#EFF6FF] text-[#0A66FF] ring-1 ring-[#0A66FF]/30 dark:bg-[#0A66FF]/20 dark:text-[#60A5FA]'
                        : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Expanded Shake Control */}
          <div className="space-y-2.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-[#111827] dark:text-white">
                <Smartphone className="h-3.5 w-3.5 text-[#0A66FF]" />
                <span>{tr('Lắc máy ảo (Shake)', 'Shake Device')}</span>
              </span>
              {shakeProgress && (
                <span className="font-mono text-[11px] font-semibold text-[#0A66FF]">
                  {shakeProgress.current}/{shakeProgress.total}
                </span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {([1, 3, 5, 10] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => triggerShakeSequence(cnt)}
                  className="rounded-xl bg-[#F3F4F6] py-1.5 text-[11px] font-medium text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
                >
                  {cnt === 1 ? tr('1 lần', '1×') : `×${cnt}`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                aria-label={tr('Số lần lắc tùy chỉnh', 'Custom shake count')}
                min={1}
                max={50}
                value={shakeCountInput}
                onChange={(e) => setShakeCountInput(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                className="w-16 rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-2.5 py-1.5 font-mono text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
              />
              <button
                type="button"
                onClick={() => triggerShakeSequence(shakeCountInput)}
                className="flex-1 rounded-xl bg-[#111827] py-1.5 text-[11px] font-medium text-white hover:bg-[#1F2937] dark:bg-[#0A66FF] dark:hover:bg-[#0052D6]"
              >
                {tr('Lắc tùy chỉnh', 'Custom shake')}
              </button>
              {shakeProgress && (
                <button
                  type="button"
                  onClick={stopShakeSequence}
                  className="rounded-xl bg-[#DC2626] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#B91C1C]"
                >
                  {tr('Dừng', 'Stop')}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div>
                <div className="flex justify-between text-[#6B7280] dark:text-slate-400">
                  <span>{tr('Cường độ', 'Intensity')}</span>
                  <span className="font-mono text-[#111827] dark:text-white">{shakeIntensity}/10</span>
                </div>
                <input
                  type="range"
                  aria-label={tr('Cường độ lắc', 'Shake intensity')}
                  min={1}
                  max={10}
                  value={shakeIntensity}
                  onChange={(e) => setShakeIntensity(Number(e.target.value))}
                  className="mt-1 w-full accent-[#0A66FF]"
                />
              </div>
              <div>
                <label htmlFor="shake-interval" className="block text-[#6B7280] dark:text-slate-400">
                  {tr('Giãn cách (ms)', 'Interval (ms)')}
                </label>
                <input
                  id="shake-interval"
                  type="number"
                  min={80}
                  max={5000}
                  step={20}
                  value={shakeIntervalMs}
                  onChange={(e) => setShakeIntervalMs(Math.max(80, Math.min(5000, Number(e.target.value) || 280)))}
                  className="mt-1 w-full rounded-lg border border-black/[0.12] bg-[#FAFAFB] px-2 py-1 font-mono text-[11px] text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Expanded Android VM Vibration Control */}
          <div className="space-y-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-[#111827] dark:text-white">
                <Vibrate className="h-3.5 w-3.5 text-[#0A66FF]" />
                <span>{tr('Rung máy ảo Android', 'Android VM Vibration')}</span>
              </span>
              <span className="text-[10px] text-[#6B7280] dark:text-slate-400">VM Vibration</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {([1, 3, 5] as const).map((rep) => (
                <button
                  key={rep}
                  type="button"
                  onClick={() => triggerVibrate(rep)}
                  className="rounded-xl bg-[#F3F4F6] py-1.5 text-[11px] font-medium text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
                >
                  {rep === 1 ? tr('1 lần', '1×') : `×${rep}`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                aria-label={tr('Thời lượng rung máy ảo (ms)', 'VM vibration duration (ms)')}
                min={50}
                max={10000}
                step={50}
                value={vibrateDurationMs}
                onChange={(e) => setVibrateDurationMs(Math.max(50, Math.min(10000, Number(e.target.value) || 300)))}
                className="w-20 rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-2.5 py-1.5 font-mono text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
              />
              <button
                type="button"
                onClick={() => triggerVibrate(1, vibrateDurationMs)}
                className="flex-1 rounded-xl bg-[#F3F4F6] py-1.5 text-[11px] font-medium text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
              >
                {tr(`Rung ${vibrateDurationMs}ms`, `Vibrate ${vibrateDurationMs}ms`)}
              </button>
            </div>
            <p className="text-[10px] leading-relaxed text-[#6B7280] dark:text-slate-400">
              {tr(
                'Gửi tín hiệu rung trực tiếp vào máy ảo Android (không làm rung điện thoại thật của bạn).',
                'Sends the vibration signal directly to the Android VM (does not vibrate your physical phone).',
              )}
            </p>
          </div>

          {/* Accelerometer */}
          <div className="space-y-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#374151] dark:text-slate-300">{tr('Gia tốc kế (m/s²)', 'Accelerometer (m/s²)')}</span>
              <span className="font-mono text-[#6B7280] dark:text-slate-400">
                {accelX.toFixed(1)}, {accelY.toFixed(1)}, {accelZ.toFixed(1)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="range"
                aria-label={tr('Gia tốc X', 'Acceleration X')}
                min={-20}
                max={20}
                step={0.5}
                value={accelX}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setAccelX(v);
                  onSendSensor({ action: 'accelerometer', x: v, y: accelY, z: accelZ });
                }}
                className="accent-[#0A66FF]"
              />
              <input
                type="range"
                aria-label={tr('Gia tốc Y', 'Acceleration Y')}
                min={-20}
                max={20}
                step={0.5}
                value={accelY}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setAccelY(v);
                  onSendSensor({ action: 'accelerometer', x: accelX, y: v, z: accelZ });
                }}
                className="accent-[#0A66FF]"
              />
              <input
                type="range"
                aria-label={tr('Gia tốc Z', 'Acceleration Z')}
                min={-20}
                max={20}
                step={0.5}
                value={accelZ}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setAccelZ(v);
                  onSendSensor({ action: 'accelerometer', x: accelX, y: accelY, z: v });
                }}
                className="accent-[#0A66FF]"
              />
            </div>
          </div>

          {/* Orientation */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#374151] dark:text-slate-300">{tr('Hướng (°)', 'Orientation (°)')}</span>
              <span className="font-mono text-[#6B7280] dark:text-slate-400">
                {azimuth} / {pitch} / {roll}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="range"
                aria-label="Azimuth"
                min={0}
                max={360}
                value={azimuth}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setAzimuth(v);
                  onSendSensor({ action: 'orientation', azimuth: v, pitch, roll });
                }}
                className="accent-[#0A66FF]"
              />
              <input
                type="range"
                aria-label="Pitch"
                min={-180}
                max={180}
                value={pitch}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setPitch(v);
                  onSendSensor({ action: 'orientation', azimuth, pitch: v, roll });
                }}
                className="accent-[#0A66FF]"
              />
              <input
                type="range"
                aria-label="Roll"
                min={-90}
                max={90}
                value={roll}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setRoll(v);
                  onSendSensor({ action: 'orientation', azimuth, pitch, roll: v });
                }}
                className="accent-[#0A66FF]"
              />
            </div>
          </div>
        </div>

        {/* Camera & Microphone Passthrough */}
        <div className="moon-card rounded-[24px] p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
            Camera &amp; Micro (Passthrough)
          </h3>
          <p className="text-[11px] leading-relaxed text-[#6B7280] dark:text-slate-400">
            {tr(
              'Chỉ xin quyền trình duyệt khi bạn bấm bật. Không ghi hình, không ghi âm và không lưu trữ.',
              'Browser permission is only requested when you turn it on. Nothing is recorded or stored.',
            )}
          </p>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between rounded-xl bg-[#F5F5F7] px-3 py-2 dark:bg-white/[0.04]">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#111827] dark:text-white">Camera</p>
                <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                  {mediaStatusLabel(camState)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void toggleCamera()}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium ${
                  camState === 'active'
                    ? 'bg-[#DC2626] text-white'
                    : 'bg-[#111827] text-white dark:bg-[#0A66FF]'
                }`}
              >
                {camState === 'active' ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                <span>{camState === 'active' ? tr('Tắt', 'Off') : tr('Bật', 'On')}</span>
              </button>
            </div>
            {camState === 'active' && (
              <video
                ref={videoRef}
                muted
                playsInline
                className="aspect-video w-full rounded-xl bg-black object-cover"
              />
            )}

            <div className="flex items-center justify-between rounded-xl bg-[#F5F5F7] px-3 py-2 dark:bg-white/[0.04]">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#111827] dark:text-white">Microphone</p>
                <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                  {mediaStatusLabel(micState)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void toggleMicrophone()}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium ${
                  micState === 'active'
                    ? 'bg-[#DC2626] text-white'
                    : 'bg-[#111827] text-white dark:bg-[#0A66FF]'
                }`}
              >
                {micState === 'active' ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                <span>{micState === 'active' ? tr('Tắt', 'Off') : tr('Bật', 'On')}</span>
              </button>
            </div>
            {micState === 'active' && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10">
                <div
                  className="h-full rounded-full bg-[#16A34A] transition-all duration-75"
                  style={{ width: `${micLevel}%` }}
                />
              </div>
            )}
          </div>
        </div>

        {/* Stream Quality, Mode (MJPEG/JPG) & FPS (24–120) */}
        <div className="moon-card rounded-[24px] p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
            {tr('Chất lượng & Chế độ stream', 'Stream quality & mode')}
          </h3>

          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-[#6B7280] dark:text-slate-400">
              {tr('Chế độ hình ảnh', 'Stream mode')}
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['auto', tr('Tự động', 'Auto')],
                  ['mjpeg', 'MJPEG'],
                  ['jpg', tr('Chụp JPG', 'JPG')],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStreamMode(key)}
                  className={`rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    streamMode === key
                      ? 'bg-[#0A66FF] text-white'
                      : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#6B7280] dark:text-slate-400">
                {tr('Giới hạn FPS (24–120)', 'Target FPS (24–120)')}
              </span>
              <span className="font-mono font-semibold text-[#111827] dark:text-white">
                {clampFps(targetFps)} FPS
              </span>
            </div>
            <input
              type="range"
              aria-label={tr('Chọn FPS từ 24 đến 120', 'Target FPS slider from 24 to 120')}
              min={24}
              max={120}
              step={1}
              value={clampFps(targetFps)}
              onChange={(e) => setTargetFps(clampFps(Number(e.target.value)))}
              className="w-full accent-[#0A66FF]"
            />
            <div className="grid grid-cols-5 gap-1">
              {([24, 30, 60, 90, 120] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTargetFps(preset)}
                  className={`rounded-lg py-1 font-mono text-[11px] font-medium transition-colors ${
                    clampFps(targetFps) === preset
                      ? 'bg-[#111827] text-white dark:bg-[#0A66FF]'
                      : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#6B7280] dark:text-slate-400">
              <span>
                {tr('Nguồn', 'Source')}:{' '}
                <strong className="font-mono text-[#111827] dark:text-white">
                  {frameSource && frameSource !== 'none' ? frameSource.toUpperCase() : '—'}
                </strong>
              </span>
              <span>
                {tr('Thực tế', 'Actual')}:{' '}
                <strong className="font-mono text-[#111827] dark:text-white">
                  {actualFps !== null ? `${actualFps} fps` : '—'}
                </strong>
              </span>
              <span>
                {tr('Độ trễ', 'Latency')}:{' '}
                <strong className="font-mono text-[#111827] dark:text-white">
                  {frameLatencyMs !== null ? `${frameLatencyMs} ms` : '—'}
                </strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            {(
              [
                ['auto', tr('Tự động', 'Auto')],
                ['high', tr('Cao (1080p)', 'High (1080p)')],
                ['balanced', tr('Cân bằng', 'Balanced')],
                ['saver', tr('Tiết kiệm', 'Data Saver')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setQuality(key)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                  quality === key
                    ? 'bg-[#111827] text-white dark:bg-[#0A66FF]'
                    : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
