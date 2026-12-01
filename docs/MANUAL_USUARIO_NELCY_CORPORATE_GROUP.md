# Manual de usuario — Nelcy Corporate Group

**Versión del manual:** 1.0 · **Idioma:** español · **Fecha:** 1 de diciembre de 2026  
**Aplicación:** https://nelcy.corporate.nixinx.app/  
**Destinatarios:** Nelcy, Lady y demás usuarios autorizados del control financiero.  
**Alcance:** navegación, catálogos, registros individuales y Excel, consultas, correcciones y consultas de gastos personales.

> **Importante:** la aplicación es una herramienta de control financiero gerencial, no un sistema contable o fiscal certificado. Los importes y clasificaciones deben revisarse con las personas responsables de contabilidad. Este manual describe la funcionalidad desarrollada, incluida la opción TD de Cataleya para gastos personales; esa opción requiere que la actualización correspondiente de la aplicación y sus reglas de acceso estén publicadas.

## 1. Ingresar por primera vez

1. Abrir **[Nelcy Corporate Group](https://nelcy.corporate.nixinx.app/)** en el navegador.
2. Seleccionar **Entrar con Google** y usar la cuenta que fue autorizada.
3. Si aparece **Acceso pendiente**, usar **Copiar UID** y solicitar al administrador que registre esa identidad. Luego pulsar **Comprobar acceso**.
4. Si ya tiene acceso, aparecerá el panel **Control financiero**.

**Roles:** `admin` y `editor` pueden capturar y administrar datos financieros; `viewer` consulta información sin escribir. Las altas de miembros no se realizan desde la pantalla de la aplicación: un administrador técnico las gestiona en Firestore. Los miembros con acceso a la organización pueden consultar los datos de todas las empresas y del ámbito personal dentro de esa organización. No compartir una cuenta de Google entre usuarios.

El acceso también puede depender de la autorización comercial de la aplicación. Si una cuenta que antes funcionaba muestra acceso restringido, comunicar el mensaje visible al administrador antes de intentar registrar identidades duplicadas.

## 2. Navegación general

La barra principal contiene estas secciones:

| Sección | Para qué sirve |
| --- | --- |
| **Resumen** | Indicadores del año y vista seleccionados: ingresos, costos, gastos, resultados y variación de efectivo |
| **Movimientos** | Captura individual, importación masiva, historial y correcciones auditadas |
| **Empresas y personal** | Catálogo de entidades de tipo **Empresa** y **Personal** |
| **Clientes** | Registro y consulta de clientes por compañía |
| **Catálogos** | Conceptos, cuentas, medios de pago, clasificaciones y proveedores |
| **Exportación DWH** | Descargas de datos estructurados para usuarios autorizados; no es un envío automático |

En las vistas financieras hay dos filtros especialmente importantes: **Ejercicio** (año) y **Compañía / vista**. Puede seleccionarse una empresa, **Todas las empresas** o **Consolidado general (+ personal)**. Antes de interpretar un total, comprobar estos dos filtros.

## 3. Orden recomendado para comenzar

Primero verificar que están creados los registros correctos:

1. **Empresas y personal:** confirmar Cataleya, Properties y la entidad personal de Nelcy, según las entidades efectivamente utilizadas.
2. **Catálogos → Conceptos:** crear o revisar los conceptos de ingreso, costo directo, gasto operativo y **gasto personal**.
3. **Catálogos → Cuentas y fuentes:** registrar RBC, TD, Caja u otras fuentes bajo **su entidad propietaria real**. No duplicar una cuenta solo para que aparezca en otro módulo.
4. **Catálogos → Medios de pago:** revisar Cash, Cheque, E-Transfer y otros medios que se usen.
5. **Catálogos → Proveedores frecuentes:** registrar proveedores que se repiten; pueden seleccionarse después al capturar.
6. **Clientes:** registrar los clientes de cada empresa que deban aparecer como opciones de ingresos.

La **entidad** (quién recibe el ingreso, incurre en gasto o debe un préstamo) y la **cuenta bancaria** (dónde entra o de dónde sale el efectivo) son cosas distintas. Seleccionar ambas cuando corresponda.

## 4. Crear o mantener catálogos

En **Catálogos**, elegir el catálogo deseado. Introducir el nombre y, cuando se solicite, la entidad propietaria o clasificación financiera; pulsar **Crear registro**.

Para los registros existentes se puede **Editar**, **Desactivar** o **Reactivar**, según los permisos. Desactivar una cuenta o un concepto impide seleccionarlo para operaciones nuevas, pero no elimina el historial anterior. No cambiar el nombre de una cuenta para representar otra cuenta de distinto propietario.

**Proveedores:** el catálogo es compartido dentro de la organización. Seleccionar el proveedor del listado en gastos/costos evita escribir su nombre una y otra vez. Un proveedor ocasional puede seguir capturándose en texto libre.

**Carga masiva de catálogos:** usar **Descargar layout .xlsx**, llenar las columnas sin modificar encabezados, elegir el archivo, pulsar **Validar** y, tras revisar el resultado, **Confirmar importación**. Existen layouts distintos para categorías generales y para cuentas, medios de pago, clasificaciones y proveedores.

## 5. Registrar un movimiento individual

Abrir **Movimientos → Captura individual**:

1. Elegir **Tipo de movimiento**.
2. Introducir la **Fecha**.
3. Seleccionar las entidades de origen o destino que requiera ese tipo de operación.
4. Elegir el **Concepto** o referencia al préstamo original cuando corresponda.
5. Introducir el importe en dólares canadienses.
6. Seleccionar **Cuenta de salida**, **Cuenta de recepción**, **Forma de pago** y los demás campos aplicables.
7. Completar **Beneficiario/contraparte**, **Observaciones** o **Folio** si procede.
8. Revisar todo y pulsar **Guardar movimiento**.

La pantalla adapta automáticamente los campos al tipo de movimiento. No todas las operaciones requieren dos entidades o dos cuentas.

### 5.1 Ingresos

Usar **Ingreso** para ventas, cobros, rendimientos o comisiones. Elegir empresa receptora, concepto, **Valor de venta antes de impuestos** y **Total cobrado**. El **Cliente** es opcional: puede dejarse sin cliente para rendimientos de inversión (por ejemplo, GIC), rides u otros ingresos no asociados con uno. Seleccionar la cuenta receptora efectiva (RBC, TD u otra según corresponda).

La plantilla nueva de ingresos no solicita **Contraparte/Proveedor** ni **Cuenta origen**. El rendimiento de un GIC debe registrarse bajo la entidad que le corresponde contablemente; el hecho de que el depósito llegue a una cuenta no determina por sí solo su propietario.

### 5.2 Costos directos y gastos operativos

Seleccionar **Costo directo** cuando corresponde a un costo directo de la actividad, o **Gasto operativo** para un gasto indirecto de operación. Elegir empresa, concepto, proveedor (de catálogo u ocasional), importe pagado y cuenta de salida.

Para el HST hay tres modalidades:

- **Subtotal y total**: escribir el valor antes de impuestos y el total pagado; la diferencia se calcula.
- **Total y HST**: escribir el total y el HST conocido; se calcula el subtotal.
- **Solo total**: cuando no se dispone del desglose, dejar los campos opcionales vacíos; el sistema no inventa HST.

Si se proporcionan subtotal, total y HST, deben ser consistentes. No confundir un HST desconocido con una declaración de exención fiscal.

### 5.3 Préstamos entre entidades

Usar **Préstamo entre entidades** cuando exista una obligación de devolución. Por ejemplo, Cataleya presta a Properties: **origen = Cataleya**, **destino = Properties**. Un préstamo de Nelcy a Cataleya se registra con la entidad personal como prestamista y Cataleya como prestataria.

Para devolverlo, seleccionar **Abono a préstamo** y vincularlo a **Préstamo original**. El sistema propone el sentido de devolución y muestra el saldo nominal calculado. No usar el tipo **Gasto operativo** para el desembolso o la devolución de un préstamo.

El saldo mostrado es un control nominal gerencial: no sustituye una conciliación de préstamos y puede requerir revisión si varios usuarios registran abonos simultáneamente.

### 5.4 Retiros y transferencias entre cuentas

**Retiro / traspaso entre cuentas propias** sirve, por ejemplo, para mover dinero de RBC de Cataleya a su caja menor. Se trata de dinero que sigue perteneciendo a la misma empresa: requiere la misma entidad y dos cuentas diferentes; **no es un gasto**.

**Retiro para uso personal** representa la transferencia de recursos desde una empresa al ámbito personal. No debe confundirse con el gasto posterior de esos mismos recursos: registrar ambos como salidas de la empresa duplicaría el efectivo.

El importe de 3,000 CAD mencionado como práctica habitual **no es un criterio automático de clasificación**. Se debe registrar según el destino y finalidad real del dinero.

### 5.5 Pagos de impuestos y obligaciones gubernamentales

Usar **Pago de impuestos / obligación gubernamental** para registrar el pago realizado por una empresa a CRA u otro organismo. Indicar fecha, concepto, beneficiario, total y cuenta de salida. Este movimiento está separado de **Abono a préstamo**.

La operación representa pago de una obligación, no un costo operativo adicional por el mero hecho de haberse pagado. Para identificar correctamente el pasivo y periodo fiscal, consultar el registro contable de origen.

### 5.6 Gastos pagados por una persona por cuenta de una empresa

En un **Costo directo** o **Gasto operativo**, el campo **¿Quién adelantó el dinero?** permite elegir a la persona que pagó con fondos propios. En ese caso, el gasto se reconoce para la empresa, pero **no** se descuenta aún de su caja. No seleccionar simultáneamente una cuenta bancaria empresarial de salida.

Cuando la empresa devuelve el dinero, usar **Reembolso de gasto adelantado** y seleccionar el **gasto original pendiente de reembolso**. La aplicación actual admite **un reembolso por el importe total del gasto original**, una sola vez; no admite reembolsos parciales en este flujo. El reembolso mueve efectivo, **no genera un segundo gasto**.

## 6. Nelcy Personal Expenses — gastos personales

Este flujo permite consultar el consumo personal de Nelcy por **concepto**, **mes**, **beneficiario** y **cuenta de salida**, sin mezclarlo con costos operativos de Cataleya.

### 6.1 Captura individual cuando paga TD de Cataleya

1. Ir a **Movimientos → Captura individual**.
2. Elegir **Nelcy Personal Expenses**.
3. Seleccionar la **entidad personal de Nelcy** como origen de la clasificación del gasto.
4. Elegir el concepto personal: **Utilities**, **Mortgage**, **Insurance**, **Personal Expenses** u otro concepto que ya esté activo.
5. Capturar fecha, total pagado y beneficiario.
6. En **Cuenta de salida**, seleccionar **TD — Cataleya**.
7. Guardar y comprobar el movimiento en el historial y el resumen.

**La cuenta TD debe existir y estar activa bajo la empresa Cataleya en el catálogo de cuentas.** Si no aparece, solicitar al administrador que verifique el registro real; no crear una TD ficticia bajo la entidad personal.

**Tratamiento de la operación:** se clasifica como **gasto personal de Nelcy**; la **salida de caja** se atribuye a **Cataleya**, porque es quien pagó directamente. **No** se incrementan los gastos operativos de Cataleya por esa operación. **No registrar además un retiro personal** por el mismo pago; hacerlo duplicaría la salida de efectivo.

Si se está editando un movimiento histórico importado con la plantilla anterior, conservar su fuente original y revisar antes de cambiarla: los archivos v1 tenían otra semántica de cuenta.

### 6.2 Consultar gastos personales

Abrir **Resumen** y ubicar **Nelcy Personal Expenses**. Allí aparecen el total del año, los importes por mes, conceptos y un detalle con fuente/beneficiario. Seleccionar el ejercicio correcto.

En **Movimientos → Historial** también se puede consultar el registro. Cuando el dinero salió de TD de Cataleya, el movimiento puede aparecer desde la perspectiva de Cataleya **para conciliar caja**, aunque el gasto permanezca clasificado como personal.

## 7. Importación masiva de Excel

Ir a **Movimientos → Importación masiva Excel**:

1. En **1. Descargar layout de Excel**, elegir el tipo de movimiento y, cuando lo pida, la empresa o persona correspondiente.
2. Pulsar **Descargar plantilla .xlsx**.
3. Abrir el archivo y llenar **Movimientos**. Utilizar las opciones de la hoja **Catalogos** cuando estén disponibles; **no cambiar encabezados, identificadores, fórmulas de validación ni la hoja Instrucciones**.
4. Guardar como archivo `.xlsx`.
5. En **2. Cargar y validar el archivo**, elegir el archivo y pulsar **Validar**.
6. Revisar **3. Vista previa** y corregir las filas señaladas con errores.
7. Si aparecen advertencias de posibles duplicados, confirmar que sean transacciones verdaderamente distintas antes de permitir su inclusión.
8. Pulsar el botón de confirmación para importar únicamente las filas válidas y comprobar la respuesta.

**Plantillas principales:**

| Operación | Plantilla |
| --- | --- |
| Ingresos | `NELCY-LAYOUT-6` |
| Costos y gastos | `NELCY-LAYOUT-7` |
| Impuestos | `NELCY-SPECIAL-TAX-1` |
| Abonos a préstamos | `NELCY-SPECIAL-LOAN-1` |
| Gastos personales — TD Cataleya | `NELCY-SPECIAL-PERSONAL-2` |
| Reembolsos | `NELCY-SPECIAL-REIMB-1` |

El importador conserva compatibilidad con los archivos históricos admitidos, incluida la versión `NELCY-SPECIAL-PERSONAL-1`. **Para nuevas cargas de Nelcy Personal Expenses que salen de TD Cataleya, descargar y usar la plantilla v2.**

El sistema revisa identificadores, referencias existentes, montos, tipo de movimiento y duplicados. Un archivo aceptado no sustituye la revisión de la documentación financiera que respalda cada operación.

## 8. Consultar el historial, corregir y anular

En **Movimientos → Historial de movimientos**, elegir el año y la entidad o vista. Usar **Ver / gestionar** sobre el registro.

Si el rol autoriza escritura y el tipo de movimiento admite correcciones:

1. Seleccionar el movimiento.
2. Modificar los campos que la pantalla habilita.
3. Introducir un **motivo obligatorio** de la corrección.
4. Pulsar **Guardar corrección**, o **Anular movimiento** si procede.
5. Revisar la confirmación y la **Bitácora de cambios**.

Una anulación conserva el registro para auditoría, pero lo excluye de los cálculos activos. Los préstamos, abonos, reembolsos y algunos movimientos vinculados pueden quedar protegidos contra edición o anulación desde el cliente para no romper los saldos. No intentar reconstruirlos mediante un movimiento duplicado.

## 9. Entender el Resumen

**Ingresos, costos y gastos** se presentan sobre importes netos del componente de impuestos capturado. El **Margen bruto** es ingreso menos costo directo; el **resultado operativo** descuenta también gastos operativos. **Variación de efectivo (Δ Efectivo)** es el cambio neto de los movimientos capturados en el alcance elegido, **no** el saldo actual de la cuenta bancaria.

En **Resultados por mes** se comparan los meses del ejercicio. **Participación por concepto** muestra distribución de conceptos. En **Préstamos internos** se consulta el saldo nominal asociado a los préstamos existentes. **Nelcy Personal Expenses** se muestra separadamente del resultado operativo empresarial.

Un préstamo, transferencia entre cuentas propias, retiro personal o reembolso debe analizarse como **movimiento de fondos**, no registrarse automáticamente como un gasto para medir rentabilidad.

## 10. Exportación DWH

Usuarios con permiso de escritura pueden consultar **Exportación DWH** para descargar datos estructurados de entidades, conceptos, clientes, proveedores, cuentas, métodos, tipos y movimientos. Los archivos están destinados a análisis e integración con un Data Warehouse.

**Esta opción es una exportación manual.** No confirma una sincronización automática diaria ni un respaldo completo de Firestore. Evitar compartir estos archivos con personas que no tengan autorización para consultar la información de todas las entidades.

## 11. Problemas frecuentes

| Mensaje o situación | Qué revisar |
| --- | --- |
| **Acceso pendiente** | Cuenta de Google correcta; copiar UID y solicitar alta en `members`; volver a **Comprobar acceso** |
| **No aparece TD — Cataleya** | Existe `TD`, activa, en **Catálogos → Cuentas y fuentes** y pertenece a **Cataleya** |
| **No aparece un concepto o proveedor** | Confirmar que el catálogo esté creado, activo y con la clasificación correcta |
| **El Excel no se reconoce** | Descargar la plantilla vigente; conservar hoja **Instrucciones**, versión y encabezados |
| **Una fila no se importa** | Revisar la vista previa: fecha, importe, entidad, cuentas, concepto y posibles duplicados |
| **No se guarda un movimiento** | Revisar permisos, selección de cuentas y datos obligatorios; copiar el mensaje exacto para soporte |
| **Los totales parecen no coincidir** | Comprobar año, filtro de entidad, HST, movimientos anulados y si el importe corresponde a caja o a resultado |
| **Pago personal de TD duplicado** | Verificar si se registró también un retiro personal por ese mismo pago; no eliminar registros sin revisar la auditoría |

Si hay un error, proporcionar al administrador: módulo, tipo de operación, fecha, entidad, mensaje visible y una captura sin datos bancarios sensibles. Nunca compartir contraseñas, tokens o documentos completos de identidad.

## 12. Reglas de operación recomendadas

- Antes de guardar, confirmar **qué entidad es responsable del movimiento** y **qué cuenta realmente mueve el efectivo**.
- No convertir en gasto una transferencia de fondos, préstamo o reembolso.
- No utilizar importes (por ejemplo, menos o más de 3,000 CAD) como reglas automáticas de clasificación.
- No registrar dos veces un pago personal financiado directamente por la empresa.
- No inventar HST cuando se desconoce; consultar la factura y corregir el registro con auditoría cuando proceda.
- Descargar siempre layouts nuevos para nuevas capturas; guardar los históricos sin cambiarlos.
- Revisar regularmente los saldos de préstamos y conciliar con estados bancarios.
- Cerrar sesión al terminar si se usa una computadora compartida.

---

**Nota para el administrador:** el alta de usuarios y los permisos de la organización se hacen fuera de la interfaz de esta versión. Este manual no debe usarse para configurar o publicar reglas de seguridad, ni para efectuar cambios de infraestructura. Ver `README.md`, `docs/fdv/` y `docs/dwh/` para esa documentación.
