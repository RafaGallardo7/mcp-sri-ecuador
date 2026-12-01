import { z } from "zod";
import { FORMAS_PAGO, TARIFAS_IVA, TIPOS_IDENTIFICACION, type Ambiente } from "../core/catalogos.js";
import type { SriClient } from "../core/sriClient.js";

export const VERSION = "0.3.0";

export type ClienteSri = Pick<SriClient, "enviarComprobante" | "consultarAutorizacion">;

export interface OpcionesPublicas {
  /** Ambiente por defecto cuando la herramienta no lo indica. */
  ambientePorDefecto?: Ambiente;
  /** Fábrica del cliente SOAP (inyectable en tests). */
  crearCliente?: (ambiente: Ambiente) => ClienteSri;
}

export const enumDe = <T extends Record<string, unknown>>(obj: T) =>
  z.enum(Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]]);

export const ambienteSchema = z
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

export const facturaShape = {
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

export function json(datos: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(datos, null, 2) }] };
}

export function error(e: unknown) {
  const mensaje = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: `Error: ${mensaje}` }], isError: true };
}
