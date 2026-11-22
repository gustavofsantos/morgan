import { useCallback, type CSSProperties } from 'react'
import { motionValue } from 'motion/react'
import { browserOrbDeps as browser } from '../../board/orb/orbEnvironment'
import type { OrbDesign } from '../../board/orb/orbDesign'
import { createOrbScene } from '../../board/orb/orbScene'
import { createOrbModel } from '../../board/orb/orbModel'

let studio: ReturnType<typeof createOrbScene> | undefined
let previews = 0

function mountPreview(canvas: HTMLCanvasElement, design: Omit<OrbDesign, 'reflections'>, size: number, interactive: boolean) {
  const canvasContext = canvas.getContext('2d')
  if (!canvasContext) {
    canvas.dataset.unavailable = 'true'
    return undefined
  }
  const context = canvasContext

  let shared: ReturnType<typeof createOrbScene>
  try {
    shared = studio ??= createOrbScene()
  } catch {
    canvas.dataset.unavailable = 'true'
    return undefined
  }

  delete canvas.dataset.unavailable
  previews++
  const model = createOrbModel(design)
  const resolution = Math.round(size * Math.min(browser.devicePixelRatio(), 2))
  canvas.width = resolution
  canvas.height = resolution
  const energy = motionValue(0)
  let time = 0
  let previous = 0
  let frame = 0
  let visible = true
  let stopEase = () => {}

  function draw() {
    const frame = shared.render(model, resolution, time)
    context.clearRect(0, 0, resolution, resolution)
    context.drawImage(frame, 0, 0)
  }

  function tick(now: number) {
    frame = 0
    const delta = previous ? Math.min((now - previous) / 1000, 0.05) : 0
    previous = now
    time += delta * energy.get()
    draw()
    schedule()
  }

  function schedule() {
    if (visible && !browser.tabHidden() && !browser.reducedMotion() && energy.get() > 0) {
      if (!frame) frame = requestAnimationFrame(tick)
    } else {
      cancelAnimationFrame(frame)
      frame = 0
      previous = 0
    }
  }

  function retarget() {
    stopEase()
    if (browser.reducedMotion()) {
      energy.set(0)
      time = 0
      draw()
    } else {
      stopEase = browser.ease(energy, canvas.dataset.running === 'true' ? 1 : 0, schedule)
    }
    schedule()
  }

  function refreshReflections() {
    model.setReflections(Number(canvas.dataset.reflections))
    draw()
  }

  const cleanups: (() => void)[] = []
  if (interactive) {
    const observer = new MutationObserver((changes) => {
      if (changes.some(({ attributeName }) => attributeName === 'data-reflections')) refreshReflections()
      if (changes.some(({ attributeName }) => attributeName === 'data-running')) retarget()
    })
    observer.observe(canvas, { attributeFilter: ['data-running', 'data-reflections'] })
    cleanups.push(
      () => observer.disconnect(),
      browser.watchVisible(canvas, (onScreen) => { visible = onScreen; schedule() }),
      browser.onTabVisibilityChange(schedule),
      browser.onReducedMotionChange(retarget),
      energy.on('change', schedule),
    )
    retarget()
  }
  refreshReflections()

  return () => {
    cancelAnimationFrame(frame)
    stopEase()
    cleanups.forEach((cleanup) => cleanup())
    energy.destroy()
    model.dispose()
    previews--
    // React can replace a canvas ref during the same commit when a control changes.
    queueMicrotask(() => {
      if (previews > 0 || studio !== shared) return
      shared.dispose()
      studio = undefined
    })
  }
}

export function OrbPreview({ design, size, running = false, interactive = false }: {
  design: OrbDesign
  size: number
  running?: boolean
  interactive?: boolean
}) {
  const { seed, form, finish, pattern, color, detail, pace, reflections } = design
  const attach = useCallback((canvas: HTMLCanvasElement | null) => {
    if (canvas) return mountPreview(canvas, { seed, form, finish, pattern, color, detail, pace }, size, interactive)
    return undefined
  }, [seed, form, finish, pattern, color, detail, pace, size, interactive])

  return (
    <span className="orb-preview" style={{ width: size, height: size, '--orb-color': design.color } as CSSProperties}>
      <canvas ref={attach} width={size} height={size} data-running={running} data-reflections={reflections} aria-hidden="true" />
      <span className="orb-preview__fallback" aria-hidden="true" />
    </span>
  )
}
