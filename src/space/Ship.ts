import {
  AdditiveBlending, BoxGeometry, CanvasTexture, Color, CylinderGeometry, Group, LatheGeometry, Mesh,
  MeshStandardMaterial, SphereGeometry, Sprite, SpriteMaterial, Vector2, Vector3,
} from 'three';

const HULL = new Color('#efe4cf');
const ACCENT = new Color('#e8764a');
const TRIM = new Color('#2d3446');
const GLOW = new Color('#7fe7ff');

function glowTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/**
 * The player's little ship. Forward is +Z. `root` carries the heading;
 * `model` carries idle bob/roll so the heading stays clean.
 */
export class Ship {
  readonly root = new Group();
  readonly model = new Group();
  /** Ship position in galaxy space (float64). The ship is always rendered at the origin. */
  readonly worldPos = new Vector3();
  private nozzleMat: MeshStandardMaterial;
  private glows: Sprite[] = [];
  private disposables: { dispose(): void }[] = [];

  constructor() {
    const hullMat = new MeshStandardMaterial({ color: HULL, roughness: 0.55, metalness: 0.15, flatShading: true });
    const accentMat = new MeshStandardMaterial({ color: ACCENT, roughness: 0.5, metalness: 0.1, flatShading: true });
    const trimMat = new MeshStandardMaterial({ color: TRIM, roughness: 0.4, metalness: 0.6, flatShading: true });
    const glassMat = new MeshStandardMaterial({ color: '#1b3550', roughness: 0.08, metalness: 0.8, emissive: '#1e7a96', emissiveIntensity: 0.35 });
    this.nozzleMat = new MeshStandardMaterial({ color: '#111', emissive: GLOW, emissiveIntensity: 2 });

    const profile = [
      [0, -4.8], [1.0, -4.5], [1.55, -2.2], [1.7, 0.4], [1.35, 2.8], [0.65, 4.5], [0, 5.3],
    ].map(([x, y]) => new Vector2(x, y));
    const hullGeo = new LatheGeometry(profile, 10);
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.scale(1, 0.72, 1);
    const hull = new Mesh(hullGeo, hullMat);

    const canopyGeo = new SphereGeometry(0.85, 12, 8);
    canopyGeo.scale(0.85, 0.6, 1.5);
    const canopy = new Mesh(canopyGeo, glassMat);
    canopy.position.set(0, 0.85, 2.0);

    const stripeGeo = new BoxGeometry(0.5, 0.1, 6.5);
    const stripe = new Mesh(stripeGeo, accentMat);
    stripe.position.set(0, 1.18, -0.6);

    const wingGeo = new BoxGeometry(4.6, 0.22, 2.4);
    wingGeo.translate(2.3, 0, 0);
    const tipGeo = new CylinderGeometry(0.28, 0.28, 2.8, 8);
    tipGeo.rotateX(Math.PI / 2);
    for (const side of [-1, 1]) {
      const wing = new Mesh(wingGeo, hullMat);
      wing.position.set(side * 1.2, -0.25, -1.2);
      wing.scale.x = side;
      wing.rotation.z = side * 0.14;
      const tip = new Mesh(tipGeo, accentMat);
      tip.position.set(side * 5.6, 0.42, -1.2);
      this.model.add(wing, tip);
    }

    const finGeo = new BoxGeometry(0.18, 1.7, 2.0);
    finGeo.translate(0, 0.85, 0);
    const fin = new Mesh(finGeo, accentMat);
    fin.position.set(0, 0.9, -3.4);
    fin.rotation.x = -0.35;

    const engineGeo = new CylinderGeometry(0.55, 0.7, 2.2, 10);
    engineGeo.rotateX(Math.PI / 2);
    const nozzleGeo = new CylinderGeometry(0.45, 0.45, 0.1, 10);
    nozzleGeo.rotateX(Math.PI / 2);
    const tex = glowTexture();
    for (const side of [-1, 1]) {
      const engine = new Mesh(engineGeo, trimMat);
      engine.position.set(side * 1.15, -0.1, -4.4);
      const nozzle = new Mesh(nozzleGeo, this.nozzleMat);
      nozzle.position.set(side * 1.15, -0.1, -5.52);
      const spriteMat = new SpriteMaterial({ map: tex, color: GLOW, blending: AdditiveBlending, depthWrite: false, transparent: true });
      const glow = new Sprite(spriteMat);
      glow.position.set(side * 1.15, -0.1, -5.9);
      this.glows.push(glow);
      this.model.add(engine, nozzle, glow);
      this.disposables.push(spriteMat);
    }

    this.model.add(hull, canopy, stripe, fin);
    this.root.add(this.model);
    this.disposables.push(hullMat, accentMat, trimMat, glassMat, this.nozzleMat, hullGeo, canopyGeo, stripeGeo,
      wingGeo, tipGeo, finGeo, engineGeo, nozzleGeo, tex);
  }

  get quaternion() { return this.root.quaternion; }

  /** @param calm 0..1 — suppresses the idle bob (warp, parked on the ground). */
  update(time: number, thrust: number, warp: number, calm = 0) {
    const bob = (1 - warp) * (1 - calm);
    this.model.position.y = Math.sin(time * 0.6) * 0.25 * bob;
    this.model.rotation.z = Math.sin(time * 0.37) * 0.035 * bob;
    this.model.rotation.x = Math.sin(time * 0.5 + 1.3) * 0.02 * bob;
    this.nozzleMat.emissiveIntensity = 1.5 + thrust * 4 + warp * 10;
    const s = 1.6 + thrust * 2.6 + warp * 5;
    for (const g of this.glows) {
      g.scale.set(s, s, 1);
      (g.material as SpriteMaterial).opacity = 0.5 + 0.5 * Math.min(1, thrust + warp);
    }
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
