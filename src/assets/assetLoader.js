import { ASSET_MANIFEST } from './assetManifest.js';

/**
 * Loads every texture and sprite declared in the manifest and exposes the
 * images by semantic key. Failures are non-fatal: callers can fall back to
 * procedural placeholders so a missing optional file never breaks the game.
 */
export class AssetLoader {
  constructor(manifest = ASSET_MANIFEST) {
    this.manifest = manifest;
    this.textures = new Map(); // "grass:0" -> HTMLImageElement
    this.sprites = new Map(); // "playerCar" | "tree:3" -> HTMLImageElement
    this.missing = [];
    this.loadedCount = 0;
    this.totalCount = 0;
  }

  texture(category, index) {
    return this.textures.get(`${category}:${index}`) || null;
  }

  textureList(category) {
    const set = this.manifest.textures[category] || [];
    return set.map((_, i) => this.texture(category, i)).filter(Boolean);
  }

  sprite(name, index = null) {
    if (index === null || index === undefined) return this.sprites.get(name) || null;
    return this.sprites.get(`${name}:${index}`) || null;
  }

  spriteList(name) {
    const entry = this.manifest.sprites[name];
    if (Array.isArray(entry)) {
      return entry.map((_, i) => this.sprite(name, i)).filter(Boolean);
    }
    const single = this.sprite(name);
    return single ? [single] : [];
  }

  async load(onProgress = () => {}) {
    const jobs = [];

    for (const [category, paths] of Object.entries(this.manifest.textures)) {
      paths.forEach((path, index) => {
        jobs.push({
          key: `${category}:${index}`,
          path,
          target: this.textures,
          label: `${category} ${index + 1}`,
        });
      });
    }

    for (const [name, value] of Object.entries(this.manifest.sprites)) {
      if (Array.isArray(value)) {
        value.forEach((path, index) => {
          jobs.push({
            key: `${name}:${index}`,
            path,
            target: this.sprites,
            label: `${name} ${index + 1}`,
          });
        });
      } else {
        jobs.push({ key: name, path: value, target: this.sprites, label: name });
      }
    }

    this.totalCount = jobs.length;
    const concurrency = 12;
    let cursor = 0;

    const worker = async () => {
      while (cursor < jobs.length) {
        const job = jobs[cursor++];
        try {
          const image = await loadImage(job.path);
          job.target.set(job.key, image);
        } catch (error) {
          this.missing.push({ key: job.key, path: job.path, error: String(error) });
          console.warn(`[assets] Could not load ${job.path} — using fallback where available.`);
        } finally {
          this.loadedCount++;
          onProgress(this.loadedCount / this.totalCount, job.label);
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, worker));
    return {
      loaded: this.loadedCount,
      total: this.totalCount,
      missing: this.missing,
    };
  }
}

function loadImage(path) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load ${path}`));
    // Standalone single-file build (tools/build-single-html.mjs) embeds
    // every asset as a data URI on window.__CITYLIFE_ASSET_DATA__ so the
    // game runs from file:// with no server. Normal dev builds miss the
    // map and fall through to the relative path.
    const embedded = globalThis.__CITYLIFE_ASSET_DATA__?.[path];
    image.src = embedded || encodeURI(path);
  });
}
