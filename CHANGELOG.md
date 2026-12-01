# Changelog

## [0.1.0] - 2026-11-30

### Añadido
- Servidor MCP por stdio con 6 herramientas: generar/validar clave de acceso, validar cédula/RUC,
  generar XML de factura 1.1.0, enviar comprobante firmado y consultar autorización.
- Núcleo usable como librería (`import { construirFactura } from "mcp-sri-ecuador"`).
- Cliente SOAP para los web services offline del SRI (pruebas y producción).
- Tests con Vitest (unitarios + end-to-end del servidor MCP en memoria) y CI en GitHub Actions.
