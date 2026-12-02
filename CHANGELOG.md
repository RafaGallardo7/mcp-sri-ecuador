# Changelog

## [0.6.2] - 2026-12-01

Correcciones de prioridad baja de la revisión de código.

### Corregido
- **Varias autorizaciones de la misma clave:** el SRI devuelve también los intentos anteriores. La emisión y el RIDE
  prefieren la AUTORIZADA; si no hay, la más reciente por fecha (`elegirAutorizacion`).
- **RIDE:** la información adicional y las formas de pago se dibujan fila por fila y continúan en otra página
  (repitiendo el encabezado de la tabla de pagos) en lugar de salirse del área imprimible. Si algo quedara fuera,
  el resultado trae una advertencia.
- `scripts/validar_xsd.py` reporta un XML mal formado como inválido en lugar de terminar con un error.

## [0.6.1] - 2026-12-01

Correcciones de una revisión de código. Para datos correctos, el XML generado no cambia.

### Seguridad
- **Servidor público:** cada mensaje de un lote JSON-RPC consume su cupo del límite por IP (antes un lote contaba
  como una sola solicitud) y se rechazan lotes de más de 10 mensajes.

### Corregido
- **Reintentos sin duplicados:** al emitir sin `codigoNumerico`, se deriva uno estable del comprobante y del
  certificado (HMAC con una clave derivada de la firma). Un reintento usa la misma clave de acceso, así el SRI
  responde "clave registrada" en lugar de aceptar un segundo comprobante; y nadie sin la firma puede predecir las claves.
- **`sri_enviar_comprobante`** toma el ambiente del propio XML y se niega si se pide otro distinto.
- **Identificación según su tipo:** un RUC debe tener 13 dígitos y una cédula 10 (antes un RUC con una cédula pasaba sin aviso).
- **Consumidor final:** advertencia si la factura supera USD 50 (USD 200 para RIMPE Negocio Popular).
- **Fechas inexistentes** (31/02, mes 13, años fuera de 20xx) se rechazan.
- **Textos:** saltos de línea, tabulaciones y caracteres de control se limpian al escribir el XML (rompían el XSD
  o dejaban el XML mal formado) y se recortan espacios; los textos obligatorios vacíos son un error.
- **Retención:** el código de sustento tributario debe tener 2 dígitos.

## [0.6.0] - 2026-12-01

### Añadido
- **Nota de crédito (v1.1.0):** `construirNotaCredito`, herramientas `sri_generar_nota_credito_xml` y `sri_emitir_nota_credito`.
- **Comprobante de retención (v2.0.0, documentos sustento):** `construirRetencion`, herramientas
  `sri_generar_retencion_xml` y `sri_emitir_retencion`. Renta, IVA e ISD; el código de IVA se deduce del
  porcentaje (tabla 20 de la ficha técnica).
- **RIDE** de nota de crédito y de retención (`generarRide`, que reemplaza a `generarRideFactura`, que sigue disponible).
  También lee retenciones del esquema anterior 1.0.0.
- **Validación contra los XSD oficiales del SRI** en tests y en el job de CI `xsd-oficial`
  (`scripts/ejemplos-xml.ts` + `scripts/validar_xsd.py`), incluidos los comprobantes firmados.
- `leerComprobante` para leer factura, nota de crédito y retención desde XML.

### Cambiado
- El cálculo de ítems e IVA y los bloques comunes del XML (`infoTributaria`, `infoAdicional`) se comparten
  entre comprobantes. El XML de la factura no cambia.

## [0.5.0] - 2026-12-01

### Añadido
- **RIDE en PDF** de la factura: herramienta `sri_generar_ride` y función `generarRideFactura`.
  - Acepta la factura firmada o la respuesta de autorización del SRI (toma el número y la fecha de autorización).
  - Código de barras **Code 128** de la clave de acceso, generado sin dependencias y verificado con un lector real.
  - Subtotales por tarifa de IVA, ICE, IRBPNR, propina, información adicional, formas de pago y logo opcional.
  - Varias páginas cuando hay muchos ítems, con encabezado de tabla repetido y pie con número de página.
  - Disponible también en el servidor público (devuelve el PDF en la respuesta). En la instalación local,
    `rutaSalida` guarda el PDF en disco (solo rutas `.pdf`).
