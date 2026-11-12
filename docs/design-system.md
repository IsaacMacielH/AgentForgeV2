# Sistema de diseño: cómo se usa

Guía para quien toca la interfaz (`ui/src/`). Los valores, las decisiones y las diferencias con la referencia están en `docs/design/README.md`; los de la referencia, en `docs/antigravity-reference/`. Aquí solo está cómo se usan.

## Color

- **Solo clases del tema:** `bg-card`, `text-muted-foreground`, `border-glass-border`, `shadow-menu`… Tailwind no tiene más colores que los del tema (`styles/theme.css` vacía su paleta), así que `bg-zinc-800` o `text-black` no generan CSS. Un valor que no tiene clase se usa con su variable: `bg-(--switch-off)`, `shadow-(--switch-thumb-shadow)`.
- **Ni hexadecimales ni `rgb()` en los `.tsx`.** La única excepción son los datos que son colores en sí, como la muestra de cada preset en Ajustes.
- **Variable nueva:** en `styles/tokens.css`, en `:root` (oscuro) y, si cambia, en `[data-theme="light"]`, con el apartado de `tokens.md` de donde sale o `~estimado` si no sale de ninguno. Si necesita clase, se añade a `@theme inline` en `theme.css`.
- **Lo que deriva un preset** (`theme/theme.ts`, `PRESET_VARIABLES`): fondo, texto, acento y su texto, superficies (`--shell`, `--sidebar`, `--card`, `--glass`, `--onyx-*`), tonos de texto y sintaxis. Lo demás se expresa respecto a esas (`color-mix(in srgb, var(--primary) 40%, transparent)`) para que siga al preset. Un color fijo que no las use no cambiará con él.
- **Texto:** `--foreground` para lo que se lee (el cuerpo pasa 4,5:1 en todos los presets), `--secondary-foreground` para lo secundario y `--muted-foreground` para lo tenue. En algunos presets el secundario baja de 4,5:1 (ver el README): no lo uses para párrafos.
- **Lo que no lee CSS** (xterm, el lienzo) pide el color con `themeColor("--background")` y se actualiza con `onThemeChange()`.

## Tema y presets

- `theme/theme.ts` aplica el modo (Sistema, Claro, Oscuro) y el preset: escribe `data-theme` en `<html>` y, con un preset, sus variables en el estilo de `<html>`. `useTheme()` da la elección y el modo resuelto.
- **Preset nuevo:** una entrada en `theme/presets.ts` con `mode`, `background`, `foreground`, `primary` y, si la tiene, su tabla de 18 colores de sintaxis en el orden de `SYNTAX_TOKENS`. El test de `theme.test.ts` comprueba que el cuerpo pase 4,5:1; `e2e/tests/temas.spec.js` lo recorre en la ventana.

## Tipografía

- Tamaños `text-xs` (11), `text-sm` (12), `text-compact` (13, menús), `text-base` (14, filas, botones y texto), `text-lg` (16) y `text-xl` (18), y pesos `font-normal` (350), `font-medium` (450), `font-semibold` (550) y `font-bold` (650): los de Google Sans Flex. Dentro de código vuelven a los pesos normales.
- Los encabezados `h1`–`h3` llevan los ejes de título; un rótulo de interfaz con etiqueta de encabezado lleva `axes-ui` para volver a los de la interfaz.

## Componentes base (`ui/src/ui/`)

Úsalos antes que un elemento a mano: llevan los estados, el foco, el teclado y el movimiento.

| Para | Usa |
|---|---|
| Una acción con texto | `Button` (`primary`, `secondary`, `ghost`, `destructive`) |
| Una acción con icono | `IconButton` con `label` (su nombre accesible y su tooltip) y, si lo tiene, `shortcut={shortcutLabel("…")}` |
| Una explicación al pasar el ratón | `Tooltip`, con `shortcut` si la acción lo tiene |
| Una lista de acciones o de opciones | `Menu` con sus `MenuItem` (acciones, marcas, radio, submenús, rótulos, separadores) |
| Elegir una opción de varias | `Select` (abre un menú) o `Segmented` (pocas, todas a la vista) |
| Encender o apagar | `Switch` |
| Contenido libre junto a un botón | `Popover` |
| Algo que pide atención y bloquea | `Dialog` (marca con `data-autofocus` dónde entra el foco) |
| Un aviso que se va solo | `useToast()` |
| Pestañas | `Tabs` |
| Un campo con rótulo, ayuda y error | `Field` con `TextInput` |
| Un área que se desplaza | `ScrollArea` |
| Un divisor que se arrastra | `Sash` |

`ui/galeria.html` los enseña todos (`npm --prefix ui run dev`, puerto 5180).

## Movimiento

- Las entradas y salidas ya las llevan los componentes base. Si haces algo flotante a mano: clase `floating` con `data-side` y `data-placed` al medirlo, y `useLeave(ref)` para la salida (`ui/leave.ts`). Lo que no se mide entra con una clase `enter-*` que use `@starting-style` (`styles/motion.css`).
- No animes el color al pasar el ratón: la referencia no lo hace. Las transiciones nuevas usan las curvas de `tokens.css` (`--ease-expo-out`, `--ease-onyx`).
- «Reducir movimiento» lo quita todo desde un solo bloque al final de `motion.css`; no hace falta nada más. En JS, `reducedMotion()` dice si está activo.

## Atajos

- **Acción nueva con atajo:** una entrada en `SHORTCUTS` (`ui/src/shortcuts.ts`) con su nombre, su grupo y sus teclas; `useShortcut("id", () => …)` en el componente que sabe hacerla (devuelve `false` si ahora no puede, y se prueba el siguiente); y `shortcutLabel("id")` en su tooltip o su entrada de menú. Ajustes → Atajos la lista sola.
- Antes de elegir teclas: que no choquen con otra (lo comprueba `shortcuts.test.ts`) ni con las de una terminal; marca `inTerminal` solo si debe ganar a la terminal.
- Con el chat dividido, un control del compositor atiende solo si está en el panel enfocado: `canAct(elemento)`.

## Accesibilidad

- Todo control tiene nombre: texto, `label` en `IconButton` o `aria-label`.
- El foco de teclado lo dibuja el anillo global (`base.css`); no lo quites con `outline-none` salvo en filas de menú, que resaltan con el fondo.
- Los diálogos y menús devuelven el foco a quien los abrió. Si lo montas a mano, haz lo mismo.

## Comprobar

`npm --prefix ui run typecheck`, `npm --prefix ui run test` y, con la ventana compilada (`e2e\compilar.ps1`), `npx playwright test` en `e2e/`. Para lo visual: `temas.spec.js`, `movimiento.spec.js` y los scripts `e2e/capturas-ag*.mjs`, que miden el estilo computado por CDP y dejan capturas en `docs/design/capturas/`.
