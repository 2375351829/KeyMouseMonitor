/**
 * 系统按键开关：Windows 11 的「PrtSc 打开截图」由系统级热键处理，
 * 低层键盘钩子拦不住，录入键位时需要临时关闭，结束后恢复原状态。
 */
import { execFile } from 'node:child_process';

const KEY_PATH = 'HKCU\\Control Panel\\Keyboard';
const VALUE = 'PrintScreenKeyForSnippingEnabled';

/** 进入录入前读取到的原始值：undefined=尚未记录；null=值不存在（系统默认开启） */
let original: string | null | undefined;

function run(args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      args,
      { windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        resolve({ code: error ? 1 : 0, stdout: stdout ?? '' });
      },
    );
  });
}

/** 读取当前设置："1" 开启、"0" 关闭、null 值不存在（默认开启） */
export async function readPrtscSetting(): Promise<string | null> {
  const result = await run(['query', KEY_PATH, '/v', VALUE]);
  if (result.code !== 0) return null;
  const match = result.stdout.match(/REG_DWORD\s+0x([0-9a-f]+)/i);
  return match ? String(parseInt(match[1], 16)) : null;
}

/** 临时关闭 PrtSc 截图开关（记录原值，供 restore 还原） */
export async function suspendPrtsc(): Promise<{
  ok: boolean;
  changed: boolean;
  previous: string | null;
}> {
  const previous = await readPrtscSetting();
  if (original === undefined) original = previous;
  if (previous === '0') return { ok: true, changed: false, previous };
  const result = await run(['add', KEY_PATH, '/v', VALUE, '/t', 'REG_DWORD', '/d', '0', '/f']);
  return { ok: result.code === 0, changed: result.code === 0, previous };
}

/** 把 PrtSc 截图开关恢复成录入前的状态；值原本不存在时删除该值恢复默认 */
export async function restorePrtsc(): Promise<{ ok: boolean; restored: boolean }> {
  if (original === undefined) return { ok: true, restored: false };
  const previous = original;
  original = undefined;
  if (previous === null) {
    await run(['delete', KEY_PATH, '/v', VALUE, '/f']);
    return { ok: true, restored: true };
  }
  if (previous === '0') return { ok: true, restored: true };
  const result = await run(['add', KEY_PATH, '/v', VALUE, '/t', 'REG_DWORD', '/d', previous, '/f']);
  return { ok: result.code === 0, restored: true };
}
