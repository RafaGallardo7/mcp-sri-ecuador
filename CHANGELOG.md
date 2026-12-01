# Changelog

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
