# Pendiente de diseñar para AgentForge V2

Estas funciones quedaron fuera del primer alcance por decisión del dueño (Q10, Q19 y Q20 de [03-sintesis](03-sintesis.md)). Para diseñarlas, abre una sesión nueva y pega el prompt de abajo.

**Cuándo usarlo:** cuando H10 de [04-plan](04-plan.md) esté cerrado, o antes si una de estas funciones te hace falta en el uso diario.

## Prompt

```text
Quiero diseñar las funciones pendientes de AgentForge V2. NO escribas código de producción: el entregable es documentación de diseño, y detente al terminar cada función para que yo la revise.

Antes de preguntarme nada, lee:
- docs/v2/03-sintesis.md (decisiones vigentes y no-objetivos).
- docs/v2/04-plan.md (arquitectura, permisos, hitos y estado).
- El tracker del repositorio de V2, para saber qué está construido.
- docs/v2/PROMPTPENDIENTE.md (esta lista).

Funciones pendientes, con su referencia en V1 (D:\Documentos\Proyectos\AgentForge, solo lectura):
1. Skills unificadas: docs/plan/14-skills-unificadas.md.
2. Marketplace de skills: docs/plan/14-skills-unificadas.md y docs/adr/0018-marketplace-de-skills.md.
3. Objetivos persistentes, /goal: docs/plan/18-objetivos-persistentes.md y docs/adr/0021-objetivos-persistentes.md.
4. Autocontinuar y cambiar de proveedor al llegar a un límite de uso: docs/plan/13-limites-de-uso.md. La visualización de los límites ya está en el primer alcance.
5. Dictado: docs/plan/dictado.md.
6. Etiquetas de intención por llamada de herramienta: D:\Documentos\Proyectos\LibreChat\tool-intent-spec.md y docs/v2/02-librechat.md §6.
7. Interfaz de ramas de conversación: docs/v2/02-librechat.md §9. El modelo de datos ya guarda la conversación en árbol. Comprueba qué CLIs permiten bifurcar.

Para cada función:
a) Resume qué hacía V1 y qué aprendió, marcando cada hallazgo como [OBSERVADO] (con archivo y línea) o [INFERIDO].
b) Comprueba si encaja con el modelo único de concesiones, las varias raíces, el núcleo separado y el tope de 1000 MB.
c) Interrógame con /grilling sobre las decisiones abiertas, con tu recomendación en cada pregunta.
d) Añade el diseño a un documento vivo y las tareas al plan, con criterios de aceptación y riesgos.

Respeta los no-objetivos de V2. Si una función los contradice, dímelo antes de diseñarla.
Empieza preguntándome en qué orden quiero tratarlas, con tu recomendación.
```
