import './style.css';
import { Game } from './game/Game';
import { parseSeed } from './core/rng';

// Surface runtime errors on screen (handy while developing and for headless checks).
function showError(msg: string) {
  let box = document.querySelector<HTMLDivElement>('.errors');
  if (!box) {
    box = document.createElement('div');
    box.className = 'errors';
    document.body.appendChild(box);
  }
  box.textContent += msg + '\n';
}
window.addEventListener('error', (e) => showError(`Error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => showError(`Unhandled: ${String(e.reason)}`));

const params = new URLSearchParams(window.location.search);
const seed = parseSeed(params.get('seed') ?? 'waystar');
const auto = params.get('auto');

const game = new Game(document.getElementById('app')!, {
  seed,
  quality: params.get('q') === 'low' ? 'low' : 'high',
  autoWarp: auto !== null ? Number(auto) || 0 : null,
  debugOpen: params.has('debug'),
  holdWarpAt: params.has('hold') ? Number(params.get('hold')) : null,
});
game.start();
(window as unknown as { __waystar: Game }).__waystar = game;
void game.loadSeed(seed);
