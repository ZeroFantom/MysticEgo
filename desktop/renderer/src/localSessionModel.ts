import {readAvatarGlbJson} from '../../../frontend/packages/ui/src/avatar/avatarLicense.ts';
import {modelId} from './transferProtocol.ts';

export const maxLocalVrmBytes = 24 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read the model once. The same immutable bytes are validated and displayed. */
export async function readLocalVrm(file: File): Promise<Blob> {
  if (!file.name.toLowerCase().endsWith('.vrm') || file.size < 20 || file.size > maxLocalVrmBytes) {
    throw new Error('Выберите модель .vrm размером до 24 МиБ.');
  }
  const model = new Blob([await file.arrayBuffer()], {type: 'application/octet-stream'});
  let json: unknown;
  try {
    json = await readAvatarGlbJson(model);
  } catch {
    throw new Error('Файл не содержит корректный бинарный glTF 2.0.');
  }
  if (!isRecord(json) || !isRecord(json.asset) || json.asset.version !== '2.0' || !isRecord(json.extensions)) {
    throw new Error('Выберите модель VRM 0.x или VRM 1.0.');
  }
  const vrmVersions = ['VRM', 'VRMC_vrm'].filter(key => isRecord((json.extensions as Record<string, unknown>)[key]));
  if (vrmVersions.length !== 1 || !Array.isArray(json.extensionsUsed) || !json.extensionsUsed.includes(vrmVersions[0])) {
    throw new Error('Выберите модель VRM 0.x или VRM 1.0.');
  }
  // Inspect extension-owned URIs too. Metadata such as licenseUrl is descriptive.
  const remaining: unknown[] = [json];
  while (remaining.length) {
    const value = remaining.pop();
    if (Array.isArray(value)) {
      for (const item of value) remaining.push(item);
    } else if (isRecord(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key === 'uri' && (typeof item !== 'string' ||
            !/^data:(?:image\/(?:png|jpeg|webp|ktx2)|application\/(?:octet-stream|gltf-buffer));base64,/i.test(item))) {
          throw new Error('Выберите автономную VRM со встроенными ресурсами: внешние ссылки недоступны.');
        }
        if (typeof item === 'object' && item !== null) remaining.push(item);
      }
    }
  }
  return model;
}

type Selection = Readonly<{url?: string; name?: string; modelId?: string; error?: string; loading?: boolean}>;

/** One owner session owns at most one blob URL. New picks supersede pending reads. */
export class LocalVrmSelection {
  private state: Selection = {};
  private revision = 0;
  private listeners = new Set<() => void>();
  snapshot = (): Selection => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(state: Selection) {
    const old = this.state.url;
    this.state = state;
    if (old && old !== state.url) URL.revokeObjectURL(old);
    for (const listener of this.listeners) listener();
  }

  clear = () => {
    this.revision++;
    this.update({});
  };

  async choose(file: File) {
    const revision = ++this.revision;
    this.update({...this.state, loading: true, error: undefined});
    try {
      const model = await readLocalVrm(file);
      const id = await modelId(model);
      if (revision === this.revision) this.update({url: URL.createObjectURL(model), name: file.name, modelId:id});
    } catch (error) {
      if (revision === this.revision) this.update({...this.state, loading: false,
        error: error instanceof Error ? error.message : 'Не удалось прочитать модель.'});
    }
  }
}
