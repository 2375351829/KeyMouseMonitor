import { contextBridge, ipcRenderer } from 'electron';

type Listener = (data: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

ipcRenderer.on('kmm:event', (_event, message: { event?: string; data?: unknown }) => {
  if (!message || !message.event) return;
  const set = listeners.get(message.event);
  if (!set) return;
  for (const callback of set) {
    try {
      callback(message.data);
    } catch (err) {
      console.error('[preload] listener failed', err);
    }
  }
});

const api = {
  invoke: (method: string, payload?: unknown): Promise<unknown> =>
    ipcRenderer.invoke('kmm:invoke', method, payload),
  on: (event: string, callback: Listener): (() => void) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(callback);
    return () => {
      set?.delete(callback);
    };
  },
  overlayEditDone: () => ipcRenderer.send('kmm:overlay-edit-done'),
};

contextBridge.exposeInMainWorld('kmm', api);

export type KmmApi = typeof api;
