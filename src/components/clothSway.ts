import { useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import type * as THREE from 'three'

/**
 * Имитация инерции ткани при вращении (Этап 1.5).
 *
 * Камера вращается вокруг футболки; для ткани это то же самое, что футболка вращается в обратную сторону.
 * Низ и рукава «отстают» от вращения: вершины поворачиваются вокруг вертикальной оси на угол
 * twist × вес, где вес = 0 у плеч и 1 у низа и манжет. twist ведёт пружина с затуханием,
 * поэтому после остановки ткань возвращается с небольшим перехлёстом. Плюс лёгкий «раскрыв» низа
 * (центробежный эффект). Всё в вершинном шейдере — дёшево даже на телефоне.
 */

export const SWAY = {
  /** рад отставания на 1 рад/с скорости вращения */
  lagPerSpeed: 0.09,
  maxTwist: 0.3,
  /** жёсткость и затухание пружины (недодемпфирована → лёгкое покачивание) */
  stiffness: 50,
  damping: 4,
  /** раскрыв низа: доля радиуса на 1 (рад/с)² */
  flarePerSpeed2: 0.004,
  maxFlare: 0.05,
}

/** Только в режиме разработки: window.__sway.override = { twist, flare } — для проверки на скриншотах. */
export const swayUniforms = {
  uTwist: { value: 0 },
  uFlare: { value: 0 },
}

const swayDebug: { override: { twist: number; flare: number } | null; uniforms: typeof swayUniforms } = {
  override: null,
  uniforms: swayUniforms,
}
if (import.meta.env.DEV) (window as unknown as { __sway: typeof swayDebug }).__sway = swayDebug

// Координаты модели: y=0 — линия плеча, низ около y=-0.67, манжеты около |x|=0.37 (м).
const GLSL_COMMON = /* glsl */ `
uniform float uTwist;
uniform float uFlare;
float swayWeight(vec3 p) {
  float hem = 1.0 - smoothstep(-0.67, -0.12, p.y);
  hem = hem * sqrt(hem);
  float sleeve = smoothstep(0.24, 0.38, abs(p.x)) * 0.8;
  return max(hem, sleeve);
}
vec3 swayRotate(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
`

/** Встраивает деформацию в шейдер любого стандартного материала three.js (в т.ч. материала теней). */
export function injectSway(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uTwist = swayUniforms.uTwist
  shader.uniforms.uFlare = swayUniforms.uFlare
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + GLSL_COMMON)
    .replace(
      '#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\n  objectNormal = swayRotate(objectNormal, uTwist * swayWeight(position));',
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  float swayW = swayWeight(position);
  transformed = swayRotate(transformed, uTwist * swayW);
  transformed.xz *= 1.0 + uFlare * swayW;`,
    )
}

type AngleControls = { getAzimuthalAngle(): number }

/** Обновляет uniforms по скорости вращения камеры (OrbitControls с makeDefault). */
export function ClothSway() {
  const controls = useThree((s) => s.controls) as unknown as AngleControls | null
  const ref = useRef({ prevAz: NaN, twist: 0, twistVel: 0, flare: 0 })

  useFrame((_, rawDt) => {
    if (!controls) return
    const state = ref.current
    const dt = Math.min(rawDt, 1 / 30)
    if (dt <= 0) return
    const az = controls.getAzimuthalAngle()
    let dAz = Number.isNaN(state.prevAz) ? 0 : az - state.prevAz
    if (dAz > Math.PI) dAz -= 2 * Math.PI
    if (dAz < -Math.PI) dAz += 2 * Math.PI
    state.prevAz = az

    // Скорость вращения футболки относительно камеры противоположна скорости камеры.
    const shirtSpeed = -dAz / dt
    const target = clamp(-SWAY.lagPerSpeed * shirtSpeed, SWAY.maxTwist)
    const acc = SWAY.stiffness * (target - state.twist) - SWAY.damping * state.twistVel
    state.twistVel += acc * dt
    state.twist = clamp(state.twist + state.twistVel * dt, SWAY.maxTwist)

    const flareTarget = Math.min(SWAY.flarePerSpeed2 * shirtSpeed * shirtSpeed, SWAY.maxFlare)
    state.flare += (flareTarget - state.flare) * Math.min(1, dt * 8)

    swayUniforms.uTwist.value = state.twist
    swayUniforms.uFlare.value = state.flare
    if (import.meta.env.DEV && swayDebug.override) {
      swayUniforms.uTwist.value = swayDebug.override.twist
      swayUniforms.uFlare.value = swayDebug.override.flare
    }
  })

  return null
}

function clamp(v: number, m: number) {
  return Math.max(-m, Math.min(m, v))
}
