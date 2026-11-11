# Movimiento

Fuente: reglas CSS de la instancia en vivo, salvo donde se indica. No se midió ninguna animación con cronómetro: las duraciones son las declaradas.

## Curvas

| Nombre | Valor | Uso |
|---|---|---|
| `--ease-expo-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Menús, diálogos, paneles, toasts |
| `--ease-cubic-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | Cajón inferior |
| Curva «onyx» | `cubic-bezier(0.22, 1, 0.36, 1)` | Compositor, filas de la barra lateral, botón de enviar |
| `--default-transition-timing-function` | `cubic-bezier(0.4, 0, 0.2, 1)` | Utilidades de Tailwind |
| `--ease-in` · `--ease-out` | `cubic-bezier(0.4, 0, 1, 1)` · `cubic-bezier(0, 0, 0.2, 1)` | |

Duración por defecto: 150 ms.

## Transiciones

| Elemento | Propiedad | Duración | Curva | Retardo | Disparador |
|---|---|---|---|---|---|
| Botones, campos, enlaces, `[tabindex]` | `box-shadow` | 150 ms | `0.4, 0, 0.2, 1` | 0 | Foco |
| Menús y desplegables (`.animate-slideIn`) | `opacity`, `transform` | 150 ms | expo-out | 0 | Abrir y cerrar |
| Panel de resumen (`.animate-overview-panel`) | `opacity`, `transform` | 400 ms | expo-out | 0 | Abrir y cerrar |
| Diálogo (`modalScaleIn`, JS) | `opacity` 0→1, `scale` 0,95→1 | 200 ms | expo-out | 0 | Abrir |
| Fondo del diálogo (`modalFadeIn`, JS) | `opacity` 0→1 | 200 ms | expo-out | 0 | Abrir |
| Tarjeta de contenido | `margin-left`, `margin-right` | 500 ms | expo-out | 0 | Plegar la barra lateral o acoplar el panel |
| Barra lateral asomada (peek), sombra | `opacity` | 500 ms | expo-out | 0 | Acercar el ratón al borde con la barra plegada |
| Barra lateral asomada, contenido | `clip-path`, `opacity` | 100 ms | por defecto | 330 ms | Igual; entra en 200 ms y sale en 160 ms (`--peek-enter`, `--peek-exit`) |
| Línea del divisor | `transform` (scaleY 0→1), `opacity` | 80 ms; 120 ms al pasar el ratón | ease-out | 60 ms al pasar el ratón, 0 al arrastrar | Ratón sobre el divisor o arrastre |
| Marco y tarjeta del compositor | `box-shadow` | 200 ms | onyx | 0 | Foco dentro |
| Botón de enviar | `box-shadow` 150 ms, `background-color` 150 ms | | onyx | 0 | Ratón, habilitar |
| Fila de la barra lateral | `background-color`, `box-shadow` | 150 ms | onyx | 0 | Ratón, selección |
| Chevron de plegado | `all` | 200 ms | por defecto | 0 | Desplegar |
| Interruptor | colores | 200 ms | ease-in-out | 0 | Cambiar |
| Toast | `transform` 300 ms, `opacity` 300 ms, `height` 150 ms | | expo-out | 0 | Entrar, salir, apilar |
| Cajón inferior | `transform`, `opacity` del fondo | 500 ms | cubic-out | 0 | Abrir y cerrar; al soltar un arrastre dura `500 ms × fuerza` |
| Barra de desplazamiento de xterm | `opacity` | 100 ms al aparecer, 800 ms al desvanecer | linear | 0 | Desplazar |
| Barra de desplazamiento superpuesta | `opacity` | 150 ms (`~estimado`: la clase está truncada en la captura) | | | Ratón sobre el área |

Estado inicial y final de `.animate-slideIn` según el lado donde abre:

