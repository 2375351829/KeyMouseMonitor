/**
 * Win32 采集线程：Raw Input 键鼠 + 前台窗口 + 空闲检测。
 * 运行在 worker_threads 中，使用 koffi 直接调用 Win32，不依赖任何原生插件。
 * 只做字段提取与批量化，不写数据库。
 */
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import type {
  CollectorEvent,
  CollectorToMain,
  KeyboardDeviceInfo,
  MainToCollector,
  MacroStep,
} from '../../shared/types';
import { parseRawInput } from '../services/rawInput';

const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');

const POINT = koffi.struct('KMM_POINT', { x: 'int32_t', y: 'int32_t' });
const MSG = koffi.struct('KMM_MSG', {
  hwnd: 'void*',
  message: 'uint32_t',
  wParam: 'uintptr_t',
  lParam: 'intptr_t',
  time: 'uint32_t',
  pt: POINT,
  lPrivate: 'uint32_t',
});
const LASTINPUTINFO = koffi.struct('KMM_LASTINPUTINFO', { cbSize: 'uint32_t', dwTime: 'uint32_t' });
const RAWINPUTDEVICE = koffi.struct('KMM_RAWINPUTDEVICE', {
  usUsagePage: 'uint16_t',
  usUsage: 'uint16_t',
  dwFlags: 'uint32_t',
  hwndTarget: 'void*',
});
const RAWINPUTDEVICELIST = koffi.struct('KMM_RAWINPUTDEVICELIST', {
  hDevice: 'void*',
  dwType: 'uint32_t',
});
const RID_DEVICE_INFO = koffi.struct('KMM_RID_DEVICE_INFO', {
  cbSize: 'uint32_t',
  dwType: 'uint32_t',
  dwKeyboardType: 'uint32_t',
  dwKeyboardSubType: 'uint32_t',
  dwKeyboardMode: 'uint32_t',
  dwNumberOfFunctionKeys: 'uint32_t',
  dwNumberOfIndicators: 'uint32_t',
  dwNumberOfKeysTotal: 'uint32_t',
});
const RAWINPUTHEADER = koffi.struct('KMM_RAWINPUTHEADER', {
  dwType: 'uint32_t',
  dwSize: 'uint32_t',
  hDevice: 'void*',
  wParam: 'uintptr_t',
});
const KBDLLHOOKSTRUCT = koffi.struct('KMM_KBDLLHOOKSTRUCT', {
  vkCode: 'uint32_t',
  scanCode: 'uint32_t',
  flags: 'uint32_t',
  time: 'uint32_t',
  dwExtraInfo: 'uintptr_t',
});
const KeyboardProc = koffi.proto(
  'intptr_t __stdcall KMM_KeyboardProc(int32_t nCode, uintptr_t wParam, intptr_t lParam)',
);

