import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FORMAS_PAGO, TARIFAS_IVA, TIPOS_COMPROBANTE, TIPOS_IDENTIFICACION, type Ambiente } from "./core/catalogos.js";
import { desglosarClaveAcceso, generarClaveAcceso, validarClaveAcceso } from "./core/claveAcceso.js";
import { emitirComprobante } from "./core/emision.js";
import { construirFactura } from "./core/factura.js";
import { describirCertificado, firmarComprobante, type Certificado } from "./core/firma.js";
import { validarIdentificacion } from "./core/identificacion.js";
import { SriClient } from "./core/sriClient.js";

export type ClienteSri = Pick<SriClient, "enviarComprobante" | "consultarAutorizacion">;

export interface OpcionesServidor {
  /** Ambiente por defecto cuando la herramienta no lo indica. */
  ambientePorDefecto?: Ambiente;
  /** Fábrica del cliente SOAP (inyectable en tests). */
  crearCliente?: (ambiente: Ambiente) => ClienteSri;
  /**
   * Devuelve el certificado de firma. Se llama solo cuando una herramienta lo necesita,
   * así el servidor arranca aunque no haya .p12 configurado.
   */
  obtenerCertificado?: () => Certificado;
  /** Milisegundos entre consultas de autorización (por defecto 3000). */
  esperaAutorizacionMs?: number;
}

export const VERSION = "0.2.0";

const enumDe = <T extends Record<string, unknown>>(obj: T) =>
  z.enum(Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]]);

const ambienteSchema = z
  .enum(["pruebas", "produccion"])
  .optional()
  .describe("Ambiente del SRI. Por defecto: el configurado en SRI_AMBIENTE o 'pruebas'.");

const itemSchema = z.object({
  codigoPrincipal: z.string(),
  codigoAuxiliar: z.string().optional(),
  descripcion: z.string(),
  cantidad: z.number().positive(),
  precioUnitario: z.number().nonnegative(),
  descuento: z.number().nonnegative().optional(),
  tarifaIva: enumDe(TARIFAS_IVA).default("15").describe("Tarifa de IVA: '15' (general), '0', '5', 'exento', 'noObjeto'…"),
});

const facturaShape = {
  ambiente: ambienteSchema,
  fechaEmision: z.string().describe("aaaa-mm-dd o dd/mm/aaaa"),
  establecimiento: z.string().default("001"),
  puntoEmision: z.string().default("001"),
  secuencial: z.union([z.string(), z.number()]),
  codigoNumerico: z.string().optional(),
  emisor: z.object({
    ruc: z.string(),
    razonSocial: z.string(),
    nombreComercial: z.string().optional(),
    dirMatriz: z.string(),
    dirEstablecimiento: z.string().optional(),
    obligadoContabilidad: z.boolean().optional(),
    contribuyenteEspecial: z.string().optional(),
    contribuyenteRimpe: z.string().optional(),
    agenteRetencion: z.string().optional(),
  }),
  comprador: z.object({
    tipoIdentificacion: enumDe(TIPOS_IDENTIFICACION),
    identificacion: z.string(),
    razonSocial: z.string(),
    direccion: z.string().optional(),
  }),
  items: z.array(itemSchema).min(1),
  pagos: z
    .array(
      z.object({
        formaPago: enumDe(FORMAS_PAGO),
        total: z.number().optional(),
        plazo: z.number().optional(),
        unidadTiempo: z.string().optional(),
      }),
    )
    .optional(),
  propina: z.number().nonnegative().optional(),
  infoAdicional: z.record(z.string(), z.string()).optional().describe("Campos adicionales, p. ej. { Email: '...' }"),
};

function json(datos: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(datos, null, 2) }] };
}

function error(e: unknown) {
  const mensaje = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: `Error: ${mensaje}` }], isError: true };
}

const SIN_CERTIFICADO =
  "No hay certificado de firma configurado. Define SRI_P12_PATH y SRI_P12_PASSWORD en la configuración del servidor MCP.";

export function crearServidor(opciones: OpcionesServidor = {}): McpServer {
  const ambienteDefecto: Ambiente = opciones.ambientePorDefecto ?? "pruebas";
  const crearCliente = opciones.crearCliente ?? ((ambiente: Ambiente) => new SriClient({ ambiente }));
  let certificadoCache: Certificado | undefined;
  const certificado = (): Certificado => {
    if (!opciones.obtenerCertificado) throw new Error(SIN_CERTIFICADO);
    certificadoCache ??= opciones.obtenerCertificado();
    return certificadoCache;
  };

  const server = new McpServer({ name: "mcp-sri-ecuador", version: VERSION });

  server.registerTool(
    "sri_generar_clave_acceso",
    {
      title: "Generar clave de acceso",
      description:
        "Genera la clave de acceso de 49 dígitos (con dígito verificador módulo 11) de un comprobante electrónico del SRI.",
      inputSchema: {
        fechaEmision: z.string().describe("Fecha de emisión en formato aaaa-mm-dd o dd/mm/aaaa"),
        tipoComprobante: enumDe(TIPOS_COMPROBANTE).default("factura"),
        ruc: z.string().describe("RUC del emisor (13 dígitos)"),
        ambiente: ambienteSchema,
        establecimiento: z.string().default("001"),
        puntoEmision: z.string().default("001"),
        secuencial: z.union([z.string(), z.number()]).describe("Secuencial del comprobante, hasta 9 dígitos"),
        codigoNumerico: z.string().optional().describe("8 dígitos; si se omite se genera al azar"),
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
      inputSchema: { claveAcceso: z.string() },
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
      inputSchema: { identificacion: z.string() },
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
        const factura = construirFactura({ ...args, ambiente });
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

  server.registerTool(
    "sri_enviar_comprobante",
    {
      title: "Enviar comprobante firmado al SRI",
      description:
        "Envía un XML YA FIRMADO (XAdES-BES) al web service de recepción del SRI y devuelve el estado (RECIBIDA/DEVUELTA) y mensajes.",
      inputSchema: { xmlFirmado: z.string(), ambiente: ambienteSchema },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ xmlFirmado, ambiente }) => {
      try {
        return json(await crearCliente(ambiente ?? ambienteDefecto).enviarComprobante(xmlFirmado));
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
      inputSchema: { claveAcceso: z.string(), ambiente: ambienteSchema },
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

  return server;
}
