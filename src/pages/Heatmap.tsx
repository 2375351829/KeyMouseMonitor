import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cpu, Keyboard, RefreshCw } from 'lucide-react';
import { hasBridge, invoke, on } from '../api/bridge';
import type {
  HeatmapSnapshot,
  KeyboardLayout,
  KeyboardMeta,
  LiveKeyEvent,
} from '../api/types';
import { Card, EmptyState, PageHeader } from '../components/Card';
import { KeyboardBoard } from '../components/KeyboardBoard';
import { Segmented } from '../components/Segmented';
import { useApp } from '../context';
import { formatNumber } from '../utils/format';
import { keyName } from '../utils/keys';

type Range = 1 | 7 | 30;
type Mode = 'stats' | 'live';

const RANGE_OPTIONS = [
  { value: 1 as Range, label: '今天' },
  { value: 7 as Range, label: '近 7 天' },
  { value: 30 as Range, label: '近 30 天' },
];

const MODE_OPTIONS = [
  { value: 'stats' as Mode, label: '统计热力' },
  { value: 'live' as Mode, label: '实时键盘' },
];

const HEAT_COLS = 48;
const HEAT_ROWS = 27;

/** 按键点亮时长（毫秒）：松开后超过该时长键帽渐隐回中性态。 */
const HIGHLIGHT_MS = 460;
const TICK_MS = 80;
/** 按住中的哨兵截止时间：不参与过期判断，松开时才写入真实渐隐时间。 */
const HELD = Number.MAX_SAFE_INTEGER;
/** Shift 虚拟键码：左右 Shift 为主，兼容少数设备上报的通用 VK_SHIFT。 */
const SHIFT_VKS = [0x10, 0xa0, 0xa1];

