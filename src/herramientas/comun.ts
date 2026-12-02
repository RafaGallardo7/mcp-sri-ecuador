import { z } from "zod";
import { FORMAS_PAGO, TARIFAS_IVA, TIPOS_IDENTIFICACION, type Ambiente } from "../core/catalogos.js";
import type { SriClient } from "../core/sriClient.js";

export const VERSION = "0.5.0";

export type ClienteSri = Pick<SriClient, "enviarComprobante" | "consultarAutorizacion">;

export interface OpcionesPublicas {
  /** Ambiente por defecto cuando la herramienta no lo indica. */
  ambientePorDefecto?: Ambiente;
  /** Fábrica del cliente SOAP (inyectable en tests). */
  crearCliente?: (ambiente: Ambiente) => ClienteSri;
  /**
   * Guarda un archivo en el equipo del usuario (solo en el servidor local por stdio).
   * Si no se define, las herramientas devuelven los archivos dentro de la respuesta.
   */
  guardarArchivo?: (ruta: string, datos: Uint8Array) => Promise<string>;
}

/** Límites de largo tomados del XSD de comprobantes del SRI (y topes prácticos de seguridad). */
export const LIM = {
  texto: 300,
  codigo: 25,
  identificacion: 20,
  items: 500,
  pagos: 20,
  camposAdicionales: 15,
  monto: 1_000_000_000,
  /** Tamaño máximo del XML aceptado por las herramientas (caracteres). */
  xml: 500_000,
  /** Tamaño máximo del logo en base64 (≈ 375 KB de imagen). */
  logoBase64: 500_000,
} as const;

const texto = (max: number = LIM.texto) => z.string().max(max);
const monto = () => z.number().max(LIM.monto);

export const enumDe = <T extends Record<string, unknown>>(obj: T) =>
  z.enum(Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]]);

export const ambienteSchema = z
  .enum(["pruebas", "produccion"])
  .optional()
  .describe("Ambiente del SRI. Por defecto: el configurado en SRI_AMBIENTE o 'pruebas'.");

const itemSchema = z.object({
  codigoPrincipal: texto(LIM.codigo),
  codigoAuxiliar: texto(LIM.codigo).optional(),
  descripcion: texto(),
  cantidad: monto().positive(),
  precioUnitario: monto().nonnegative(),
  descuento: monto().nonnegative().optional(),
  tarifaIva: enumDe(TARIFAS_IVA).default("15").describe("Tarifa de IVA: '15' (general), '0', '5', 'exento', 'noObjeto'…"),
});

export const facturaShape = {
  ambiente: ambienteSchema,
  fechaEmision: texto(10).describe("aaaa-mm-dd o dd/mm/aaaa"),
  establecimiento: texto(3).default("001"),
  puntoEmision: texto(3).default("001"),
  secuencial: z.union([texto(9), z.number().int().nonnegative().max(999_999_999)]),
  codigoNumerico: texto(8).optional(),
  emisor: z.object({
    ruc: texto(13),
    razonSocial: texto(),
    nombreComercial: texto().optional(),
    dirMatriz: texto(),
    dirEstablecimiento: texto().optional(),
    obligadoContabilidad: z.boolean().optional(),
    contribuyenteEspecial: texto(13).optional(),
    contribuyenteRimpe: texto(50).optional(),
    agenteRetencion: texto(8).optional(),
  }),
  comprador: z.object({
    tipoIdentificacion: enumDe(TIPOS_IDENTIFICACION),
    identificacion: texto(LIM.identificacion),
    razonSocial: texto(),
    direccion: texto().optional(),
  }),
  items: z.array(itemSchema).min(1).max(LIM.items),
  pagos: z
    .array(
      z.object({
        formaPago: enumDe(FORMAS_PAGO),
        total: monto().optional(),
        plazo: monto().optional(),
        unidadTiempo: texto(10).optional(),
      }),
    )
    .max(LIM.pagos)
    .optional(),
  propina: monto().nonnegative().optional(),
  infoAdicional: z
    .record(texto(LIM.texto), texto())
    .refine((r) => Object.keys(r).length <= LIM.camposAdicionales, {
      message: `Máximo ${LIM.camposAdicionales} campos adicionales`,
    })
    .optional()
    .describe("Campos adicionales (máx. 15), p. ej. { Email: '...' }"),
};

export function json(datos: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(datos, null, 2) }] };
}

export function error(e: unknown) {
  const mensaje = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: `Error: ${mensaje}` }], isError: true };
}
