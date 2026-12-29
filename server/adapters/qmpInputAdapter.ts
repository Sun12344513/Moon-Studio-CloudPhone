import fs from 'node:fs';
import net from 'node:net';

export const QMP_ABS_MAX = 32767;

export interface QmpCommandStep {
  execute: string;
  arguments?: Record<string, unknown>;
  delayAfterMs?: number;
}

export function clampNorm(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

export function mapNormToQmpAbs(value: number): number {
  return Math.round(clampNorm(value) * QMP_ABS_MAX);
}

export function mapKeyNameToQmpKeys(key: string): string[] | null {
  switch (key.toLowerCase()) {
    case 'back':
    case 'escape':
      return ['esc'];
    case 'home':
      return ['home'];
    case 'recents':
      return ['alt', 'tab'];
    case 'power':
      return ['power'];
    case 'vol_up':
      return ['volumeup'];
    case 'vol_down':
      return ['volumedown'];
    case 'enter':
      return ['ret'];
    case 'backspace':
      return ['backspace'];
    case 'tab':
      return ['tab'];
    case 'space':
      return ['spc'];
    case 'up':
      return ['up'];
    case 'down':
      return ['down'];
    case 'left':
      return ['left'];
    case 'right':
      return ['right'];
    default:
      return null;
  }
}

const SHIFTED_SYMBOL_MAP: Record<string, string> = {
  '!': '1',
  '@': '2',
  '#': '3',
  '$': '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
  '_': 'minus',
  '+': 'equal',
  '{': 'bracket_left',
  '}': 'bracket_right',
  '|': 'backslash',
  ':': 'semicolon',
  '"': 'apostrophe',
  '<': 'comma',
  '>': 'dot',
  '?': 'slash',
  '~': 'grave_accent',
};

const PLAIN_SYMBOL_MAP: Record<string, string> = {
  ' ': 'spc',
  '\n': 'ret',
  '\r': 'ret',
  '\t': 'tab',
  '-': 'minus',
  '=': 'equal',
  '[': 'bracket_left',
  ']': 'bracket_right',
  '\\': 'backslash',
  ';': 'semicolon',
  "'": 'apostrophe',
  ',': 'comma',
  '.': 'dot',
  '/': 'slash',
  '`': 'grave_accent',
};

export function mapCharToQmpKeys(ch: string): string[] | null {
  if (!ch || ch.length !== 1) return null;
  if (ch >= 'a' && ch <= 'z') return [ch];
  if (ch >= 'A' && ch <= 'Z') return ['shift', ch.toLowerCase()];
  if (ch >= '0' && ch <= '9') return [ch];
  if (PLAIN_SYMBOL_MAP[ch]) return [PLAIN_SYMBOL_MAP[ch]];
  if (SHIFTED_SYMBOL_MAP[ch]) return ['shift', SHIFTED_SYMBOL_MAP[ch]];
  return null;
}

export function buildQmpMoveStep(nx: number, ny: number, delayAfterMs = 25): QmpCommandStep {
  return {
    execute: 'input-send-event',
    arguments: {
      events: [
        { type: 'abs', data: { axis: 'x', value: mapNormToQmpAbs(nx) } },
        { type: 'abs', data: { axis: 'y', value: mapNormToQmpAbs(ny) } },
      ],
    },
    delayAfterMs,
  };
}

export function buildQmpButtonStep(down: boolean, delayAfterMs = 0): QmpCommandStep {
  return {
    execute: 'input-send-event',
    arguments: {
      events: [{ type: 'btn', data: { down, button: 'left' } }],
    },
    delayAfterMs,
  };
}

export function buildQmpSendKeyStep(qcodes: string[], holdTimeMs = 45, delayAfterMs = 15): QmpCommandStep {
  return {
    execute: 'send-key',
    arguments: {
      keys: qcodes.map((qcode) => ({ type: 'qcode', data: qcode })),
      'hold-time': holdTimeMs,
    },
    delayAfterMs,
  };
}

export function buildQmpTapSequence(nx: number, ny: number): QmpCommandStep[] {
  return [
    buildQmpMoveStep(nx, ny, 35),
    buildQmpButtonStep(true, 75),
    buildQmpButtonStep(false, 0),
  ];
}

export function buildQmpDoubleTapSequence(nx: number, ny: number): QmpCommandStep[] {
  return [
    buildQmpMoveStep(nx, ny, 30),
    buildQmpButtonStep(true, 60),
    buildQmpButtonStep(false, 80),
    buildQmpButtonStep(true, 60),
    buildQmpButtonStep(false, 0),
  ];
}

export function buildQmpLongPressSequence(nx: number, ny: number, durationMs = 600): QmpCommandStep[] {
  return [
    buildQmpMoveStep(nx, ny, 30),
    buildQmpButtonStep(true, Math.max(250, Math.min(1500, Math.round(durationMs)))),
    buildQmpButtonStep(false, 0),
  ];
}

export function buildQmpSwipeSequence(
  nx1: number,
  ny1: number,
  nx2: number,
  ny2: number,
  steps = 6,
  totalMs = 240,
): QmpCommandStep[] {
  const count = Math.max(2, Math.min(12, Math.round(steps)));
  const perStepMs = Math.max(15, Math.round(totalMs / count));
  const seq: QmpCommandStep[] = [
    buildQmpMoveStep(nx1, ny1, 25),
    buildQmpButtonStep(true, perStepMs),
  ];
  for (let i = 1; i <= count; i++) {
    const t = i / count;
    const x = nx1 + (nx2 - nx1) * t;
    const y = ny1 + (ny2 - ny1) * t;
    seq.push(buildQmpMoveStep(x, y, perStepMs));
  }
  seq.push(buildQmpButtonStep(false, 0));
  return seq;
}

const socketQueues = new Map<string, Promise<boolean>>();

function executeQmpSequence(
  socketPath: string,
  commands: QmpCommandStep[],
  timeoutMs = 3000,
): Promise<boolean> {
  if (!socketPath || commands.length === 0 || !fs.existsSync(socketPath)) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    let raw = '';
    let phase: 'greeting' | 'caps' | 'cmd' = 'greeting';
    let idx = 0;
    let waitingDelay = false;
    let anyFailed = false;
    const socket = net.createConnection(socketPath);

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        // Ignore close errors
      }
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.on('error', () => finish(false));

    const sendNext = () => {
      if (settled) return;
      if (idx >= commands.length) {
        finish(!anyFailed);
        return;
      }
      const step = commands[idx];
      phase = 'cmd';
      raw = '';
      const payload = step.arguments
        ? { execute: step.execute, arguments: step.arguments }
        : { execute: step.execute };
      socket.write(`${JSON.stringify(payload)}\n`);
    };

    socket.on('data', (chunk) => {
      if (settled || waitingDelay) return;
      raw += chunk.toString('utf8');
      if (phase === 'greeting' && raw.includes('"QMP"')) {
        phase = 'caps';
        raw = '';
        socket.write(`${JSON.stringify({ execute: 'qmp_capabilities' })}\n`);
      } else if (phase === 'caps' && (raw.includes('"return"') || raw.includes('"error"'))) {
        if (raw.includes('"error"')) {
          finish(false);
          return;
        }
        sendNext();
      } else if (phase === 'cmd' && (raw.includes('"return"') || raw.includes('"error"'))) {
        if (raw.includes('"error"')) {
          anyFailed = true;
        }
        const delayMs = commands[idx]?.delayAfterMs ?? 0;
        idx += 1;
        if (delayMs > 0 && idx < commands.length) {
          waitingDelay = true;
          setTimeout(() => {
            waitingDelay = false;
            sendNext();
          }, delayMs);
        } else {
          sendNext();
        }
      }
    });
  });
}

