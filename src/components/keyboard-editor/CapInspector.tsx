import type { KeyCap, KeyboardDevice, KeyboardLayoutMeta } from '../../api/types';
import { keyName } from '../../utils/keys';
import { snapUnit } from '../../utils/layoutGeometry';

const GROUPS: Array<{ value: NonNullable<KeyCap['group']>; label: string }> = [
  { value: 'alpha', label: '主键区' },
  { value: 'fn', label: '功能键' },
  { value: 'nav', label: '编辑区' },
  { value: 'arrow', label: '方向键' },
  { value: 'numpad', label: '小键盘' },
  { value: 'media', label: '多媒体' },
];

export function CapInspector({
  name,
  onNameChange,
  caps,
  width,
  height,
  selected,
  listening,
  calibrating,
  devices,
  bindDeviceId,
  onBindDeviceChange,
  presets,
  labelPresetId,
  onLabelPresetChange,
  onApplyPreset,
  onRebuildPreset,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onUpdateCap,
  onDeleteCap,
  onStartBind,
  onStartCalibrate,
  onCancelCalibrate,
}: {
  name: string;
  onNameChange: (value: string) => void;
  caps: KeyCap[];
  width: number;
  height: number;
  selected: KeyCap | null;
  listening: boolean;
  calibrating: { index: number; total: number } | null;
  devices: KeyboardDevice[];
  bindDeviceId: string;
  onBindDeviceChange: (value: string) => void;
  presets: KeyboardLayoutMeta[];
  labelPresetId: string;
  onLabelPresetChange: (value: string) => void;
  onApplyPreset: () => void;
  onRebuildPreset: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onUpdateCap: (id: string, patch: Partial<KeyCap>) => void;
  onDeleteCap: (id: string) => void;
  onStartBind: () => void;
  onStartCalibrate: () => void;
  onCancelCalibrate: () => void;
}) {
  const unbound = caps.filter((cap) => cap.vk === 0).length;

  return (
    <aside className="cap-inspector">
      <div className="inspector-section">
        <div className="inspector-title">布局信息</div>
        <label className="inspector-field">
          <span>名称</span>
          <input
            className="input"
            value={name}
            maxLength={32}
            placeholder="例如：我的 87 键"
            onChange={(event) => onNameChange(event.target.value)}
          />
        </label>
        <div className="inspector-stats">
          <span>{caps.length} 键</span>
          <span>
            {width} × {height}u
          </span>
          <span className={unbound ? 'is-warn' : ''}>未绑定 {unbound}</span>
        </div>
      </div>

      <div className="inspector-section">
        <div className="inspector-title">选中按键</div>
        {!selected ? (
          <div className="hint">在左侧点击一个键帽进行编辑；用“添加按键”工具点空白处可补键。</div>
        ) : (
          <>
            <label className="inspector-field">
              <span>标签</span>
              <input
                className="input"
                value={selected.label}
                maxLength={12}
                placeholder="键帽文字"
                onChange={(event) => onUpdateCap(selected.id ?? '', { label: event.target.value })}
              />
            </label>
            <div className="inspector-field">
              <span>绑定按键</span>
              <div className="inspector-inline">
                <span className="inspector-vk">
                  {selected.vk
                    ? `${selected.label || keyName(selected.vk)}（VK ${selected.vk}）`
                    : '未绑定'}
                </span>
                <button
                  className={`btn btn-ghost btn-sm capture-btn ${listening ? 'listening' : ''}`}
                  onClick={onStartBind}
                >
                  {listening ? '请按键…（Esc 取消）' : '按一下物理键'}
                </button>
              </div>
            </div>
            <label className="inspector-field">
              <span>分组</span>
              <select
                className="select"
                value={selected.group ?? 'alpha'}
                onChange={(event) =>
                  onUpdateCap(selected.id ?? '', {
                    group: event.target.value as KeyCap['group'],
                  })
                }
              >
                {GROUPS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="inspector-grid">
              {(
                [
                  ['x', 'X'],
                  ['y', 'Y'],
                  ['w', '宽'],
                  ['h', '高'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="inspector-field">
                  <span>{label}</span>
                  <input
                    className="input"
                    type="number"
                    step={0.25}
                    min={key === 'w' || key === 'h' ? 0.25 : 0}
                    value={selected[key]}
                    onChange={(event) =>
                      onUpdateCap(selected.id ?? '', {
                        [key]: Math.max(
                          key === 'w' || key === 'h' ? 0.25 : 0,
                          snapUnit(Number(event.target.value) || 0),
                        ),
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <button className="btn btn-danger btn-sm" onClick={() => onDeleteCap(selected.id ?? '')}>
              删除这个键
            </button>
          </>
        )}
      </div>

      <div className="inspector-section">
        <div className="inspector-title">批量校准</div>
        {calibrating ? (
          <div className="inspector-calibrate">
            <div>
              请按下第 {calibrating.index + 1} / {calibrating.total} 个未绑定键的物理按键（Esc 退出）
            </div>
            <button className="btn btn-ghost btn-sm" onClick={onCancelCalibrate}>
              结束校准
            </button>
          </div>
        ) : (
          <>
            <button
              className="btn btn-secondary btn-sm"
              disabled={unbound === 0}
              onClick={onStartCalibrate}
            >
              逐个校准未绑定键（{unbound}）
            </button>
            <div className="hint">
              按顺序按下物理键，应用会自动绑定到高亮键位，适合异形配列；上档字符（! ? {'{'} 等）需按住 Shift 再按。
            </div>
          </>
        )}
      </div>

      <div className="inspector-section">
        <div className="inspector-title">套用预设标签</div>
        <select
          className="select"
          value={labelPresetId}
          onChange={(event) => onLabelPresetChange(event.target.value)}
        >
          {presets.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <div className="inspector-inline">
          <button className="btn btn-secondary btn-sm" onClick={onApplyPreset}>
            只套用标签
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onRebuildPreset}>
            用预设重建布局
          </button>
        </div>
        <div className="hint">
          「只套用标签」保留照片识别的键位形状；「重建布局」会用预设的干净几何替换草稿（可 Ctrl+Z 撤销）。
        </div>
      </div>

      <div className="inspector-section">
        <div className="inspector-title">历史</div>
        <div className="inspector-inline">
          <button className="btn btn-ghost btn-sm" disabled={!canUndo} onClick={onUndo}>
            撤销 Ctrl+Z
          </button>
          <button className="btn btn-ghost btn-sm" disabled={!canRedo} onClick={onRedo}>
            重做 Ctrl+Shift+Z
          </button>
        </div>
      </div>

      <div className="inspector-section">
        <div className="inspector-title">保存选项</div>
        <label className="inspector-field">
          <span>绑定到设备</span>
          <select
            className="select"
            value={bindDeviceId}
            onChange={(event) => onBindDeviceChange(event.target.value)}
          >
            <option value="">不绑定，仅保存布局</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
                {device.connected ? '' : '（未连接）'}
              </option>
            ))}
          </select>
        </label>
        <div className="hint">
          保存后可在“键盘设备与键位布局”里随时改绑；实时键盘、热力图与统计页会自动使用该布局。
        </div>
      </div>
    </aside>
  );
}