- `leerFactura`: lee una factura del SRI desde su XML (firmado, sin firmar o dentro de la autorización).
- `scripts/ride-ejemplo.ts` y una imagen de ejemplo en el README.

## [0.4.2] - 2026-12-01

### Cambiado
- Publicación en npm con **Trusted Publishing** (OIDC): el workflow ya no usa tokens guardados.
- README: badge de calidad y sección para probar el servidor en [Glama](https://glama.ai/mcp/servers/RafaGallardo7/mcp-sri-ecuador).

## [0.4.1] - 2026-12-01

### Añadido
- Publicación en **npm**: se instala con `npx -y mcp-sri-ecuador`, sin clonar el repositorio.
- `server.json` y `mcpName` para el **MCP Registry** oficial (`io.github.RafaGallardo7/mcp-sri-ecuador`),
  con el paquete npm (stdio) y el servidor remoto (`https://mcp.oneprotech.com/sri/mcp`).
- Workflow `release.yml`: al subir un tag `v*` prueba, compila y publica en npm (con provenance) y en el MCP Registry.
- Test que verifica que la versión coincida en `package.json`, `server.json` y el servidor.

## [0.4.0] - 2026-12-01

### Seguridad (servidor público)
- Límite de uso por IP con el rate limiting nativo de Workers: 60/min general y 10/min para consultas al SRI.
- Límite de 64 KB por solicitud y largos máximos por campo según el XSD del SRI.
- Cabeceras de seguridad (nosniff, no-referrer, X-Frame-Options, HSTS, CSP).
- Página informativa al abrir `/mcp` o la portada desde un navegador.
- Los errores del SRI se recortan para no exponer trazas internas largas.
- Tests de seguridad (límites, tamaños, cabeceras y que no se registren datos) y test que impide exports extra en el módulo del Worker.

## [0.3.0] - 2026-12-01

### Añadido
- Servidor público en **Cloudflare Workers** (`src/worker.ts`) por Streamable HTTP, sin estado, con CORS.
  Solo expone las herramientas que no requieren certificado; el código de firma no se incluye en el bundle.
- `crearServidorPublico` / `registrarHerramientasPublicas` para reutilizar las herramientas públicas.
- `wrangler.jsonc`, scripts `worker:dev` y `deploy`, y workflow de despliegue continuo (opcional, con secrets).

## [0.2.0] - 2026-12-01

### Añadido
- Firma **XAdES-BES** de comprobantes con certificados `.p12` (`cargarCertificado`, `firmarComprobante`),
  compatible con los cifrados heredados de los certificados ecuatorianos.
- Flujo completo `emitirComprobante`: firma → recepción → autorización, con reintentos y manejo del error 43.
- Herramientas MCP `sri_emitir_factura`, `sri_firmar_comprobante` y `sri_info_certificado`.
- Configuración del certificado por `SRI_P12_PATH` / `SRI_P12_PASSWORD` (la clave nunca pasa por el modelo).
- Anotaciones MCP (`readOnlyHint`, `destructiveHint`) para que los clientes pidan confirmación antes de emitir.
- Verificador independiente de la firma en Python y job `firma-interop` en CI.

## [0.1.0] - 2026-11-30

### Añadido
- Servidor MCP por stdio con 6 herramientas: generar/validar clave de acceso, validar cédula/RUC,
  generar XML de factura 1.1.0, enviar comprobante firmado y consultar autorización.
- Núcleo usable como librería (`import { construirFactura } from "mcp-sri-ecuador"`).
- Cliente SOAP para los web services offline del SRI (pruebas y producción).
- Tests con Vitest (unitarios + end-to-end del servidor MCP en memoria) y CI en GitHub Actions.
