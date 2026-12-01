import { ENDPOINTS_SRI, type Ambiente } from "./catalogos.js";
import { escaparXml } from "./xml.js";

export interface MensajeSri {
  identificador?: string;
  mensaje?: string;
  informacionAdicional?: string;
  tipo?: string;
}

export interface RespuestaRecepcion {
  estado: string;
  claveAcceso?: string;
  mensajes: MensajeSri[];
}

export interface Autorizacion {
  estado: string;
  numeroAutorizacion?: string;
  fechaAutorizacion?: string;
  ambiente?: string;
  comprobante?: string;
  mensajes: MensajeSri[];
}

export interface RespuestaAutorizacion {
  claveAccesoConsultada?: string;
  numeroComprobantes: number;
  autorizaciones: Autorizacion[];
}

export interface OpcionesCliente {
  ambiente: Ambiente;
  /** Permite inyectar fetch (tests, proxies). */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Extrae el texto del primer elemento con ese nombre local (ignora prefijos de namespace). */
function valor(xml: string, etiqueta: string): string | undefined {
  const re = new RegExp(`<(?:\\w+:)?${etiqueta}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${etiqueta}>`);
  const m = re.exec(xml);
  if (!m) return undefined;
  const contenido = m[1]!.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(contenido);
  return cdata ? cdata[1] : decodificarEntidades(contenido);
}

function todos(xml: string, etiqueta: string): string[] {
  const re = new RegExp(`<(?:\\w+:)?${etiqueta}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${etiqueta}>`, "g");
  return [...xml.matchAll(re)].map((m) => m[1]!);
}

function decodificarEntidades(texto: string): string {
  return texto
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * El SRI anida <mensaje> dentro de <mensaje> (contenedor y texto), así que cada mensaje
 * se recorta desde <identificador> hasta </tipo>, que siempre es su último campo.
 */
function parsearMensajes(xml: string): MensajeSri[] {
  const re = /<(?:\w+:)?identificador>[\s\S]*?<\/(?:\w+:)?tipo>/g;
  return [...xml.matchAll(re)]
    .map((m) => m[0])
    .map((bloque) => ({
      identificador: valor(bloque, "identificador"),
      mensaje: valor(bloque, "mensaje"),
      informacionAdicional: valor(bloque, "informacionAdicional"),
      tipo: valor(bloque, "tipo"),
    }));
}

export function parsearRespuestaRecepcion(xml: string): RespuestaRecepcion {
  const estado = valor(xml, "estado");
  if (!estado) throw new Error("Respuesta de recepción del SRI sin <estado>");
  return { estado, claveAcceso: valor(xml, "claveAcceso"), mensajes: parsearMensajes(xml) };
}

export function parsearRespuestaAutorizacion(xml: string): RespuestaAutorizacion {
  const reComprobante = /<(?:\w+:)?comprobante>[\s\S]*?<\/(?:\w+:)?comprobante>/;
  const autorizaciones = todos(xml, "autorizacion").map((bloque) => {
    // El comprobante embebido trae sus propios <ambiente>, etc.: se aísla antes de leer el resto.
    const resto = bloque.replace(reComprobante, "");
    return {
      estado: valor(resto, "estado") ?? "DESCONOCIDO",
      numeroAutorizacion: valor(resto, "numeroAutorizacion"),
      fechaAutorizacion: valor(resto, "fechaAutorizacion"),
      ambiente: valor(resto, "ambiente"),
      comprobante: valor(bloque, "comprobante"),
      mensajes: parsearMensajes(resto),
    };
  });
  return {
    claveAccesoConsultada: valor(xml, "claveAccesoConsultada"),
    numeroComprobantes: Number(valor(xml, "numeroComprobantes") ?? autorizaciones.length),
    autorizaciones,
  };
}

export class SriClient {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opciones: OpcionesCliente) {
    // Se envuelve en una función: en Cloudflare Workers, llamar a fetch como método de otro
    // objeto (this.fetchFn(...)) lanza "Illegal invocation".
    const f = opciones.fetch ?? globalThis.fetch;
    this.fetchFn = (input, init) => f(input, init);
    this.timeoutMs = opciones.timeoutMs ?? 30_000;
  }

  private async soap(url: string, cuerpo: string): Promise<string> {
    const respuesta = await this.fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: "" },
      body: cuerpo,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const texto = await respuesta.text();
    if (!respuesta.ok) {
      const falla = valor(texto, "faultstring");
      // Se recorta el detalle: el SRI a veces devuelve trazas internas largas.
      const detalle = falla ? `: ${falla.slice(0, 200)}` : "";
      throw new Error(`SRI respondió HTTP ${respuesta.status}${detalle}`);
    }
    return texto;
  }

  /** Envía un comprobante YA FIRMADO (XAdES-BES) al web service de recepción. */
  async enviarComprobante(xmlFirmado: string): Promise<RespuestaRecepcion> {
    const base64 = Buffer.from(xmlFirmado, "utf8").toString("base64");
    const sobre =
      '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion">' +
      "<soapenv:Header/><soapenv:Body><ec:validarComprobante>" +
      `<xml>${base64}</xml>` +
      "</ec:validarComprobante></soapenv:Body></soapenv:Envelope>";
    const xml = await this.soap(ENDPOINTS_SRI[this.opciones.ambiente].recepcion, sobre);
    return parsearRespuestaRecepcion(xml);
  }

  /** Consulta el estado de autorización de un comprobante por su clave de acceso. */
  async consultarAutorizacion(claveAcceso: string): Promise<RespuestaAutorizacion> {
    if (!/^\d{49}$/.test(claveAcceso)) throw new Error("La clave de acceso debe tener 49 dígitos");
    const sobre =
      '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion">' +
      "<soapenv:Header/><soapenv:Body><ec:autorizacionComprobante>" +
      `<claveAccesoComprobante>${escaparXml(claveAcceso)}</claveAccesoComprobante>` +
      "</ec:autorizacionComprobante></soapenv:Body></soapenv:Envelope>";
    const xml = await this.soap(ENDPOINTS_SRI[this.opciones.ambiente].autorizacion, sobre);
    return parsearRespuestaAutorizacion(xml);
  }
}