const CreateWindowExW = user32.func(
  'void* __stdcall CreateWindowExW(uint32_t, str16, str16, uint32_t, int32_t, int32_t, int32_t, int32_t, void*, void*, void*, void*)',
);
const DestroyWindow = user32.func('bool __stdcall DestroyWindow(void*)');
const GetModuleHandleW = kernel32.func('void* __stdcall GetModuleHandleW(str16)');
const RegisterRawInputDevices = user32.func(
  'bool __stdcall RegisterRawInputDevices(KMM_RAWINPUTDEVICE* pRawInputDevices, uint32_t uiNumDevices, uint32_t cbSize)',
);
const GetRawInputData = user32.func(
  'uint32_t __stdcall GetRawInputData(void* hRawInput, uint32_t uiCommand, void* pData, uint32_t* pcbSize, uint32_t cbSizeHeader)',
);
const GetRawInputDeviceList = user32.func(
  'uint32_t __stdcall GetRawInputDeviceList(void* pRawInputDeviceList, uint32_t* puiNumDevices, uint32_t cbSize)',
);
const GetRawInputDeviceInfoW = user32.func(
  'intptr_t __stdcall GetRawInputDeviceInfoW(void* hDevice, uint32_t uiCommand, void* pData, uint32_t* pcbSize)',
);
const PeekMessageW = user32.func(
  'bool __stdcall PeekMessageW(KMM_MSG* lpMsg, void* hWnd, uint32_t wMsgFilterMin, uint32_t wMsgFilterMax, uint32_t wRemoveMsg)',
);
const GetForegroundWindow = user32.func('void* __stdcall GetForegroundWindow()');
const GetWindowTextW = user32.func('int32_t __stdcall GetWindowTextW(void* hWnd, void* lpString, int32_t nMaxCount)');
const GetWindowThreadProcessId = user32.func(
  'uint32_t __stdcall GetWindowThreadProcessId(void* hWnd, uint32_t* lpdwProcessId)',
);
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(KMM_POINT* lpPoint)');
const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int32_t vKey)');
const GetLastInputInfo = user32.func('bool __stdcall GetLastInputInfo(KMM_LASTINPUTINFO* plii)');
const OpenProcess = kernel32.func('void* __stdcall OpenProcess(uint32_t dwDesiredAccess, bool bInheritHandle, uint32_t dwProcessId)');
const QueryFullProcessImageNameW = kernel32.func(
  'bool __stdcall QueryFullProcessImageNameW(void* hProcess, uint32_t dwFlags, void* lpExeName, uint32_t* lpdwSize)',
);
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void* hObject)');
const GetTickCount64 = kernel32.func('uint64_t __stdcall GetTickCount64()');
const Sleep = kernel32.func('void __stdcall Sleep(uint32_t dwMilliseconds)');
const SetWindowsHookExW = user32.func(
  'void* __stdcall SetWindowsHookExW(int32_t idHook, KMM_KeyboardProc* lpfn, void* hmod, uint32_t dwThreadId)',
);
const UnhookWindowsHookEx = user32.func('bool __stdcall UnhookWindowsHookEx(void* hhk)');
const CallNextHookEx = user32.func(
  'intptr_t __stdcall CallNextHookEx(void* hhk, int32_t nCode, uintptr_t wParam, intptr_t lParam)',
);
const keybd_event = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');

const WM_INPUT = 0x00ff;
const RID_INPUT = 0x10000003;
const RIDI_DEVICENAME = 0x20000007;
const RIDI_DEVICEINFO = 0x2000000b;
const RIDEV_INPUTSINK = 0x00000100;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const HEADER_SIZE = koffi.sizeof(RAWINPUTHEADER);
const DEVICE_REFRESH_MS = 8000;

interface MacroRun {
  steps: MacroStep[];
  index: number;
  due: number;
}

let running = true;
let hwnd: any = null;
let hInstance: any = null;
let hookHandle: any = null;
let hookProc: any = null;
let mappings: Record<number, number[]> = {};
/** 录入拦截模式：吞掉所有真实按键并回传，用于「按行录入键位」避免触发系统功能 */
let captureMode = false;
let macros: Record<number, MacroStep[]> = {};
let allowInjectedMapping = false;
let idleThresholdSec = 300;
let wasIdle = false;
let lastForeground = '';
let pending: CollectorEvent[] = [];
let lastFlush = Date.now();
let lastCursor = { x: 0, y: 0 };
let pendingMoveDistance = 0;
let msgPtr: any = null;
let loopTimer: NodeJS.Timeout | null = null;
let lastForegroundPoll = 0;
let lastIdlePoll = 0;
let lastDevicePoll = 0;

const macroQueue: MacroRun[] = [];
/** 触发键按住期间的冷却截止时间，避免系统自动重复刷屏；抬起会立即清除。 */
const macroHold = new Map<number, number>();
/** hDevice 地址（字符串 BigInt）→ 设备 id */
const handleToDevice = new Map<string, string>();
let deviceSignature = '';
let devices: KeyboardDeviceInfo[] = [];

