# Adjuntar archivos

Puedes añadir archivos a un mensaje para que el agente los vea.

## Añadir y quitar

- **Arrástralos** desde el Explorador y suéltalos en cualquier parte del chat. El cuadro de escribir se resalta mientras los arrastras.
- **«Añadir archivos»**, en la línea de debajo del cuadro de escribir, abre el selector. Puedes elegir varios a la vez.
- **Pega una imagen con Ctrl + V**, por ejemplo una captura hecha con Windows + Mayús + S. Se adjunta como `captura-<fecha>-<hora>.png`. Si lo copiado también trae texto, como unas celdas de Excel, se pega el texto.
- Cada imagen se ve como una miniatura. Al pasar el ratón por encima, el cursor es una lupa: **púlsala para verla en grande**. Se cierra con su ×, con Escape o pulsando fuera.
- Los demás archivos se ven por su nombre.
- La **×** de cada adjunto lo quita del mensaje. El archivo no se toca.

Las carpetas no se adjuntan: se añaden con «Añadir carpeta» (ver [Carpetas y rutas](carpetas.md)).

## Qué se puede adjuntar

| Archivo | Lo que recibe la CLI |
|---|---|
| Imagen PNG, JPEG, GIF o WEBP | La imagen. Claude Code, Codex y OpenCode; Agy no. |
| PDF | El documento. Solo Claude Code. |
| Texto (código, Markdown, CSV…) | Su contenido, dentro del mensaje, marcado como dato. Todas. |

- Como mucho **8 archivos** por mensaje, de **10 MB** cada uno y **20 MB** entre todos.
- El tipo se mira en el propio archivo, no en su extensión. Un archivo que no es nada de lo anterior se rechaza al añadirlo y se dice por qué.
- Si la CLI de la conversación no recibe un adjunto, el mensaje no se envía y se dice cuál quitar. Lo escrito no se pierde.
- AgentForge lee los archivos al enviar. Si cambias uno después, el agente ya tiene la versión que se envió.

## La carpeta del adjunto

Como una ruta escrita en el mensaje, **la carpeta de cada adjunto se añade a la conversación**, con lectura y escritura y sin tarjeta. Si no lo querías, quítala con su ×.

Las imágenes pegadas son la excepción: AgentForge las guarda en su carpeta de datos (`pegados`), que no se añade, y las borra al día siguiente.

En el hilo, tu mensaje muestra el nombre de cada adjunto. El contenido no se guarda en el historial.
