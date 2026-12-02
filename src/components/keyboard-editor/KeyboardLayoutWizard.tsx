import { useEffect, useMemo, useReducer, useState } from 'react';
import type {
  KeyCap,
  KeyboardDevice,
  KeyboardLayout,
  KeyboardLayoutMeta,
  KeyboardLayoutSaveResult,
} from '../../api/types';
import { invoke } from '../../api/bridge';
import { Modal } from '../Modal';
import { useApp } from '../../context';
import { isModifierKeyName, isPlaceholderLabel, labelOfInput, vkOfEvent } from '../../utils/keys';
import { layoutToDraftCaps, normalizeCaps } from '../../utils/layoutGeometry';
import { CapEditorBoard } from './CapEditorBoard';
import { CapInspector } from './CapInspector';
import { PhotoCrop } from './PhotoCrop';
import { RowCapturePanel } from './RowCapturePanel';
import type { DetectResult } from '../../utils/photoKeyDetect';
import { applyPresetLabels } from '../../utils/photoKeyDetect';

interface Draft {
  caps: KeyCap[];
  width: number;
  height: number;
}

interface HistoryState {
  draft: Draft;
  past: Draft[];
  future: Draft[];
}

type HistoryAction =
  | { type: 'reset'; draft: Draft }
  | { type: 'commit'; draft: Draft }
  | { type: 'undo' }
  | { type: 'redo' };

const EMPTY_DRAFT: Draft = { caps: [], width: 15, height: 5 };

function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'reset':
      return { draft: action.draft, past: [], future: [] };
    case 'commit':
      return {
        draft: action.draft,
        past: [...state.past, state.draft].slice(-50),
        future: [],
      };
    case 'undo': {
      if (!state.past.length) return state;
      const previous = state.past[state.past.length - 1];
      return {
        draft: previous,
        past: state.past.slice(0, -1),
        future: [state.draft, ...state.future].slice(0, 50),
      };
    }
    case 'redo': {
      if (!state.future.length) return state;
      const next = state.future[0];
      return {
        draft: next,
        past: [...state.past, state.draft].slice(-50),
        future: state.future.slice(1),
      };
    }
    default:
      return state;
  }
}

type Step = 'source' | 'crop' | 'rows' | 'edit';

