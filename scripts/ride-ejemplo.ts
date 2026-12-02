/**
 * Genera un RIDE de ejemplo (datos ficticios) para ver cómo queda el PDF.
 * Uso: npx tsx scripts/ride-ejemplo.ts [salida.pdf]
 */
import { writeFileSync } from "node:fs";
import { construirFactura } from "../src/core/factura.js";
import { generarRideFactura } from "../src/core/ride/ride.js";

const salida = process.argv[2] ?? "ride-ejemplo.pdf";

const { xml, claveAcceso, advertencias } = construirFactura({
  ambiente: "pruebas",
  fechaEmision: "2026-12-01",
  establecimiento: "001",
  puntoEmision: "001",
  secuencial: 123,
  codigoNumerico: "12345678",
  emisor: {
    ruc: "1792146739001",
    razonSocial: "EMPRESA DE PRUEBA S.A.",
    nombreComercial: "Tienda Demo",
    dirMatriz: "Av. Remigio Crespo 2-45, Cuenca",
    dirEstablecimiento: "Calle Larga 7-89, Cuenca",
    obligadoContabilidad: true,
  },
  comprador: {
    tipoIdentificacion: "cedula",
    identificacion: "1710034065",
    razonSocial: "María José Pérez",
    direccion: "Av. Solano 1-23, Cuenca",
  },
  items: [
    { codigoPrincipal: "CONS-01", descripcion: "Consultoría en automatización de pruebas (horas)", cantidad: 2, precioUnitario: 50, tarifaIva: "15" },
    {
      codigoPrincipal: "SOP-12",
      codigoAuxiliar: "ANUAL",
      descripcion: "Soporte anual del servidor MCP de facturación electrónica, con actualizaciones y atención por correo",
      cantidad: 1,
      precioUnitario: 120,
      descuento: 20,
      tarifaIva: "15",
    },
    { codigoPrincipal: "LIB-03", descripcion: "Libro técnico", cantidad: 3, precioUnitario: 12.5, tarifaIva: "0" },
  ],
  pagos: [{ formaPago: "tarjetaCredito", plazo: 30, unidadTiempo: "dias" }],
  infoAdicional: { Email: "cliente@example.com", Teléfono: "0999999999" },
});

if (advertencias.length > 0) console.error("Advertencias:", advertencias);
const ride = await generarRideFactura(xml, {
  numeroAutorizacion: claveAcceso,
  fechaAutorizacion: "2026-12-01T10:20:30-05:00",
});
writeFileSync(salida, ride.pdf);
console.log(`RIDE guardado en ${salida} (${ride.paginas} página(s), ${ride.pdf.length} bytes)`);