function send(message: CollectorToMain): void {
  parentPort?.postMessage(message);
}

function hookCallback(nCode: number, wParam: any, lParam: any): any {
  if (nCode < 0) return CallNextHookEx(hookHandle, nCode, wParam, lParam);
  try {
    const info = koffi.decode(lParam, KBDLLHOOKSTRUCT) as {
      vkCode: number;
      scanCode: number;
      flags: number;
    };
    // 录入拦截：所有按键（含媒体键）都不传给系统，仅回传 UI；注入事件也一并吞掉
    if (captureMode) {
      const captureVk = Number(info.vkCode);
      const captureMessage = Number(wParam);
      if (captureMessage === 0x0100 || captureMessage === 0x0104) {
        const shifted = (Number(GetAsyncKeyState(0x10)) & 0x8000) !== 0;
        send({ type: 'capture-key', vk: captureVk, shifted, ms: Date.now() });
      }
      return 1;
    }
    // LLKHF_INJECTED：默认放行注入事件避免递归；--map-test 时允许映射注入键用于自动化验证
    if ((info.flags & 0x10) && !allowInjectedMapping) {
      return CallNextHookEx(hookHandle, nCode, wParam, lParam);
    }
    const vk = Number(info.vkCode);
    const message = Number(wParam);
    const isDown = message === 0x0100 || message === 0x0104;

    const macro = macros[vk];
    if (macro && macro.length > 0) {
      if (isDown) {
        const until = macroHold.get(vk) ?? 0;
        if (Date.now() >= until) {
          // 1.2s 冷却兜底：即使系统漏发 keyup，也不会永久卡死触发
          macroHold.set(vk, Date.now() + 1200);
          console.log(`[collector] macro trigger vk=${vk} steps=${macro.length}`);
          enqueueMacro(macro);
        }
      } else {
        macroHold.delete(vk);
      }
      return 1;
    }

    const targets = mappings[vk];
    if (!targets || targets.length === 0) {
      return CallNextHookEx(hookHandle, nCode, wParam, lParam);
    }
    if (isDown) {
      // 组合键按顺序按下、逆序抬起，避免修饰键残留
      for (const key of targets) keybd_event(key, 0, 0, 0);
      for (let i = targets.length - 1; i >= 0; i--) keybd_event(targets[i], 0, 0x0002, 0);
      const ms = Date.now();
      for (const key of targets) send({ type: 'keydown', vk: key, deviceId: '', ms });
    }
    return 1;
  } catch {
    return CallNextHookEx(hookHandle, nCode, wParam, lParam);
  }
}

function installHook(): void {
  if (hookHandle) return;
  try {
    hookProc = koffi.register(hookCallback, koffi.pointer(KeyboardProc));
    hookHandle = SetWindowsHookExW(13, hookProc, hInstance, 0);
    if (!hookHandle) {
      koffi.unregister(hookProc);
      hookProc = null;
      send({ type: 'status', ok: false, message: '按键映射钩子安装失败' });
    } else {
      send({ type: 'status', ok: true, message: '按键映射钩子已启用' });
    }
  } catch (err) {
    hookHandle = null;
    if (hookProc) {
      try {
        koffi.unregister(hookProc);
      } catch {
        /* ignore */
      }
      hookProc = null;
    }
    send({ type: 'status', ok: false, message: `按键映射钩子异常：${String(err)}` });
  }
}

function uninstallHook(): void {
  if (hookHandle) {
    try {
      UnhookWindowsHookEx(hookHandle);
    } catch {
      /* ignore */
    }
    hookHandle = null;
  }
  if (hookProc) {
    try {
      koffi.unregister(hookProc);
    } catch {
      /* ignore */
    }
    hookProc = null;
  }
}

