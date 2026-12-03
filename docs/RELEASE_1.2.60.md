# Rebu 1.2.60

Correcciones de carga de Casa Alberto, edición de inventario y recuperación de guardados interrumpidos.

## Cambios

- Los productos nuevos del Excel se crean con su cantidad de stock en la misma escritura. Ya no hace falta un segundo paso para sumar las unidades; una cantidad vacía o inválida bloquea el alta.
- Las filas creadas quedan identificadas como aplicadas para evitar sumar dos veces al volver a cargar el mismo archivo. Una respuesta de conexión perdida se verifica antes de repetir el alta.
- La reposición de productos existentes guarda las cantidades y la confirmación de importación juntas. Si otra caja modifica los valores revisados, la fila pide volver a confirmar en lugar de sobrescribirlos.
- El editor masivo conserva únicamente los campos que se están editando y recibe los demás cambios de la nube. Cambiar un precio no recupera stock vendido ni pisa un costo actualizado por otra caja.
- Los guardados manuales de stock usan cantidades absolutas y condiciones sobre los valores revisados. Los reintentos verifican el resultado para evitar repetir sumas o descuentos.
- Deshacer una importación restaura solo los campos que el lote modificó. Conserva las ventas y los cambios posteriores en campos que no pertenecían a esa importación.
- Un campo de stock vacío no se convierte en cero. El cero escrito explícitamente sigue siendo válido. Un guardado fallido conserva los cambios y la selección pendientes.

## Distribución

Actualización Windows x64, compatible con el actualizador de Rebu. No requiere nuevas migraciones de base de datos.

## Verificación

- 734 pruebas automatizadas y 45 regresiones de navegador aprobadas sobre la copia exacta de release.
- ESLint y compilación de producción aprobados.
- Ejecutable Windows 1.2.60 probado con un perfil aislado y datos demo: altas con stock 3 y 1, reimportación sin duplicados, rechazo del stock vacío y conservación de las cantidades confirmadas. Sin errores del renderer.
- Versión del ejecutable y del paquete verificadas. Tamaño y SHA-512 del instalador comprobados contra `latest.yml`, junto con el archivo `.blockmap` y la configuración del actualizador.
- Contenido del paquete revisado para excluir archivos privados y funciones que siguen en desarrollo.
