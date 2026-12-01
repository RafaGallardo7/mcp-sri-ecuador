import { firmarComprobante, type Certificado } from "./firma.js";
import type { Autorizacion, MensajeSri, SriClient } from "./sriClient.js";

export type EstadoEmision = "AUTORIZADO" | "NO AUTORIZADO" | "DEVUELTA" | "EN PROCESO";

export interface ResultadoEmision {
  estado: EstadoEmision;
  claveAcceso: string;
  /** Mensajes de recepción (si fue DEVUELTA) o de autorización. */
  mensajes: MensajeSri[];
  numeroAutorizacion?: string;
  fechaAutorizacion?: string;
  /** XML firmado enviado; guárdalo junto con la autorización. */
  xmlFirmado: string;
}

export interface DatosEmision {
  xml: string;
  claveAcceso: string;
  certificado: Certificado;
  cliente: Pick<SriClient, "enviarComprobante" | "consultarAutorizacion">;
  intentos?: number;
  esperaMs?: number;
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Firma → recepción → autorización. Si el SRI responde que la clave ya está registrada
 * (error 43, típico de un reintento), pasa directo a consultar la autorización.
 */
export async function emitirComprobante(datos: DatosEmision): Promise<ResultadoEmision> {
  const intentos = datos.intentos ?? 5;
  const esperaMs = datos.esperaMs ?? 3000;
  const xmlFirmado = firmarComprobante(datos.xml, datos.certificado);

  const recepcion = await datos.cliente.enviarComprobante(xmlFirmado);
  const yaRegistrada = recepcion.mensajes.some((m) => m.identificador === "43");
  if (recepcion.estado !== "RECIBIDA" && !yaRegistrada) {
    return { estado: "DEVUELTA", claveAcceso: datos.claveAcceso, mensajes: recepcion.mensajes, xmlFirmado };
  }

  let ultima: Autorizacion | undefined;
  for (let i = 0; i < intentos; i++) {
    if (i > 0 || esperaMs > 0) await dormir(esperaMs);
    const respuesta = await datos.cliente.consultarAutorizacion(datos.claveAcceso);
    ultima = respuesta.autorizaciones[0];
    if (ultima && ultima.estado !== "EN PROCESO" && ultima.estado !== "PPR") break;
  }

  if (!ultima || ultima.estado === "EN PROCESO" || ultima.estado === "PPR") {
    return { estado: "EN PROCESO", claveAcceso: datos.claveAcceso, mensajes: ultima?.mensajes ?? [], xmlFirmado };
  }

  return {
    estado: ultima.estado === "AUTORIZADO" ? "AUTORIZADO" : "NO AUTORIZADO",
    claveAcceso: datos.claveAcceso,
    mensajes: ultima.mensajes,
    numeroAutorizacion: ultima.numeroAutorizacion,
    fechaAutorizacion: ultima.fechaAutorizacion,
    xmlFirmado,
  };
}