function updateHook(): void {
  const hasWork =
    captureMode || Object.keys(mappings).length > 0 || Object.keys(macros).length > 0;
  if (hasWork) installHook();
  else uninstallHook();
}

function enqueueMacro(steps: MacroStep[]): void {
  if (!steps.length) return;
  const firstDelay = Math.max(0, Number(steps[0].delayMs) || 0);
  macroQueue.push({ steps, index: 0, due: Date.now() + firstDelay });
}

/** 每 5ms 由采集循环驱动，按步骤延时注入，不在 Hook 回调里阻塞。 */
function processMacros(): void {
  if (macroQueue.length === 0) return;
  const now = Date.now();
  for (let qi = 0; qi < macroQueue.length; ) {
    const run = macroQueue[qi];
    while (run.index < run.steps.length && now >= run.due) {
      const step = run.steps[run.index];
      const vk = step.vk & 0xff;
      if (step.action === 'down') {
        keybd_event(vk, 0, 0, 0);
        send({ type: 'keydown', vk, deviceId: '', ms: Date.now() });
      } else if (step.action === 'up') {
        keybd_event(vk, 0, 0x0002, 0);
      } else {
        keybd_event(vk, 0, 0, 0);
        keybd_event(vk, 0, 0x0002, 0);
        send({ type: 'keydown', vk, deviceId: '', ms: Date.now() });
      }
      run.index++;
      if (run.index < run.steps.length) {
        const nextDelay = Math.max(0, Number(run.steps[run.index].delayMs) || 0);
        run.due = Date.now() + nextDelay;
      }
    }
    if (run.index >= run.steps.length) macroQueue.splice(qi, 1);
    else qi++;
  }
}

function flush(force = false): void {
  const now = Date.now();
  const due = force || now - lastFlush >= 200 || pending.length >= 200;
  if (!due) return;
  if (pendingMoveDistance > 0) {
    pending.push({
      kind: 'move',
      distance: pendingMoveDistance,
      x: lastCursor.x,
      y: lastCursor.y,
      ts: Math.floor(now / 1000),
    });
    pendingMoveDistance = 0;
  }
  if (pending.length === 0) {
    lastFlush = now;
    return;
  }
  const events = pending;
  pending = [];
  lastFlush = now;
  send({ type: 'events', events });
}

function readCursor(): { x: number; y: number } {
  const point = Buffer.alloc(8);
  try {
    if (GetCursorPos(point)) {
      lastCursor = { x: point.readInt32LE(0), y: point.readInt32LE(4) };
    }
  } catch {
    /* ignore */
  }
  return lastCursor;
}

const VENDOR_NAMES: Record<string, string> = {
  '046D': '罗技',
  '045E': '微软',
  '1532': '雷蛇',
  '1B1C': '美商海盗船',
  '3434': 'Keychron',
  '0B05': '华硕',
  '17AA': '联想',
  '17EF': '联想',
  '04F2': '东芝',
  '05AC': 'Apple',
  '0951': '金士顿',
  '258A': '通用方案键盘',
  '1A2C': '富德',
  '04D9': 'Holtek',
  '0C45': 'SONiX',
  '320F': '雷柏',
  '24AE': 'Rapoo',
  '1038': '赛睿',
  '1E7D': '冰豹',
  '1462': '微星',
  '1043': '宜丽客',
};

function readDeviceName(handle: any): string {
  try {
    const size = Buffer.alloc(4);
    GetRawInputDeviceInfoW(handle, RIDI_DEVICENAME, null, size);
    const chars = size.readUInt32LE(0);
    if (!chars || chars > 4096) return '';
    const buffer = Buffer.alloc(chars * 2 + 2);
    size.writeUInt32LE(chars + 1);
    const result = GetRawInputDeviceInfoW(handle, RIDI_DEVICENAME, buffer, size);
    if (result < 0) return '';
    return buffer.toString('utf16le', 0, result * 2).replace(/\0[\s\S]*$/, '');
  } catch {
    return '';
  }
}

