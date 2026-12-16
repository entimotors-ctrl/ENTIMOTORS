# ENTIMOTORS OS

Sistema de gestión para un taller de motocicletas. Recibe la moto, la sigue por las
seis etapas de reparación, cobra, controla el inventario, lleva la caja y los
créditos, y le manda al cliente su factura por WhatsApp.

**Versión actual:** 3.17.3 · **Datos del taller:** Supabase (nube) + caché local offline · **Esquema local 3.13:** IndexedDB v6 (se conserva)

---

## Novedades de 3.17.3

Pedido 25 del cliente.

- **El kilometraje es siempre un número entero.** Un «Km actual» con decimales hacía que la nube rechazara la moto, y la orden de esa
  moto quedaba detenida con todo lo que se le agregaba («No se agregó: depende de un registro que la nube rechazó»). Ahora se
  redondea, y los campos de kilometraje abren el teclado numérico sin punto.
- **Lo que quedó detenido por eso se reenvía solo.** Al abrir la versión nueva, la moto rechazada por un kilometraje con decimales se
  reenvía corregida, junto con la orden y lo que dependía de ella. Lo que la nube rechazó por otro motivo sigue en «⚠ Por revisar».
- **El aviso rojo lleva a «⚠ Por revisar»:** basta con tocarlo.
- **No cambia la base de datos ni el backend.** Para volver atrás basta la 3.17.2.
- Caché `entimotors-v3.17.3` (Mi Trabajo: `entimotors-mitrabajo-v3.17.3`). La actualización no es automática: la app avisa y la
  persona decide.

---

## Novedades de 3.17.2

Pedidos 17, 19 a 24 del cliente.

- **Mi rendimiento (Mi Trabajo).** El mecánico ve lo que hizo hoy, esta semana o este mes: la mano de obra de sus órdenes cobradas,
  sus trabajos rápidos y lo que la caja cobró a su nombre, con cantidad y precio. Solo para ver; sin señal muestra lo último que trajo.
- **Taller y Negocio, renglón por renglón.** La mano de obra (de órdenes, de venta rápida o de crédito de mostrador) cuenta en «Taller»;
  los repuestos, también los de las órdenes de taller, cuentan en «Negocio». Vale también para las ventas pasadas.
- **Los cuadros «Taller» y «Negocio» se tocan** y abren la lista de lo que suman; cada orden se abre desde ahí. Nuevo periodo «Ayer».
- **El cajero crea productos y categorías** (con su existencia inicial). El precio y el costo de un producto que ya existe, borrarlo y
  renombrar categorías siguen siendo del administrador, también en la nube.
- **Cambia la base de datos:** migraciones `sync-17d-rendimiento-mecanico.sql` y `sync-17e-inventario-cajero.sql` (después de 17c y
  **antes** que cualquier cliente 3.17.2), cada una con su rollback. El backend no cambia. Para volver atrás basta la 3.17.1.
- Caché `entimotors-v3.17.2` (Mi Trabajo: `entimotors-mitrabajo-v3.17.2`). La actualización no es automática: la app avisa y la
  persona decide.

---

## Novedades de 3.17.1

- **Citas del mecánico.** En Mi Trabajo el mecánico ve sus citas o la agenda del taller, y agenda, mueve o cancela las suyas, también sin señal.
- **Fotos en la nube.** Las fotos de la orden y del presupuesto tomadas en el Taller se ven en todos los dispositivos. Las que estaban solo
  en un teléfono se suben desde Ajustes con «Subir a la nube las fotos de este teléfono». El trabajo rápido admite una foto opcional.
- **Cobros claros.** La orden cobrada muestra cómo quedó registrada, «Finalizar» confirma los montos y las entregadas sin cobrar se avisan.
- **Cierre de caja de cualquier día:** ver, enviar por WhatsApp e imprimir.
- **Mano de obra y repuestos por separado** en el resumen por mecánico; **proveedor, historial de compras y aviso de costo** en «＋ Entrada».
- **Cambia la base de datos:** migraciones `sync-17b-citas-fotos.sql` y `sync-17c-inventario-tipos.sql` (después de 17a y **antes** que
  cualquier cliente 3.17.1). El backend es el de 3.17.0. Para volver atrás se usa la build «3.16.2-vuelta».
