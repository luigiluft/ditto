# Padrão: orquestração scroll + WebGL de site premiado

> Destilado de `darkroomengineering/satus` (976★, MIT) — o starter Next.js do Darkroom
> (ex-Studio Freight), base de vários sites Awwwards. Lido direto da fonte em 2026-08-06.
> Nível de evidência: **SOURCE** (arquivos citados, não inferência).
>
> Use quando o alvo do clone tiver scroll suave + WebGL, ou quando você for reconstruir
> movimento scroll-driven e precisar da arquitetura que não trava.

## O erro que este padrão evita

O reflexo é dar um loop pra cada coisa: Lenis roda o dele, GSAP roda o dele, o R3F roda o
`useFrame`. Três `requestAnimationFrame` concorrendo, ordem indefinida entre eles, e o
resultado é jitter que nenhum ajuste de easing conserta — porque não é problema de easing,
é de ordem de execução dentro do frame.

**Um rAF só, com ordem explícita.** É isso que separa o site que parece caro do que parece
quase certo.

## 1. Um rAF, subscrição por `order`

O satus usa `tempus` como o único dono do frame. Todo participante entra com uma prioridade.

```ts
// lib/utils/raf.ts — fila de escrita no DOM, roda POR ÚLTIMO
Tempus.add(() => {
  for (const fn of writeQueue) fn()
  writeQueue.length = 0
}, { order: 1000 })
```

```ts
// lib/webgl/components/raf/index.ts — WebGL avança PRIMEIRO
export function RAF({ render = true }) {
  const advance = useThree((state) => state.advance)
  useTempus(({ time }) => { if (render) advance(time / 1000) }, { order: 1 })
  return null
}
```

`order: 1` para o WebGL, `order: 1000` para as escritas no DOM. A ordem é o contrato.

## 2. O R3F não roda o próprio loop

Detalhe que quase todo clone erra. O `<Canvas>` vai com **`frameloop="never"`** e quem
avança é a callback do Tempus, via `advance()`. Se você deixar o loop padrão do R3F ligado
e adicionar o Tempus por cima, tem dois relógios no mesmo frame.

## 3. Ponte Lenis ↔ GSAP ScrollTrigger

Lenis virtualiza o scroll, e o ScrollTrigger por padrão lê o scroll nativo. Sem ponte, um
anda e o outro não. A ponte é pequena e obrigatória:

```tsx
// components/layout/lenis/scroll-trigger.tsx
function handleUpdate()  { GSAPScrollTrigger.update() }
function handleRefresh() { GSAPScrollTrigger.refresh() }

export function LenisScrollTriggerSync() {
  useEffect(() => { GSAPScrollTrigger.update() }, [])
  const lenis = useLenis(handleUpdate)          // Lenis dirige o ScrollTrigger
  useEffect(() => { if (lenis) handleRefresh() }, [lenis])
  return null
}
```

Regra derivada: **quem manda no scroll é o Lenis; o ScrollTrigger é passageiro.** Se o
recon detectou `lenis: true` no alvo (um site Webflow testado tem 12 referências), o clone
precisa desta ponte ou o movimento vai divergir do original sob scroll rápido.

## 4. Elemento WebGL alinhado ao layout do DOM

O truque que faz mesh e HTML conviverem: medir o rect do elemento DOM e traduzir para
world space, com a escala saindo direto das dimensões medidas.

```ts
// lib/webgl/hooks/use-webgl-rect.ts (contrato)
// position ← x/y derivados do rect do DOM, z = 0
// scale.x  ← rect.width
// scale.y  ← rect.height
// isVisible ← elemento dentro dos limites do viewport de scroll
useWebGLRect(rect, ({ position, scale }) => {
  meshRef.current?.position.copy(position)
  meshRef.current?.scale.copy(scale)
}, { visible })
```

O layout continua sendo do CSS. O WebGL só espelha. É o oposto de posicionar mesh no olho
com número mágico, e é o que mantém o responsivo funcionando de graça.

Complemento: `tunnel-rat` (dep do satus) deixa componente lá embaixo na árvore DOM
renderizar conteúdo dentro do **único** `<Canvas>` no topo. Um canvas, muitos emissores.

## 5. Escrita no DOM em fila, uma vez por frame

```ts
await mutate(() => { element.style.transform = `translate(${w}px, ${h}px)` })
```

Toda escrita entra na fila e é drenada uma vez por frame, no `order: 1000`. Evita layout
thrashing por leitura e escrita intercaladas.

## 6. Guarda contra registro duplicado

Detalhe de produção que só aparece em código real:

```ts
const REGISTERED_KEY = Symbol.for('satus.raf.flush')
if (!registry[REGISTERED_KEY]) { Tempus.add(...); registry[REGISTERED_KEY] = true }
```

`Tempus.add` não retém o unsubscribe, então HMR ou chunk duplicado empilharia uma segunda
callback rodando todo frame. Vale replicar em qualquer singleton de loop.

## Stack de referência (versões lidas do `package.json` do satus)

| Papel | Pacote |
|---|---|
| Dono do frame | `tempus` |
| Scroll virtualizado | `lenis` |
| Timeline e scroll-trigger | `gsap` + `@gsap/react` |
| Cena 3D | `three`, `@react-three/fiber`, `@react-three/drei` |
| Pós-processamento | `postprocessing` |
| Medição de rect e hooks | `hamo` |
| Emissor DOM → canvas | `tunnel-rat` |
| Estado | `zustand` |

## Como usar isto num clone

1. Recon detectou `lenis` ou `gsap` no alvo → assuma esta arquitetura como hipótese e
   confirme com `anim-inventory.mjs` (o CDP mostra se o movimento é WAAPI, transition ou
   `@keyframes`).
2. Alvo tem canvas + DOM convivendo → o mesh provavelmente espelha rect de DOM. Meça o
   rect no original antes de posicionar qualquer coisa no clone.
3. Nunca reproduza o efeito com um rAF novo por componente. Um dono de frame, ordem
   explícita.

## Padrão vizinho: um UBO `Global` para todos os shaders (igloo.inc)

Colhido do shader real da igloo.inc em 2026-08-06, nível **SOURCE**:

```glsl
uniform Global { vec2 resolution; vec2 resolutionUI; float aspect; float time; float dtRatio; };
```

Em vez de subir `resolution` e `time` como uniform por material (uma chamada de upload
por material, por frame), eles declaram **um uniform block compartilhado** e atualizam
**um buffer só por frame**. Todo shader do site lê do mesmo bloco.

É a mesma ideia do "um dono do frame" da seção 1, aplicada ao lado da GPU: um ponto de
verdade para o estado global, escrito uma vez. Com 144 shaders distintos em cena, a
alternativa (uniform por material) seria centenas de uploads por frame.

Ao replicar: `gl.uniformBlockBinding` + `gl.bindBufferBase`, layout std140 (aqui 28 bytes
de dados arredondados para 32). Se esquecer de bindar, o draw vira comportamento
indefinido e o console só dá **warning**.

## Outros repos do corpus (não destilados ainda)

| Repo | ★ | Licença | O que tem |
|---|---|---|---|
| `darkroomengineering/lenis` | 15.284 | MIT | O scroll virtualizado em si; ler `lenis/react` pro contrato do `useLenis` |
| `basementstudio/scrollytelling` | 1.622 | NOASSERTION — checar antes de vendorar | Scrollytelling GSAP + React declarativo |
| `pmndrs/drei` · `react-postprocessing` | 9.793 · 1.339 | MIT | Vocabulário canônico de R3F e da pilha de pós |
