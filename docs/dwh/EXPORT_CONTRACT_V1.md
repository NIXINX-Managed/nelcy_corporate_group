# Contrato de exportación — Nelcy Corporate Group / DWH (v1)

## Alcance y compatibilidad

Esta implementación agrega **un nuevo layout de clientes** y **exportaciones de solo lectura**.
No modifica `src/lib/bulk-excel.ts`, `src/components/bulk-import.tsx`, ni
`src/components/catalog-import.tsx`. Los layouts de movimientos v2, v3,
v4 y v5 y los catálogos anteriores conservan sus encabezados y semántica.

| Acción | Ubicación | Resultado |
| --- | --- | --- |
| Descargar/validar/importar clientes | Clientes | Un XLSX por empresa; clientes nuevos únicamente |
| Descargar/validar/importar empresas y conceptos | Pestañas actuales | Sin cambios |
| Descargar/validar/importar movimientos | Movimientos | Sin cambios |
| Exportar tablas y esquemas | Exportación DWH | NDJSON + BigQuery JSON schema |

Los nuevos catálogos de **cuentas/fuentes** y **medios de pago** no forman
parte de esta fase: todavía no existen sus documentos en Firestore ni sus
atributos validados. Su modelo transaccional se definirá antes de ampliar la
ingesta y los datasets de exportación. No inventar campos de pago a partir
de `counterparty` o `description`.

## Tablas

Todas las filas incluyen `schema_version` (STRING, "1"),
`organization_id` (STRING) y `extracted_at_utc` (TIMESTAMP, UTC).

- `dim_entity`: `entity_id` clave única por organización, nombre, tipo y estado.
- `dim_category`: `category_id` clave única por organización, nombre, clasificación y estado.
- `dim_customer`: `customer_id` clave única por organización, `company_id`,
  nombre, contacto, datos comerciales y estado. Puede contener información personal.
- `fact_movement`: `movement_id` clave única por organización,
  `transaction_date` (DATE), `movement_kind`, claves de origen/destino, concepto,
  cliente y préstamo, importes en centavos (INTEGER), timestamps UTC,
  revisión y estado de anulación.

Para `fact_movement`, `amount_cents` es el importe total, `tax_cents`
el impuesto capturado y `net_amount_cents = amount_cents - tax_cents`.
`currency_code = "CAD"`. El estado `voided` se conserva; **no filtrar
ni borrar esos registros en la exportación**. Los reportes financieros
deben aplicar el filtro de anulaciones al consultar el DWH.

Las transferencias/préstamos **se exportan una sola vez** con
`from_entity_id` y `to_entity_id`. No duplicarlas en la tabla
de hechos para representar ambos lados.

## Formato BigQuery

1. Acceder con `admin` o `editor`.
2. En **Exportación DWH**, elegir tabla y descargar `.ndjson`.
3. Descargar el archivo `bq_schema_<tabla>_v1.json` correspondiente.
4. Usar `NEWLINE_DELIMITED_JSON` en BigQuery con el esquema descargado,
   y respetar la región de datos que corresponda al proyecto del cliente.
5. En una carga recurrente, usar `(organization_id, <id>_id)`
   como llave de `MERGE` para actualizar versiones; no concatenar snapshots
   sin deduplicar.

Los campos opcionales ausentes se exportan como `null`, no como cadenas de
texto "null". Las fechas se conservan como `YYYY-MM-DD` **sin conversión de
zona horaria**; los timestamps Firestore son convertidos a UTC ISO-8601.
Los valores monetarios se exportan como enteros en centavos para evitar
errores de precisión.

No se incluye el historial de auditoría (subcolección `audit`) en esta
extracción manual v1; `revision`, `updated_at_utc` y `voided`
permiten conocer el estado actual de cada movimiento. La extracción
incremental de auditoría y cambios será una fase posterior.

## Limitaciones deliberadas

- Es una exportación **manual en navegador**, no un conector de BigQuery,
  ni un proceso batch automático, ni una instantánea ACID de múltiples tablas.
- Se leen documentos en páginas de 400 con tope de 100,000 registros por tabla.
  Los cambios concurrentes durante la lectura pueden producir diferencias;
  para operación del DWH se implementará un proceso automático y controlado.
- La exportación es de **todo el grupo**, sin filtrar ejercicios ni entidades,
  para preservar relaciones y evitar datasets incompletos.
- Las exportaciones de clientes contienen datos privados; conservar dentro del
  almacenamiento autorizado de la compañía y restringir su distribución.
- No se modifican reglas de Firestore, documentos históricos ni componentes
  originales de layouts por este cambio.

## Criterios de verificación antes de fusionar

1. Ejecutar `npm ci`, `node tests/regression-check.cjs`, `npm run lint`
   y `npm run build` en un entorno con dependencias instaladas.
2. Descargar layouts existentes v5 de ingresos, costos y gastos y comprobar
   que conservan su encabezado e interpretación.