export function KeyboardLayoutWizard({
  open,
  initialLayout,
  devices,
  layouts,
  onClose,
  onSaved,
}: {
  open: boolean;
  initialLayout?: KeyboardLayout | null;
  devices: KeyboardDevice[];
  layouts: KeyboardLayoutMeta[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useApp();
  const [step, setStep] = useState<Step>('source');
  const [cropMounted, setCropMounted] = useState(false);
  const [history, dispatch] = useReducer(historyReducer, {
    draft: EMPTY_DRAFT,
    past: [],
    future: [],
  });
  const [name, setName] = useState('我的键盘布局');
  const [backgroundUrl, setBackgroundUrl] = useState<string | undefined>(undefined);
  const [warning, setWarning] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<'select' | 'add'>('select');
  const [bindDeviceId, setBindDeviceId] = useState('');
  const [listenTarget, setListenTarget] = useState<string | null>(null);
  const [calibrateIds, setCalibrateIds] = useState<string[]>([]);
  const [calibrateIndex, setCalibrateIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [presetId, setPresetId] = useState('full-104');
  const [labelPresetId, setLabelPresetId] = useState('full-104');

  const draft = history.draft;
  const selected = useMemo(
    () => draft.caps.find((cap) => cap.id === selectedId) ?? null,
    [draft.caps, selectedId],
  );
  const calibrating = calibrateIds.length > 0;
  const captureId = listenTarget ?? (calibrating ? calibrateIds[calibrateIndex] : null);
  const captureMode = listenTarget ? 'single' : calibrating ? 'calibrate' : null;
  const presetOptions: KeyboardLayoutMeta[] = layouts.length
    ? layouts
    : [{ id: 'full-104', name: '104 键（全尺寸）', kind: 'full', totalKeys: 104, hasNumpad: true }];

  useEffect(() => {
    if (!open) return;
    setName(initialLayout?.name ?? '我的键盘布局');
    setStep(initialLayout ? 'edit' : 'source');
    setCropMounted(false);
    setBackgroundUrl(undefined);
    setWarning('');
    setSelectedId(null);
    setTool('select');
    setBindDeviceId('');
    setListenTarget(null);
    setCalibrateIds([]);
    setCalibrateIndex(0);
    setPresetId(
      layouts.find((item) => !item.isCustom)?.id ?? layouts[0]?.id ?? 'full-104',
    );
    setLabelPresetId(
      initialLayout?.kind === 'custom'
        ? 'full-104'
        : initialLayout?.id ?? layouts.find((item) => !item.isCustom)?.id ?? 'full-104',
    );
    dispatch({
      type: 'reset',
      draft: initialLayout
        ? {
            caps: layoutToDraftCaps(initialLayout),
            width: initialLayout.width,
            height: initialLayout.height,
          }
        : EMPTY_DRAFT,
    });
    // 只在打开向导或切换编辑目标时重置，避免布局元数据刷新导致编辑内容被清空
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialLayout]);

  useEffect(() => {
    if (selectedId && !draft.caps.some((cap) => cap.id === selectedId)) {
      setSelectedId(null);
    }
  }, [draft.caps, selectedId]);

  const updateCaps = (caps: KeyCap[]) => {
    const size = normalizeCaps(caps);
    dispatch({ type: 'commit', draft: { caps, ...size } });
  };

  const updateCap = (id: string, patch: Partial<KeyCap>) => {
    if (!id) return;
    updateCaps(draft.caps.map((cap) => (cap.id === id ? { ...cap, ...patch } : cap)));
  };

  const deleteCap = (id: string) => {
    if (!id) return;
    updateCaps(draft.caps.filter((cap) => cap.id !== id));
    setSelectedId(null);
  };

  const usePreset = async (id: string) => {
    try {
      const layout = await invoke<KeyboardLayout>('meta.keyboardLayout', { layoutId: id });
      const baseName = layout.name.replace(/（.*?）/g, '').replace(/\s+/g, ' ').trim();
      setName(initialLayout?.name ?? `${baseName} 自定义`);
      dispatch({
        type: 'reset',
        draft: {
          caps: layoutToDraftCaps(layout),
          width: layout.width,
          height: layout.height,
        },
      });
      setBackgroundUrl(undefined);
      setWarning('');
      setSelectedId(null);
      setStep('edit');
    } catch (err) {
      toast(`加载预设失败：${(err as Error).message}`, 'error');
    }
  };

  const handleDetected = (result: DetectResult, previewUrl: string) => {
    dispatch({
      type: 'reset',
      draft: { caps: result.caps, width: result.width, height: result.height },
    });
    setBackgroundUrl(previewUrl);
    const presetMeta = layouts.find((item) => item.id === result.presetId);
    const hint =
      result.reason ||
      (presetMeta && result.caps.length < presetMeta.totalKeys * 0.9
        ? `照片识别出 ${result.caps.length} 个键，少于「${presetMeta.name}」的 ${presetMeta.totalKeys} 键。可在右侧点「用预设重建布局」直接得到标准键位。`
        : '');
    setWarning(hint);
    setSelectedId(null);
    setStep('edit');
    if (result.presetId) setLabelPresetId(result.presetId);
    toast(
      `已生成 ${result.caps.length} 个键位草稿${result.matched ? `，自动匹配 ${result.matched} 个标签` : ''}`,
      result.reason ? 'info' : 'ok',
    );
  };

  // 按键绑定 / 批量校准：捕获阶段拦截，避免触发页面快捷键
  useEffect(() => {
    if (!open || !captureMode || !captureId) return;
    // 修饰键先到时只暂存：可能是要绑定 Shift 键本身，也可能是 Shift+主键 组合的前奏
    let pendingModifierVk = 0;

    const bind = (vk: number, input: string) => {
      const nextCaps = draft.caps.map((cap) => {
        if (cap.id !== captureId) return cap;
        // 照片已识别出明确标签（! ? { 等）时保留，只有占位/空标签才按实际输入值推导
        const label = isPlaceholderLabel(cap.label) ? labelOfInput(input, vk) : cap.label;
        return { ...cap, vk, label };
      });
      dispatch({ type: 'commit', draft: { caps: nextCaps, ...normalizeCaps(nextCaps) } });
      if (captureMode === 'single') {
        setListenTarget(null);
      } else if (calibrateIndex + 1 < calibrateIds.length) {
        setCalibrateIndex(calibrateIndex + 1);
      } else {
        setCalibrateIds([]);
        setCalibrateIndex(0);
        toast('批量校准完成', 'ok');
      }
    };

    const handler = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setListenTarget(null);
        setCalibrateIds([]);
        setCalibrateIndex(0);
        return;
      }
      if (event.repeat) return;
      // 输入法拦截时 keyCode 统一为 229，拿不到真实键位
      if (event.keyCode === 229 || event.key === 'Process') return;
      // 修饰键（Shift/Ctrl/Alt/Win）先按下：等主键，避免把 Shift 当成当前键直接结束校准
      if (isModifierKeyName(event.key)) {
        pendingModifierVk = vkOfEvent(event);
        return;
      }
      const vk = vkOfEvent(event);
      if (!vk) return;
      pendingModifierVk = 0;
      bind(vk, event.key);
    };

    // 只按一下修饰键就松开：用于绑定左/右 Shift、Ctrl、Alt、Win 键本身
    const releaseHandler = (event: KeyboardEvent) => {
      if (!pendingModifierVk || !isModifierKeyName(event.key)) return;
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      const vk = pendingModifierVk;
      pendingModifierVk = 0;
      bind(vk, event.key);
    };

    window.addEventListener('keydown', handler, true);
    window.addEventListener('keyup', releaseHandler, true);
    return () => {
      window.removeEventListener('keydown', handler, true);
      window.removeEventListener('keyup', releaseHandler, true);
    };
  }, [open, captureMode, captureId, calibrateIndex, calibrateIds, draft.caps, toast]);

  // 编辑器快捷键：Delete 删除选中，Ctrl+Z / Ctrl+Shift+Z 撤销重做
  useEffect(() => {
    if (!open || step !== 'edit' || captureMode) return;
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName || '';
      const editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        if (editing) return;
        event.preventDefault();
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (!editing && (event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault();
        updateCaps(draft.caps.filter((cap) => cap.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, step, captureMode, selectedId, draft.caps]);

  const applyLabelPreset = async () => {
    try {
      const preset = await invoke<KeyboardLayout>('meta.keyboardLayout', {
        layoutId: labelPresetId,
      });
      const { caps, matched } = applyPresetLabels(
        draft.caps,
        draft.width,
        draft.height,
        preset,
      );
      dispatch({
        type: 'commit',
        draft: { caps, width: draft.width, height: draft.height },
      });
      toast(
        matched
          ? `已按「${preset.name}」匹配 ${matched} 个键的标签`
          : '没有匹配到键位，请换一个更接近的预设',
        matched ? 'ok' : 'error',
      );
    } catch (err) {
      toast(`套用预设失败：${(err as Error).message}`, 'error');
    }
  };

  const rebuildFromPreset = async () => {
    try {
      const preset = await invoke<KeyboardLayout>('meta.keyboardLayout', {
        layoutId: labelPresetId,
      });
      dispatch({
        type: 'commit',
        draft: {
          caps: layoutToDraftCaps(preset),
          width: preset.width,
          height: preset.height,
        },
      });
      setSelectedId(null);
      toast(`已用「${preset.name}」重建 ${preset.totalKeys} 键布局`, 'ok');
    } catch (err) {
      toast(`重建布局失败：${(err as Error).message}`, 'error');
    }
  };

  const startCalibrate = () => {
    const ids = draft.caps
      .filter((cap) => cap.vk === 0 && cap.id)
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((cap) => cap.id as string);
    if (!ids.length) {
      toast('没有未绑定的按键', 'info');
      return;
    }
    setListenTarget(null);
    setCalibrateIds(ids);
    setCalibrateIndex(0);
  };

  const save = async () => {
    if (!name.trim()) {
      toast('请填写布局名称', 'error');
      return;
    }
    if (!draft.caps.length) {
      toast('布局至少需要一个按键', 'error');
      return;
    }
    setSaving(true);
    try {
      await invoke<KeyboardLayoutSaveResult>('keyboard.layout.save', {
        id: initialLayout?.id ?? null,
        name: name.trim(),
        caps: draft.caps,
        bindDeviceId: bindDeviceId || null,
      });
      toast(initialLayout ? '自定义布局已更新' : '自定义布局已保存', 'ok');
      onSaved();
      onClose();
    } catch (err) {
      toast(`保存布局失败：${(err as Error).message}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const goBack = () => {
    setListenTarget(null);
    setCalibrateIds([]);
    if (backgroundUrl) setStep('crop');
    else if (!initialLayout) setStep('source');
  };

  return (
    <Modal
      open={open}
      xl
      title={initialLayout ? '编辑自定义布局' : '创建自定义布局'}
      onClose={onClose}
      footer={
        <>
          {(step === 'crop' || step === 'rows') && (
            <button className="btn btn-ghost" onClick={() => setStep('source')}>
              上一步
            </button>
          )}
          {step === 'edit' && !initialLayout && (
            <button className="btn btn-ghost" onClick={goBack}>
              上一步
            </button>
          )}
          <button className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
          {step === 'edit' && (
            <button
              className="btn btn-primary"
              disabled={saving || !name.trim() || draft.caps.length === 0}
              onClick={() => void save()}
            >
              {saving ? '保存中…' : initialLayout ? '保存修改' : '保存布局'}
            </button>
          )}
        </>
      }
    >
      <div className="kb-wizard">
        {step === 'source' && (
          <div className="kb-wizard-source">
            <div className="wizard-option">
              <div className="wizard-option-title">从照片识别</div>
              <p>
                上传键盘正面照，自动识别键位并匹配标签，再在编辑器里拖动微调。
                照片只在内存中处理，不会保存到磁盘。
              </p>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setCropMounted(true);
                  setStep('crop');
                }}
              >
                选择照片并识别
              </button>
            </div>
            <div className="wizard-option">
              <div className="wizard-option-title">从预设起步</div>
              <p>选一套接近的布局（支持已保存的自定义布局），手动改键或直接绑定设备。</p>
              <select
                className="select"
                value={presetId}
                onChange={(event) => setPresetId(event.target.value)}
              >
                {presetOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              <button className="btn btn-secondary btn-sm" onClick={() => void usePreset(presetId)}>
                用预设进入编辑器
              </button>
            </div>
            <div className="wizard-option">
              <div className="wizard-option-title">按行录入键位</div>
              <p>
                从左到右依次按下键盘每一行的物理键，每行按完点按钮确认换行。
                适合照片识别偏差大、非标准配列，或想要一把完全按真实键盘生成的布局。
              </p>
              <button className="btn btn-secondary btn-sm" onClick={() => setStep('rows')}>
                开始逐行录入
              </button>
            </div>
          </div>
        )}

        {step === 'rows' && (
          <RowCapturePanel
            onCancel={() => setStep('source')}
            onDone={(caps, width, height) => {
              dispatch({ type: 'reset', draft: { caps, width, height } });
              setBackgroundUrl(undefined);
              setWarning('');
              setSelectedId(null);
              setStep('edit');
              toast(`已按录入生成 ${caps.length} 个键位`, 'ok');
            }}
          />
        )}

        {cropMounted && (
          <div className={step === 'crop' ? '' : 'kb-wizard-hidden'}>
            <PhotoCrop
              presets={presetOptions}
              onDetected={handleDetected}
              onUsePreset={(id) => void usePreset(id)}
            />
          </div>
        )}

        {step === 'edit' && (
          <>
            {warning && (
              <div className="wizard-warning">
                <span>{warning}</span>
                <button className="btn btn-ghost btn-sm" onClick={() => setWarning('')}>
                  知道了
                </button>
              </div>
            )}
            <div className="kb-wizard-body">
              <div className="kb-wizard-board">
                <div className="kb-wizard-toolbar">
                  <div className="segmented-mini">
                    <button
                      className={`btn btn-sm ${tool === 'select' ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => setTool('select')}
                    >
                      选择 / 拖动
                    </button>
                    <button
                      className={`btn btn-sm ${tool === 'add' ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => setTool('add')}
                    >
                      添加按键
                    </button>
                  </div>
                  <span className="hint">
                    {draft.caps.length} 键 · 未绑定{' '}
                    {draft.caps.filter((cap) => cap.vk === 0).length}
                  </span>
                </div>
                {captureMode && (
                  <div className="wizard-capture-banner">
                    {captureMode === 'single'
                      ? '请按下要绑定的物理键…（上档字符如 ! ? { 请按住 Shift 再按；Esc 取消）'
                      : `批量校准 ${calibrateIndex + 1} / ${calibrateIds.length}：请按下高亮键位的物理键（上档字符按住 Shift；Esc 退出）`}
                  </div>
                )}
                <CapEditorBoard
                  caps={draft.caps}
                  width={draft.width}
                  height={draft.height}
                  selectedId={selectedId}
                  backgroundUrl={backgroundUrl}
                  tool={tool}
                  onSelect={setSelectedId}
                  onChange={updateCaps}
                />
                <div className="hint">
                  拖动键帽移动、右下角手柄缩放，均为 0.25u 吸附；选中后按 Delete 删除，Ctrl+Z 撤销。
                </div>
              </div>
              <CapInspector
                name={name}
                onNameChange={setName}
                caps={draft.caps}
                width={draft.width}
                height={draft.height}
                selected={selected}
                listening={!!listenTarget}
                calibrating={
                  calibrating ? { index: calibrateIndex, total: calibrateIds.length } : null
                }
                devices={devices}
                bindDeviceId={bindDeviceId}
                onBindDeviceChange={setBindDeviceId}
                presets={presetOptions}
                labelPresetId={labelPresetId}
                onLabelPresetChange={setLabelPresetId}
                onApplyPreset={() => void applyLabelPreset()}
                onRebuildPreset={() => void rebuildFromPreset()}
                canUndo={history.past.length > 0}
                canRedo={history.future.length > 0}
                onUndo={() => dispatch({ type: 'undo' })}
                onRedo={() => dispatch({ type: 'redo' })}
                onUpdateCap={updateCap}
                onDeleteCap={deleteCap}
                onStartBind={() => {
                  if (!selected?.id) return;
                  setCalibrateIds([]);
                  setListenTarget(selected.id);
                }}
                onStartCalibrate={startCalibrate}
                onCancelCalibrate={() => {
                  setCalibrateIds([]);
                  setCalibrateIndex(0);
                }}
              />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
