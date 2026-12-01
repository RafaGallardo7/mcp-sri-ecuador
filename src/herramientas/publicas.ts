import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TIPOS_COMPROBANTE, type Ambiente } from "../core/catalogos.js";
import { desglosarClaveAcceso, generarClaveAcceso, validarClaveAcceso } from "../core/claveAcceso.js";
import { construirFactura } from "../core/factura.js";
import { validarIdentificacion } from "../core/identificacion.js";
import { SriClient } from "../core/sriClient.js";
import { ambienteSchema, enumDe, error, facturaShape, json, LIM, VERSION, type OpcionesPublicas } from "./comun.js";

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
}

/** Servidor solo con herramientas públicas (sin firma ni emisión). */
export function crearServidorPublico(opciones: OpcionesPublicas = {}): McpServer {
  const server = new McpServer({ name: "mcp-sri-ecuador", version: VERSION });
  registrarHerramientasPublicas(server, opciones);
  return server;
}