- Caché `entimotors-v3.17.1` (Mi Trabajo: `entimotors-mitrabajo-v3.17.1`). La actualización no es automática: la app avisa y la
  persona decide.

---

## Novedades de 3.17.0

Cambios del cliente que necesitan base de datos (parte B).

- **Entrada de mercancía sin PIN y sin señal.** El administrador y el cajero suman mercancía a un repuesto sin pedir el PIN del
  propietario; sin señal queda guardada y se sube sola cuando vuelve la red (una sola vez, aunque se reintente). Si se escribe otro
  costo, cambia el costo del repuesto. Solo sube stock: nunca deja existencias negativas.
- **Corregir una orden ya cobrada.** «Corregir orden cobrada» reabre la orden con el PIN del propietario y un motivo: el cobro se
  deshace (la caja lo compensa; si fue a crédito, el crédito se anula con sus abonos compensados), se corrigen los renglones y se
  vuelve a cobrar. Necesita conexión.
- **Trabajos rápidos del mecánico.** En Mi Trabajo el mecánico anota un trabajo rápido (descripción, precio, efectivo o
  transferencia, placa); el dueño o el cajero lo confirman en Finanzas («Recibí el dinero» → entra a la caja como venta) o lo
  rechazan con motivo. Finanzas muestra un resumen por mecánico (Hoy / Semana / Mes). El TPV puede anotar el mecánico de un cobro.
- **Cambia la base de datos y el backend:** migración `sync-17a-parte-b.sql` (con su `sync-17a-rollback.sql`) y `api-server`
  (`reabrir_orden` entre las acciones con PIN). La migración va a Supabase **antes** que cualquier cliente 3.17.0. La base local del
  navegador pasa a la versión 2 (`trabajos_rapidos`): para volver atrás se usa la build «3.16.2-vuelta», no la 3.16.1.
- Caché `entimotors-v3.17.0` (Mi Trabajo: `entimotors-mitrabajo-v3.17.0`). La actualización no es automática: la app avisa y la
  persona decide.

---

## Novedades de 3.16.1

Lo que el cliente encontró probando la 3.16.0.

- **Presupuesto cambiado después de aprobarlo.** Quitar, agregar o cambiar un renglón de un presupuesto ya aprobado se guardaba
  sin decir nada. Ahora aparece «El presupuesto cambió después de aprobarlo · antes L. 500, ahora L. 250» con «Enviar presupuesto
  actualizado por WhatsApp» (o «Ya se lo dije»). Se compara con lo último que vio el cliente, en este dispositivo.
- **Fotos del presupuesto.** Un apartado dentro del presupuesto para la pieza dañada o el repuesto nuevo. Se mandan junto con el
  presupuesto por el menú de compartir del teléfono, sin repetir las ya enviadas, y no se mezclan con las del avance.
- **Finanzas: tocar un movimiento abre su detalle**, con «Ver factura» según su origen (ticket de la venta, factura del crédito o la
  orden con su factura) y cómo se corrige. Antes no pasaba nada y las líneas ligadas solo mostraban un candado.
- Solo cambia el frontend: base de datos y backend de 3.15.0 sin cambios. Caché `entimotors-v3.16.1` (Mi Trabajo:
  `entimotors-mitrabajo-v3.16.1`). La actualización no es automática: la app avisa y la persona decide.

---

## Novedades de 3.16.0

Cambios pedidos por el cliente. **3.15.1 no se publicó por separado: entra completa en 3.16.0** (corrección de los
avisos, aviso del inicio de sesión y etapas que preguntan antes de guardar; ver «Novedades de 3.15.1» abajo).

- **Avance por WhatsApp con fotos.** «📲 Progreso por WhatsApp» manda también las fotos que el cliente todavía no
  recibió, con el menú de compartir del teléfono. Las ya enviadas dicen «Ya enviada» y no se repiten.
- **Corregir presupuestos.** Una cotización sin aceptar se borra con una confirmación (antes era imposible). Una
  aceptada lleva a su orden. Los renglones de una orden se corrigen en cualquier etapa hasta cobrarla.
- **Todo cómodo en el teléfono.** Listas como tarjetas con sus botones a la vista y todo lo que se toca de al menos
  44 px.
- **Mensajes al mecánico.** Quedan fijos arriba en Mi Trabajo 36 horas (los no leídos, hasta leerlos), y el aviso de
  mensaje nuevo no se va solo.
