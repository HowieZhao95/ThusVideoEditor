/** Media paths in a document stay stable. The rendering environment resolves them at use time. */
export interface MediaEnvironment {
  normalize(source: string): string;
  resolve(reference: string): string;
  isStored(reference: string): boolean;
  readableUrl(url: string): string;
  read(url: string, options?: { signal?: AbortSignal }): Promise<{ blob: Blob }>;
}

export function isRelativeMediaPath(value: string): boolean {
  return Boolean(value) && !/^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(value)
    && !value.split(/[\\/]/).some(part => part === "..");
}

const browserMedia: MediaEnvironment = {
  normalize: value => value,
  resolve: value => value,
  readableUrl: value => value,
  isStored: isRelativeMediaPath,
  async read(url, options) {
    const response = await fetch(url, { signal: options?.signal });
    if (!response.ok) throw new Error(`Media request failed (${response.status})`);
    return { blob: await response.blob() };
  },
};

let environment = browserMedia;

/** Install once at the entry point when the application uses a custom media store. */
export function configureMediaEnvironment(options: Partial<MediaEnvironment>) {
  environment = { ...browserMedia, ...options };
}
export const normalizeMediaReference = (source: string) => environment.normalize(source);
export const resolveMediaReference = (reference: string) => environment.resolve(reference);
export const isStoredMediaReference = (reference: string) => environment.isStored(reference);
export const mediaReadUrl = (url: string) => environment.readableUrl(url);
export const readMedia: MediaEnvironment["read"] = (url, options) => environment.read(url, options);
