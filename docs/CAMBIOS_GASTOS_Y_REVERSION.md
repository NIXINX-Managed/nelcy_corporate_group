# Gastos de Nelcy Corporate · 1 de diciembre de 2026

## Punto de regreso

Antes del cambio, main y el despliegue READY de Vercel en NIXINX / corporate correspondían a `12eb1f0e095669cf8f48d9504af677761dfdc769` (PR #13). El despliegue base es `dpl_B4uM6Nh5WcuXvPxuQmUNBQPJ9jz8`. La rama de trabajo es `feat/vista-gastos-nelcy`.

## Registro para conservar o retirar cambios por separado

| Cambio | Dónde localizarlo | Cómo retirarlo por separado |
|---|---|---|
| Etiquetas de captura y edición para gasto operativo | src/app/page.tsx y src/components/movement-actions.tsx | Recuperar únicamente los textos anteriores del formulario y del editor. |
| Vista Gastos con cinco columnas, selector y restablecimiento | src/app/page.tsx | Retirar el selector de vista y la tabla de gastos. Conservar el historial general. |
| Reporte Excel de la vista | Botón Exportar gastos a Excel en src/app/page.tsx y downloadExpenseReport en src/lib/bulk-excel.ts | Retirar el botón y la función juntos. El reporte incluye todas las filas filtradas y solo las columnas visibles. |
| Plantilla de gastos v8 | Generador y lector de src/lib/bulk-excel.ts, prueba en tests/corporate-financial-v2.test.mjs | Para volver a emitir v7, cambiar el generador y conservar la lectura de v8 para archivos ya entregados. |

La plantilla de carga tiene columnas fijas y metadatos de empresa. El reporte de consulta tiene columnas elegibles y no es una plantilla de carga. El importe sigue en centavos en Firestore. La descripción es texto libre. Los documentos existentes y las reglas de Firestore no requieren migración.

## Recuperación

Comparar el punto base con la revisión actual mediante git diff. Para una reversión parcial, seleccionar únicamente los bloques indicados y volver a ejecutar la compilación y las pruebas de importación. Para una reversión completa del cambio, revertir el PR en una nueva revisión y publicarla mediante el flujo habitual. Evitar restablecer main a la fuerza porque descartaría trabajo posterior. Ante una urgencia, el despliegue base identificado permite restaurar la aplicación en Vercel y después reconciliar Git. La aplicación base solo entiende las plantillas disponibles antes de v8.

Registrar las decisiones posteriores en este documento con fecha, PR o commit, partes conservadas y partes retiradas.

### 1 de diciembre de 2026 · Edición desde el encabezado

Base 6adf69b385c75c4e21f5b7066507056e139553a3. En Movimientos, cada encabezado permite ocultar su columna. Editar columnas permite recuperarla o restablecer la vista. La selección es independiente por tipo de movimiento mientras la pantalla está abierta. El selector incluye Ingresos y los demás tipos registrados. Para revertir esta interfaz, revertir el commit de la rama ui/columnas-historial.