function readKeyCount(handle: any): number {
  try {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(koffi.sizeof(RID_DEVICE_INFO));
    const buffer = koffi.alloc(RID_DEVICE_INFO, 1);
    const result = GetRawInputDeviceInfoW(handle, RIDI_DEVICEINFO, buffer, size);
    if (result < 0) return 0;
    const info = koffi.decode(buffer, RID_DEVICE_INFO) as { dwType: number; dwNumberOfKeysTotal: number };
    return info.dwType === 1 ? Number(info.dwNumberOfKeysTotal) || 0 : 0;
  } catch {
    return 0;
  }
}

function describeDevice(rawPath: string, keyCount: number): KeyboardDeviceInfo {
  const id = rawPath.replace(/^\\\\\?\\/, '');
  const vidMatch = /VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})/i.exec(id);
  const vid = vidMatch ? vidMatch[1].toUpperCase() : '';
  const pid = vidMatch ? vidMatch[2].toUpperCase() : '';
  const isLaptop = /ACPI|PNP0303|PNP030B|i8042/i.test(id);
  const collection = /Col(\d+)/i.exec(id)?.[1] || '';

  let name = '键盘';
  if (isLaptop) name = '笔记本内置键盘';
  else if (/TencentMyAppsHidBus|Tencent/i.test(id)) name = '应用宝虚拟键盘';
  else if (/RDP_|Root#RDP/i.test(id)) name = '远程桌面键盘';
  else if (vid && VENDOR_NAMES[vid]) name = `${VENDOR_NAMES[vid]} 键盘`;
  else if (vid) name = '外接键盘';

  const product = collection ? `接口 ${collection}` : '';
  const label = vid && pid ? `${name}（${vid}:${pid}${product ? ` · ${product}` : ''}）` : name;
  return {
    id,
    name: label,
    vendor: vid ? VENDOR_NAMES[vid] || '' : '',
    product,
    vid,
    pid,
    isLaptop,
    keyCount,
    connected: true,
  };
}

/** 枚举 Raw Input 键盘设备；hDevice 句柄只在本次运行有效，因此维护地址→路径映射。 */
function refreshDevices(force = false): void {
  const now = Date.now();
  if (!force && now - lastDevicePoll < DEVICE_REFRESH_MS) return;
  lastDevicePoll = now;
  try {
    const count = Buffer.alloc(4);
    if (Number(GetRawInputDeviceList(null, count, koffi.sizeof(RAWINPUTDEVICELIST))) !== 0) return;
    const total = count.readUInt32LE(0);
    if (!total || total > 512) return;
    const list = koffi.alloc(RAWINPUTDEVICELIST, total);
    if (Number(GetRawInputDeviceList(list, count, koffi.sizeof(RAWINPUTDEVICELIST))) === 0xffffffff) return;
    const items = koffi.decode(list, RAWINPUTDEVICELIST, total) as Array<{ hDevice: any; dwType: number }>;
    const nextHandles = new Map<string, string>();
    const nextDevices: KeyboardDeviceInfo[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      if (Number(item.dwType) !== 1) continue;
      const address = koffi.address(item.hDevice).toString(16);
      const devicePath = readDeviceName(item.hDevice);
      if (!devicePath) continue;
      const info = describeDevice(devicePath, readKeyCount(item.hDevice));
      nextHandles.set(address, info.id);
      if (seen.has(info.id)) continue;
      seen.add(info.id);
      nextDevices.push(info);
    }
    handleToDevice.clear();
    for (const [address, id] of nextHandles) handleToDevice.set(address, id);
    devices = nextDevices;
    const signature = nextDevices.map((d) => `${d.id}:${d.keyCount}`).sort().join('|');
    if (force || signature !== deviceSignature) {
      deviceSignature = signature;
      send({ type: 'devices', devices });
    }
  } catch (err) {
    console.error('[collector] device refresh failed', err);
  }
}