3. Descargar un layout de clientes de una empresa activa, capturar dos clientes
   y comprobar la importación, la validación por compañía y reintento sin duplicados.
4. Exportar las cuatro tablas; confirmar que el esquema JSON descargado
   coincide exactamente con las claves de cada fila NDJSON.
5. Verificar que el ID de un movimiento entre dos compañías aparece una sola vez,
   que `voided` y `revision` se mantienen y que la fecha no se desplaza.
6. No fusionar a `main` ni publicar en Vercel hasta completar estos controles.


---

## Addendum v2 — Captura financiera y dimensiones de pagos (24 noviembre 2026)

Los layouts ya entregados (`NELCY-LAYOUT-2`, `-3`, `-4`, `-5`) siguen siendo
compatibles: se conservan los encabezados y la interpretación de importes.
Las nuevas plantillas **agregan columnas opcionales al final**. El parser
solo las procesa si sus encabezados coinciden exactamente.

Para costos y gastos con layout v5, se puede dejar vacía la columna
de subtotal y capturar exclusivamente **Total pagado**; el HST será
cero. Si se conoce, se captura en la nueva columna opcional HST.
Si se capturan subtotal e HST, sus importes deben coincidir.

### Modelo operativo

- `paymentAccounts`: cuentas/fuentes por `companyId`, CRUD con
  desactivación sin borrado físico.
- `paymentMethods`: catálogo del grupo de métodos (Cash, Cheque,
  E-Transfer, etc.), CRUD con desactivación.
- `movementTypes`: nombres de clasificaciones administrables con
  `kind` financiero inmutable para preservar los cálculos.
- `movements`: campos opcionales `fromAccountId`, `toAccountId`,
  `paymentMethodId`, `movementTypeId`. Todos referencian
  registros por ID; el cliente **no** determina la forma de pago.

Nuevas naturalezas técnicas:
- `account_transfer`: mismo `fromEntityId` y `toEntityId` de
  empresa, dos cuentas diferentes y HST cero. No impacta el resultado
  operativo ni crea una salida neta del grupo.
- `liability_payment`: salida de empresa para pago de pasivo;
  HST cero en la transferencia del pasivo, sin afectar por sí misma
  el resultado operativo.

El usuario puede instalar desde los catálogos las opciones solicitadas
(Retiros, Government Liabilities, Cataleya Debt From Loans - Liabilities,
Nelcy Personal Expenses y los rótulos Asset/Liabilities) con un botón
explícito; no se generan datos transaccionales.

### Tablas adicionales para BigQuery

| Colección Firestore | Tabla NDJSON BigQuery | PK |
| --- | --- | --- |
| `paymentAccounts` | `dim_payment_account` | (`organization_id`, `account_id`) |
| `paymentMethods` | `dim_payment_method` | (`organization_id`, `payment_method_id`) |
| `movementTypes` | `dim_movement_type` | (`organization_id`, `movement_type_id`) |

`fact_movement` agrega `from_account_id`, `to_account_id`,
`payment_method_id` y `movement_type_id` (STRING/NULLABLE).
Se preserva la fila única por movimiento y los montos en centavos.

El formato exportado sigue siendo NDJSON (`NEWLINE_DELIMITED_JSON`),
con un esquema JSON de BigQuery descargable por tabla.
**No es un conector de sincronización automática**; para ingestión
diaria en el DW segregado de Cataleya deberá implementarse un batch
Firestore → BigQuery con servicio y permisos específicos del cliente.

### Release protegido

Se configuró `firebase.json` para usar por defecto
`firestore.production.rules` (protegido por licencia de Control).
Antes de publicar el frontend nuevo, realizar explícitamente:

```powershell
firebase deploy --project nelcy-corporate-group --config firebase.production.json --only firestore:rules
```

El archivo `firebase.production.json` apunta a
`firestore.production.rules`, que **conserva**
`hasActiveControlLease`. Verificar que las reglas quedaron publicadas
y el acceso autorizado sigue funcionando antes de liberar el frontend
de `main`. La vista de producción NIXINX es
`https://nelcy.corporate.nixinx.app/`.

No se modifican datos existentes por la publicación de reglas.
Todas las pruebas de escritura Firestore con usuario autorizado
deben confirmarse después del despliegue antes de declarar GO-LIVE.


---

## Addendum operativo (30 noviembre 2026) — Proveedores de gastos y layouts específicos

