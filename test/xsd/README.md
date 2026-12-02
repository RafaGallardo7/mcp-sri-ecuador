# XSD oficiales del SRI

Esquemas de los comprobantes electrónicos (esquema offline) que usan los tests y el job `xsd-oficial` de CI
para validar los XML que genera este proyecto. **No se usan en tiempo de ejecución** ni se publican en npm.

| Archivo | SHA-256 |
|---|---|
| `factura_V1.1.0.xsd` | `62db9bf0ecceb00ef2b7ed136e59224815e5e5e33c77efc6a0552001e052eb8b` |
| `NotaCredito_V1.1.0.xsd` | `379e9f270d71ab4578f130a736c9abe5eb1d7969375ecdef55d2973583ec5ab0` |
| `ComprobanteRetencion_V2.0.0.xsd` | `8947aa48c40f0b0a1c2f47a5174add601c1a1804ce3e70e6939d2d4b30521220` |
| `xmldsig-core-schema.xsd` | `b6c88aa931f66c002109c9a0992f9dae68177c1f11e860d23e1a2f18e1b8e11a` |

- Origen: los ZIP "XML y XSD" publicados por el SRI en https://www.sri.gob.ec/facturacion-electronica
  (versión de febrero de 2022), tomados sin cambios del proyecto
  [xprl-gjf/sri-efactura-core](https://github.com/xprl-gjf/sri-efactura-core), porque el sitio del SRI
  no es accesible desde los entornos de CI.
- Verificación cruzada: los SHA-256 de `factura_V1.1.0.xsd` y `NotaCredito_V1.1.0.xsd` coinciden con los
  originales del SRI registrados de forma independiente por
  [faclab-ec/faclab-invoicing](https://github.com/faclab-ec/faclab-invoicing/tree/main/resources/xsd).
- `xmldsig-core-schema.xsd` es el esquema del W3C que importan los XSD del SRI.

Para validar a mano: `npx tsx scripts/ejemplos-xml.ts salida && python scripts/validar_xsd.py salida/*.xml`
(requiere `pip install lxml`).
