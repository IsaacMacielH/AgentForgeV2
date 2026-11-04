# Cuando algo falla

Cada error dice qué pasó y qué hacer, y si hay un botón que lo resuelve, aparece a su lado.

![Un error con su botón](capturas/11-error-con-boton.png)

## Lo más habitual

| Qué ves | Qué hacer |
|---|---|
| La CLI no tiene sesión | Ejecuta el comando que indica, en la terminal que abre «Abrir terminal» |
| Se alcanzó un límite de uso | Espera al reinicio (en Ajustes → Proveedores) o elige otro agente. «Abrir Ajustes» te lleva |
| El servicio está saturado, o no hay red | «Reintentar» vuelve a enviar tu último mensaje |
| La CLI terminó sin responder | «Reintentar». Si se repite, «Abrir en terminal» para ver qué dice la CLI |
| La CLI no está instalada | Instálala, o elige otro agente. En el selector sale como «sin instalar» |
| La carpeta no existe o no se puede usar | Elige otra en la que puedas escribir |
| Ya hay un turno en curso | Espera a que termine, o detenlo |
| El turno espera en cola | Otra conversación está escribiendo en esa carpeta. Espera, o «Usar un worktree» |

## El núcleo

| Qué ves | Qué hacer |
|---|---|
| **«El núcleo se cerró»** | «Arrancar el núcleo». Los turnos en curso se detuvieron; al seguir escribiendo, la CLI retoma la conversación |
| **«El núcleo en marcha es de otra versión»** | «Reiniciar el núcleo». Pasa tras instalar otra versión con el núcleo abierto |
| Ajustes dice que la ventana y el núcleo son de versiones distintas | Cierra AgentForge del todo, eligiendo «Detener todo» al cerrar la ventana, y vuelve a abrirlo |
| No se deja reiniciar | Cierra `af-core-host.exe` desde el Administrador de tareas |

## El navegador

| Qué ves | Qué hacer |
|---|---|
| «… no es una dirección» | Escribe una como `localhost:3000` o `ejemplo.com` |
| «el navegador no abre direcciones file:» | Solo abre páginas web, http o https |
| «el navegador no respondió» | Reintenta y, si se repite, cierra el panel y ábrelo otra vez |
| «la página no terminó de cargar en 30 s» | Comprueba la dirección y la conexión |

## Si nada de esto lo explica

El registro del núcleo está en `%LOCALAPPDATA%\AgentForgeV2\core.log`. Guárdalo antes de volver a intentarlo si quieres que alguien lo revise.

El inventario completo de errores, para quien mantiene AgentForge, está en [h10-errores.md](../roadmap/h10-errores.md).
