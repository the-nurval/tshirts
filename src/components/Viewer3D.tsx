import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import {
  Bounds,
  ContactShadows,
  Environment,
  Lightformer,
  OrbitControls,
  useGLTF,
} from '@react-three/drei'
import * as THREE from 'three'
import { DEFAULT_GARMENT_ID, activeGarment, modelUrl } from '../config/garment'
import { hasPiece } from '../editor/design'
import { knitNormalFor } from './fabricNormal'
import { useT } from '../i18n'
import { ClothSway, injectSway } from './clothSway'
import { printTexture, redrawTexturesNow, setHoverOnTextures, setZonesOnTextures } from '../editor/printTextures'
import { mockup } from '../editor/mockup'
import { type Design } from '../editor/design'
import { PrintDrag3D, type PrintDragHandlers, type PrintHover } from './PrintDrag3D'
import { usePieceName } from './PieceTabs'

// Модель: Y вверх, перед смотрит на +Z, линия плеча около y=0, низ около y=-0.67 м.
/** Низ любой футболки ставим на одну высоту над «полом» — разные размеры стоят одинаково. */
const HEM_Y = -0.34
const FLOOR_Y = -0.36

/** Сила фактуры трикотажа (карта нормалей). */
const KNIT_STRENGTH = 0.5

function makeFabricMaterial(name: string): THREE.MeshPhysicalMaterial {
  const piece = activeGarment().pieces.find((p) => p.id === name)
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    color: '#ffffff',
    roughness: 0.95,
    metalness: 0,
    // Немного «бархатистого» отлива по краям, как у хлопка; сильный отлив делает белую ткань плоской
    sheen: 0.35,
    sheenRoughness: 0.75,
    sheenColor: new THREE.Color('#ffffff'),
    side: THREE.DoubleSide,
    map: printTexture(name),
    normalMap: piece ? knitNormalFor(piece.widthMm, piece.heightMm) : null,
    normalScale: new THREE.Vector2(KNIT_STRENGTH, KNIT_STRENGTH),
  })
  // Изнанка (видна через горловину и низ) чуть темнее, как на фото с невидимым манекеном.
  mat.onBeforeCompile = (shader) => {
    injectSway(shader)
    shader.fragmentShader = shader.fragmentShader
      // Принт лежит поверх цвета ткани по своей прозрачности (стандартная карта бы умножала цвета).
      // Изнутри футболки принт не виден.
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec4 printTexel = texture2D(map, vMapUv);
  if (gl_FrontFacing) diffuseColor.rgb = mix(diffuseColor.rgb, printTexel.rgb, printTexel.a);
#endif`,
      )
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n  if (!gl_FrontFacing) diffuseColor.rgb *= 0.85;',
      )
  }
  return mat
}

/** Молния (тесьма с зубцами) и её бегунок — не цвета ткани, иначе молнию не видно. */
const ZIP_COLOR = '#2b2b2b'
function makeZipMaterial(name: string) {
  const mat = new THREE.MeshStandardMaterial({
    name,
    color: ZIP_COLOR,
    roughness: name === 'zip_pull' ? 0.35 : 0.8,
    metalness: name === 'zip_pull' ? 0.6 : 0,
    side: THREE.DoubleSide,
  })
  // качается вместе с тканью
  mat.onBeforeCompile = injectSway
  return mat
}

function Tshirt({ color, url }: { color: string; url: string }) {
  const gltf = useGLTF(url)

  const { scene, materials, zipMaterials, offsetY } = useMemo(() => {
    const root = gltf.scene.clone(true)
    const mats: THREE.MeshPhysicalMaterial[] = []
    const zipMats: THREE.Material[] = []
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      const name = (mesh.material as THREE.Material).name
      if (name === 'zip' || name === 'zip_pull') {
        const zip = makeZipMaterial(name)
        mesh.material = zip
        mesh.castShadow = true
        zipMats.push(zip)
        return
      }
      const mat = makeFabricMaterial(name)
      mesh.material = mat
      // Тень должна деформироваться вместе с тканью.
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
      depth.onBeforeCompile = injectSway
      mesh.customDepthMaterial = depth
      mesh.castShadow = true
      mesh.receiveShadow = true
      mats.push(mat)
    })
    const box = new THREE.Box3().setFromObject(root)
    return { scene: root, materials: mats, zipMaterials: zipMats, offsetY: HEM_Y - box.min.y }
  }, [gltf])

  useEffect(() => {
    for (const m of materials) {
      m.color.set(color)
      m.sheenColor.set(color).lerp(new THREE.Color('#ffffff'), 0.5)
    }
  }, [color, materials])

  useEffect(
    () => () => {
      materials.forEach((m) => {
        m.normalMap?.dispose()
        m.dispose()
      })
      zipMaterials.forEach((m) => m.dispose())
    },
    [materials, zipMaterials],
  )

  return <primitive object={scene} name="tshirt" position={[0, offsetY, 0]} />
}