function deviceIdOfHandle(handle: string): string {
  return handleToDevice.get(handle) || '';
}

/** 当前按住的修饰键（左右分开），用于实时键盘在页面订阅较晚时补亮 Shift/Ctrl/Alt/Win。 */
const MODIFIER_VKS = [0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0x5b, 0x5c];
function heldModifierVks(): number[] {
  const held: number[] = [];
  for (const vk of MODIFIER_VKS) {
    try {
      if ((Number(GetAsyncKeyState(vk)) & 0x8000) !== 0) held.push(vk);
    } catch {
      /* 单次查询失败不影响按键推送 */
    }
  }
  return held;
}

function decodeUtf16(buffer: Buffer, length: number): string {
  const end = Math.max(0, Math.min(length * 2, buffer.length));
  return buffer.toString('utf16le', 0, end).replace(/\0.*$/, '').trim();
}

function currentProcessExe(pid: number): string {
  try {
    const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (!handle) return '';
    try {
      const buffer = Buffer.alloc(1024 * 2);
      const size = Buffer.alloc(4);
      size.writeUInt32LE(1024, 0);
      if (!QueryFullProcessImageNameW(handle, 0, buffer, size)) return '';
      const len = size.readUInt32LE(0);
      const full = decodeUtf16(buffer, len);
      return path.win32.basename(full, '.exe').toLowerCase();
    } finally {
      CloseHandle(handle);
    }
  } catch {
    return '';
  }
}

function pollForeground(): void {
  try {
    const fg = GetForegroundWindow();
    if (!fg) return;
    const titleBuffer = Buffer.alloc(1024 * 2);
    const titleLen = GetWindowTextW(fg, titleBuffer, 1024);
    const title = decodeUtf16(titleBuffer, Number(titleLen) || 0);
    const pidBuffer = Buffer.alloc(4);
    GetWindowThreadProcessId(fg, pidBuffer);
    const pid = pidBuffer.readUInt32LE(0);
    const exe = currentProcessExe(pid);
    const key = `${exe}|${title}`;
    if (key !== lastForeground) {
      lastForeground = key;
      const ts = Math.floor(Date.now() / 1000);
      pending.push({ kind: 'foreground', exe, title, ts });
    }
  } catch (err) {
    console.error('[collector] foreground failed', err);
  }
}

function pollIdle(): void {
  try {
    const info = Buffer.alloc(8);
    info.writeUInt32LE(8, 0);
    if (!GetLastInputInfo(info)) return;
    const lastInput = info.readUInt32LE(4);
    const tick = Number(GetTickCount64());
    const idleSec = Math.max(0, Math.floor((tick - lastInput) / 1000));
    const idle = idleSec >= idleThresholdSec;
    if (idle !== wasIdle) {
      wasIdle = idle;
      pending.push({ kind: 'idle', idle, idleSec, ts: Math.floor(Date.now() / 1000) });
    }
  } catch (err) {
    console.error('[collector] idle failed', err);
  }
}

function handleRawInput(lParam: any): void {
  try {
    const sizeBuffer = Buffer.alloc(4);
    GetRawInputData(lParam, RID_INPUT, null, sizeBuffer, HEADER_SIZE);
    const size = sizeBuffer.readUInt32LE(0);
    if (!size || size > 1024 * 64) return;
    const data = Buffer.alloc(size);
    const result = GetRawInputData(lParam, RID_INPUT, data, sizeBuffer, HEADER_SIZE);
    if (result === 0xffffffff || result === 0) return;

    const cursor = readCursor();
    const ts = Math.floor(Date.now() / 1000);
    let deviceId = '';
    try {
      // RAWINPUTHEADER: dwType(0) dwSize(4) hDevice(8) wParam(16)
      if (data.length >= 16) deviceId = deviceIdOfHandle(data.readBigUInt64LE(8).toString(16));
    } catch {
      /* 指针读取失败时按未知设备处理 */
    }
    const parsed = parseRawInput(data, HEADER_SIZE, cursor, ts, deviceId);
    for (const event of parsed) {
      if (event.kind === 'move') pendingMoveDistance += event.distance;
      else {
        pending.push(event);
        // 实时高亮走独立通道，避免等待 200ms 批量落库节流；按下与抬起都推送，按住状态由前端维持
        if (event.kind === 'key') {
          send({
            type: event.down === false ? 'keyup' : 'keydown',
            vk: event.vk,
            deviceId,
            ms: Date.now(),
            modVks: event.down === false ? undefined : heldModifierVks(),
          });
        }
      }
    }
  } catch (err) {
    console.error('[collector] raw input failed', err);
  }
}