| Lado | `transform` de entrada y salida |
|---|---|
| Abajo (por defecto) | `translateY(-8px) scaleY(0.95)` |
| Arriba | `translateY(8px) scaleY(0.95)` |
| Izquierda | `translateX(8px) scaleX(0.95)` |
| Derecha | `translateX(-8px) scaleX(0.95)` |
| Panel de resumen | `translateY(-8px) scale(0.95)` con origen arriba a la derecha |

En todos los casos la opacidad parte de 0 y el origen de la transformación es el punto de anclaje (`--transform-origin`). Con el atributo `data-instant` no hay transición.

### El color al pasar el ratón no se anima

Los botones llevan la clase `transition-colors`, pero una regla global posterior (`button, input, select, textarea, a, [tabindex] { transition: box-shadow 150ms }`) la sustituye. El estilo computado de botones y entradas de menú es `box-shadow 0.15s` (DOM). El cambio de fondo y de color al pasar el ratón es instantáneo. Las excepciones son las filas de la barra lateral y el botón de enviar, que declaran su propia transición.

## Animaciones

| Nombre | Fotogramas | Duración y curva | Uso |
|---|---|---|---|
| `shimmer-text` | `mask-position` 100 % → 0 % al 68 %, y reposo | 1,9 s, linear, infinita | Texto de «trabajando» |
| `skeleton-shimmer` | `background-position` 200 % → −200 % | 1,5 s, ease-in-out, infinita | Esqueletos de carga |
| `agentStateDot` | opacidad 0,2 → 1 al 30 % → 0,2 | sin observar | Punto de estado del agente |
| `agentStateCaret` | opacidad 1, 0 al 75 % | sin observar | Cursor de estado del agente |
| `unread-ping` | escala 0,375 → 1,25 con opacidad 0,5 → 0 | 4 s, onyx, infinita | Punto de no leído |
| `pulse` | opacidad 50 % a mitad | 2 s, `0.4, 0, 0.6, 1`, infinita | Marcadores |
| `pulse-strong` | opacidad 25 % a mitad | 2 s, igual | |
| `spin` | giro de 360° | 1 s, linear, infinita | Indicadores de carga |
| `fade-in` | opacidad 0 → 1 | 200 ms, ease-in-out | Apariciones |
| `download-drop` | `translateY(-6px) scale(0.92)` → `translateY(1.5px) scale(1.06)` al 60 % → reposo | 550 ms, onyx | Icono de descargas |
| `download-halo` | escala 0,65 → 1,45 con opacidad 0,75 → 0 | 650 ms, onyx | Halo de descargas |
| `sdk-slide-in-left` y `-right` | `translateX(∓100%)` con opacidad 0 → reposo | sin observar | Visor de documentos |

Onboarding (sin captura):

| Paso | Animación |
|---|---|
| Marca | `onboardingIntroFadeIn` (opacidad y `blur(4px)` → nítido) y `onboardingIntroRise` (traslación), con tiempos en variables que fija el código |
| Contenido, entrada | `onboardingContentEnter`: opacidad 0, 12 px abajo y `blur(3px)` → reposo |
| Contenido, salida | `onboardingContentExit`: 350 ms, `cubic-bezier(0.11, 0, 0.5, 0)`, sube 12 px con `blur(3px)` |
| Pasos siguientes | `onboardingContentEnter` de 800 ms, `cubic-bezier(0.5, 1, 0.89, 1)`, escalonados 300 ms |

Pantalla de carga de la ventana (HTML del proceso principal): marca de 64 px con `logo-pulse`, 2,2 s, ease-in-out, infinita, opacidad 0,25 → 0,5 → 0,25, sobre fondo `#131313`.

## Movimiento reducido

Con `prefers-reduced-motion: reduce`, o con la clase `no-animations`:

- Se detienen `shimmer-text`, `skeleton-shimmer`, los indicadores de estado del agente y el onboarding.
- La tarjeta de contenido y la barra asomada no hacen transición.
- La línea del divisor solo cambia de opacidad en 150 ms, linear.
- El cajón inferior no hace transición.

La clase `no-transitions` anula todas las transiciones de un subárbol.
