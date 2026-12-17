// Толстовки, собранные из двух моделей CLO (после build.sh, все размеры):
//  • мужская без молнии — перед, боковые вставки, карман и нижняя резинка от мужской без молнии,
//    спинка, рукава, манжеты и капюшон (лежачий) — от мужской на молнии; швы между ними сшиваются
//    (weld_seams.mjs);
//  • женская на молнии — женская без молнии (тот же крой и капюшон) с молнией по центру переда.
// Выкройки (src/config/garments) собираются так же: каждая деталь — из той модели, откуда её сетка,
// поэтому развёртка принта на 3D совпадает с выкройкой.
// Запуск: node tools/garment/combine_hoodies.mjs  (читает и пишет public/models и src/config/garments).
// Мужская без молнии читается из public/models/hoodie_men_*.glb и туда же пишется, поэтому скрипт
// запускается на свежих моделях после сборки (build.sh), а не повторно.
import { readFileSync, writeFileSync } from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions'
import { quantize, reorder } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { weldSeams } from './weld_seams.mjs'

const MODELS = 'public/models'
const CONFIGS = 'src/config/garments'
const SIZES = ['xs', 's', 'm', 'l', 'xl']

await MeshoptDecoder.ready
await MeshoptEncoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })

const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'))
const writeJson = (f, d) => writeFileSync(f, JSON.stringify(d, null, 2) + '\n')

/** Сжатие как в slim.mjs: позиции float, нормали и развёртка — 16 бит, meshopt. */
async function save(doc, file) {
  await doc.transform(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD_0)$/, patternTargets: /^(NORMAL|TEXCOORD_0)$/, quantizeNormal: 16, quantizeTexcoord: 16 }),
  )
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  await io.write(file, doc)
}

/** Добавить в документ сетку (позиции, нормали, развёртка, индексы) с материалом по имени детали. */
function addMesh(doc, name, attrs, indices) {
  const root = doc.getRoot()
  const buf = root.listBuffers()[0]
  const prim = doc.createPrimitive().setMaterial(doc.createMaterial(name))
  for (const [sem, { type, array, normalized }] of Object.entries(attrs)) {
    prim.setAttribute(sem, doc.createAccessor().setType(type).setArray(array).setNormalized(!!normalized).setBuffer(buf))
  }
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buf))
  root.listScenes()[0].addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)))
}

function removeNodes(doc, names) {
  for (const n of doc.getRoot().listNodes()) {
    if (!names.includes(n.getName())) continue
    n.getMesh()?.dispose()
    n.dispose()
  }
}

// ---------- Мужская без молнии
const MEN_FROM_PLAIN = ['front', 'side_left', 'side_right', 'pocket', 'hem_rib']
for (const s of SIZES) {
  const base = await io.read(`${MODELS}/hoodie_zip_men_${s}.glb`)
  const donor = await io.read(`${MODELS}/hoodie_men_${s}.glb`)
  const zipFrontPrim = base.getRoot().listMeshes().find((m) => m.getName() === 'front').listPrimitives()[0]
  const zipFront = { I: Array.from(zipFrontPrim.getIndices().getArray()), P: [] }
  const zpos = zipFrontPrim.getAttribute('POSITION')
  for (let i = 0; i < zpos.getCount(); i++) zipFront.P.push(zpos.getElement(i, [0, 0, 0]))
  removeNodes(base, [...MEN_FROM_PLAIN, 'zip', 'zip_pull'])
  for (const mesh of donor.getRoot().listMeshes()) {
    if (!MEN_FROM_PLAIN.includes(mesh.getName())) continue
    const p = mesh.listPrimitives()[0]
    const attrs = Object.fromEntries(
      p.listSemantics().map((sem) => {
        const a = p.getAttribute(sem)
        return [sem, { type: a.getType(), array: a.getArray().slice(), normalized: a.getNormalized() }]
      }),
    )
    addMesh(base, mesh.getName(), attrs, p.getIndices().getArray().slice())
  }
  weldSeams(base, zipFront)
  weldSeams(base, zipFront, { fill: true })
  await save(base, `${MODELS}/hoodie_men_${s}.glb`)

  const zipCfg = readJson(`${CONFIGS}/hoodie_zip_men_${s}.json`)
  const plainCfg = readJson(`${CONFIGS}/hoodie_men_${s}.json`)
  const pieces = [
    ...zipCfg.pieces.filter((p) => !MEN_FROM_PLAIN.includes(p.id) && !p.id.startsWith('zip')),
    ...plainCfg.pieces.filter((p) => MEN_FROM_PLAIN.includes(p.id)),
  ]
  const order = plainCfg.pieces.map((p) => p.id)
  pieces.sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99))
  writeJson(`${CONFIGS}/hoodie_men_${s}.json`, {
    ...plainCfg,
    measurements: { ...plainCfg.measurements, comment: 'Модель собрана из двух образцов CLO (tools/garment/combine_hoodies.mjs): перед, бока, карман и резинка — от толстовки без молнии, остальное — от толстовки на молнии.' },
    pieces,
  })
  console.log(`hoodie_men_${s}: перед без молнии + капюшон от толстовки на молнии, швы сшиты`)
}