- **Income v6**: `NELCY-LAYOUT-6`; en las plantillas nuevas de ingresos no se solicita `Contraparte/Proveedor` ni `Cuenta origen`. Cliente opcional para ingresos no vinculados a clientes (GIC, rides, comisiones del 3%), y cuenta receptora opcional por transacción.
- **Cost/Expense v7**: `NELCY-LAYOUT-7`; `Proveedor (opcional)` admite un proveedor existente (se conserva su ID) o texto de proveedor ocasional. Se solicita cuenta de salida, nunca cuenta destino. Captura valor antes de impuestos y total; HST opcional y validado contra la diferencia cuando se captura.
- **Compatibilidad**: la importación de las plantillas históricas v2, v3, v4 y v5 permanece vigente, con sus encabezados y significado anterior; no alterar archivos ya preparados ni regenerar IDs históricos.
- **Catálogo**: `organizations/{organizationId}/suppliers/{supplierId}`, compartido por las empresas de la organización; nombre, estado y metadatos de creación/edición, sin borrar referencias de movimientos existentes. No es un nuevo tenant ni acceso.
- **Movimientos**: campo opcional `supplierId` solo para `cost`/`expense`. Conservar `counterparty` como texto snapshot para lectura y compatibilidad histórica; no usar el proveedor para inferir la compañía propietaria del pago.
- **BigQuery**: nueva `dim_supplier` (`supplier_id` PK por organización); `fact_movement.supplier_id` opcional para relacionarla, sin duplicar el movimiento. Contrato de exportación manual y schema actual siguen siendo aditivos, no existe sincronización automática.
- **Seguridad**: nuevas colecciones y el ID opcional necesitan publicar el cambio a `firestore.production.rules`, que mantiene el lease de NIXINX Control; el archivo legado `firestore.rules` no sustituye la versión protegida.
- **Gobernanza**: los casos de deuda, reembolso, gastos personales y fuente de fondos compartida esperan clasificación confirmada. No confundir ingresos bancarios con titularidad contable ni convertir importes `$3,000` en reglas de negocio.

El PR de esta actualización permanece en draft hasta CI exacto, revisión independiente y validación del cambio de reglas con la licencia de Control activa. No se autoriza un deploy de producción por la sola aprobación de las plantillas.


## Addendum de separación contable — gastos personales y reembolsos

Los movimientos financieros nuevos siguen dentro de una única `fact_movement` y conservan un único `movement_id`.

| Naturaleza | Origen / destino | Resultado de la compañía | Variación de caja |
| --- | --- | --- | --- |
| `personal_expense` | Persona → beneficiario externo | No afecta | Sale de la cuenta personal |
| `cost` / `expense` con `paidByEntityId` | Empresa contabiliza, persona adelanta efectivo | Reconoce costo/gasto una vez | Sale de la persona, no de la empresa |
| `reimbursement` con `reimbursedMovementId` | Empresa → misma persona | No añade otro gasto | Sale de empresa y llega a la persona |
| `liability_payment` | Empresa → gobierno | No registra otro costo operativo | Sale de empresa |
| `loan_repayment` | Prestatario → prestamista (`loanId`) | No añade gasto | Transferencia de efectivo entre entidades |

Se agregan al esquema BigQuery de `fact_movement` dos campos STRING/NULLABLE:
`paid_by_entity_id`, `reimbursed_movement_id`. La tabla `dim_category`
admite `category_kind=personal_expense`; `dim_payment_account.company_id`
puede referenciar una entidad personal según su identificador existente (nombre
de campo legado, no implica que la cuenta personal pertenezca a una empresa).
No se realizan backfills ni migraciones automáticas.

Las nuevas plantillas Excel **separadas** son `NELCY-SPECIAL-TAX-1`,
`NELCY-SPECIAL-LOAN-1`, `NELCY-SPECIAL-PERSONAL-1` y
`NELCY-SPECIAL-REIMB-1`; se suman a Income v6 y Cost/Expense v7.
El reembolso está limitado al **importe completo de un gasto original**
y solo se permite una vez mediante documento determinista `reimb_<originalId>`.
No admite reembolsos parciales ni correcciones que cambien el importe/pagador
de un adelanto ya reembolsado. La interfaz y las reglas deben estar sincronizadas.

El diseño de exportación **no** equivale a sincronización diaria BigQuery,
ni a aprobación fiscal de tratamiento HST. El proceso automático de ingestión
a un DW de cada cliente sigue siendo un proyecto separado.

## Corporate personal expense paid by Cataleya TD — additive contract 2026-12-01

A `personal_expense` can be paid directly from the **TD account owned by Cataleya** while still being attributed to Nelcy Personal Expenses. In these records:
`from_entity_id` identifies the **personal beneficiary** (Nelcy), `from_account_id` identifies the **Cataleya-owned TD** account and new nullable `funding_entity_id` identifies the **cash owner (Cataleya)**. Cash variance is assigned once to `funding_entity_id`, not `from_entity_id`. No expense is booked in Cataleya's operational profitability; this is personal use/withdrawal of business cash, and should not be represented by a second `personal_draw` event.

The new Excel layout `NELCY-SPECIAL-PERSONAL-2` adds no extra columns; it renames the source to **Cuenta de salida** and permits Cataleya TD only. Older v1 layouts, with their original personal-account source semantics, remain importable. No retroactive data mutation; no change to the Engine or automatic DW ingestion.