function tick(): void {
  if (!running) return;
  try {
    let drained = 0;
    while (drained < 200 && PeekMessageW(msgPtr, null, 0, 0, 1)) {
      const decoded = koffi.decode(msgPtr, MSG) as { message: number; lParam: any };
      if (decoded.message === WM_INPUT) handleRawInput(decoded.lParam);
      drained++;
    }
    const now = Date.now();
    if (now - lastForegroundPoll >= 500) {
      lastForegroundPoll = now;
      pollForeground();
    }
    if (now - lastIdlePoll >= 5000) {
      lastIdlePoll = now;
      pollIdle();
    }
    processMacros();
    refreshDevices();
    flush();
  } catch (err) {
    console.error('[collector] tick failed', err);
  }
}

function startLoop(): void {
  if (loopTimer) return;
  msgPtr = koffi.alloc(MSG, 1);
  loopTimer = setInterval(tick, 5);
}

function stopLoop(): void {
  if (loopTimer) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
  flush(true);
  uninstallHook();
  if (hwnd) {
    try {
      DestroyWindow(hwnd);
    } catch {
      /* ignore */
    }
    hwnd = null;
  }
}

function start(): void {
  try {
    hInstance = GetModuleHandleW(null);
    hwnd = CreateWindowExW(0, 'STATIC', 'KmmRawInput', 0, 0, 0, 0, 0, null, null, hInstance, null);
    if (!hwnd) {
      send({ type: 'status', ok: false, message: 'CreateWindowExW 失败' });
      return;
    }
    const devices = [
      { usUsagePage: 1, usUsage: 6, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
      { usUsagePage: 1, usUsage: 2, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
    ];
    const ok = RegisterRawInputDevices(devices, 2, koffi.sizeof(RAWINPUTDEVICE));
    if (!ok) {
      send({ type: 'status', ok: false, message: 'RegisterRawInputDevices 失败' });
      return;
    }
    send({ type: 'status', ok: true, message: 'Raw Input 已注册', hwnd: String(hwnd) });
    refreshDevices(true);
    send({ type: 'ready' });
    startLoop();
  } catch (err) {
    send({ type: 'status', ok: false, message: `采集线程异常：${String(err)}` });
  }
}

parentPort?.on('message', (message: MainToCollector) => {
  if (message.type === 'stop') {
    running = false;
    stopLoop();
  } else if (message.type === 'config') {
    idleThresholdSec = Math.max(30, Number(message.idleThresholdSec) || 300);
    allowInjectedMapping = !!message.allowInjectedMapping;
  } else if (message.type === 'mapping') {
    mappings = message.mappings || {};
    macros = message.macros || {};
    console.log(
      `[collector] mappings=${Object.keys(mappings).length} macros=${Object.keys(macros).length}`,
    );
    updateHook();
  } else if (message.type === 'capture-mode') {
    captureMode = !!message.enabled;
    updateHook();
    console.log(`[collector] capture-mode=${captureMode}`);
  } else if (message.type === 'macro-test') {
    enqueueMacro(message.steps || []);
  }
});

start();
