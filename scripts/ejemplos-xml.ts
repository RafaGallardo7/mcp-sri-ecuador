/**
 * Escribe ejemplos de cada comprobante (incluidos casos borde) para validarlos contra los XSD oficiales:
 *   npx tsx scripts/ejemplos-xml.ts salida/ && python scripts/validar_xsd.py salida/*.xml
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { construirFactura, type DatosFactura } from "../src/core/factura.js";
import { cargarCertificado, firmarComprobante } from "../src/core/firma.js";
import { generarP12Prueba } from "../test/helpers/certificado.js";
import { construirNotaCredito } from "../src/core/notaCredito.js";
import { construirRetencion } from "../src/core/retencion.js";

const dir = process.argv[2] ?? "ejemplos-xml";
mkdirSync(dir, { recursive: true });

const emisorCompleto = {
  ruc: "1792146739001",
  razonSocial: "EMPRESA DE PRUEBA S.A.",
  nombreComercial: "Prueba & Cía <Demo>",
  dirMatriz: "Av. Remigio Crespo 2-45, Cuenca",
  dirEstablecimiento: "Calle Larga 7-89, Cuenca",
  obligadoContabilidad: true,
  contribuyenteEspecial: "5368",
  contribuyenteRimpe: "CONTRIBUYENTE RÉGIMEN RIMPE",
  agenteRetencion: "1",
};

const facturaCompleta: DatosFactura = {
  ambiente: "pruebas",
  fechaEmision: "2026-12-01",
  establecimiento: "001",
  puntoEmision: "002",
  secuencial: 123,
  codigoNumerico: "12345678",
  emisor: emisorCompleto,
  comprador: { tipoIdentificacion: "cedula", identificacion: "1710034065", razonSocial: "Juan Pérez", direccion: "Av. Solano" },
  items: [
    { codigoPrincipal: "A1", codigoAuxiliar: "B1", descripcion: "Servicio", cantidad: 1.5, precioUnitario: 3.333333, descuento: 0.5, tarifaIva: "15" },
    { codigoPrincipal: "A2", descripcion: "Libro", cantidad: 2, precioUnitario: 10, tarifaIva: "0" },
    { codigoPrincipal: "A3", descripcion: "Exento", cantidad: 1, precioUnitario: 5, tarifaIva: "exento" },
  ],
  pagos: [
    { formaPago: "tarjetaCredito", total: 20, plazo: 30, unidadTiempo: "dias" },
    { formaPago: "sinSistemaFinanciero", total: 9.25 },
  ],
  propina: 1,
  infoAdicional: { Email: "juan@example.com", Teléfono: "0999999999" },
};

const ejemplos: Record<string, string> = {
  "factura-completa": construirFactura(facturaCompleta).xml,
  "factura-minima": construirFactura({
    ambiente: "produccion",
    fechaEmision: "01/12/2026",
    establecimiento: "001",
    puntoEmision: "001",
    secuencial: 1,
    codigoNumerico: "87654321",
    emisor: { ruc: "1792146739001", razonSocial: "X", dirMatriz: "Quito" },
    comprador: { tipoIdentificacion: "consumidorFinal", identificacion: "9999999999999", razonSocial: "CONSUMIDOR FINAL" },
    items: [{ codigoPrincipal: "S", descripcion: "Servicio", cantidad: 1, precioUnitario: 1, tarifaIva: "15" }],
  }).xml,
  "nota-credito-completa": construirNotaCredito({
    ambiente: "pruebas",
    fechaEmision: "2026-12-05",
    establecimiento: "001",
    puntoEmision: "002",
    secuencial: 7,
    codigoNumerico: "11223344",
    emisor: emisorCompleto,
    comprador: { tipoIdentificacion: "ruc", identificacion: "1792146739001", razonSocial: "Cliente S.A." },
    documentoModificado: { numero: "001-002-123", fechaEmision: "2026-12-01" },
    motivo: "Devolución parcial\nde mercadería",
    items: [
      { codigoPrincipal: "A1", codigoAuxiliar: "B1", descripcion: "Servicio", cantidad: 1, precioUnitario: 3.333333, descuento: 0.1, tarifaIva: "15" },
      { codigoPrincipal: "A2", descripcion: "Libro", cantidad: 1, precioUnitario: 10, tarifaIva: "0" },
    ],
    infoAdicional: { Email: "cliente@example.com" },
  }).xml,
  "nota-credito-minima": construirNotaCredito({
    ambiente: "produccion",
    fechaEmision: "2026-12-05",
    establecimiento: "001",
    puntoEmision: "001",
    secuencial: 1,
    codigoNumerico: "11223355",
    emisor: { ruc: "1792146739001", razonSocial: "X", dirMatriz: "Quito" },
    comprador: { tipoIdentificacion: "pasaporte", identificacion: "AB123456", razonSocial: "John Doe" },
    documentoModificado: { numero: "001001000000001", fechaEmision: "01/12/2026" },
    motivo: "Anulación",
    items: [{ codigoPrincipal: "S", descripcion: "Servicio", cantidad: 1, precioUnitario: 100, tarifaIva: "15" }],
  }).xml,
  "retencion-completa": construirRetencion({
    ambiente: "pruebas",
    fechaEmision: "2026-12-03",
    establecimiento: "001",
    puntoEmision: "003",
    secuencial: 45,
    codigoNumerico: "99887766",
    emisor: emisorCompleto,
    sujetoRetenido: { tipoIdentificacion: "ruc", identificacion: "1792146739001", razonSocial: "Proveedor S.A.", parteRelacionada: true },
    periodoFiscal: "12/2026",
    documentos: [
      {
        codSustento: "01",
        numero: "002-001-000000890",
        fechaEmision: "2026-12-01",
        fechaRegistroContable: "2026-12-02",
        numeroAutorizacion: "0112202601179214673900110020010000008901234567811",
        impuestos: [
          { tarifaIva: "15", baseImponible: 1000 },
          { tarifaIva: "0", baseImponible: 200 },
        ],
        retenciones: [
          { impuesto: "renta", codigoRetencion: "3440", baseImponible: 1200, porcentaje: 2.75 },
          { impuesto: "iva", baseImponible: 150, porcentaje: 30 },
        ],
        pagos: [{ formaPago: "otrosConSistemaFinanciero" }],
      },
      {
        numero: "002-001-000000891",
        fechaEmision: "2026-12-02",
        impuestos: [{ tarifaIva: "15", baseImponible: 100 }],
        retenciones: [{ impuesto: "iva", baseImponible: 15, porcentaje: 100 }],
      },
    ],
    infoAdicional: { Email: "proveedor@example.com" },
  }).xml,
  "retencion-exterior": construirRetencion({
    ambiente: "pruebas",
    fechaEmision: "2026-12-03",
    establecimiento: "001",
    puntoEmision: "001",
    secuencial: 46,
    codigoNumerico: "99887755",
    emisor: { ruc: "1792146739001", razonSocial: "X", dirMatriz: "Quito" },
    sujetoRetenido: { tipoIdentificacion: "exterior", identificacion: "US-123456789", razonSocial: "Foreign LLC", tipoSujeto: "sociedad" },
    documentos: [
      {
        numero: "001-001-000000001",
        fechaEmision: "2026-12-01",
        impuestos: [{ tarifaIva: "noObjeto", baseImponible: 500 }],
        retenciones: [{ impuesto: "isd", codigoRetencion: "4580", baseImponible: 500, porcentaje: 5 }],
      },
    ],
  }).xml,
};

// También firmados (con un certificado de prueba autofirmado): la firma debe respetar el esquema.
const prueba = generarP12Prueba();
const certificado = cargarCertificado(prueba.p12, prueba.clave);
for (const [nombre, xml] of Object.entries(ejemplos)) {
  writeFileSync(join(dir, `${nombre}.xml`), xml);
  writeFileSync(join(dir, `${nombre}-firmado.xml`), firmarComprobante(xml, certificado));
}
console.log(`${Object.keys(ejemplos).length * 2} ejemplos en ${dir}`);
