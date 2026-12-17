# Pattern: scroll + WebGL orchestration on award-winning sites

> Distilled from `darkroomengineering/satus` (MIT), the Next.js starter of Darkroom (formerly Studio Freight) behind
> several award-winning sites. Read straight from the source on 2026-08-06.
> Evidence level: **SOURCE** (files cited, not inference).
>
> Use it when the clone target has smooth scroll + WebGL, or when you rebuild scroll-driven motion and need the
> architecture that does not stutter.

## The mistake this pattern prevents

The reflex is to give each thing its own loop: Lenis runs its own, GSAP runs its own, R3F runs `useFrame`. Three
`requestAnimationFrame` loops compete with no defined order between them, and the result is jitter that no easing
tweak fixes, because it is not an easing problem: it is the order of execution within the frame.

**One rAF, with an explicit order.** That is what separates a site that feels expensive from one that feels almost right.

## 1. One rAF, subscription by `order`

satus uses `tempus` as the single owner of the frame. Every participant joins with a priority.

```ts
// lib/utils/raf.ts — DOM write queue, runs LAST
Tempus.add(() => {
  for (const fn of writeQueue) fn()
  writeQueue.length = 0
}, { order: 1000 })
```

```ts
// lib/webgl/components/raf/index.ts — WebGL advances FIRST
export function RAF({ render = true }) {
  const advance = useThree((state) => state.advance)
  useTempus(({ time }) => { if (render) advance(time / 1000) }, { order: 1 })
  return null
}
```

`order: 1` for WebGL, `order: 1000` for DOM writes. The order is the contract.

## 2. R3F does not run its own loop

The detail almost every clone gets wrong. The `<Canvas>` gets **`frameloop="never"`** and the Tempus callback advances
it through `advance()`. Leave R3F's default loop on and add Tempus on top, and you have two clocks in the same frame.

## 3. The Lenis ↔ GSAP ScrollTrigger bridge

Lenis virtualises scroll, and ScrollTrigger reads native scroll by default. Without a bridge one moves and the other
does not. The bridge is small and mandatory:

```tsx
// components/layout/lenis/scroll-trigger.tsx
function handleUpdate()  { GSAPScrollTrigger.update() }
function handleRefresh() { GSAPScrollTrigger.refresh() }

export function LenisScrollTriggerSync() {
  useEffect(() => { GSAPScrollTrigger.update() }, [])
  const lenis = useLenis(handleUpdate)          // Lenis drives ScrollTrigger
  useEffect(() => { if (lenis) handleRefresh() }, [lenis])
  return null
}
```

Derived rule: **Lenis owns the scroll; ScrollTrigger is a passenger.** If recon detected `lenis: true` on the target
(one Webflow site tested had 12 references), the clone needs this bridge or its motion will diverge from the
original under fast scrolling.

## 4. WebGL elements aligned to the DOM layout

The trick that lets meshes and HTML live together: measure the DOM element's rect and translate it to world space,
with the scale taken straight from the measured dimensions.

```ts
// lib/webgl/hooks/use-webgl-rect.ts (contract)
// position ← x/y derived from the DOM rect, z = 0
// scale.x  ← rect.width
// scale.y  ← rect.height
// isVisible ← element inside the scroll viewport bounds
useWebGLRect(rect, ({ position, scale }) => {
  meshRef.current?.position.copy(position)
  meshRef.current?.scale.copy(scale)
}, { visible })
```

Layout stays with CSS; WebGL only mirrors it. It is the opposite of placing a mesh by eye with magic numbers, and it
keeps responsive layouts working for free.

Complement: `tunnel-rat` (a satus dependency) lets a component deep in the DOM tree render content inside the
**single** `<Canvas>` at the top. One canvas, many emitters.

## 5. DOM writes queued, once per frame

```ts
await mutate(() => { element.style.transform = `translate(${w}px, ${h}px)` })
```

Every write goes into the queue and is drained once per frame at `order: 1000`. It avoids layout thrashing from
interleaved reads and writes.

## 6. Guard against double registration

A production detail that only shows up in real code:

```ts
const REGISTERED_KEY = Symbol.for('satus.raf.flush')
if (!registry[REGISTERED_KEY]) { Tempus.add(...); registry[REGISTERED_KEY] = true }
```

`Tempus.add` does not keep the unsubscribe, so HMR or a duplicated chunk would stack a second callback running every
frame. Worth replicating in any loop singleton.

## Reference stack (versions read from satus's `package.json`)

| Role | Package |
|---|---|
| Frame owner | `tempus` |
| Virtualised scroll | `lenis` |
| Timeline and scroll-trigger | `gsap` + `@gsap/react` |
| 3D scene | `three`, `@react-three/fiber`, `@react-three/drei` |
| Post-processing | `postprocessing` |
| Rect measurement and hooks | `hamo` |
| DOM → canvas emitter | `tunnel-rat` |
| State | `zustand` |

## How to use this in a clone

1. Recon found `lenis` or `gsap` on the target → take this architecture as the hypothesis and confirm it with
   `anim-inventory.mjs` (CDP shows whether the motion is WAAPI, a transition or `@keyframes`) and `anim-verify.mjs`
   (it samples JavaScript-driven tweens).
2. The target has canvas and DOM living together → the mesh probably mirrors a DOM rect. Measure the rect on the
   original before placing anything in the clone.
3. Never reproduce the effect with a new rAF per component. One frame owner, explicit order.

## Neighbouring pattern: one `Global` UBO for every shader

Harvested from a real production WebGL site's shader on 2026-08-06, level **SOURCE**:

```glsl
uniform Global { vec2 resolution; vec2 resolutionUI; float aspect; float time; float dtRatio; };
```

Instead of uploading `resolution` and `time` as a uniform per material (one upload call per material, per frame), it
declares **one shared uniform block** and updates **a single buffer per frame**. Every shader on the site reads from
the same block.

It is the "one frame owner" idea of section 1 applied to the GPU side: one source of truth for global state, written
once. With 144 distinct shaders in the scene, the alternative (a uniform per material) would be hundreds of uploads
per frame.

To replicate: `gl.uniformBlockBinding` + `gl.bindBufferBase`, std140 layout (here 28 bytes of data rounded up to 32).
Forget to bind it and the draw becomes undefined behaviour, and the console only shows a **warning**.

## Other repos in the corpus (not distilled yet)

| Repo | License | What it has |
|---|---|---|
| `darkroomengineering/lenis` | MIT | Virtualised scroll itself; read `lenis/react` for the `useLenis` contract |
| `basementstudio/scrollytelling` | NOASSERTION, check before vendoring | Declarative GSAP + React scrollytelling |
| `pmndrs/drei` · `react-postprocessing` | MIT | The canonical vocabulary of R3F and of the post-processing stack |
