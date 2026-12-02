// API pública para usar el núcleo como librería, sin MCP.
export * from "./core/catalogos.js";
export * from "./core/claveAcceso.js";
export * from "./core/identificacion.js";
export * from "./core/factura.js";
export * from "./core/sriClient.js";
export { crearServidor, VERSION, type OpcionesServidor, type ClienteSri } from "./server.js";
export { crearServidorPublico, registrarHerramientasPublicas } from "./herramientas/publicas.js";
export * from "./core/firma.js";
export * from "./core/emision.js";
export { generarRide, generarRideFactura, dibujarRide, type OpcionesRide, type ResultadoRide } from "./core/ride/ride.js";
export {
  leerComprobante,
  leerFactura,
  type ComprobanteLeido,
  type FacturaLeida,
  type NotaCreditoLeida,
  type RetencionLeida,
} from "./core/ride/leerComprobante.js";
export * from "./core/notaCredito.js";
export * from "./core/retencion.js";
export { barrasCode128, codificarCode128 } from "./core/ride/code128.js";