export function enqueueQmpSequence(
  socketPath: string,
  commands: QmpCommandStep[],
  timeoutMs = 3500,
): Promise<boolean> {
  const prev = socketQueues.get(socketPath) || Promise.resolve(true);
  const next = prev
    .catch(() => false)
    .then(() => executeQmpSequence(socketPath, commands, timeoutMs));
  socketQueues.set(socketPath, next);
  next.finally(() => {
    if (socketQueues.get(socketPath) === next) {
      socketQueues.delete(socketPath);
    }
  });
  return next;
}

export function sendQmpTap(socketPath: string, nx: number, ny: number): Promise<boolean> {
  return enqueueQmpSequence(socketPath, buildQmpTapSequence(nx, ny));
}

export function sendQmpDoubleTap(socketPath: string, nx: number, ny: number): Promise<boolean> {
  return enqueueQmpSequence(socketPath, buildQmpDoubleTapSequence(nx, ny));
}

export function sendQmpLongPress(socketPath: string, nx: number, ny: number): Promise<boolean> {
  return enqueueQmpSequence(socketPath, buildQmpLongPressSequence(nx, ny));
}

export function sendQmpSwipe(
  socketPath: string,
  nx1: number,
  ny1: number,
  nx2: number,
  ny2: number,
): Promise<boolean> {
  return enqueueQmpSequence(socketPath, buildQmpSwipeSequence(nx1, ny1, nx2, ny2));
}

export function sendQmpKey(socketPath: string, keyName: string): Promise<boolean> {
  const qcodes = mapKeyNameToQmpKeys(keyName);
  if (!qcodes) return Promise.resolve(false);
  return enqueueQmpSequence(socketPath, [buildQmpSendKeyStep(qcodes, 60, 0)]);
}

export function sendQmpText(socketPath: string, text: string): Promise<boolean> {
  const steps: QmpCommandStep[] = [];
  for (const ch of text.slice(0, 64)) {
    const qcodes = mapCharToQmpKeys(ch);
    if (qcodes) {
      steps.push(buildQmpSendKeyStep(qcodes, 25, 18));
    }
  }
  if (steps.length === 0) return Promise.resolve(false);
  return enqueueQmpSequence(socketPath, steps, 4500);
}