// ---------- Женская на молнии
const ZIP_HALF = 0.005 // тесьма 10 мм
for (const s of SIZES) {
  const doc = await io.read(`${MODELS}/hoodie_women_${s}.glb`)
  // Поверхность переда (вместе с нижней резинкой) по центральной линии, срезами через 3 мм
  const pts = []
  for (const mesh of doc.getRoot().listMeshes()) {
    if (!['front', 'hem_rib'].includes(mesh.getName())) continue
    const pos = mesh.listPrimitives()[0].getAttribute('POSITION')
    const v = [0, 0, 0]
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v)
      if (Math.abs(v[0]) < 0.006) pts.push([...v])
    }
  }
  const minY = Math.min(...pts.map((p) => p[1]))
  const maxY = Math.max(...pts.map((p) => p[1]))
  const STEP = 0.003
  const slices = []
  for (let y = minY + 0.002; y <= maxY; y += STEP) {
    let z = -Infinity
    for (const p of pts) if (Math.abs(p[1] - y) < 0.0025 && p[2] > z) z = p[2]
    if (z > -Infinity) slices.push([y, z])
  }
  const zs = slices.map((_, i) => {
    const w = slices.slice(Math.max(0, i - 2), i + 3)
    return w.reduce((t, q) => t + q[1], 0) / w.length
  })
  const P = [], N = [], UV = [], I = []
  slices.forEach(([y], i) => {
    const dz = (zs[Math.min(i + 1, zs.length - 1)] - zs[Math.max(i - 1, 0)]) / (2 * STEP)
    const l = Math.hypot(dz, 1)
    const ny = -dz / l
    const nz = 1 / l
    const yy = y + ny * 0.0015
    const zz = zs[i] + nz * 0.0015
    P.push(-ZIP_HALF, yy, zz, ZIP_HALF, yy, zz)
    N.push(0, ny, nz, 0, ny, nz)
    UV.push(0, i / slices.length, 1, i / slices.length)
    if (i > 0) {
      const k = 2 * i
      I.push(k - 2, k - 1, k, k - 1, k + 1, k)
    }
  })
  removeNodes(doc, ['zip', 'zip_pull'])
  addMesh(doc, 'zip', {
    POSITION: { type: 'VEC3', array: new Float32Array(P) },
    NORMAL: { type: 'VEC3', array: new Float32Array(N) },
    TEXCOORD_0: { type: 'VEC2', array: new Float32Array(UV) },
  }, new Uint32Array(I))
  // бегунок у горловины: пластинка 9 × 28 мм чуть впереди тесьмы
  const top = slices.length - 1
  const ty = slices[top][0] - 0.004
  const tz = zs[top] + 0.004
  addMesh(doc, 'zip_pull', {
    POSITION: { type: 'VEC3', array: new Float32Array([-0.0045, ty, tz, 0.0045, ty, tz, 0.0045, ty - 0.028, tz + 0.002, -0.0045, ty - 0.028, tz + 0.002]) },
    NORMAL: { type: 'VEC3', array: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]) },
    TEXCOORD_0: { type: 'VEC2', array: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]) },
  }, new Uint32Array([0, 2, 1, 0, 3, 2]))
  await save(doc, `${MODELS}/hoodie_zip_women_${s}.glb`)

  const cfg = readJson(`${CONFIGS}/hoodie_women_${s}.json`)
  writeJson(`${CONFIGS}/hoodie_zip_women_${s}.json`, {
    ...cfg,
    product: 'hoodie_zip',
    measurements: {
      ...cfg.measurements,
      product: 'hoodie_zip',
      comment: 'Модель — женская толстовка без молнии с молнией по центру переда (tools/garment/combine_hoodies.mjs).',
    },
  })
  console.log(`hoodie_zip_women_${s}: женская толстовка + молния, ${Math.round((slices[top][0] - slices[0][0]) * 1000)} мм`)
}
