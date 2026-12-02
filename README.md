# mcp-sri-ecuador

[![CI](https://github.com/RafaGallardo7/mcp-sri-ecuador/actions/workflows/ci.yml/badge.svg)](https://github.com/RafaGallardo7/mcp-sri-ecuador/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/mcp-sri-ecuador?logo=npm)](https://www.npmjs.com/package/mcp-sri-ecuador)
[![mcp-sri-ecuador MCP server](https://glama.ai/mcp/servers/RafaGallardo7/mcp-sri-ecuador/badges/score.svg)](https://glama.ai/mcp/servers/RafaGallardo7/mcp-sri-ecuador)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![MCP remoto](https://img.shields.io/badge/MCP%20remoto-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)](https://mcp.oneprotech.com/sri)

Servidor **MCP (Model Context Protocol)** para la **facturación electrónica del SRI de Ecuador**.
Permite que Claude, Cursor, Copilot o cualquier cliente MCP **emita facturas electrónicas de punta a punta**:
arma el XML con el IVA calculado, lo **firma con XAdES-BES** usando tu certificado `.p12`, lo envía al SRI y
espera la autorización. También puedes usarlo como **librería TypeScript** sin MCP.

> 🇬🇧 *MCP server for Ecuador's SRI e-invoicing: access keys (módulo 11), RUC/ID validation,
> invoice XML v1.1.0 and SRI SOAP web services.*

## ¿Qué puede hacer?

| Herramienta MCP | Qué hace | Red |
|---|---|---|
| `sri_generar_clave_acceso` | Clave de acceso de 49 dígitos con dígito verificador módulo 11 | No |
| `sri_validar_clave_acceso` | Verifica y desglosa una clave de acceso | No |
| `sri_validar_identificacion` | Valida cédula / RUC (persona natural, sociedad privada, entidad pública) | No |
| `sri_generar_factura_xml` | XML de factura **v1.1.0** con subtotales, descuentos, IVA por tarifa, pagos e info adicional | No |
| `sri_generar_nota_credito_xml` | XML de **nota de crédito v1.1.0** (devolución, descuento o anulación de una factura) | No |
| `sri_generar_retencion_xml` | XML de **comprobante de retención v2.0.0** (renta, IVA e ISD por cada factura del proveedor) | No |
| `sri_generar_ride` | **RIDE en PDF** de factura, nota de crédito o retención, con código de barras de la clave de acceso | No |
| `sri_info_certificado` | Titular, emisor y vigencia del `.p12` configurado | No |
| `sri_firmar_comprobante` | Firma **XAdES-BES** (enveloped, C14N, RSA-SHA1) de cualquier comprobante | No |
| `sri_emitir_factura` | **Todo en uno**: genera → firma → envía → espera la autorización | Sí |
| `sri_emitir_nota_credito` | Lo mismo para una nota de crédito | Sí |
| `sri_emitir_retencion` | Lo mismo para un comprobante de retención | Sí |
| `sri_enviar_comprobante` | Envía un XML **ya firmado** al web service de recepción | Sí |
| `sri_consultar_autorizacion` | Consulta el estado de autorización por clave de acceso | Sí |

Ejemplo de conversación con Claude:

> *"Genera una factura de prueba de OneProTech para consumidor final: 2 horas de consultoría a $50 + IVA 15 %,
> pago con tarjeta de crédito."*

Claude llama a `sri_emitir_factura` y devuelve el estado (`AUTORIZADO`), el número de autorización, los totales
(`totalSinImpuestos: 100`, `IVA 15 %: 15`, `importeTotal: 115`) y el XML firmado para que lo archives.
Las herramientas que emiten están marcadas como destructivas, así que el cliente MCP te pide confirmación antes de enviar.

## Servidor público (sin instalar nada)

Las herramientas que no necesitan certificado también están desplegadas en **Cloudflare Workers** como servidor
MCP remoto (Streamable HTTP):

```
https://mcp.oneprotech.com/sri/mcp
```

(También disponible en `https://mcp-sri-ecuador.oneprotech7.workers.dev/mcp`.)

En Claude: *Settings → Connectors → Add custom connector* y pega la URL. En clientes que solo hablan stdio:

```json
{ "mcpServers": { "sri-ecuador": { "command": "npx", "args": ["mcp-remote", "https://mcp.oneprotech.com/sri/mcp"] } } }
```

Incluye `sri_generar_clave_acceso`, `sri_validar_clave_acceso`, `sri_validar_identificacion`,
`sri_generar_factura_xml`, `sri_generar_nota_credito_xml`, `sri_generar_retencion_xml`, `sri_generar_ride` y
`sri_consultar_autorizacion`. **Firmar y emitir solo se hace en la instalación local,
con tu propio certificado**: el servidor público nunca recibe ni guarda firmas electrónicas.

Para desplegar tu propia copia: `npx wrangler login` y `npm run deploy`.

### Seguridad y privacidad del servidor público

- **Límites de uso por IP:** 60 solicitudes/minuto en general y 10/minuto para `sri_consultar_autorizacion`,
  para que nadie use el servidor para saturar al SRI. Al superarlos responde `429` con `Retry-After`.
- **Límites de tamaño:** 64 KB por solicitud y largos máximos por campo según el XSD del SRI
  (p. ej. 300 caracteres en descripciones, 25 en códigos, 500 ítems y 15 campos adicionales por factura).
- **Cabeceras de seguridad:** `nosniff`, `no-referrer`, `X-Frame-Options: DENY`, HSTS y CSP restrictiva.
- **Privacidad:** el servidor no guarda ni registra el contenido de las solicitudes (RUC, facturas, claves de acceso);
  hay un test que lo verifica.
- **Sin firma:** el servidor público nunca recibe certificados ni emite comprobantes.

## Probarlo en Glama

El servidor está listado en [Glama](https://glama.ai/mcp/servers/RafaGallardo7/mcp-sri-ecuador), donde puedes
ver sus herramientas, revisar su puntaje de calidad y probarlo en línea con el
[MCP Inspector](https://glama.ai/mcp/inspector) antes de instalarlo.

## Instalación

Requiere Node.js 20 o superior. No hace falta clonar nada: `npx` descarga y ejecuta la última versión.

### Claude Desktop

Agrega el servidor a tu configuración de MCP (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "sri-ecuador": {
      "command": "npx",
      "args": ["-y", "mcp-sri-ecuador"],
      "env": {
        "SRI_AMBIENTE": "pruebas",
        "SRI_P12_PATH": "C:/ruta/segura/mi-firma.p12",
        "SRI_P12_PASSWORD": "la-clave-de-tu-firma"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add sri-ecuador -e SRI_AMBIENTE=pruebas -e SRI_P12_PATH=/ruta/mi-firma.p12 -e SRI_P12_PASSWORD=... -- npx -y mcp-sri-ecuador
```

### Cursor, VS Code y otros clientes

Usa el comando `npx -y mcp-sri-ecuador` con las mismas variables de entorno. Si no vas a firmar ni emitir,
puedes omitir las variables del certificado.

### Desde el código fuente

```bash
git clone https://github.com/RafaGallardo7/mcp-sri-ecuador.git
cd mcp-sri-ecuador
npm install
npm run build   # luego usa "node /ruta/a/mcp-sri-ecuador/dist/index.js" como comando
```

Para explorar las herramientas de forma visual: `npm run inspect` (MCP Inspector).

### Variables de entorno

| Variable | Valores | Por defecto |
|---|---|---|
| `SRI_AMBIENTE` | `pruebas` \| `produccion` | `pruebas` |
| `SRI_P12_PATH` | Ruta a tu firma electrónica `.p12` / `.pfx` (BCE, Security Data, Uanataca…) | — |
| `SRI_P12_PASSWORD` | Clave del `.p12` | — |

La clave del certificado se lee de variables de entorno y **nunca pasa por el modelo**. Sin certificado, todo
funciona menos firmar y emitir. Nunca subas tu `.p12` al repositorio (ya está en `.gitignore`).

`sri_consultar_autorizacion` usa el ambiente que viene dentro de la propia clave de acceso si no se indica otro.

## Uso como librería

```ts
import { construirFactura, cargarCertificado, emitirComprobante, generarRide, SriClient } from "mcp-sri-ecuador";

const { xml, claveAcceso, totales, advertencias } = construirFactura({
  ambiente: "pruebas",
  fechaEmision: "2026-11-30",
  establecimiento: "001",
  puntoEmision: "001",
  secuencial: 1,
  emisor: { ruc: "1792146739001", razonSocial: "MI EMPRESA S.A.", dirMatriz: "Cuenca" },
  comprador: { tipoIdentificacion: "consumidorFinal", identificacion: "9999999999999", razonSocial: "CONSUMIDOR FINAL" },
  items: [{ codigoPrincipal: "SERV-01", descripcion: "Consultoría", cantidad: 2, precioUnitario: 50, tarifaIva: "15" }],
  pagos: [{ formaPago: "tarjetaCredito" }],
});

const certificado = cargarCertificado("mi-firma.p12", process.env.SRI_P12_PASSWORD!);
const resultado = await emitirComprobante({
  xml,
  claveAcceso,
  certificado,
  cliente: new SriClient({ ambiente: "pruebas" }),
});
// resultado.estado: "AUTORIZADO" | "NO AUTORIZADO" | "DEVUELTA" | "EN PROCESO"

const ride = await generarRide(resultado.xmlFirmado, {
  numeroAutorizacion: resultado.numeroAutorizacion,
  fechaAutorizacion: resultado.fechaAutorizacion,
});
// ride.pdf es un Uint8Array: guárdalo con fs.writeFile("factura.pdf", ride.pdf)
```

## RIDE en PDF

`sri_generar_ride` arma la **representación impresa (RIDE)** de una factura, nota de crédito o comprobante de
retención a partir de su XML, lista para enviar o imprimir:

- Acepta la factura firmada o la **respuesta de autorización del SRI**; de esta última toma el número y la
  fecha de autorización.
- Incluye el **código de barras Code 128** de la clave de acceso, el detalle, los subtotales por tarifa de IVA,
  la información adicional y las formas de pago. Si hay muchos ítems, continúa en otra página.
- Logo opcional del emisor (PNG o JPG en base64).
- En la instalación local puedes indicar `rutaSalida` (por ejemplo `C:/facturas/001-001-000000123.pdf`) y el PDF
  se guarda directamente; solo se permiten rutas `.pdf`. En el servidor público el PDF viene dentro de la respuesta.

<p align="center"><img src="docs/ride-ejemplo.png" alt="Ejemplo de RIDE generado por mcp-sri-ecuador" width="520"></p>

## Nota de crédito y comprobante de retención

- **Nota de crédito (v1.1.0):** indica la factura que se modifica (`documentoModificado`: número y fecha), el
  `motivo` y los ítems que se devuelven o rebajan. Calcula subtotales e IVA por tarifa igual que la factura.
  No se puede emitir a consumidor final.
- **Comprobante de retención (v2.0.0, con documentos sustento):** por cada factura del proveedor indicas sus
  bases por tarifa de IVA y las retenciones (`renta`, `iva` o `isd`, base y porcentaje); el valor retenido se
  calcula solo.
  - **IVA:** el código sale del porcentaje según la tabla 20 de la ficha técnica
    (10 % → 9, 20 % → 10, 30 % → 1, 50 % → 11, 70 % → 2, 100 % → 3, 0 % → 7).
  - **Renta e ISD:** indica el código del concepto (por ejemplo `312` o `3440`). Los porcentajes y códigos
    cambian por resolución del SRI, así que el servidor no los asume.
  - El periodo fiscal sale de la fecha de emisión si no lo indicas.

### Validación contra los XSD oficiales

Los XML de factura, nota de crédito y retención (sin firmar y firmados) se validan en CI contra los
**XSD oficiales del SRI** (`test/xsd/`, con su origen y SHA-256). Para hacerlo a mano:

```bash
pip install lxml
npx tsx scripts/ejemplos-xml.ts salida && python scripts/validar_xsd.py salida/*.xml
```

## Flujo de facturación electrónica

```
                         ┌──────────────────── sri_emitir_factura ────────────────────┐
datos ──► XML factura 1.1.0 ──► firma XAdES-BES (.p12) ──► recepción SRI ──► autorización SRI
                                                          RECIBIDA/DEVUELTA   AUTORIZADO/NO AUTORIZADO
```

Si un reintento choca con "clave de acceso registrada" (error 43), el flujo consulta la autorización existente
en vez de fallar.

## Hoja de ruta

- [x] Clave de acceso, validación de identificaciones, XML de factura 1.1.0, cliente SOAP
- [x] **Firma XAdES-BES** con certificado `.p12`
- [x] Herramienta `sri_emitir_factura` (generar → firmar → enviar → autorizar en un solo paso)
- [ ] Prueba documentada con un certificado real en el ambiente de pruebas del SRI
- [x] Validación contra los XSD oficiales (tests y CI)
- [x] Nota de crédito y comprobante de retención (con su RIDE)
- [ ] Nota de débito, guía de remisión, liquidación de compra
- [x] RIDE en PDF de la factura
- [x] Publicación en npm (`npx mcp-sri-ecuador`) y en el [MCP Registry](https://registry.modelcontextprotocol.io)

## Desarrollo

```bash
npm test           # Vitest (unitarios + servidor MCP end-to-end en memoria)
npm run coverage   # cobertura
npm run typecheck  # TypeScript estricto
npm run dev        # servidor desde src/ con tsx
npm run worker:dev # servidor público local en http://localhost:8787/mcp (runtime de Cloudflare)
```

Los cálculos se verifican contra el ejemplo de clave de acceso de la ficha técnica del SRI. La firma se valida
en los tests con `xml-crypto` y, en CI, con un verificador independiente en Python (C14N de libxml2 +
`cryptography`) que además comprueba que cualquier alteración del comprobante invalida la firma:

```bash
npx tsx scripts/firmar-ejemplo.ts firmado.xml cert.pem
python scripts/verificar_firma.py firmado.xml cert.pem   # requiere: pip install lxml cryptography
```

## Aviso

Proyecto comunitario, **no oficial** y sin relación con el Servicio de Rentas Internas. Prueba siempre en el
ambiente de pruebas antes de emitir en producción y revisa la ficha técnica vigente del SRI. Algunos RUC de
sociedades emitidos por el SRI no cumplen el módulo 11; si uno real falla la validación, confírmalo en el portal del SRI.

## Licencia

[MIT](LICENSE) © Rafael Gallardo · [oneprotech.com](https://oneprotech.com)