- **Usuarios y equipo.** Quien se elimina sale de la lista (queda en «Ver eliminados»). El resultado de cada acción se
  queda a la vista, falta de PIN se avisa antes de empezar y cambiar el rol pide confirmación.
- **«＋ Entrada» de mercancía.** Sumar lo que llegó a un repuesto que ya existe sin escribir un motivo (con costo y nota
  opcionales). «Nuevo repuesto» con uno que ya existe ofrece sumarle en vez de duplicarlo.
- Solo cambia el frontend: la base de datos y el backend de 3.15.0 no se tocan, y revertir 3.16.0 solo afecta a los
  frontends.
- PWA con caché nueva `entimotors-v3.16.0` (Mi Trabajo: `entimotors-mitrabajo-v3.16.0`); la de 3.15.0 se borra al
  activar la nueva. La actualización no es automática: la app avisa y la persona decide.

---

## Novedades de 3.15.1

- **Corrección de seguridad en los avisos.** Los avisos que aparecen abajo de la pantalla («"…" agregado al carrito»,
  ««…» quedó registrado como cliente», stock de un repuesto, etc.) mostraban el nombre de un cliente o de un repuesto
  como si fuera código de página. Un nombre con marcado (escrito a mano, importado por CSV o llegado de otro
  dispositivo por la sincronización) podía ejecutarse en la sesión de quien viera el aviso. Desde 3.15.1 el aviso
  muestra siempre el texto tal cual: los nombres normales («Tom & Jerry», «Filtro <K&N>») se leen igual que antes.
- **El aviso del inicio de sesión dice la verdad.** Decía «Conectado al servidor» solo porque el aparato tenía internet,
  aunque el servidor no contestara, y sin señal ofrecía un «acceso local» que la app publicada no tiene. Ahora dice
  «Con internet — entra con tu correo.» o «Sin señal — para entrar hace falta internet.»; si al entrar el servidor no
  responde, lo dice. Abrir la app sigue sin hablar con el servidor mientras nadie ha iniciado sesión.
