import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TIPOS_COMPROBANTE, type Ambiente } from "../core/catalogos.js";
import { desglosarClaveAcceso, generarClaveAcceso, validarClaveAcceso } from "../core/claveAcceso.js";
import { construirFactura } from "../core/factura.js";
import { construirNotaCredito } from "../core/notaCredito.js";
import { construirRetencion } from "../core/retencion.js";
import { validarIdentificacion } from "../core/identificacion.js";
import { generarRide } from "../core/ride/ride.js";
import { SriClient } from "../core/sriClient.js";
import {
  ambienteSchema,
  enumDe,
  error,
  facturaShape,
  json,
  LIM,
  notaCreditoShape,
  retencionShape,
  VERSION,
  type OpcionesPublicas,
} from "./comun.js";

/**
 * Herramientas que no necesitan certificado de firma. Este módulo no importa nada de firma,
 * así el despliegue público (Cloudflare Workers) nunca carga código que maneje certificados.
 */
export function registrarHerramientasPublicas(server: McpServer, opciones: OpcionesPublicas = {}): void {
  const ambienteDefecto: Ambiente = opciones.ambientePorDefecto ?? "pruebas";
  const crearCliente = opciones.crearCliente ?? ((ambiente: Ambiente) => new SriClient({ ambiente }));

  server.registerTool(
    "sri_generar_clave_acceso",
    {
      title: "Generar clave de acceso",
      description:
        "Genera la clave de acceso de 49 dígitos (con dígito verificador módulo 11) de un comprobante electrónico del SRI.",
      inputSchema: {
        fechaEmision: z.string().max(10).describe("Fecha de emisión en formato aaaa-mm-dd o dd/mm/aaaa"),
        tipoComprobante: enumDe(TIPOS_COMPROBANTE).default("factura"),
        ruc: z.string().max(13).describe("RUC del emisor (13 dígitos)"),
        ambiente: ambienteSchema,
        establecimiento: z.string().max(3).default("001"),
        puntoEmision: z.string().max(3).default("001"),
        secuencial: z
          .union([z.string().max(9), z.number().int().nonnegative().max(999_999_999)])
          .describe("Secuencial del comprobante, hasta 9 dígitos"),
        codigoNumerico: z.string().max(8).optional().describe("8 dígitos; si se omite se genera al azar"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const clave = generarClaveAcceso({ ...args, ambiente: args.ambiente ?? ambienteDefecto });
        return json({ claveAcceso: clave, desglose: desglosarClaveAcceso(clave) });
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_validar_clave_acceso",
    {
      title: "Validar clave de acceso",
      description: "Verifica el dígito verificador de una clave de acceso y la desglosa en sus campos.",
      inputSchema: { claveAcceso: z.string().max(49) },
      annotations: { readOnlyHint: true },
    },
    async ({ claveAcceso }) => {
      try {
        const valida = validarClaveAcceso(claveAcceso);
        return json({ valida, desglose: /^\d{49}$/.test(claveAcceso) ? desglosarClaveAcceso(claveAcceso) : null });
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_validar_identificacion",
    {
      title: "Validar cédula o RUC",
      description:
        "Valida una cédula (10 dígitos) o RUC (13 dígitos) ecuatoriano con los algoritmos módulo 10/11 e indica el tipo de contribuyente.",
      inputSchema: { identificacion: z.string().max(LIM.identificacion) },
      annotations: { readOnlyHint: true },
    },
    async ({ identificacion }) => json(validarIdentificacion(identificacion)),
  );

  server.registerTool(
    "sri_generar_factura_xml",
    {
      title: "Generar XML de factura",
      description:
        "Construye el XML de una factura electrónica (versión 1.1.0) con totales e IVA calculados, sin firmar ni enviar. Útil para revisar antes de emitir.",
      inputSchema: facturaShape,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        return json(construirFactura({ ...args, ambiente: args.ambiente ?? ambienteDefecto }));
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_generar_nota_credito_xml",
    {
      title: "Generar XML de nota de crédito",
      description:
        "Construye el XML de una nota de crédito (versión 1.1.0) que modifica una factura: devolución, descuento o anulación. " +
        "Calcula subtotales e IVA por tarifa; no firma ni envía. El comprador debe estar identificado (no consumidor final).",
      inputSchema: notaCreditoShape,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        return json(construirNotaCredito({ ...args, ambiente: args.ambiente ?? ambienteDefecto }));
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_generar_retencion_xml",
    {
      title: "Generar XML de comprobante de retención",
      description:
        "Construye el XML de un comprobante de retención (versión 2.0.0, con documentos sustento) por las facturas de un proveedor. " +
        "Calcula los valores retenidos de renta, IVA e ISD. Para IVA el código sale del porcentaje (10, 20, 30, 50, 70 o 100 %); " +
        "para renta e ISD indica el código del concepto vigente. No firma ni envía.",
      inputSchema: retencionShape,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        return json(construirRetencion({ ...args, ambiente: args.ambiente ?? ambienteDefecto }));
      } catch (e) {
        return error(e);
      }
    },
  );

  server.registerTool(
    "sri_consultar_autorizacion",
    {
      title: "Consultar autorización",
      description: "Consulta en el SRI el estado de autorización de un comprobante por su clave de acceso.",
      inputSchema: { claveAcceso: z.string().length(49).regex(/^\d+$/, "Solo dígitos"), ambiente: ambienteSchema },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ claveAcceso, ambiente }) => {
      try {
        // Si no se indica ambiente, se usa el que viene dentro de la propia clave.
        const desdeClave: Ambiente | undefined =
          /^\d{49}$/.test(claveAcceso) ? (claveAcceso[23] === "2" ? "produccion" : "pruebas") : undefined;
        const cliente = crearCliente(ambiente ?? desdeClave ?? ambienteDefecto);
        return json(await cliente.consultarAutorizacion(claveAcceso));
      } catch (e) {
        return error(e);
      }
    },
  );

  const puedeGuardar = typeof opciones.guardarArchivo === "function";
  server.registerTool(
    "sri_generar_ride",
    {
      title: "Generar RIDE (PDF)",
      description:
        "Genera el RIDE (representación impresa en PDF) de una factura, nota de crédito o comprobante de retención a partir de su XML: " +
        "el comprobante firmado o la respuesta de autorización del SRI (de ahí toma el número y la fecha de autorización). " +
        "Incluye el código de barras de la clave de acceso, el detalle o las retenciones, los totales y la información adicional." +
        (puedeGuardar ? " Con rutaSalida guarda el PDF en esa ruta." : " Devuelve el PDF dentro de la respuesta."),
      inputSchema: {
        xml: z.string().max(LIM.xml).describe("XML del comprobante (firmado o no) o la respuesta de autorización del SRI"),
        numeroAutorizacion: z.string().max(49).optional().describe("Si se omite: el de la respuesta del SRI o la clave de acceso"),
        fechaAutorizacion: z.string().max(40).optional().describe("Fecha y hora de autorización devuelta por el SRI"),
        logoBase64: z.string().max(LIM.logoBase64).optional().describe("Logo del emisor en PNG o JPG, en base64"),
        ...(puedeGuardar
          ? { rutaSalida: z.string().max(LIM.texto).optional().describe("Ruta donde guardar el PDF, p. ej. C:/facturas/001-001-000000123.pdf") }
          : {}),
      },
      annotations: { readOnlyHint: !puedeGuardar },
    },
    async (args) => {
      try {
        const { xml, numeroAutorizacion, fechaAutorizacion, logoBase64 } = args;
        const ride = await generarRide(xml, {
          ...(numeroAutorizacion ? { numeroAutorizacion } : {}),
          ...(fechaAutorizacion ? { fechaAutorizacion } : {}),
          ...(logoBase64 ? { logo: logoBase64 } : {}),
        });
        const rutaSalida = (args as { rutaSalida?: string }).rutaSalida;
        const resumen = {
          tipo: ride.tipo,
          numero: ride.numero,
          claveAcceso: ride.claveAcceso,
          paginas: ride.paginas,
          bytes: ride.pdf.length,
          advertencias: ride.advertencias,
          ...(rutaSalida && opciones.guardarArchivo ? { guardadoEn: await opciones.guardarArchivo(rutaSalida, ride.pdf) } : {}),
        };
        if (resumen.guardadoEn) return json(resumen);
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(resumen, null, 2) },
            {
              type: "resource" as const,
              resource: {
                uri: `sri://ride/${ride.claveAcceso}.pdf`,
                mimeType: "application/pdf",
                blob: aBase64(ride.pdf),
              },
            },
          ],
        };
      } catch (e) {
        return error(e);
      }
    },
  );
}

function aBase64(bytes: Uint8Array): string {
  let binario = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binario);
}

/** Servidor solo con herramientas públicas (sin firma ni emisión). */
export function crearServidorPublico(opciones: OpcionesPublicas = {}): McpServer {
  const server = new McpServer({ name: "mcp-sri-ecuador", version: VERSION });
  registrarHerramientasPublicas(server, opciones);
  return server;
}
