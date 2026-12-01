/**
 * Genera una factura de ejemplo firmada con un certificado autofirmado de pruebas.
 * Uso: npx tsx scripts/firmar-ejemplo.ts <salida.xml> <certificado.pem>
 */
import { writeFileSync } from "node:fs";
import { construirFactura } from "../src/core/factura.js";
import { cargarCertificado, firmarComprobante } from "../src/core/firma.js";
import { generarP12Prueba } from "../test/helpers/certificado.js";

const [salidaXml = "firmado.xml", salidaCert = "cert.pem"] = process.argv.slice(2);
const p12 = generarP12Prueba();
const { xml } = construirFactura({
  ambiente: "pruebas",
  fechaEmision: "2026-12-01",
  establecimiento: "001",
  puntoEmision: "001",
  secuencial: 1,
  emisor: { ruc: "1792146739001", razonSocial: "EMPRESA DE PRUEBA S.A.", nombreComercial: "Prueba & Cía", dirMatriz: "Cuenca" },
  comprador: { tipoIdentificacion: "cedula", identificacion: "1710034065", razonSocial: "Ñandú <Pérez>" },
  items: [{ codigoPrincipal: "A", descripcion: 'Servicio "premium"', cantidad: 2.5, precioUnitario: 3.333333, tarifaIva: "15" }],
  infoAdicional: { Email: "cliente@example.com" },
});
writeFileSync(salidaXml, firmarComprobante(xml, cargarCertificado(p12.p12, p12.clave)));
writeFileSync(salidaCert, p12.certPem);
console.log(`Firmado: ${salidaXml}`);