- **Las etapas y los selectores del detalle de una orden ya no guardan al primer toque.** Cambiar la etapa, el mecánico
  o el origen del trabajo pregunta antes («¿Pasar la orden #N a «Reparación»?»); si se cancela, no se guarda nada y el
  selector vuelve a lo que estaba. Tocar la etapa en la que ya está la orden no hace nada. En un teléfono era fácil
  cambiarlos sin querer al desplazar, y cada toque quedaba guardado en la nube.
- Solo cambia el frontend (`app.js` y `usuarios.js`): la base de datos y el backend de 3.15.0 no se tocan, y revertir
  3.15.1 solo afecta a los frontends.
- PWA con caché nueva `entimotors-v3.15.1` (Mi Trabajo: `entimotors-mitrabajo-v3.15.1`); la de 3.15.0 se borra al
  activar la nueva. La actualización no es automática: la app avisa y la persona decide.

---

## Novedades de 3.15.0

Versión mayor sobre 3.14.1: cambia la base de datos, el backend y los dos frontends. Orden de publicación obligatorio:
**base de datos (sync-15a → 15g) → backend → frontends**.

- **Cotizaciones y presupuestos con inventario**: los renglones recuerdan de qué repuesto salieron y el precio de esa
  operación. Los repuestos del negocio salen del inventario **una sola vez, al aprobar** el presupuesto (o al aceptar la
  cotización), aunque se repita el toque, se pierda la respuesta o aprueben dos dispositivos a la vez.
- **Avisos en vivo y mensajes al equipo**: lo que se asigna a un mecánico aparece solo en Mi Trabajo, y el administrador
  puede enviarle mensajes. Si los avisos no conectan, la app sigue revisando por su cuenta.
- **Almacenamiento seguro**: si la base local del dispositivo no se puede abrir, la app lo dice y se detiene en vez de
  guardar trabajo que nunca subiría. Trabajar sin conexión sigue igual.
- **PIN del propietario** para las acciones destructivas y **«Eliminar usuario»** con su impacto a la vista (trabajo
  asignado, sesiones abiertas) antes de confirmar.
- **Finanzas y fechas** calculadas con la fecha del negocio; mismas cifras en el Taller y en el servidor.
- **Rendimiento**: reabrir la app muestra lo guardado al instante y se pone al día en segundo plano; listas largas por
  partes; fotos nuevas comprimidas.
- **Datos de la versión 3.13**: el aviso y el importador siguen disponibles; nada de lo que quedó en un dispositivo se
  borra ni se da por migrado automáticamente.
- **Cambios que solo existen en un dispositivo**: si la nube rechazó un cambio y esa operación es lo único que lo
  respalda, la orden conserva sus renglones al actualizarse y la entrada **no se puede quitar** de «⚠ Por revisar».
  Es una **protección temporal**, no la solución definitiva: se retirará en una versión posterior, cuando esos datos
  estén respaldados fuera del dispositivo (pendiente, ver «Estado»).
- PWA con caché nueva `entimotors-v3.15.0` (Mi Trabajo: `entimotors-mitrabajo-v3.15.0`); la de 3.14.1 se borra al
  activar la nueva. La actualización no es automática: la app avisa y la persona decide.

---

## Novedades de 3.14.1

Versión de mantenimiento sobre 3.14.0 (misma base de datos y mismo backend; solo cambian el Taller y Mi Trabajo):

- **Ajustes → Seguridad** (solo administrador): cambiar la contraseña con la que el administrador inicia sesión.
  Pide la actual, la nueva y su confirmación; los campos se ven bien en modo claro y oscuro, se pueden mostrar u
  ocultar, y se borran al terminar o al salir. Al cambiarla se cierran las demás sesiones de administrador.
- **Accesos rápidos de la página principal** con los mismos permisos que el menú: el cajero ya no ve Ajustes ni
  el Gestor de la web, y un grupo sin accesos visibles no deja su título suelto.
- **Iconos vectoriales propios** (SVG) en el menú, los accesos rápidos, los widgets y la barra superior, en lugar
  de emoji; se adaptan al tema claro/oscuro.
- PWA con caché nueva `entimotors-v3.14.1` (Mi Trabajo: `entimotors-mitrabajo-v3.14.1`); la de 3.14.0 se borra al
  activar la nueva.

---

## Alcance de 3.14.0: el taller en la nube

La 3.14.0 lleva los **datos del taller a Supabase**: todos los dispositivos con sesión ven lo mismo.
Sigue funcionando sin señal: lo que se hace sin conexión queda en una cola y se envía al volver la red.

**Incluye**

- Todo lo de 3.13.0 (cuentas, roles, Mi Trabajo, recuperación mediada, `activo=false` falla cerrado).
- **Sincronización entre dispositivos** de clientes, motos, citas, cotizaciones, inventario, órdenes y dinero
  (ventas, créditos, abonos, caja) por operaciones transaccionales e idempotentes en el servidor.
- **Asignación real de trabajo** a cuentas de mecánico; Mi Trabajo recibe sus órdenes y sube sus fotos.
- **PIN administrativo** para operaciones sensibles (anulaciones, ajustes).
- «⚠ Por revisar»: rechazos, conflictos y dependencias a la vista; nada se pierde en silencio.
- **Importador 3.13 → nube** (Ajustes o aviso en la página principal, solo administrador): vista previa,
  confirmación, importación atómica y verificación. El teléfono y el archivo **no se borran**.
- Con sesión de nube **no hay datos de ejemplo** ni «Restaurar»/«Empezar de cero».
- PWA con caché propia (`entimotors-v3.14.0`; desde 3.14.1, `entimotors-v3.14.1`) y actualización controlada.

**No incluye** (limitaciones conocidas, ver más abajo)

- Subir las fotos que la 3.13 guardó dentro del teléfono.
- Asignar automáticamente a cuentas las órdenes históricas de la 3.13 (se asignan a mano).

---

## Cómo funciona hoy

Es una **aplicación web instalable (PWA)**: se instala en el teléfono o la computadora y **funciona sin
internet** con la última copia descargada. Con sesión de nube, la fuente de verdad es **Supabase**;
el dispositivo guarda una caché (`entimotors_sync`) y una cola de cambios pendientes que se envía sola
al volver la red. El dinero y el stock solo cambian por operaciones del servidor (nunca a mano en el
dispositivo), y la base impone invariantes (stock = movimientos, saldo = total − abonos).

La base local de la 3.13 (`entimotors_os_demo`) **no se borra**: sus datos se pasan a la nube con el
importador y quedan en el teléfono como respaldo de la transición.

### Lo que hace

| Sección | Para qué |
|---|---|
| Página principal | Lo pendiente del día de un vistazo |
| Cotizaciones | El precio antes de tocar la moto, con vigencia de 7, 15 o 30 días |
| Órdenes de servicio | Las seis etapas, del recibo a la entrega |
| Citas | Agenda con horarios y mecánicos |
| Clientes y motos | Ficha, historial y semáforo de mantenimiento |
| Inventario | Costo, precio, stock mínimo, categorías y código de barras |
| Venta rápida (TPV) | El mostrador, con contado o crédito |
| Finanzas y caja | Libro de caja, utilidad y cuentas por cobrar |
| Créditos | Lo fiado, con abonos y estado de cuenta |
| Gestor de la web | Lo que ve el público en la página del taller |
| Usuarios y equipo | Cuentas y roles (solo administrador; requiere `apiUrl`, ver más abajo) |
| Ajustes | Respaldos, restauración y estado del sistema |

Además: buscador global (Ctrl+K), centro de avisos, modo claro y oscuro, bitácora de
auditoría y seis documentos imprimibles que se pueden enviar como imagen o PDF.

---

## Dos productos, dos orígenes

| Producto | Quién entra | Caché | Base local |
|---|---|---|---|
| **ENTIMOTORS Taller** | administrador y cajero con cuenta; miembros de la lista local `TEAM` si existe `config-local.js` | `entimotors-v3.17.3` | nube + caché `entimotors_sync` (sin nube: `entimotors_os_demo`) |
| **ENTIMOTORS Mi Trabajo** | únicamente **mecánicos con cuenta activa** | `entimotors-mitrabajo-v3.17.3` | nube + caché propia del perfil (`entimotors_sync_mec_<id>`) |

Se publican en **dos orígenes distintos** (la política de mismo origen del navegador es la que
separa sus datos). `build-target.js` declara qué producto es cada copia y **lo decide el build,
no el visitante**. La variante de Mi Trabajo se genera desde la misma fuente:

```bash
bash hacer-build-mecanicos.sh <directorio-destino>
```

Un portero común comprueba la sesión **antes** de abrir ninguna base: el taller rechaza a los
mecánicos con cuenta («debe ingresar desde Mi Trabajo») y Mi Trabajo rechaza todo lo que no sea
un mecánico con cuenta activa y perfil.

---

## Cuentas y roles

| Rol | Dónde entra | Qué puede |
|---|---|---|
| **Administrador** | Taller | Todo, incluida la pantalla de usuarios, asignar mecánico y eliminar citas. El sistema admite **uno solo**. |
| **Cajero** | Taller | La operación diaria y las finanzas. Abre y gestiona órdenes y citas (llegada, edición, cambio de horario, ausencia, recordatorios), pero **no** ve Ajustes, Gestor de la web ni Usuarios, no asigna mecánico y **no elimina citas**. |
| **Mecánico** con cuenta | Mi Trabajo | Solo la pantalla «Mi trabajo». |
| **Mecánico** local (`TEAM`) | Taller | Vistas operativas, sin gestión de citas ni finanzas. Solo existe con `config-local.js`. |
| **Desarrollador** | `panel-tecnico.html` | Panel técnico (solo conteos y estado de las políticas). **No** abre el taller ni Mi Trabajo. |

Un **rol desconocido se rechaza** en ambos productos, aunque llegue en una sesión guardada. Una
cuenta con `activo=false` no entra.

> **Qué protege el servidor y qué no.** La administración de **cuentas** (crear, cambiar rol, dar de
> baja) la protege el servidor: el api-server revalida el token y el perfil en cada petición y las
> políticas de la base hacen el resto. Los **datos operativos** los protege la base (RLS por rol y
> funciones del servidor para dinero, stock y avances del mecánico). Lo que llega a la caché del
> dispositivo se puede leer con las herramientas del navegador: por eso cada rol solo descarga lo suyo.

---

## Administración de usuarios (api-server)

La pantalla «Usuarios y equipo» habla con el **api-server** (`/api/admin/usuarios`: listar, crear,
modificar y generar un enlace de recuperación), no con IndexedDB. Para que funcione hace falta:

1. **`apiUrl`** en `supabase-config.js`: la dirección del api-server, **solo el origen** (sin barra
   final ni ruta; por ejemplo `https://<tu-servicio>.onrender.com`: la aplicación añade
   `/api/admin/usuarios`). **Viene ya rellenada con el backend de producción**: es una URL pública,
   no un secreto, y solo hay que cambiarla si el backend se muda; no pongas ahí ningún secreto. Si
   alguien la deja vacía, la pantalla avisa «Falta indicar la dirección del servidor» y el resto de
   la aplicación sigue igual. **Antes de publicar el Taller** se comprueba el archivo que se sube (o
   el ya publicado) con `node pruebas/multiusuario/verificar-config-produccion.mjs [ruta-o-URL]`, y
   la prueba `25-config-produccion-apiurl` lo vigila en el repositorio: la versión 3.13.0 se publicó
   una vez con `apiUrl` vacío y esa pantalla mostró justo ese aviso.
2. En el **api-server**, las variables de entorno `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` y
   `SUPABASE_ANON_KEY`, más **`ENTIMOTORS_ADMIN_ORIGIN`** y **`ENTIMOTORS_MECHANIC_ORIGIN`**: el
   origen de cada producto. El servidor decide con ellas adónde vuelve el enlace de alta según el
   **rol real** guardado en `perfiles`; no tienen valor por defecto y, sin la del producto que
   toca, el alta no devuelve enlace.

El alta **no crea contraseña**: devuelve un enlace de un solo uso con el que la persona elige la suya.
La clave `service_role` va solo en el servidor, nunca en el frontend.

### Recuperación de contraseña (mediada por el administrador)

Si alguien del equipo perdió su contraseña:

1. El administrador abre **Usuarios y equipo** y, en la fila de esa persona, pulsa **Generar enlace**
   (confirma el aviso).
2. Aparece una caja con el enlace: **Copiar enlace** y se lo pasa a la persona (por ejemplo por
   WhatsApp). **No se envía correo.**
3. La persona abre el enlace: aterriza en su producto (los mecánicos en Mi Trabajo, el resto en el
   Taller), elige una contraseña nueva y vuelve a iniciar sesión.

Reglas: el enlace es de **un solo uso** y caduca (el plazo lo fija Supabase); uno nuevo **reemplaza**
al anterior; solo se ofrece para personas **activas** que no son administrador (una cuenta dada de
baja tiene que reactivarse antes; generar el enlace nunca la reactiva). El servidor toma el correo y
el rol **de la base**, nunca de lo que envíe el navegador, y decide el destino con
`ENTIMOTORS_ADMIN_ORIGIN` y `ENTIMOTORS_MECHANIC_ORIGIN`. Las direcciones de vuelta de ambos productos
tienen que estar en Supabase → Authentication → URL Configuration → Redirect URLs (igual que para el
alta). El enlace es un secreto: solo se muestra en esa caja, no se guarda en el navegador ni en la
bitácora, y se retira al cerrarla, al salir de la pantalla y al cerrar sesión.

El login de ambos productos dice: «¿Olvidaste tu contraseña? Pide al administrador que te genere un
enlace de recuperación.»

#### Recuperación de la cuenta administradora

**Este camino no sirve para el propio administrador** (ni para otras cuentas administradoras): la
pantalla no le ofrece «Generar enlace» y el servidor lo rechaza. Si el administrador pierde su
contraseña, se recupera desde el panel de Supabase del proyecto:

1. Entrar al panel de Supabase con la cuenta propietaria del proyecto.
2. **Authentication → Users** y abrir al usuario administrador.
3. Usar la acción de recuperación de contraseña de ese usuario (**Reset password** o **Send password
   recovery**, según la versión del panel): Supabase le envía el enlace **por correo**, así que hace
   falta que ese correo pueda recibir mensajes y que el envío de correo del proyecto funcione. El
   enlace vuelve a la dirección que el proyecto tenga como *Site URL* / *Redirect URLs*: debe ser la
   del Taller. Al abrirlo, sigue el mismo flujo de arriba.

No pegues contraseñas, claves ni enlaces en chats, capturas ni en el repositorio.

---

## Limitaciones conocidas de 3.14.0

Estas limitaciones **no son bugs corregidos**: son lo que 3.14.0 no hace.

- **Las fotos que la 3.13 guardó dentro del teléfono no se suben a la nube.** Se quedan en el
  respaldo y en el teléfono; las fotos nuevas de Mi Trabajo sí van a la nube.
- **Las órdenes importadas de la 3.13 llegan sin cuenta de mecánico.** El nombre se conserva como
  texto; el administrador asigna a mano las órdenes abiertas. En el reporte de producción, el nombre
  antiguo puede verse en una fila aparte de la cuenta nueva.
- **Un respaldo 3.13 con los datos de «Ver un ejemplo» no se importa.** El importador lo rechaza
  entero: los datos de ejemplo nunca llegan a la nube del taller.
- **La importación 3.13 es una sola vez y exige la nube vacía.** Nada se mezcla ni se duplica.
- **El PIN administrativo requiere `ADMIN_PIN_PEPPER` en el servidor**; sin él, esas operaciones responden
  «no disponible» y quedan apagadas.
- **El Taller no muestra las fotos que sube el mecánico.**
- **Cerrar sesión en otra pestaña no es inmediato.** La sesión abierta en otra pestaña no se invalida
  visualmente hasta que se recarga; el servidor sí vuelve a comprobar cada acción.
- **La administración de usuarios requiere configurar `apiUrl`** (arriba; ya viene con el backend
  de producción y se comprueba antes de publicar).
- **No hay recuperación por correo ni autoservicio.** La recuperación de una persona la genera el
  administrador («Generar enlace»).
- **La cuenta administradora se recupera desde el panel de Supabase**, no desde la aplicación.

---

## Ejecutarlo localmente

No hace falta compilar nada: son archivos estáticos.

```bash
cd taller-demo
python3 -m http.server 5500
```

Y abrir <http://localhost:5500>. **Ojo:** `supabase-config.js` apunta al proyecto de Supabase real;
para probar sin tocarlo, la suite de `pruebas/multiusuario` usa un servidor sintético (ver más abajo).

> **Tiene que servirse por HTTP, no abriendo el archivo directamente.** El Service Worker y
> IndexedDB no funcionan con `file://`.

La aplicación pide instalarse como PWA antes de dejar entrar. Para saltarse ese paso durante el
desarrollo hay un enlace al pie de esa pantalla.

### Pruebas

```bash
# desde la raíz del repositorio (Node >= 20, sin dependencias)
node --test pruebas/multiusuario/*.test.mjs                      # pruebas locales con DOM sintético
node pruebas/multiusuario/browser/browser-runner.mjs             # Chrome y Firefox reales (headless, sin red)
node pruebas/multiusuario/verificar-backend-manifest.mjs         # MATCH si api-server/ sigue siendo el congelado
```

Detalle en [`../pruebas/multiusuario/README.md`](../pruebas/multiusuario/README.md) y
[`../pruebas/multiusuario/browser/README.md`](../pruebas/multiusuario/browser/README.md).

### Estructura

```
taller-demo/
  index.html            interfaz completa y estilos
  app.js                lógica del taller y de Mi Trabajo
  auth.js               sesión: perfil, rol y recuperación de contraseña
  supabase-client.js    cliente HTTP de Supabase (sin lógica de negocio)
  supabase-config.js    configuración pública (URL, anon key, apiUrl)
  recovery.js           pantalla de alta y recuperación de contraseña
  usuarios.js           pantalla «Usuarios y equipo»
  build-target.js       declara el producto: taller o Mi Trabajo
  sw.js                 Service Worker (caché y actualización controlada)
  manifest.json         datos de instalación de la PWA
  panel-tecnico.html    panel del rol desarrollador (no forma parte de la PWA)
  hacer-build-mecanicos.sh   genera el build de Mi Trabajo
  build-mecanicos/      lo que distingue a Mi Trabajo (build-target, manifest, _headers)
  config-local.example.js    plantilla del login local TEAM (config-local.js no se publica)
  icons/                iconos y marca de agua de los documentos
  supabase/             scripts SQL (ver abajo)
api-server/             backend: usuarios, y el sitio web público (independiente del taller)
pruebas/                verificaciones locales
```

Los scripts SQL viven en `supabase/` (`entimotors-usuarios.sql`, `entimotors-fase4c-identidad.sql`,
`entimotors-fase4d-rls.sql` y su rollback, `entimotors-fase3a.sql`, `entimotors-rcv34-source-sync.sql`).
Aplicarlos es una operación aparte del despliegue de la aplicación; ver
[`../pruebas/rcv34/RCV34-SOURCE-SYNC.md`](../pruebas/rcv34/RCV34-SOURCE-SYNC.md).

### Publicar una versión nueva

Al cambiar el código hay que subir el número de versión en **todos** estos sitios, o el dispositivo
se queda con la copia vieja:

1. `app.js` → `const VERSION_APP`.
2. `index.html` → las **19** etiquetas `<script src="…?v=X.Y.Z">` (`build-target`, `supabase-config`,
   `supabase-client`, `auth`, `recovery`, `fecha-negocio`, `finanzas-calc`, `config-local`, `sync-rest`, `sync-db`,
   `sync-engine`, `sync-realtime`, `sync-mappers`, `sync-fotos`, `sync-finanzas`, `pin-ui`, `import-313`, `app` y `usuarios`).
3. `sw.js` → `CACHE_NAME` y las **18** entradas versionadas de `SHELL` (todas menos `config-local`).
4. `panel-tecnico.html` → el literal visual de la versión (cosmético: no afecta a la caché).

No se toca `versionApp: "3.13.0"` de `armarRespaldoLocal313` (app.js): identifica el formato de los
datos de la 3.13, no la versión de la app.

El build de Mi Trabajo renombra solo `CACHE_NAME` a `entimotors-mitrabajo-vX.Y.Z`: no se edita a mano.
`pruebas/multiusuario/01-pwa-3.17.3.test.mjs` comprueba la coherencia de todo esto (y `01-pwa-3.17.2`, `01-pwa-3.17.1`, `01-pwa-3.17.0`, `01-pwa-3.16.1`, `01-pwa-3.16.0`, `01-pwa-3.15.1`,
`01-pwa-3.15.0`, `01-pwa-3.14.1`, `01-pwa-3.14.0` y `01-pwa-3.13.0` la de las versiones anteriores sobre su instantánea inmutable: la
3.17.2 publicada (`2a159e2`), la 3.17.1 publicada (`98d1926`), la 3.17.0 terminada (`b8f414e`), el tag
`v3.16.1` (`faee512`), el tag `v3.16.0` (`d991c05`), la 3.15.1 terminada (`746744c`), el tag `v3.15.0` (`f2a6598`), los commits
`e807f65` y `effbfa1` y el tag `v3.13.0`).

---

## Seguridad

- **Nunca** poner la clave `service_role` de Supabase en el frontend: se salta todas las políticas
  de seguridad. Va solo en el servidor, por variable de entorno.
- La clave `anon` de `supabase-config.js` es pública por diseño; por sí sola no da acceso a nada.
- Las contraseñas de la lista local `TEAM` **no** están en el código: viven en `config-local.js`,
  que está en `.gitignore` y no llega a la PWA publicada. Sin ese archivo el login local queda
  deshabilitado y solo entran las cuentas con correo.
- El archivo `api-server/.env` está en `.gitignore` y nunca ha entrado al historial de Git.

---

## Estado

3.14.0 es el **release de la nube**: datos compartidos entre dispositivos, asignación real de trabajo y
el importador para traer los datos de la 3.13. El orden de publicación es **base de datos → backend →
frontends**; la 3.13 sigue funcionando contra la base nueva (rollback de código sin tocar la base).

3.14.1 añade Ajustes → Seguridad (cambio de contraseña del administrador), los permisos de los accesos rápidos y
los iconos vectoriales. Usa el backend y la base ya publicados; publicar o revertir 3.14.1 solo afecta a los frontends.

3.15.0 cambia base de datos, backend y frontends (sync-15a → 15g → backend → Taller y Mi Trabajo). Cada migración trae su
script de reversión; las que registran actividad de 3.15 se niegan a revertirse si ya hay actividad.

3.15.1 solo cambia los frontends (corrección de seguridad de los avisos): usa la base y el backend de 3.15.0 tal cual;
publicar o revertir 3.15.1 solo afecta al Taller y a Mi Trabajo.

**Pendiente conocido de 3.15.0 — rescate de datos de un dispositivo: DIFERIDO.** Un dispositivo conserva cambios que la
nube no aceptó y que solo existen en él. Su respaldo fuera del dispositivo no se ha completado. Hasta entonces, 3.15.0
los conserva en el dispositivo y no permite quitarlos de la lista de revisión (protección temporal). No borrar los datos
del navegador ni desinstalar la app en ese dispositivo.

Ver [`CHANGELOG.md`](CHANGELOG.md) para el detalle de cada versión.