/** Ключевой свет при взгляде спереди; при повороте камеры он поворачивается вместе с ней. */
const KEY_POS = new THREE.Vector3(-1.6, 2.2, 2.0)
const Y_AXIS = new THREE.Vector3(0, 1, 0)

/**
 * Свет «ходит» за камерой: с какой стороны ни смотреть, футболка освещена как спереди (слева сверху ярче),
 * и спина не уходит в тень. Так же устроена съёмка мокапа.
 */
function LightFollow() {
  const scene = useThree((s) => s.scene)
  useFrame(({ camera, controls }) => {
    const key = scene.getObjectByName('key-light')
    if (!key) return
    const target = (controls as unknown as { target?: THREE.Vector3 } | null)?.target
    const a = Math.atan2(camera.position.x - (target?.x ?? 0), camera.position.z - (target?.z ?? 0))
    key.position.copy(KEY_POS).applyAxisAngle(Y_AXIS, a)
    key.updateMatrixWorld()
    scene.environmentRotation.set(0, a, 0)
  })
  return null
}

/** На какой стороне (знак x относительно центра) лежит деталь — например, левый рукав. */
function sideOf(tshirt: THREE.Object3D, centre: THREE.Vector3, id: string) {
  let sign = id === 'sleeve_left' ? 1 : -1
  tshirt.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh && (m.material as THREE.Material).name === id) {
      sign = Math.sign(new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3()).x - centre.x) || sign
    }
  })
  return sign
}

export type CameraView = 'front' | 'back' | 'left' | 'right'
/** Запрос на поворот камеры; n меняется при каждом нажатии, чтобы повтор той же кнопки тоже срабатывал.
 *  reset — вид как при открытии: спереди, изделие целиком в кадре. */
type ViewRequest = { view: CameraView | 'reset'; n: number }
/** Запас вокруг изделия при «Сбросить вид» — как у Bounds при открытии. */
const FIT_MARGIN = 1.32

/**
 * Плавный поворот камеры к ракурсу: камера обходит изделие по кругу на прежнем расстоянии
 * и возвращается на обычную высоту взгляда. Если человек сам потянет 3D — поворот прекращается.
 */
