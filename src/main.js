import { AssetLoader } from './assets/assetLoader.js';
import { ASSET_CREDITS } from './assets/assetManifest.js';
import { Game } from './game.js';

const canvas = document.getElementById('game-canvas');
const loadingScreen = document.getElementById('loading-screen');
const loadingBar = document.getElementById('loading-bar');
const loadingStatus = document.getElementById('loading-status');

async function boot() {
  if (!canvas) throw new Error('Missing #game-canvas');

  const loader = new AssetLoader();
  const result = await loader.load((progress, label) => {
    if (loadingBar) loadingBar.style.width = `${Math.round(progress * 100)}%`;
    if (loadingStatus) loadingStatus.textContent = `Loading ${label}…`;
  });

  if (loadingStatus) loadingStatus.textContent = 'Surveying the city…';
  if (loadingBar) loadingBar.style.width = '100%';

  const game = new Game(canvas, loader);
  game.start();

  window.CITYLIFE = game.debugApi();
  window.__CITYLIFE_GAME__ = game;

  const missing = result.missing.length;
  console.log(
    `%c CITY LIFE · Phase 6 `,
    'background:#f0b34c;color:#10151b;font-weight:700',
    `assets ${result.loaded}/${result.total}${missing ? ` · ${missing} missing (fallbacks used)` : ''}`,
  );
  console.log('City stats', game.world.stats);
  console.log('Road connectivity', game.world.connectivity);
  console.log('Credits:', ASSET_CREDITS.join(' | '));

  // Let one frame paint behind the loading screen before fading it out.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      loadingScreen?.classList.add('fade-out');
      window.setTimeout(() => loadingScreen?.classList.add('gone'), 650);
    });
  });

  return game;
}

boot().catch((error) => {
  console.error('[CITY LIFE] Failed to start:', error);
  if (loadingStatus) {
    loadingStatus.textContent = `Could not start: ${error.message}`;
    loadingStatus.style.color = '#e8654f';
  }
  if (loadingScreen) loadingScreen.classList.remove('fade-out');
});