export function HeatmapPage() {
  const { toast } = useApp();
  const [mode, setMode] = useState<Mode>('stats');
  const [range, setRange] = useState<Range>(7);
  const [app, setApp] = useState('');
  const [meta, setMeta] = useState<KeyboardMeta | null>(null);
  const [deviceId, setDeviceId] = useState('');
  const [layoutMode, setLayoutMode] = useState('auto');
  const [layout, setLayout] = useState<KeyboardLayout | null>(null);
  const [data, setData] = useState<HeatmapSnapshot | null>(null);

  // 实时键盘：vk → 点亮截止时间（按住为哨兵值）；clock 驱动过期重渲染
  const [downKeys, setDownKeys] = useState<Record<number, number>>({});
  const [clock, setClock] = useState(0);
  const [lastKey, setLastKey] = useState<LiveKeyEvent | null>(null);
  const [rate, setRate] = useState(0);
  /** Shift 实时状态：标签与按键状态同帧切换，不跟随 460ms 渐隐 */
  const [shiftHeld, setShiftHeld] = useState(false);
  const shiftKeysRef = useRef<Set<number>>(new Set());
  const pulseTimesRef = useRef<number[]>([]);
  const layoutInitialized = useRef(false);

  const refreshMeta = useCallback(async () => {
    try {
      const info = await invoke<KeyboardMeta>('meta.keyboards');
      setMeta(info);
      if (!layoutInitialized.current) {
        layoutInitialized.current = true;
        setLayoutMode(info.defaultLayoutId || 'auto');
      }
    } catch {
      /* 采集线程未就绪时下一轮事件再刷新 */
    }
  }, []);

  useEffect(() => {
    void refreshMeta();
    const off = on('keyboards', () => void refreshMeta());
    return off;
  }, [refreshMeta]);

  // 设备 / 布局变化时向主进程解析实际布局（auto 由后端按设备推断）
  useEffect(() => {
    let alive = true;
    invoke<KeyboardLayout>('meta.keyboardLayout', {
      deviceId: deviceId || undefined,
      layoutId: layoutMode === 'auto' ? undefined : layoutMode,
    })
      .then((result) => alive && setLayout(result))
      .catch(() => alive && setLayout(null));
    return () => {
      alive = false;
    };
  }, [deviceId, layoutMode]);

  useEffect(() => {
    let alive = true;
    invoke<HeatmapSnapshot>('heatmap.snapshot', {
      days: range,
      app: app || null,
      deviceId: deviceId || null,
    })
      .then((snapshot) => {
        if (!alive) return;
        setData(snapshot);
        if (app && !snapshot.apps.includes(app)) setApp('');
      })
      .catch((e) => alive && toast(`加载热力图失败：${(e as Error).message}`, 'error'));
    return () => {
      alive = false;
    };
  }, [range, app, deviceId]);

  // 实时模式：主进程直接推送 keydown，不再轮询
  useEffect(() => {
    if (mode !== 'live') return;
    pulseTimesRef.current = [];
    shiftKeysRef.current = new Set();
    setShiftHeld(false);
    setDownKeys({});
    setRate(0);
    setLastKey(null);
    setClock(Date.now());

    let demoTimer = 0;
    let demoCursor = 0;
    let demoTick = 0;
    const matchDevice = (incomingDevice: string) =>
      !deviceId || !incomingDevice || incomingDevice === deviceId;
    /** 维护左右 Shift 的按住集合；任一未松开即保持上档字符。 */
    const trackShift = (vk: number, down: boolean, modVks?: number[]) => {
      let changed = false;
      if (SHIFT_VKS.includes(vk)) {
        if (down && !shiftKeysRef.current.has(vk)) {
          shiftKeysRef.current.add(vk);
          changed = true;
        } else if (!down) {
          if (shiftKeysRef.current.delete(vk)) changed = true;
          // 兼容「通用 VK_SHIFT 按下、左右 Shift 抬起」的混合上报，避免状态残留
          if (vk !== 0x10 && shiftKeysRef.current.delete(0x10)) changed = true;
        }
      }
      if (down && modVks) {
        for (const mod of modVks) {
          if (SHIFT_VKS.includes(mod) && !shiftKeysRef.current.has(mod)) {
            shiftKeysRef.current.add(mod);
            changed = true;
          }
        }
      }
      if (changed) setShiftHeld(shiftKeysRef.current.size > 0);
    };
    const push = (vk: number, incomingDevice = '', modVks?: number[]) => {
      if (!matchDevice(incomingDevice)) return;
      const now = Date.now();
      trackShift(vk, true, modVks);
      // 按下即进入按住常亮，松开时才改为渐隐；修饰键不会自动重复，必须靠按住状态
      setDownKeys((prev) => {
        const next = { ...prev, [vk]: HELD };
        // 补亮本次按键发生时仍按住的修饰键（页面订阅前已按下的 Shift/Ctrl/Alt/Win）
        if (modVks) for (const mod of modVks) next[mod] = HELD;
        return next;
      });
      setLastKey({ vk, deviceId: incomingDevice, ms: now });
      pulseTimesRef.current.push(now);
    };
    const release = (vk: number, incomingDevice = '') => {
      if (!matchDevice(incomingDevice)) return;
      const now = Date.now();
      trackShift(vk, false);
      setDownKeys((prev) =>
        prev[vk] === undefined ? prev : { ...prev, [vk]: now + HIGHLIGHT_MS },
      );
    };

    const off = on('live.key', (raw) => {
      const ev = raw as LiveKeyEvent;
      if (!ev || typeof ev.vk !== 'number') return;
      push(ev.vk, ev.deviceId, ev.modVks);
    });
    const offUp = on('live.keyUp', (raw) => {
      const ev = raw as LiveKeyEvent;
      if (!ev || typeof ev.vk !== 'number') return;
      release(ev.vk, ev.deviceId);
    });

    // 浏览器预览没有主进程推送，用演示脉冲保持可验证
    if (!hasBridge()) {
      demoTimer = window.setInterval(() => {
        demoTick += 1;
        const phase = demoTick % 24;
        // 每 24 拍（约 3.8 秒）按下一次 Shift、保持约 1.3 秒后松开，便于预览上档字符切换
        if (phase === 1) push(0xa0);
        if (phase === 9) release(0xa0);
        const shiftOn = phase >= 1 && phase < 9;
        const pool = [0x41, 0x53, 0x44, 0x46, 0x51, 0x20, 0x0d, 0x09, 0x1b, 0x25, 0x26];
        if (Math.random() < 0.7) {
          push(pool[demoCursor++ % pool.length], '', shiftOn ? [0xa0] : undefined);
        }
      }, 160);
    }

    const ticker = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      pulseTimesRef.current = pulseTimesRef.current.filter((time) => now - time <= 1000);
      setRate(pulseTimesRef.current.length);
      setDownKeys((prev) => {
        let changed = false;
        const next: Record<number, number> = {};
        for (const [key, expire] of Object.entries(prev)) {
          if (expire > now - 1500) next[Number(key)] = expire;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, TICK_MS);

    return () => {
      off();
      offUp();
      window.clearInterval(ticker);
      if (demoTimer) window.clearInterval(demoTimer);
      shiftKeysRef.current = new Set();
      setShiftHeld(false);
      setDownKeys({});
      setRate(0);
    };
  }, [mode, deviceId]);

  const deviceOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const device of meta?.devices ?? []) {
      map.set(device.id, `${device.name}${device.connected ? '' : '（未连接）'}`);
    }
    for (const device of data?.devices ?? []) {
      if (!map.has(device.id)) map.set(device.id, device.name);
    }
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  }, [meta, data?.devices]);

  const currentDevice = meta?.devices.find((device) => device.id === deviceId);
  const autoResolved = layoutMode === 'auto' && layout ? `自动识别为 ${layout.name}` : '';
  const isLive = mode === 'live';

  const statsDeviceId = data?.selectedDevice || '';

  /** 用当前统计里出现过、但布局未覆盖的按键比例，自动挑一个最匹配的布局。 */
  const autoMatchLayout = async () => {
    if (!data || !meta || Object.keys(data.keyCounts).length === 0) {
      toast('暂无按键样本，先打字再试', 'error');
      return;
    }
    try {
      let bestId = '';
      let bestScore = -1;
      for (const item of meta.layouts) {
        const candidate = await invoke<KeyboardLayout>('meta.keyboardLayout', {
          layoutId: item.id,
        });
        const vkSet = new Set(candidate.caps.map((cap) => cap.vk));
        let score = 0;
        for (const [vk, count] of Object.entries(data.keyCounts)) {
          if (vkSet.has(Number(vk))) score += Number(count);
        }
        if (score > bestScore) {
          bestScore = score;
          bestId = item.id;
        }
      }
      const target = meta.layouts.find((item) => item.id === bestId);
      if (!target) return;
      await invoke('settings.keyboard.save', { deviceId, layoutId: bestId });
      setLayoutMode(bestId);
      await refreshMeta();
      toast(`已按统计匹配为「${target.name}」`, 'ok');
    } catch (e) {
      toast(`自动匹配失败：${(e as Error).message}`, 'error');
    }
  };

  const saveLayout = async (value: string) => {
    setLayoutMode(value);
    try {
      await invoke('settings.keyboard.save', { deviceId, layoutId: value });
      await refreshMeta();
      toast(value === 'auto' ? '已切换为自动识别布局' : '布局绑定已保存', 'ok');
    } catch (e) {
      toast(`保存布局失败：${(e as Error).message}`, 'error');
    }
  };

  const coveredVks = useMemo(
    () => new Set((layout?.caps ?? []).map((cap) => cap.vk)),
    [layout],
  );
  const uncovered = useMemo(() => {
    if (!data) return [] as Array<{ vk: number; count: number }>;
    return Object.entries(data.keyCounts)
      .map(([vk, count]) => ({ vk: Number(vk), count: Number(count) }))
      .filter((item) => !coveredVks.has(item.vk))
      .sort((a, b) => b.count - a.count);
  }, [data, coveredVks]);

  const maxMouse = useMemo(() => {
    const values = Object.values(data?.mouseHeat ?? {}).map(Number);
    return values.length ? Math.max(...values) : 1;
  }, [data]);

  const mouseCells = useMemo(() => {
    return Object.entries(data?.mouseHeat ?? {})
      .map(([idx, count]) => ({ idx: Number(idx), count: Number(count) }))
      .filter((cell) => cell.count > 0);
  }, [data]);

  /** 当日移动轨迹：按虚拟屏边界归一化到 0-100，供 SVG 覆盖层绘制。 */
  const trackPolylines = useMemo(() => {
    const screen = data?.screen;
    const segs = data?.track ?? [];
    if (!screen || screen.width <= 0 || screen.height <= 0) return [];
    return segs.map((seg) =>
      seg.points.map(([x, y]) => [
        ((x - screen.left) / screen.width) * 100,
        ((y - screen.top) / screen.height) * 100,
      ]),
    );
  }, [data]);

  return (
    <div className="page heatmap-page">
      <PageHeader
        title="键盘热力图"
        subtitle={
          isLive
            ? '主进程直推、按住常亮；可按设备与真实键盘布局预览'
            : '多规格布局 + 设备绑定 + 屏幕点击分布（48 × 27 网格）'
        }
        actions={
          <div className="heat-toolbar">
            <Segmented value={mode} options={MODE_OPTIONS} onChange={setMode} />
            {!isLive && (
              <>
                <select
                  className="select heat-app-select"
                  value={app}
                  onChange={(e) => setApp(e.target.value)}
                >
                  <option value="">全部应用</option>
                  {(data?.apps ?? []).map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <Segmented value={range} options={RANGE_OPTIONS} onChange={setRange} />
              </>
            )}
          </div>
        }
      />

      <div className="heat-config card">
        <label className="heat-config-item">
          <span className="heat-config-label">
            <Cpu size={13} /> 键盘设备
          </span>
          <select
            className="select"
            value={deviceId}
            onChange={(e) => {
              const next = e.target.value;
              setDeviceId(next);
              const device = meta?.devices.find((item) => item.id === next);
              setLayoutMode(device?.layoutId ?? meta?.defaultLayoutId ?? 'auto');
            }}
          >
            <option value="">全部设备（统计合计）</option>
            {deviceOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        <label className="heat-config-item">
          <span className="heat-config-label">
            <Keyboard size={13} /> 键盘布局
          </span>
          <select className="select" value={layoutMode} onChange={(e) => void saveLayout(e.target.value)}>
            <option value="auto">自动识别（按设备推断）</option>
            {(meta?.layouts ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>

        <div className="heat-config-meta">
          <span className="tag">
            {layout ? `${layout.name} · ${layout.totalKeys} 键` : '布局加载中'}
          </span>
          {autoResolved ? (
            <span className="hint">{autoResolved}</span>
          ) : currentDevice ? (
            <span className="hint">
              {currentDevice.isLaptop ? '笔记本内置' : '外接键盘'}
              {currentDevice.keyCount > 0 ? ` · 驱动报告 ${currentDevice.keyCount} 键` : ''}
            </span>
          ) : (
            <span className="hint">合计视图使用默认布局，可按设备单独绑定</span>
          )}
          {!isLive && uncovered.length > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={() => void autoMatchLayout()}>
              <RefreshCw size={12} /> 按统计自动匹配
            </button>
          )}
        </div>
      </div>

      {isLive ? (
        <>
          <div className="page-toolbar heat-info-bar">
            <p className="hint">
              推送延迟 &lt; 20ms · 按住持续点亮，松开 {HIGHLIGHT_MS}ms 后渐隐 · 按住 Shift 查看上档字符 · 按任意键试试（G1–G6/Fn 若由厂商驱动接管则不会经过系统）
            </p>
            <div className="live-key-meta">
              <span>
                速率 <b>{rate}</b> 次/秒
              </span>
              <span>
                最近按键{' '}
                <b>
                  {lastKey
                    ? layout?.caps.find((cap) => cap.vk === lastKey.vk)?.label ?? keyName(lastKey.vk)
                    : '—'}
                </b>
              </span>
              <span>
                来源{' '}
                <b>
                  {lastKey?.deviceId
                    ? meta?.devices.find((item) => item.id === lastKey.deviceId)?.name ?? '外接设备'
                    : '未识别设备'}
                </b>
              </span>
              {shiftHeld && <span className="tag tag-ok">Shift 上档</span>}
            </div>
          </div>

          <Card
            title="键盘实时状态"
            sub="仅键码计数，不记录输入内容；设备下拉可只观察某一把键盘"
            extra={meta ? <span className="tag">{deviceOptions.length} 个键盘设备</span> : undefined}
          >
            {!layout ? (
              <EmptyState text="键盘布局加载中…" />
            ) : (
              <KeyboardBoard
                layout={layout}
                mode="live"
                downKeys={downKeys}
                clock={clock}
                shift={shiftHeld}
              />
            )}
          </Card>
        </>
      ) : (
        <>
          <div className="page-toolbar heat-info-bar">
            <p className="hint">
              统计范围：{app || '全部应用'}
              {statsDeviceId ? ` · ${meta?.devices.find((d) => d.id === statsDeviceId)?.name ?? '指定设备'}` : ' · 全部设备'}
              {' · '}按键共 {formatNumber(data?.totalKeys ?? 0)} 次
              {app ? '' : ` · 屏幕点击共 ${formatNumber(data?.totalClicks ?? 0)} 次`}
            </p>
            <div className="heat-legend">
              低
              <span className="gradient" />
              高
            </div>
          </div>

          <Card
            title="键盘热力图"
            sub="按主键聚合（忽略修饰键状态），色深表示按压频次；悬停查看精确次数"
            extra={
              layout ? (
                <span className="tag">
                  {layout.name} · 覆盖 {layout.totalKeys} 键
                </span>
              ) : undefined
            }
          >
            {!layout ? (
              <EmptyState text="键盘布局加载中…" />
            ) : (
              <>
                <KeyboardBoard layout={layout} counts={data?.keyCounts ?? {}} mode="stats" />
                {uncovered.length > 0 && (
                  <div className="kb-uncovered">
                    <span>
                      当前布局未覆盖 {uncovered.length} 个按键：
                      {uncovered
                        .slice(0, 6)
                        .map((item) => `${keyName(item.vk)}（${formatNumber(item.count)}）`)
                        .join('、')}
                      {uncovered.length > 6 ? ' …' : ''}
                    </span>
                    <button className="btn btn-ghost btn-sm" onClick={() => void autoMatchLayout()}>
                      自动匹配布局
                    </button>
                  </div>
                )}
              </>
            )}
          </Card>

          <div className="grid-2">
            <Card
              title="屏幕点击热力"
              sub={app ? '分应用热力暂仅支持全局视图' : '48 × 27 网格点击热力 + 当日移动轨迹'}
            >
              <div className="mouse-board">
                {app ? (
                  <EmptyState text="切换为「全部应用」查看屏幕点击热力" />
                ) : (
                  <>
                    {mouseCells.length === 0 && trackPolylines.length === 0 ? (
                      <EmptyState text="暂无点击热力与轨迹数据" />
                    ) : (
                      mouseCells.map((cell) => {
                        const col = cell.idx % HEAT_COLS;
                        const row = Math.floor(cell.idx / HEAT_COLS);
                        const ratio = Math.sqrt(cell.count / maxMouse);
                        return (
                          <div
                            key={cell.idx}
                            className="mouse-cell"
                            title={`第 ${row + 1} 行 · 第 ${col + 1} 列：${formatNumber(cell.count)} 次`}
                            style={{
                              left: `${(col / HEAT_COLS) * 100}%`,
                              top: `${(row / HEAT_ROWS) * 100}%`,
                              width: `${100 / HEAT_COLS}%`,
                              height: `${100 / HEAT_ROWS}%`,
                              background: heatCellColor(ratio),
                            }}
                          />
                        );
                      })
                    )}
                    {trackPolylines.length > 0 && (
                      <svg
                        className="mouse-track-svg"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                      >
                        {trackPolylines.map((pts, i) =>
                          pts.length < 2 ? null : (
                            <polyline
                              key={i}
                              points={pts.map((p) => `${p[0]},${p[1]}`).join(' ')}
                              fill="none"
                              stroke="var(--primary)"
                              strokeOpacity={0.3}
                              strokeWidth="0.32"
                              vectorEffect="non-scaling-stroke"
                            />
                          ),
                        )}
                      </svg>
                    )}
                  </>
                )}
              </div>
            </Card>

            <Card title="高频按键 Top 20" sub="含修饰键组合，用于发现高频快捷键">
              {!data?.keyRanks?.length ? (
                <EmptyState />
              ) : (
                <div className="list">
                  {data.keyRanks.slice(0, 20).map((item, i) => {
                    const max = Math.max(...data.keyRanks.slice(0, 20).map((k) => k.count), 1);
                    return (
                      <div className="list-row" key={`${item.key}-${i}`}>
                        <span className="rank">{i + 1}</span>
                        <span className="row-main">{item.key}</span>
                        <span className="row-value">{formatNumber(item.count)}</span>
                        <span className="mini-bar" style={{ width: `${Math.max(3, (item.count / max) * 46)}px` }} />
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      {data?.devices?.length ? (
        <Card title="设备按键统计" sub="按 Raw Input 设备统计，可据此判断哪把键盘使用最多">
          <div className="device-usage">
            {data.devices.map((item) => {
              const max = Math.max(...data.devices.map((d) => d.count), 1);
              return (
                <button
                  key={item.id}
                  className={`device-usage-item ${deviceId === item.id ? 'active' : ''}`}
                  onClick={() => {
                    setDeviceId(item.id);
                    const device = meta?.devices.find((d) => d.id === item.id);
                    setLayoutMode(device?.layoutId ?? 'auto');
                  }}
                  title={item.id}
                >
                  <span className="du-name">{item.name}</span>
                  <span className="du-bar" style={{ width: `${(item.count / max) * 100}%` }} />
                  <span className="du-count">{formatNumber(item.count)}</span>
                </button>
              );
            })}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

/** 点击热力色阶：与旧版保持一致。 */
function heatCellColor(ratio: number): string {
  const r = Math.min(1, Math.max(0, ratio));
  if (r <= 0) return 'transparent';
  if (r < 0.33) {
    const t = r / 0.33;
    return `rgba(0, ${Math.round(0x66 + (0xc8 - 0x66) * t)}, 204, 0.85)`;
  }
  if (r < 0.66) {
    const t = (r - 0.33) / 0.33;
    return `rgba(${Math.round(0xff * t)}, ${Math.round(0xc8 + (0xd0 - 0xc8) * t)}, ${Math.round(0xcc + (0x50 - 0xcc) * t)}, 0.9)`;
  }
  return `rgba(255, ${Math.round(0xd0 + (0x45 - 0xd0) * ((r - 0.66) / 0.34))}, ${Math.round(0x50 + (0x40 - 0x50) * ((r - 0.66) / 0.34))}, 0.95)`;
}