function CameraViews({ request }: { request: ViewRequest | null }) {
  const scene = useThree((s) => s.scene)
  const controls = useThree((s) => s.controls) as unknown as
    | (THREE.EventDispatcher<{ start: object }> & { target: THREE.Vector3; update: () => void })
    | null
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const goal = useRef<{ azimuth: number; polar: number; radius?: number; target?: THREE.Vector3 } | null>(null)
  useEffect(() => {
    if (!controls) return
    const stop = () => (goal.current = null)
    controls.addEventListener('start', stop)
    return () => controls.removeEventListener('start', stop)
  }, [controls])
  useEffect(() => {
    if (!request) return
    const tshirt = scene.getObjectByName('tshirt')
    let azimuth = 0
    if (request.view === 'back') azimuth = Math.PI
    else if ((request.view === 'left' || request.view === 'right') && tshirt) {
      const centre = new THREE.Box3().setFromObject(tshirt).getCenter(new THREE.Vector3())
      azimuth = (sideOf(tshirt, centre, request.view === 'left' ? 'sleeve_left' : 'sleeve_right') * Math.PI) / 2
    }
    // Высота взгляда — как у камеры при открытии
    goal.current = { azimuth, polar: Math.atan2(2.4, 0.1) }
    if (request.view === 'reset' && tshirt) {
      // Изделие целиком в кадре: расстояние по высоте и ширине кадра
      const box = new THREE.Box3().setFromObject(tshirt)
      const dim = box.getSize(new THREE.Vector3())
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
      const aspect = size.width / Math.max(1, size.height)
      const radius = FIT_MARGIN * Math.max(dim.y / 2 / tan, dim.x / 2 / (tan * aspect)) + dim.z / 2
      goal.current = { ...goal.current, radius, target: box.getCenter(new THREE.Vector3()) }
    }
  }, [request, scene, camera, size])
  useFrame((state, delta) => {
    const g = goal.current
    if (!g || !controls) return
    const k = 1 - Math.exp(-delta * 8)
    const dT = g.target ? g.target.clone().sub(controls.target) : new THREE.Vector3()
    const off = state.camera.position.clone().sub(controls.target)
    const sph = new THREE.Spherical().setFromVector3(off)
    // Кратчайший путь по кругу
    let dA = g.azimuth - sph.theta
    dA = Math.atan2(Math.sin(dA), Math.cos(dA))
    const dP = g.polar - sph.phi
    const dR = g.radius ? g.radius - sph.radius : 0
    if (Math.abs(dA) < 0.002 && Math.abs(dP) < 0.002 && Math.abs(dR) < 0.002 && dT.length() < 0.001) {
      sph.theta = g.azimuth
      sph.phi = g.polar
      if (g.radius) sph.radius = g.radius
      if (g.target) controls.target.copy(g.target)
      goal.current = null
    } else {
      sph.theta += dA * k
      sph.phi += dP * k
      sph.radius += dR * k
      controls.target.add(dT.multiplyScalar(k))
    }
    state.camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph))
    state.camera.lookAt(controls.target)
    controls.update()
  })
  return null
}

/** Угол обзора 3/4 — насколько разворачиваем футболку от фронтального вида. */
const QUARTER = (35 * Math.PI) / 180
/** Запас вокруг футболки в кадре листа мокапа. */
const SHEET_MARGIN = 1.06

/**
 * Съёмка для листа мокапа. Камера обходит футболку по кругу, а ключевой свет и студийное окружение
 * поворачиваются вместе с камерой — каждый вид освещён одинаково. Масштаб у всех видов общий.
 */
function MockupCapture() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  useEffect(() => {
    mockup.renderViews = (views, w, h) => {
      const tshirt = scene.getObjectByName('tshirt')
      const key = scene.getObjectByName('key-light')
      if (!tshirt || !key) return []
      tshirt.updateWorldMatrix(true, true)
      const box = new THREE.Box3().setFromObject(tshirt)
      // В кадр берём и мягкую тень на «полу» под футболкой
      box.min.y = Math.min(box.min.y, FLOOR_Y - 0.04)
      const centre = box.getCenter(new THREE.Vector3())
      const dim = box.getSize(new THREE.Vector3())
      // На какой стороне (x) какой рукав — чтобы развернуть футболку к нужному
      const angleOf = (v: (typeof views)[number]) => {
        if (v.kind === 'front') return 0
        if (v.kind === 'back') return Math.PI
        const s = sideOf(tshirt, centre, (v as { toward: string }).toward)
        if (v.kind === 'side') return (s * Math.PI) / 2
        if (v.kind === 'quarterFront') return s * QUARTER
        return Math.PI - s * QUARTER
      }

      const cam = new THREE.PerspectiveCamera(30, w / h, 0.05, 20)
      const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))
      const wide = Math.max(dim.x, dim.z)
      const dist = SHEET_MARGIN * Math.max(dim.y / 2 / tan, wide / 2 / (tan * cam.aspect)) + Math.min(dim.x, dim.z) / 2
      const lift = 0.04

      const prevRatio = gl.getPixelRatio()
      const keyPos = key.position.clone()
      const envRot = scene.environmentRotation.clone()
      const out: HTMLCanvasElement[] = []
      // В мокапе зон и подсветки принта быть не должно
      redrawTexturesNow(false)
      gl.setPixelRatio(1)
      gl.setSize(w, h, false)
      try {
        for (const v of views) {
          const a = angleOf(v)
          cam.position.set(centre.x + dist * Math.sin(a), centre.y + lift, centre.z + dist * Math.cos(a))
          cam.lookAt(centre.x, centre.y, centre.z)
          key.position.copy(KEY_POS).applyAxisAngle(Y_AXIS, a)
          key.updateMatrixWorld()
          scene.environmentRotation.set(0, a, 0)
          gl.render(scene, cam)
          // Копируем кадр сразу, пока браузер не очистил буфер WebGL.
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          c.getContext('2d')!.drawImage(gl.domElement, 0, 0)
          out.push(c)
        }
      } finally {
        key.position.copy(keyPos)
        key.updateMatrixWorld()
        scene.environmentRotation.copy(envRot)
        redrawTexturesNow(true)
        gl.setPixelRatio(prevRatio)
        gl.setSize(size.width, size.height, false)
        gl.render(scene, camera)
      }
      return out
    }
    return () => {
      mockup.renderViews = null
    }
  }, [gl, scene, camera, size])
  return null
}

