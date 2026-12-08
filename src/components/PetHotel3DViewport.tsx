import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, RotateCw, Eye, ArrowRight } from 'lucide-react';
import type { CageSlot, CageUnit, PackagePlan } from '../types/pawguard';
import { formatRupiah } from '../utils/pawguardLogic';

type ZonePresetKey = 'overview' | 'basic' | 'vip' | 'vvip' | 'garden';

interface ZoneMeta {
  key: ZonePresetKey;
  label: string;
  subtitle: string;
  packageMatch?: string;
  camPos: [number, number, number];
  target: [number, number, number];
}

const ZONE_PRESETS: Record<ZonePresetKey, ZoneMeta> = {
  overview: {
    key: 'overview',
    label: 'Ikhtisar Hotel',
    subtitle: 'Klik salah satu sayap suite di model 3D untuk memeriksa fasilitas & kuota.',
    camPos: [10.5, 7.6, 11.2],
    target: [0, 0.9, 0],
  },
  basic: {
    key: 'basic',
    label: 'Kabin Basic',
    subtitle: 'Kabin aluminium & kayu oak 2 tingkat dengan ventilasi silang dan mangkuk makan.',
    packageMatch: 'Basic',
    camPos: [-5.8, 3.6, 5.2],
    target: [-3.8, 1.0, -1.2],
  },
  vip: {
    key: 'vip',
    label: 'Suite VIP Kaca',
    subtitle: 'Kamar kaca tempered semi-privat dengan rak panjat dinding dan kasur ortopedi.',
    packageMatch: 'VIP',
    camPos: [0.4, 3.8, 6.2],
    target: [0, 1.1, -1.8],
  },
  vvip: {
    key: 'vvip',
    label: 'Suite VVIP Royal',
    subtitle: 'Paviliun privat luas ber-AC dengan sofa boucle, kamera pantau, dan taman mini.',
    packageMatch: 'VVIP',
    camPos: [6.4, 4.0, 5.4],
    target: [3.9, 1.2, -1.1],
  },
  garden: {
    key: 'garden',
    label: 'Taman Bermain',
    subtitle: 'Area bermain terpisah dengan rintangan agility dan pendampingan staf penuh.',
    camPos: [2.2, 3.0, 7.4],
    target: [-0.2, 0.6, 2.5],
  },
};

// Reusable math scratch objects (zero GC in render/transition loops)
const _camGoal = new THREE.Vector3();
const _targetGoal = new THREE.Vector3();
const _mouseVec = new THREE.Vector2();

function createProceduralWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#D9B996';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 8) {
    ctx.fillStyle = y % 16 === 0 ? 'rgba(140, 95, 52, 0.14)' : 'rgba(255, 244, 228, 0.10)';
    ctx.fillRect(0, y, 256, 4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function createProceduralTileTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#EFECE4';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(168, 162, 152, 0.38)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 5);
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
  grad.addColorStop(0, 'rgba(20, 18, 15, 0.42)');
  grad.addColorStop(0.55, 'rgba(20, 18, 15, 0.16)');
  grad.addColorStop(1, 'rgba(20, 18, 15, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface Props {
  packages: PackagePlan[];
  cages: CageUnit[];
  slots: CageSlot[];
  onSelectPackageForAction?: (pkgName: string) => void;
}

export function PetHotel3DViewport({ packages, cages, slots, onSelectPackageForAction }: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [activeZone, setActiveZone] = useState<ZonePresetKey>('overview');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const presetTriggerRef = useRef<((key: ZonePresetKey) => void) | null>(null);
  const autoRotateRef = useRef(false);
  const statusLightMeshesRef = useRef<Record<string, THREE.MeshStandardMaterial>>({});
  const selectZoneRef = useRef<(key: ZonePresetKey) => void>(() => {});
  selectZoneRef.current = (key: ZonePresetKey) => setActiveZone(key);

  // Sync autoRotate toggle into Three.js loop without rebuilding WebGL context
  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  // Sync live Firestore occupancy colors onto the 3D wing indicator beacons
  useEffect(() => {
    const now = Date.now();
    const tiers: Array<{ key: 'basic' | 'vip' | 'vvip'; label: string }> = [
      { key: 'basic', label: 'Basic' },
      { key: 'vip', label: 'VIP' },
      { key: 'vvip', label: 'VVIP' },
    ];
    for (const tier of tiers) {
      const mat = statusLightMeshesRef.current[tier.key];
      if (!mat) continue;
      const tierCages = cages.filter(
        (c) => c.isActive && c.namaPaket.toLowerCase() === tier.label.toLowerCase(),
      );
      const readyCages = tierCages.filter((c) => c.statusFisik === 'ready');
      const occupiedIds = new Set(
        slots
          .filter(
            (s) =>
              ['checked_in', 'confirmed', 'waiting_verification'].includes(s.statusBooking) ||
              (s.statusBooking === 'pending_payment' && (s.expiresAtMs ?? 0) > now),
          )
          .map((s) => s.cageId),
      );
      const available = readyCages.filter((c) => !occupiedIds.has(c.id)).length;
      if (tierCages.length > 0 && available === 0) {
        mat.color.setHex(0xd97706);
        mat.emissive.setHex(0xb45309);
      } else {
        mat.color.setHex(0x0f766e);
        mat.emissive.setHex(0x0d9488);
      }
    }
  }, [cages, slots]);

  // Keyboard shortcut 'H' to toggle Cinema / Zen HUD dock
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'h') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 520;

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.75));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf4f1ea);
    scene.fog = new THREE.FogExp2(0xf4f1ea, 0.018);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 80);
    camera.position.set(...ZONE_PRESETS.overview.camPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.minDistance = 4.5;
    controls.maxDistance = 20;
    controls.minPolarAngle = 0.28;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.target.set(...ZONE_PRESETS.overview.target);
    controls.update();

    // Lighting rig: warm directional key + cool sky/ground HemisphereLight + subtle rim
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x9c8b75, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.9);
    keyLight.position.set(8, 12, 9);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -10;
      keyLight.shadow.camera.right = 10;
      keyLight.shadow.camera.top = 10;
      keyLight.shadow.camera.bottom = -10;
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 32;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x99f6e4, 0.55);
    rimLight.position.set(-8, 6, -8);
    scene.add(rimLight);

    // Procedural Textures
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const woodTex = createProceduralWoodTexture();
    woodTex.anisotropy = maxAniso;
    const tileTex = createProceduralTileTexture();
    tileTex.anisotropy = maxAniso;
    const shadowTex = createContactShadowTexture();

    // Shared Materials (disposed cleanly on unmount)
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    const travertineMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, map: tileTex, roughness: 0.78, metalness: 0.02 }),
    );
    const lawnMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xa7c4a0, roughness: 0.92, metalness: 0.0 }),
    );
    const oakMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, map: woodTex, roughness: 0.65, metalness: 0.04 }),
    );
    const teakMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x8b5a36, roughness: 0.52, metalness: 0.05 }),
    );
    const aluminumMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.85 }),
    );
    const brassMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd99b38, roughness: 0.22, metalness: 0.9 }),
    );
    const creamBedMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf7f2e8, roughness: 0.88, metalness: 0.0 }),
    );
    const tealAccentMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.45, metalness: 0.1 }),
    );
    const glassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe6f7f5,
        metalness: 0,
        roughness: 0.08,
        transmission: isSoftwareGl ? 0 : 0.72,
        transparent: true,
        opacity: isSoftwareGl ? 0.38 : 1,
        ior: 1.5,
        thickness: 0.2,
        depthWrite: false,
      }),
    );
    const shadowDiscMat = trackMat(
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.55, depthWrite: false }),
    );

    const addShadowDisc = (parent: THREE.Object3D, radius: number, x = 0, z = 0) => {
      const disc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius, 24)), shadowDiscMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(x, 0.015, z);
      parent.add(disc);
    };

    // Ground Courtyard + Extended Garden Terrain
    const outerLawn = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(24, 24, 0.2, 36)), lawnMat);
    outerLawn.position.y = -0.11;
    outerLawn.receiveShadow = true;
    scene.add(outerLawn);

    const patio = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.2, 0.12, 9.2)), travertineMat);
    patio.position.set(0, -0.04, 0);
    patio.receiveShadow = true;
    scene.add(patio);

    // Interactive proxy clickables on Layer 1
    const clickables: THREE.Object3D[] = [];
    const registerHitbox = (zoneKey: ZonePresetKey, size: [number, number, number], pos: [number, number, number]) => {
      const box = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(...size)),
        trackMat(new THREE.MeshBasicMaterial({ visible: false })),
      );
      box.position.set(...pos);
      box.layers.set(1);
      box.userData.zoneKey = zoneKey;
      scene.add(box);
      clickables.push(box);
    };

    // 1. BASIC SUITE WING (Left, 7-part composite THREE.Group)
    const basicGroup = new THREE.Group();
    basicGroup.position.set(-3.8, 0.02, -1.2);
    const basicFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.6, 2.2, 1.9)), aluminumMat);
    basicFrame.position.y = 1.1;
    basicFrame.castShadow = true;
    basicFrame.receiveShadow = true;
    basicGroup.add(basicFrame);

    const basicTimberBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.4, 2.0, 0.16)), oakMat);
    basicTimberBack.position.set(0, 1.1, -0.82);
    basicGroup.add(basicTimberBack);

    const basicShelf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.42, 0.1, 1.72)), oakMat);
    basicShelf.position.set(0, 1.12, 0.02);
    basicGroup.add(basicShelf);

    const basicBedLow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 0.22, 1.1)), creamBedMat);
    basicBedLow.position.set(-0.48, 0.22, 0.1);
    basicGroup.add(basicBedLow);

    const basicBedTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 0.22, 1.1)), creamBedMat);
    basicBedTop.position.set(0.48, 1.28, 0.1);
    basicGroup.add(basicBedTop);

    const bowl1 = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.18, 0.1, 16)), aluminumMat);
    bowl1.position.set(0.55, 0.16, 0.45);
    basicGroup.add(bowl1);

    const basicBeaconMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f766e, emissive: 0x0d9488, emissiveIntensity: 0.7, roughness: 0.3 }),
    );
    statusLightMeshesRef.current.basic = basicBeaconMat;
    const basicBeacon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.8, 0.1, 0.14)), basicBeaconMat);
    basicBeacon.position.set(0, 2.26, 0.82);
    basicGroup.add(basicBeacon);
    addShadowDisc(basicGroup, 1.9);
    scene.add(basicGroup);
    registerHitbox('basic', [2.8, 2.5, 2.2], [-3.8, 1.2, -1.2]);

    // 2. VIP GLASS SUITE WING (Center, 8-part composite THREE.Group)
    const vipGroup = new THREE.Group();
    vipGroup.position.set(0, 0.02, -1.8);
    const vipFloor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.1, 0.14, 2.3)), oakMat);
    vipFloor.position.y = 0.07;
    vipFloor.receiveShadow = true;
    vipGroup.add(vipFloor);

    const vipBackWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.0, 2.45, 0.16)), creamBedMat);
    vipBackWall.position.set(0, 1.3, -1.04);
    vipBackWall.castShadow = true;
    vipGroup.add(vipBackWall);

    const vipRoof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.2, 0.14, 2.4)), teakMat);
    vipRoof.position.y = 2.55;
    vipRoof.castShadow = true;
    vipGroup.add(vipRoof);

    const vipGlassFront = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.86, 2.3, 0.06)), glassMat);
    vipGlassFront.position.set(0, 1.3, 1.08);
    vipGlassFront.renderOrder = 2;
    vipGroup.add(vipGlassFront);

    const vipClimbShelf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.0, 0.1, 0.55)), oakMat);
    vipClimbShelf.position.set(-0.7, 1.4, -0.65);
    vipGroup.add(vipClimbShelf);

    const vipScratchPost = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.9, 14)), teakMat);
    vipScratchPost.position.set(0.9, 0.58, -0.45);
    vipGroup.add(vipScratchPost);

    const vipOrthoBed = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.15, 0.26, 0.9)), tealAccentMat);
    vipOrthoBed.position.set(-0.45, 0.25, 0.2);
    vipGroup.add(vipOrthoBed);

    const vipBeaconMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f766e, emissive: 0x0d9488, emissiveIntensity: 0.7, roughness: 0.3 }),
    );
    statusLightMeshesRef.current.vip = vipBeaconMat;
    const vipBeacon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.2, 0.1, 0.14)), vipBeaconMat);
    vipBeacon.position.set(0, 2.66, 1.05);
    vipGroup.add(vipBeacon);
    addShadowDisc(vipGroup, 2.2);
    scene.add(vipGroup);
    registerHitbox('vip', [3.3, 2.8, 2.6], [0, 1.35, -1.8]);

    // 3. VVIP ROYAL WING (Right, 9-part composite THREE.Group)
    const vvipGroup = new THREE.Group();
    vvipGroup.position.set(3.9, 0.02, -1.1);
    const vvipBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.2, 0.16, 2.6)), teakMat);
    vvipBase.position.y = 0.08;
    vvipBase.receiveShadow = true;
    vvipGroup.add(vvipBase);

    const vvipWallBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.1, 2.6, 0.18)), teakMat);
    vvipWallBack.position.set(0, 1.4, -1.16);
    vvipWallBack.castShadow = true;
    vvipGroup.add(vvipWallBack);

    const vvipWallSide = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 2.6, 2.45)), oakMat);
    vvipWallSide.position.set(1.46, 1.4, 0);
    vvipGroup.add(vvipWallSide);

    const vvipRoof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.4, 0.18, 2.8)), teakMat);
    vvipRoof.position.y = 2.75;
    vvipRoof.castShadow = true;
    vvipGroup.add(vvipRoof);

    const vvipBrassTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.44, 0.08, 2.84)), brassMat);
    vvipBrassTrim.position.y = 2.86;
    vvipGroup.add(vvipBrassTrim);

    const vvipSofa = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.45, 0.42, 0.9)), creamBedMat);
    vvipSofa.position.set(-0.2, 0.36, -0.2);
    vvipGroup.add(vvipSofa);

    const vvipAcUnit = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 0.28, 0.26)), creamBedMat);
    vvipAcUnit.position.set(0, 2.35, -0.94);
    vvipGroup.add(vvipAcUnit);

    const vvipCameraDome = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.14, 14, 10)), aluminumMat);
    vvipCameraDome.position.set(1.1, 2.45, 0.9);
    vvipGroup.add(vvipCameraDome);

    const vvipBeaconMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f766e, emissive: 0x0d9488, emissiveIntensity: 0.7, roughness: 0.3 }),
    );
    statusLightMeshesRef.current.vvip = vvipBeaconMat;
    const vvipBeacon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.4, 0.1, 0.14)), vvipBeaconMat);
    vvipBeacon.position.set(0, 2.94, 1.28);
    vvipGroup.add(vvipBeacon);
    addShadowDisc(vvipGroup, 2.35);
    scene.add(vvipGroup);
    registerHitbox('vvip', [3.5, 3.0, 2.9], [3.9, 1.5, -1.1]);

    // 4. PLAY GARDEN & COMPOSITE PET MASCOT (Foreground)
    const gardenGroup = new THREE.Group();
    gardenGroup.position.set(-0.2, 0.02, 2.4);

    // Agility hoop
    const hoopRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.62, 0.07, 10, 24)), brassMat);
    hoopRing.position.set(-2.1, 0.85, 0.2);
    hoopRing.castShadow = true;
    gardenGroup.add(hoopRing);

    const hoopStand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.8, 0.12, 0.35)), teakMat);
    hoopStand.position.set(-2.1, 0.06, 0.2);
    gardenGroup.add(hoopStand);

    // Composite Mascot Pet (Shiba / Cat Stylized Companion - 9 parts, bottom-center grounded)
    const petGroup = new THREE.Group();
    petGroup.position.set(0.3, 0, 0.1);
    const furMainMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd9822b, roughness: 0.78 }));
    const furCreamMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.85 }));
    const noseMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.3 }));

    const petBody = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.34, 0.45, 6, 12)), furMainMat);
    petBody.rotation.z = Math.PI / 2;
    petBody.position.set(0, 0.48, 0);
    petBody.castShadow = true;
    petGroup.add(petBody);

    const petHead = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.34, 14, 12)), furMainMat);
    petHead.position.set(0.45, 0.85, 0);
    petHead.castShadow = true;
    petGroup.add(petHead);

    const petSnout = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.16, 10, 8)), furCreamMat);
    petSnout.position.set(0.72, 0.78, 0);
    petGroup.add(petSnout);

    const petNose = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.05, 8, 8)), noseMat);
    petNose.position.set(0.87, 0.82, 0);
    petGroup.add(petNose);

    for (const zSide of [-0.18, 0.18]) {
      const ear = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.11, 0.24, 4)), furMainMat);
      ear.position.set(0.42, 1.18, zSide);
      petGroup.add(ear);
    }

    for (const [lx, lz] of [
      [-0.26, -0.18],
      [-0.26, 0.18],
      [0.24, -0.18],
      [0.24, 0.18],
    ]) {
      const leg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.08, 0.07, 0.36, 8)), furCreamMat);
      leg.position.set(lx, 0.18, lz);
      petGroup.add(leg);
    }

    const collar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.24, 0.04, 8, 16)), tealAccentMat);
    collar.rotation.y = Math.PI / 2;
    collar.rotation.x = 0.3;
    collar.position.set(0.3, 0.68, 0);
    petGroup.add(collar);

    const tail = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.16, 0.055, 8, 14, Math.PI * 1.2)), furMainMat);
    tail.position.set(-0.46, 0.68, 0);
    petGroup.add(tail);

    addShadowDisc(petGroup, 0.65, 0.1, 0);
    gardenGroup.add(petGroup);
    scene.add(gardenGroup);
    registerHitbox('garden', [4.2, 1.8, 2.2], [-0.4, 0.9, 2.4]);

    // Perimeter Stylized Trees (Composite trunk + 2 canopies)
    const foliageMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b7a57, roughness: 0.85 }));
    for (const [tx, tz, scale] of [
      [-7.2, -3.5, 1.1],
      [7.4, -3.2, 1.05],
      [-6.8, 3.8, 0.9],
      [6.9, 3.6, 1.0],
    ]) {
      const tree = new THREE.Group();
      tree.position.set(tx, 0, tz);
      tree.scale.setScalar(scale);
      const trunk = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.24, 1.4, 8)), teakMat);
      trunk.position.y = 0.7;
      tree.add(trunk);
      const crown1 = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.95, 1.5, 7)), foliageMat);
      crown1.position.y = 1.8;
      tree.add(crown1);
      const crown2 = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.7, 1.2, 7)), foliageMat);
      crown2.position.y = 2.6;
      tree.add(crown2);
      addShadowDisc(tree, 0.9);
      scene.add(tree);
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Smooth camera preset transition state
    let transitionActive = false;
    let currentPresetKey: ZonePresetKey = 'overview';
    let isInViewport = true;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    const applyPreset = (key: ZonePresetKey) => {
      currentPresetKey = key;
      const meta = ZONE_PRESETS[key];
      _camGoal.set(...meta.camPos);
      _targetGoal.set(...meta.target);
      transitionActive = true;
      selectZoneRef.current(key);
      requestRender();
    };
    presetTriggerRef.current = applyPreset;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (!isInViewport || document.hidden) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame((now) => {
        renderDirty = false;
        const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        if (transitionActive) {
          const factor = 1 - Math.exp(-7 * dt);
          camera.position.lerp(_camGoal, factor);
          controls.target.lerp(_targetGoal, factor);
          if (camera.position.distanceTo(_camGoal) < 0.03 && controls.target.distanceTo(_targetGoal) < 0.03) {
            camera.position.copy(_camGoal);
            controls.target.copy(_targetGoal);
            transitionActive = false;
          }
        }

        if (autoRotateRef.current && !transitionActive) {
          controls.autoRotate = !isSoftwareGl;
          controls.autoRotateSpeed = 1.4;
          if (isSoftwareGl) {
            // Gentle stepped orbit on software GL without starving main thread
            const angle = dt * 0.45;
            const offset = camera.position.clone().sub(controls.target);
            offset.applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle);
            camera.position.copy(controls.target).add(offset);
          }
        } else {
          controls.autoRotate = false;
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || transitionActive || autoRotateRef.current) {
            requestRender();
          }
        };
        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    }

    // Raycasting on Layer 1 proxy hitboxes
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);

    let pointerDownPos = { x: 0, y: 0 };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moved > 6) return; // Was an orbit drag
      const rect = renderer.domElement.getBoundingClientRect();
      _mouseVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _mouseVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_mouseVec, camera);
      const hits = raycaster.intersectObjects(clickables, false);
      if (hits.length > 0) {
        const zoneKey = hits[0].object.userData.zoneKey as ZonePresetKey | undefined;
        if (zoneKey && zoneKey !== currentPresetKey) {
          applyPreset(zoneKey);
        } else if (zoneKey) {
          applyPreset(zoneKey);
        }
      }
    };

    let lastHover = 0;
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHover < 60) return;
      lastHover = now;
      const rect = renderer.domElement.getBoundingClientRect();
      _mouseVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _mouseVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_mouseVec, camera);
      const hits = raycaster.intersectObjects(clickables, false);
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
    };

    const onControlsStart = () => {
      transitionActive = false;
    };
    const onControlsChange = () => {
      requestRender();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('change', onControlsChange);

    // Resize & IntersectionObserver for zero offscreen GPU/CPU usage
    const onResize = () => {
      const w = container.clientWidth || 960;
      const h = container.clientHeight || 520;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    const resizeObs = new ResizeObserver(onResize);
    resizeObs.observe(container);

    const interObs = new IntersectionObserver(
      (entries) => {
        isInViewport = entries[0]?.isIntersecting ?? true;
        if (isInViewport) requestRender();
      },
      { threshold: 0.05 },
    );
    interObs.observe(container);

    requestRender();

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObs.disconnect();
      interObs.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('change', onControlsChange);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      controls.dispose();
      woodTex.dispose();
      tileTex.dispose();
      shadowTex.dispose();
      envTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Re-trigger render when autoRotate changes
  useEffect(() => {
    if (autoRotate && presetTriggerRef.current) {
      presetTriggerRef.current(activeZone);
    }
  }, [autoRotate, activeZone]);

  const currentMeta = ZONE_PRESETS[activeZone];
  const matchedPkg = currentMeta.packageMatch
    ? packages.find((p) => p.namaPaket.toLowerCase() === currentMeta.packageMatch?.toLowerCase() && p.isActive)
    : undefined;

  const now = Date.now();
  const occupiedCageIds = new Set(
    slots
      .filter(
        (s) =>
          ['checked_in', 'confirmed', 'waiting_verification'].includes(s.statusBooking) ||
          (s.statusBooking === 'pending_payment' && (s.expiresAtMs ?? 0) > now),
      )
      .map((s) => s.cageId),
  );
  const zoneCages = currentMeta.packageMatch
    ? cages.filter(
        (c) => c.isActive && c.namaPaket.toLowerCase() === currentMeta.packageMatch?.toLowerCase(),
      )
    : cages.filter((c) => c.isActive);
  const readyCount = zoneCages.filter((c) => c.statusFisik === 'ready' && !occupiedCageIds.has(c.id)).length;

  return (
    <div
      data-testid="pawguard-3d-viewport"
      data-zone={activeZone}
      className="relative w-full h-[460px] sm:h-[540px] rounded-2xl overflow-hidden border border-stone-200 bg-[#F4F1EA]"
    >
      {/* Dedicated Empty WebGL Mount Container */}
      <div ref={mountRef} className="w-full h-full" />

      {webglUnavailable && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-stone-100 p-6 text-center">
          <p className="text-base font-semibold text-stone-900">Tampilan 3D Tidak Tersedia di Perangkat Ini</p>
          <p className="text-sm text-stone-600 mt-1">
            Silakan jelajahi katalog paket di bawah untuk memilih kamar anabul Anda.
          </p>
        </div>
      )}

      {/* Top-Left Minimal Info Overlay (Zero Backdrop Blur for Smooth FPS) */}
      <div className="absolute top-3 left-3 sm:top-4 sm:left-4 z-10 max-w-[calc(100%-1.5rem)] sm:max-w-sm bg-[#FAF9F6]/95 border border-stone-200 rounded-xl p-3 sm:p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-teal-800">
            Eksplorasi 3D · {currentMeta.label}
          </span>
          <span className="text-xs font-mono-nums text-stone-600">
            {zoneCages.length > 0 ? `${readyCount}/${zoneCages.length} tersedia` : 'Siap dipantau'}
          </span>
        </div>
        <p className="text-xs text-stone-600 mt-1 sm:mt-1.5 leading-relaxed">{currentMeta.subtitle}</p>
        {matchedPkg && (
          <div className="mt-2.5 pt-2 border-t border-stone-200 flex items-center justify-between gap-3">
            <div>
              <span className="text-[11px] text-stone-500 block">Tarif per malam</span>
              <span className="text-sm font-bold font-mono-nums text-stone-900">
                {formatRupiah(matchedPkg.hargaPerMalam)}
              </span>
            </div>
            {onSelectPackageForAction && (
              <button
                type="button"
                onClick={() => onSelectPackageForAction(matchedPkg.namaPaket)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
              >
                Simulasi & Pesan
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Bottom Control Dock (Zero Viewport Occlusion) */}
      <div className="absolute bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[calc(100%-1.5rem)]">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          aria-expanded={!dockCollapsed}
          aria-label={dockCollapsed ? 'Tampilkan kontrol 3D' : 'Sembunyikan kontrol 3D'}
          className="mb-1.5 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-stone-700 bg-[#FAF9F6]/95 border border-stone-200 rounded-lg hover:bg-white transition-colors whitespace-nowrap"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {dockCollapsed ? 'Tampilkan Kontrol (H)' : 'Sembunyikan (H)'}
        </button>

        {!dockCollapsed && (
          <div className="flex flex-nowrap items-center gap-1.5 p-1.5 bg-[#FAF9F6]/95 border border-stone-200 rounded-xl shadow-sm overflow-x-auto max-w-full">
            {(Object.keys(ZONE_PRESETS) as ZonePresetKey[]).map((key) => {
              const active = activeZone === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => presetTriggerRef.current?.(key)}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-stone-700 hover:bg-stone-200/70'
                  }`}
                >
                  {ZONE_PRESETS[key].label}
                </button>
              );
            })}
            <span className="h-4 w-px bg-stone-300 mx-0.5 shrink-0" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setAutoRotate((r) => !r)}
              aria-pressed={autoRotate}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                autoRotate
                  ? 'bg-amber-600 text-white'
                  : 'text-stone-700 hover:bg-stone-200/70'
              }`}
            >
              {autoRotate ? <RotateCw className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {autoRotate ? 'Putar Aktif' : 'Putar Otomatis'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
