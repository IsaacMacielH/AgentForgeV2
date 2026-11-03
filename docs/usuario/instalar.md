# Instalar, actualizar y desinstalar

## Instalar

1. Ejecuta `AgentForge V2_<versión>_x64-setup.exe`. No pide permisos de administrador: se instala solo para tu usuario.
2. **Windows puede avisar de que la app no es reconocida** (SmartScreen), porque el instalador no está firmado. Pulsa «Más información» y después «Ejecutar de todas formas».
3. Elige la carpeta o deja la que propone, y termina. Queda un acceso directo «AgentForge V2» en el menú Inicio y una entrada en «Aplicaciones instaladas».

Hace falta WebView2, que Windows 11 ya trae.

**Dónde queda cada cosa:**

| Qué | Dónde |
|---|---|
| El programa (`af-app.exe`, `af-core-host.exe` y `af-mcp.exe`) | La carpeta que elegiste al instalar. Por defecto, `%LOCALAPPDATA%\AgentForge V2` |
| Tus datos: conversaciones, concesiones, ajustes, registro del núcleo, perfil del navegador | `%LOCALAPPDATA%\AgentForgeV2` |

Los datos de V1 están en `%LOCALAPPDATA%\AgentForge` y V2 no los toca: puedes tener las dos instaladas.

## Actualizar

Instala la versión nueva encima, sin desinstalar la anterior. El instalador apaga el núcleo antes de copiar, aunque esté trabajando en segundo plano. Si había turnos en curso, se detienen. Tus conversaciones, concesiones y ajustes se conservan.

En **Ajustes → Versión** ves la versión de la app y la del núcleo. AgentForge no busca versiones nuevas por su cuenta.

Si al abrir la ventana aparece **«El núcleo en marcha es de otra versión»**, es que quedó abierto un núcleo de la versión anterior. Pulsa «Reiniciar el núcleo».

## Desinstalar

Desde «Aplicaciones instaladas» o desde el desinstalador de la carpeta del programa. También apaga el núcleo primero.

**Tus datos se quedan** en `%LOCALAPPDATA%\AgentForgeV2`, salvo que marques borrarlos en el desinstalador. Si vuelves a instalar, los encontrarás.
