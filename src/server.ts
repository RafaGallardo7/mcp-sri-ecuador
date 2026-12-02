import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Ambiente } from "./core/catalogos.js";
import { emitirComprobante } from "./core/emision.js";
import { construirFactura } from "./core/factura.js";
import { construirNotaCredito } from "./core/notaCredito.js";
import { construirRetencion } from "./core/retencion.js";
import { codigoNumericoEstable, describirCertificado, firmarComprobante, type Certificado } from "./core/firma.js";
import { SriClient } from "./core/sriClient.js";
import {
  ambienteSchema,
  error,
  facturaShape,
  json,
  notaCreditoShape,
  retencionShape,
  VERSION,
  type OpcionesPublicas,
} from "./herramientas/comun.js";
import { registrarHerramientasPublicas } from "./herramientas/publicas.js";

export { VERSION, type ClienteSri } from "./herramientas/comun.js";

export interface OpcionesServidor extends OpcionesPublicas {
  /**
   * Devuelve el certificado de firma. Se llama solo cuando una herramienta lo necesita,
   * así el servidor arranca aunque no haya .p12 configurado.
   */
  obtenerCertificado?: () => Certificado;
  /** Milisegundos entre consultas de autorización (por defecto 3000). */
  esperaAutorizacionMs?: number;
}

const SIN_CERTIFICADO =
  "No hay certificado de firma configurado. Define SRI_P12_PATH y SRI_P12_PASSWORD en la configuración del servidor MCP.";

/** Lee el ambiente (<ambiente>1|2</ambiente> de infoTributaria) de un comprobante. */
export function ambienteDelComprobante(xml: string): Ambiente | undefined {
  const m = /<infoTributaria>[\s\S]*?<ambiente>\s*([12])\s*<\/ambiente>/.exec(xml);
  return m ? (m[1] === "2" ? "produccion" : "pruebas") : undefined;
}