/**
 * Пока модель грузится, Suspense показывает этот «флажок» — он сообщает наверх, и надпись рисуется
 * обычной разметкой поверх 3D (не внутри сцены: так не бывает гонки при быстрой смене модели).
 */
function LoadingFlag({ onChange }: { onChange: (loading: boolean) => void }) {
  useEffect(() => {
    onChange(true)
    return () => onChange(false)
  }, [onChange])
  return null
}

export function Viewer3D({ color, garmentId, design, drag, corner }: {
  color: string
  garmentId: string
  design: Design
  drag: PrintDragHandlers
  /** Над кнопкой зон в правом верхнем углу (список изделий). */
  corner?: ReactNode
}) {
  const t = useT()
  const [zones, setZones] = useState(false)
  const [loading, setLoading] = useState(false)
  const [viewRequest, setViewRequest] = useState<ViewRequest | null>(null)
  const views: CameraView[] = hasPiece('sleeve_left') ? ['front', 'back', 'left', 'right'] : ['front', 'back']
  const viewName: Record<CameraView, string> = { front: t.cameraFront, back: t.cameraBack, left: t.cameraLeft, right: t.cameraRight }
  const viewTitle: Record<CameraView, string> = { front: t.cameraFront, back: t.cameraBack, left: t.cameraLeftTitle, right: t.cameraRightTitle }
  // Пока принт тянут по модели, зоны видны всегда — после отпускания возвращается выбор кнопки
  const [dragging, setDragging] = useState(false)
  const showZones = zones || dragging
  const pieceName = usePieceName()
  const viewerRef = useRef<HTMLDivElement>(null)
  // Принт под курсором: рамка на ткани (printTextures) и подпись с размером рядом с курсором
  const [hover, setHover] = useState<PrintHover | null>(null)
  useEffect(() => setHoverOnTextures(hover && { piece: hover.piece, id: hover.id }), [hover?.piece, hover?.id])
  const hoverItem = hover ? design[hover.piece].find((it) => it.id === hover.id) : undefined
  const hoverLabel = (() => {
    const box = viewerRef.current?.getBoundingClientRect()
    if (!hover || !hoverItem || !box) return null
    const x = Math.min(hover.clientX - box.left + 16, box.width - 200)
    const y = hover.clientY - box.top + 20
    return (
      <div className="viewer-print-label" style={{ left: Math.max(4, x), top: y }}>
        {pieceName(hover.piece)} · {Math.round(hoverItem.widthMm)} × {Math.round(hoverItem.heightMm)} {t.mm}
      </div>
    )
  })()
  useEffect(() => setZonesOnTextures(showZones), [showZones])
  // Новые зоны при смене мужская/женская — перерисовать
  useEffect(() => {
    if (showZones) setZonesOnTextures(true)
  }, [garmentId, showZones])
  const dragHandlers = useMemo<PrintDragHandlers>(
    () => ({
      onPick: (piece, id) => {
        setDragging(true)
        drag.onPick(piece, id)
      },
      onMove: drag.onMove,
      onEnd: () => {
        setDragging(false)
        drag.onEnd()
      },
      onHover: setHover,
    }),
    [drag],
  )
  return (
    <div className="viewer" ref={viewerRef} data-tour="viewer">
      <Canvas
        shadows={{ type: THREE.PCFShadowMap }}
        dpr={[1, 2]}
        camera={{ position: [0, 0.1, 2.4], fov: 30, near: 0.05, far: 20 }}
        gl={{ antialias: true, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 0.98 }}
      >
        <directionalLight
          name="key-light"
          position={KEY_POS.toArray()}
          intensity={1.5}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
          shadow-normalBias={0.02}
          shadow-radius={6}
          shadow-camera-left={-0.6}
          shadow-camera-right={0.6}
          shadow-camera-top={0.6}
          shadow-camera-bottom={-0.6}
          shadow-camera-near={0.5}
          shadow-camera-far={6}
        />
        {/* Студийный свет без внешних HDR-файлов: светящиеся панели вокруг модели. */}
        <Environment resolution={256}>
          {/* Свет неравномерный — слева сверху ярче, справа и снизу темнее: так на белой ткани виден объём */}
          <Lightformer form="rect" intensity={1.1} position={[-1.5, 1.5, 3]} scale={[3, 3, 1]} />
          <Lightformer form="rect" intensity={1.1} position={[0, 3, 0.5]} scale={[4, 4, 1]} />
          <Lightformer form="rect" intensity={0.7} position={[-3, 1, 0]} scale={[3, 3, 1]} />
          <Lightformer form="rect" intensity={0.45} position={[3, 0.5, 0.5]} scale={[3, 3, 1]} />
          <Lightformer form="rect" intensity={0.5} position={[0, 1, -3]} scale={[4, 3, 1]} />
        </Environment>

        <Suspense fallback={<LoadingFlag onChange={setLoading} />}>
          <Bounds fit observe margin={1.15}>
            <Tshirt color={color} url={modelUrl(garmentId)} />
          </Bounds>
          <ContactShadows position={[0, FLOOR_Y, 0]} opacity={0.35} scale={2} blur={2.4} far={0.8} resolution={512} />
        </Suspense>

        <OrbitControls
          makeDefault
          enablePan={false}
          enableDamping
          dampingFactor={0.08}
          minDistance={0.8}
          maxDistance={6}
          minPolarAngle={Math.PI * 0.15}
          maxPolarAngle={Math.PI * 0.62}
        />
        <CameraViews request={viewRequest} />
        <ClothSway />
        <LightFollow />
        <MockupCapture />
        <PrintDrag3D design={design} handlers={dragHandlers} />
      </Canvas>
      {loading && (
        <div className="viewer-overlay">
          <div className="viewer-loading">{t.loadingModel}</div>
        </div>
      )}
      {/* Ракурсы — выпадающим списком: выбор поворачивает модель, подпись снова становится «Ракурс» */}
      <select
        className="garment-select viewer-views"
        aria-label={t.cameraViews}
        title={t.cameraViews}
        value=""
        onChange={(e) => {
          const v = e.target.value as CameraView
          if (v) setViewRequest((r) => ({ view: v, n: (r?.n ?? 0) + 1 }))
        }}
      >
        <option value="" disabled hidden>
          {t.cameraViews}
        </option>
        {views.map((v) => (
          <option key={v} value={v} title={viewTitle[v]}>
            {viewName[v]}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="button viewer-icon viewer-reset"
        title={t.cameraReset}
        aria-label={t.cameraReset}
        onClick={() => setViewRequest((r) => ({ view: 'reset', n: (r?.n ?? 0) + 1 }))}
      >
        <svg width="20" height="20" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 8a5 5 0 1 0 1.5-3.6M3 2.5v2.5h2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        data-tour="zones"
        className="chip viewer-icon viewer-zones"
        aria-pressed={zones}
        title={t.viewerZones}
        aria-label={t.viewerZones}
        onClick={() => setZones((v) => !v)}
      >
        <svg width="20" height="20" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="2.5" y="2.5" width="11" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" />
        </svg>
      </button>
      <div className="viewer-corner">
        {corner}
      </div>
      {hoverLabel}
    </div>
  )
}

useGLTF.preload(modelUrl(DEFAULT_GARMENT_ID))
