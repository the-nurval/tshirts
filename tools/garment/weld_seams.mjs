// Сшивка швов мужской толстовки, собранной из двух моделей (combine_hoodies.mjs).
// Перед, боковые вставки и нижняя резинка взяты от толстовки без молнии, спинка, рукава и капюшон —
// от толстовки на молнии. Края деталей разных моделей расходятся на 5–40 мм, и в щели видна изнанка.
// Здесь свободные края пересаженных деталей притягиваются к краям деталей-основы, сдвиг плавно
// затухает внутрь детали. Двигаются только позиции вершин, развёртка (UV) остаётся прежней,
// поэтому принт ложится на 3D так же, как на выкройке.

const GRAFT = ['front', 'side_left', 'side_right', 'hem_rib']
const BASE = ['back', 'sleeve_left', 'sleeve_right', 'hood_left', 'hood_right', 'hood_lining']
/** К каким деталям-основам пришивается каждая пересаженная деталь. */
const PAIRS = {
  front: ['back', 'sleeve_left', 'sleeve_right', 'hood_left', 'hood_right', 'hood_lining'],
  side_left: ['back', 'sleeve_left'],
  side_right: ['back', 'sleeve_right'],
  hem_rib: ['back'],
}
const MAX_GAP = 0.06 // дальше этого край не притягиваем: это не шов
const INTERNAL = 0.004 // край ближе этого к другой пересаженной детали — шов между ними, его не трогаем
const SIGMA = 0.03 // радиус затухания сдвига внутрь детали
const W0 = 0.02
const CORNER = 0.02 // окрестность точки схода трёх деталей

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function boundaryEdges(I) {
  const count = new Map()
  for (let t = 0; t < I.length; t += 3) {
    for (const [a, b] of [[I[t], I[t + 1]], [I[t + 1], I[t + 2]], [I[t + 2], I[t]]]) {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`
      count.set(k, (count.get(k) || 0) + 1)
    }
  }
  return [...count].filter(([, n]) => n === 1).map(([k]) => k.split('_').map(Number))
}

/** Ближайшая точка на ломаной из отрезков. */
function nearestOnSegments(p, segs) {
  let best = Infinity
  let bq = null
  for (const [a, b] of segs) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const L = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-12
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / L))
    const q = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]
    const d = dist(p, q)
    if (d < best) {
      best = d
      bq = q
    }
  }
  return [best, bq]
}

function readMesh(mesh) {
  const prim = mesh.listPrimitives()[0]
  const a = prim.getAttribute('POSITION')
  const v = [0, 0, 0]
  const P = []
  for (let i = 0; i < a.getCount(); i++) {
    a.getElement(i, v)
    P.push([...v])
  }
  return { prim, a, P, I: Array.from(prim.getIndices().getArray()) }
}

/**
 * Один проход сшивки.
 * @param doc документ собранной толстовки
 * @param zipFront { P, I } — перед толстовки на молнии: по нему находятся точки, где сходились
 *   спинка, рукав или капюшон и перед (там после пересадки остаются уголки-дырки)
 * @param fill закрыть такие уголки треугольниками-заплатками
 */
export function weldSeams(doc, zipFront, { fill = false } = {}) {
  const M = {}
  for (const mesh of doc.getRoot().listMeshes()) M[mesh.getName()] = readMesh(mesh)
  const edgesOf = (n) => boundaryEdges(M[n].I)
  const vertsOf = (n) => new Set(edgesOf(n).flat())
  const segsOf = (n) => edgesOf(n).map(([a, b]) => [M[n].P[a], M[n].P[b]])

  const SEGS = Object.fromEntries(BASE.filter((n) => M[n]).map((n) => [n, segsOf(n)]))
  const GSEGS = Object.fromEntries(GRAFT.map((n) => [n, segsOf(n)]))
  const closest = (p, n) => nearestOnSegments(p, PAIRS[n].flatMap((k) => SEGS[k] || []))

  // у резинки пришивается только верхний край, нижний и торцы свободны
  const hemTop = (p) => {
    let hi = -Infinity
    for (const q of M.hem_rib.P) if (Math.hypot(q[0] - p[0], q[2] - p[2]) < 0.02) hi = Math.max(hi, q[1])
    return p[1] > hi - 0.006
  }
  const internal = (n, p) => GRAFT.some((k) => k !== n && nearestOnSegments(p, GSEGS[k])[0] < INTERNAL)
  const canSnap = (n, p) => (n !== 'hem_rib' || hemTop(p)) && !internal(n, p)

  // точки схода: спинка встречает рукав или капюшон там, где у модели на молнии был край переда
  const zipFrontEdge = [...new Set(boundaryEdges(zipFront.I).flat())].map((i) => zipFront.P[i])
  const near = (p, list, t) => list.some((q) => dist(p, q) < t)
  const backVerts = [...vertsOf('back')].map((i) => M.back.P[i])
  const corners = []
  for (const k of ['sleeve_left', 'sleeve_right', 'hood_left', 'hood_right']) {
    const kv = [...vertsOf(k)].map((i) => M[k].P[i])
    for (const p of backVerts) if (near(p, kv, 0.002) && near(p, zipFrontEdge, 0.003)) corners.push(p)
  }

  // у точек схода край спинки, разошедшийся с рукавом или капюшоном, прижимаем к ним
  {
    const arr = M.back.a.getArray().slice()
    for (const i of vertsOf('back')) {
      const p = M.back.P[i]
      if (!corners.some((T) => dist(p, T) < CORNER)) continue
      let best = [Infinity, null]
      for (const k of ['sleeve_left', 'sleeve_right', 'hood_left', 'hood_right']) {
        const r = nearestOnSegments(p, SEGS[k])
        if (r[0] < best[0]) best = r
      }
      if (best[0] > 0.0005 && best[0] < 0.012) arr.set(best[1], 3 * i)
    }
    M.back.a.setArray(arr)
  }

  // опорные сдвиги: свободные края пересаженных деталей → ближайший край основы
  const anchors = []
  for (const n of GRAFT) {
    for (const i of vertsOf(n)) {
      const p = M[n].P[i]
      if (!canSnap(n, p)) continue
      const [d, q] = closest(p, n)
      if (d < MAX_GAP) anchors.push([p, [q[0] - p[0], q[1] - p[1], q[2] - p[2]]])
    }
  }
  // ближайшая к точке схода вершина края каждой детали встаёт точно в неё
  const cornerSnap = new Map()
  for (const T of corners) {
    for (const n of ['front', 'side_left', 'side_right']) {
      let best = 0.025
      let bi = -1
      for (const i of vertsOf(n)) {
        const p = M[n].P[i]
        const d = dist(p, T)
        if (d < best && canSnap(n, p)) {
          best = d
          bi = i
        }
      }
      if (bi < 0) continue
      cornerSnap.set(`${n}:${bi}`, T)
      const p = M[n].P[bi]
      anchors.push([p, [T[0] - p[0], T[1] - p[1], T[2] - p[2]]])
    }
  }
  const field = (p) => {
    let sx = 0, sy = 0, sz = 0, sw = 0
    for (const [a, D] of anchors) {
      const d2 = (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2 + (p[2] - a[2]) ** 2
      if (d2 > 9 * SIGMA * SIGMA) continue
      const w = Math.exp(-d2 / (SIGMA * SIGMA))
      sx += w * D[0]
      sy += w * D[1]
      sz += w * D[2]
      sw += w
    }
    const s = sw + W0
    return [sx / s, sy / s, sz / s]
  }

  // края — точно на шов, остальное — плавным полем сдвигов
  for (const n of GRAFT) {
    const edge = vertsOf(n)
    const arr = M[n].a.getArray().slice()
    M[n].P.forEach((p, i) => {
      let D = field(p)
      const T = cornerSnap.get(`${n}:${i}`)
      if (T) D = [T[0] - p[0], T[1] - p[1], T[2] - p[2]]
      else if (edge.has(i) && canSnap(n, p)) {
        const [d, q] = closest(p, n)
        if (d < MAX_GAP) D = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]
      }
      arr[3 * i] += D[0]
      arr[3 * i + 1] += D[1]
      arr[3 * i + 2] += D[2]
    })
    M[n].a.setArray(arr)
  }

  // заплатки: треугольники от точки схода к соседнему краю детали закрывают оставшийся уголок
  if (fill) {
    for (const [key, T] of cornerSnap) {
      const [n, bs] = key.split(':')
      const bi = Number(bs)
      const { prim } = M[n]
      const { P, I } = readMesh(doc.getRoot().listMeshes().find((m) => m.getName() === n))
      const directed = new Set()
      for (let t = 0; t < I.length; t += 3) {
        for (const [x, y] of [[I[t], I[t + 1]], [I[t + 1], I[t + 2]], [I[t + 2], I[t]]]) directed.add(`${x}_${y}`)
      }
      const add = []
      for (const [x, y] of boundaryEdges(I)) {
        if (x === bi || y === bi || dist(P[x], T) >= CORNER || dist(P[y], T) >= CORNER) continue
        const [u, w] = directed.has(`${x}_${y}`) ? [y, x] : [x, y]
        add.push(u, w, bi)
      }
      if (add.length) prim.setIndices(prim.getIndices().clone().setArray(new Uint32Array([...I, ...add])))
    }
  }
}