/** Servidor completo (uso local por stdio): herramientas públicas + firma y emisión. */
export function crearServidor(opciones: OpcionesServidor = {}): McpServer {
  const ambienteDefecto: Ambiente = opciones.ambientePorDefecto ?? "pruebas";
  const crearCliente = opciones.crearCliente ?? ((ambiente: Ambiente) => new SriClient({ ambiente }));
  let certificadoCache: Certificado | undefined;
  const certificado = (): Certificado => {
    if (!opciones.obtenerCertificado) throw new Error(SIN_CERTIFICADO);
    certificadoCache ??= opciones.obtenerCertificado();
    return certificadoCache;
  };

  /**
   * Sin código numérico explícito, se usa uno estable derivado del comprobante y del certificado,
   * para que un reintento genere la misma clave de acceso y no un comprobante duplicado.
   */
  const conCodigoEstable = <T extends {
    codigoNumerico?: string | undefined;
    emisor: { ruc: string };
    establecimiento: string;
    puntoEmision: string;
    secuencial: string | number;
    fechaEmision: string;
  }>(
    args: T,
    tipoComprobante: string,
    ambiente: Ambiente,
  ): T =>
    args.codigoNumerico
      ? args
      : {
          ...args,
          codigoNumerico: codigoNumericoEstable(certificado(), {
            tipoComprobante,
            ruc: args.emisor.ruc,
            ambiente,
            establecimiento: args.establecimiento,
            puntoEmision: args.puntoEmision,
            secuencial: args.secuencial,
            fechaEmision: args.fechaEmision,
          }),
        };

  const server = new McpServer({ name: "mcp-sri-ecuador", version: VERSION });
  registrarHerramientasPublicas(server, {
    ambientePorDefecto: ambienteDefecto,
    crearCliente,
    ...(opciones.guardarArchivo ? { guardarArchivo: opciones.guardarArchivo } : {}),
  });

  server.registerTool(
    "sri_info_certificado",
    {
      title: "Ver certificado de firma",
      description: "Muestra el titular, emisor y vigencia del certificado .p12 configurado (SRI_P12_PATH). No expone la clave.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        return json(describirCertificado(certificado().certificate));
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_firmar_comprobante",
    {
      title: "Firmar comprobante (XAdES-BES)",
      description:
        'Firma con XAdES-BES un XML de comprobante (raíz con id="comprobante") usando el certificado configurado. Devuelve el XML firmado; no lo envía.',
      inputSchema: { xml: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ xml }) => {
      try {
        return json({ xmlFirmado: firmarComprobante(xml, certificado()) });
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_emitir_factura",
    {
      title: "Emitir factura electrónica",
      description:
        "Flujo completo: genera el XML de la factura, lo firma, lo envía al SRI y espera la autorización. En 'produccion' emite un comprobante tributario real: confirma los datos con el usuario antes de llamar.",
      inputSchema: {
        ...facturaShape,
        intentosAutorizacion: z.number().int().min(1).max(10).default(5).describe("Consultas de autorización antes de rendirse"),
      },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ intentosAutorizacion, ...args }) => {
      try {
        const ambiente = args.ambiente ?? ambienteDefecto;
        const factura = construirFactura({ ...conCodigoEstable(args, "factura", ambiente), ambiente });
        const resultado = await emitirComprobante({
          xml: factura.xml,
          claveAcceso: factura.claveAcceso,
          certificado: certificado(),
          cliente: crearCliente(ambiente),
          intentos: intentosAutorizacion,
          esperaMs: opciones.esperaAutorizacionMs ?? 3000,
        });
        return json({ ambiente, totales: factura.totales, advertencias: factura.advertencias, ...resultado });
      } catch (e) {
        return error(e);
      }
    },
  );

  const intentosSchema = z.number().int().min(1).max(10).default(5).describe("Consultas de autorización antes de rendirse");
  const emitir = (xml: string, claveAcceso: string, ambiente: Ambiente, intentos: number) =>
    emitirComprobante({
      xml,
      claveAcceso,
      certificado: certificado(),
      cliente: crearCliente(ambiente),
      intentos,
      esperaMs: opciones.esperaAutorizacionMs ?? 3000,
    });

  server.registerTool(
    "sri_emitir_nota_credito",
    {
      title: "Emitir nota de crédito electrónica",
      description:
        "Flujo completo de una nota de crédito: genera el XML, lo firma, lo envía al SRI y espera la autorización. " +
        "En 'produccion' emite un comprobante tributario real: confirma los datos con el usuario antes de llamar.",
      inputSchema: { ...notaCreditoShape, intentosAutorizacion: intentosSchema },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ intentosAutorizacion, ...args }) => {
      try {
        const ambiente = args.ambiente ?? ambienteDefecto;
        const nc = construirNotaCredito({ ...conCodigoEstable(args, "notaCredito", ambiente), ambiente });
        const resultado = await emitir(nc.xml, nc.claveAcceso, ambiente, intentosAutorizacion);
        return json({ ambiente, totales: nc.totales, advertencias: nc.advertencias, ...resultado });
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_emitir_retencion",
    {
      title: "Emitir comprobante de retención electrónico",
      description:
        "Flujo completo de un comprobante de retención 2.0.0: genera el XML, lo firma, lo envía al SRI y espera la autorización. " +
        "En 'produccion' emite un comprobante tributario real: confirma los datos con el usuario antes de llamar.",
      inputSchema: { ...retencionShape, intentosAutorizacion: intentosSchema },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ intentosAutorizacion, ...args }) => {
      try {
        const ambiente = args.ambiente ?? ambienteDefecto;
        const ret = construirRetencion({ ...conCodigoEstable(args, "comprobanteRetencion", ambiente), ambiente });
        const resultado = await emitir(ret.xml, ret.claveAcceso, ambiente, intentosAutorizacion);
        return json({ ambiente, totales: ret.totales, advertencias: ret.advertencias, ...resultado });
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_enviar_comprobante",
    {
      title: "Enviar comprobante firmado al SRI",
      description:
        "Envía un XML YA FIRMADO (XAdES-BES) al web service de recepción del SRI y devuelve el estado (RECIBIDA/DEVUELTA) y mensajes. " +
        "El ambiente (pruebas/producción) se toma del propio comprobante.",
      inputSchema: { xmlFirmado: z.string(), ambiente: ambienteSchema },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ xmlFirmado, ambiente }) => {
      try {
        // El ambiente sale del propio comprobante: enviarlo a otro ambiente nunca es lo que se quiere.
        const delXml = ambienteDelComprobante(xmlFirmado);
        if (ambiente && delXml && ambiente !== delXml) {
          throw new Error(`El comprobante es de ${delXml} y se pidió enviarlo a ${ambiente}. Revisa el XML o el ambiente.`);
        }
        return json(await crearCliente(delXml ?? ambiente ?? ambienteDefecto).enviarComprobante(xmlFirmado));
      } catch (e) {
        return error(e);
      }
    },
  );

  return server;
}
