# COR — Acuerdos de plantillas con Lady (30 noviembre 2026)

**Estado:** seis de seis respuestas recibidas. Este archivo documenta el alcance funcional, no constituye aprobación de despliegue. Repositorio Corporate: `NIXINX-Managed/nelcy_corporate_group`, base verificada `main 56c018c7842ebd7c25f0f06acc51a35d33148630` (posterior al PR #11). Fuente de gobierno transversal: FDV de `NIXINX-Business-Transformation/nixinx-dwh`. No modificar Control, licencias, DW, Firestore históricos ni definición de ingresos/costos existentes.

## Reglas confirmadas por la operadora

1. **Ingresos:** eliminar de la plantilla nueva la columna «Contraparte/Proveedor». Cliente opcional: hay ingresos por GIC anual de RBC, *rides* y 3% de ciertos pagos. Cuenta receptora RBC o TD por cada cobro. No asumir por ese dato si el GIC pertenece contablemente a Cataleya o a Nelcy.
2. **Fuentes de dinero:** la cuenta de entrada/salida es bancaria y diferente de empresa origen/destino. En costo/gasto la fuente que paga se confirma por operación; Jorge puede precisar la cuenta de salida.
3. **Préstamos:** Cataleya → Properties representa préstamos retornables de mediano/largo plazo; Nelcy → Cataleya también representa préstamo cuando corresponda. Properties → Cataleya puede ser abono, requiere enlazar préstamo original. No convertir automáticamente transferencias o reembolsos en préstamos; identificar reembolsos.
4. **Retiros:** RBC Cataleya → caja menor es traslado entre cuentas propias, no gasto. Retiros mayores para Properties suelen ser préstamos; **el umbral $3,000 no es regla automática**. TD de Nelcy puede financiar gastos/nómina de Cataleya o gastos propios: pendiente verificar titularidad y origen de fondos. Control de **Nelcy Personal Expenses** por categoría, fuente y mes (utilities, mortgage, insurance, otros), no registrar dos veces retiro y gasto posterior.
5. **Impuestos y préstamos:** plantillas separadas para pagos de obligaciones gubernamentales y abonos a préstamos, conservando el vínculo de saldo `loanId`; no mezclar con gastos operativos.
6. **Costos y gastos:** HST opcional. Si se conoce, se captura; si no, basta valor antes de impuestos y total pagado. Mantener consistencia matemática sin inventar gravámenes. Proveedores frecuentes en **catálogo seleccionable**, sin bloquear proveedor ocasional.

## Alcance programado en PR #12 (candidato)

- `NELCY-LAYOUT-6` nuevo para ingresos: no proveedor, no cuenta origen, cliente opcional; concepto y cuenta receptora.
- `NELCY-LAYOUT-7` nuevo para costo/gasto: proveedor catálogo o texto libre, valor antes, total, HST opcional y cuenta de salida.
- `suppliers` en Firestore por organización como lista reutilizable: alta, nombre, desactivación, importación Excel independiente. `supplierId` opcional en movimientos de costo/gasto; conservar `counterparty` como snapshot de nombre para históricos, exportación `dim_supplier` y FK.
- Importación de layouts `NELCY-LAYOUT-2/3/4/5` y sus IDs conservada, sin migración.

## Pendientes no inferibles

- Titularidad contable del GIC y de cuentas TD/RBC compartidas.
- Tratamiento específico de reembolsos y gastos pagados por otra entidad/persona.
- Procedimiento para gasto personal vinculado a retiro previo sin doble contabilidad.
- Separación y aceptación completa de flujos fiscales y préstamos en la UI: no forzar clasificación a partir del valor o del nombre.
- Pruebas de reglas LIVE con lease de Control sin cambiar entitlements, roles ni accesos actuales.

## Gates FDV

Rama aislada → PR Draft → CI de regresión, ESLint y Next build + prueba de reglas de Firestore en emulador → revisión independiente de SHA exacto + diff/base/rollback → actualización de reglas `firestore.production.rules` bajo autorización → pruebas positivas/negativas de acceso y escritura → decisión de merge y deployment verificable READY del host exacto. **No declarar publicado mientras permanezca draft.**

## Extensión de implementación — 30 noviembre 2026, 20:xx America/Toronto

**Se amplía el mismo PR #12 (draft)** con las funciones que no estaban implementadas en el primer corte, sin tocar Control ni la producción actual:

- **Impuestos**: `NELCY-SPECIAL-TAX-1` separado de préstamos, operación técnica `liability_payment`, beneficiario y concepto explícitos. HST de un pago de pasivo no se suma otra vez al costo operacional.
- **Abonos de préstamos**: `NELCY-SPECIAL-LOAN-1` vincula siempre `loanId` a préstamo vigente, invierte origen/destino y comprueba saldo registrado, sin tratar el abono como gasto. No añade un segundo registro por cada entidad.
- **Nelcy Personal Expenses**: `personal_expense`, categorías independientes `personal_expense`, acceso por entidad de tipo personal y fuente bancaria personal. Dashboard muestra total anual, mes, categoría y detalle; sin mezclarlos con `profitability` empresarial. Plantilla `NELCY-SPECIAL-PERSONAL-1`. Se sugieren Utilities, Mortgage, Insurance y otros conceptos solo por acción explícita.
- **Adelantos y reembolsos**: si una persona paga un costo/gasto de empresa con fondos propios, se guarda `paidByEntityId`; su efecto en la rentabilidad corresponde a la empresa, pero el efectivo sale de la persona. El reembolso empresarial se guarda como **un solo documento** `reimb_<originalId>` con `reimbursedMovementId`, solo por el importe original completo y a la persona original; no se vuelve a reconocer el gasto. Plantilla `NELCY-SPECIAL-REIMB-1`. Reembolsos parciales o sin factura original explícita **no quedan autorizados** en este alcance y no se deben inferir.
- Los catálogos de cuentas admiten entidad personal mediante el campo histórico `companyId` (semántica de propietario de cuenta), conservando registros existentes. No cambia tenant ni gobierno de licencias.
- La edición auditada admite gasto personal y conserva `paidByEntityId`. Un gasto ya reembolsado no puede ser anulado o cambiar de pagador/importe como si el reembolso no existiera. El `reimbursement` no se puede editar/anuLar desde el cliente.
- **DWH**: se exportan `paid_by_entity_id` y `reimbursed_movement_id` en `fact_movement` por movimiento único, sin otra tabla de facturación. Solo contrato de exportación manual.
- Plantillas históricas v2–v5 continúan aceptadas sin cambios. La importación de préstamos no ofrece garantía de bloqueo de sobreabonos bajo concurrencia; antes de dar GO-LIVE debe validarse ese riesgo.

**Puertas FDV aún pendientes:** prueba de reglas positiva/negativa con identidad autorizada, CI y revisión independiente de SHA exacto, validación manual de XLSX, publicación controlada de las nuevas reglas de Firebase y despliegue del frontend. No afirmar que lo anterior está en producción.

## Ajuste solicitado por Lady — 01 diciembre 2026: TD Cataleya paga gasto personal

- En **Nelcy Personal Expenses**, la nueva plantilla `NELCY-SPECIAL-PERSONAL-2` usa la columna **Cuenta de salida** en lugar de «Cuenta personal de salida». El desplegable de la plantilla y el formulario individual ofrecen solo la cuenta activa **TD** cuyo propietario es la empresa **Cataleya**. No crear cuentas artificiales ni reasignar TD a Nelcy.
- `fromEntityId` permanece como entidad personal **Nelcy** para atribuir el gasto al reporte personal; `fundingEntityId` opcional señala **Cataleya** como propietaria del dinero y `fromAccountId` referencia su TD.
- El movimiento personal disminuye la caja de **Cataleya** una sola vez y no se computa como gasto operativo de Cataleya. En el reporte de Nelcy se sigue viendo como consumo personal, pero no se registra una salida duplicada de su caja bancaria. **No generar también un `personal_draw` por el mismo pago**.
- Mantener compatibilidad de importación de `NELCY-SPECIAL-PERSONAL-1` con su encabezado y fuente personal originales. Los movimientos existentes no se migran ni reescriben.
- Se amplían las reglas Firestore (tres variantes) con `fundingEntityId` autorizado **solo** en `personal_expense`, validando la cuenta TD de la empresa Cataleya y preservando la auditoría/lease Control.
- Exportación DWH aditiva `funding_entity_id` en `fact_movement`, sin cambiar el contrato de Engine ni la ingesta.
- Dependencias de liberación: confirmar que TD esté dado de alta en catálogo bajo Cataleya, CI y revisión del SHA exacto, publicar `firestore.production.rules` nuevo y verificar permisos positivos/negativos antes de actualizar la PWA. No asumir que las reglas publicadas anteriormente incluyen este ajuste.
