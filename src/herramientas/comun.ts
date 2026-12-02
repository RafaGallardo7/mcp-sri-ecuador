import { z } from "zod";
import { FORMAS_PAGO, TARIFAS_IVA, TIPOS_COMPROBANTE, TIPOS_IDENTIFICACION, type Ambiente } from "../core/catalogos.js";
import { IMPUESTOS_RETENCION } from "../core/retencion.js";
import type { SriClient } from "../core/sriClient.js";

export const VERSION = "0.6.2";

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

const fecha = () => texto(10).describe("aaaa-mm-dd o dd/mm/aaaa");

/** Campos comunes a todos los comprobantes: ambiente, numeración y fecha. */
const cabecera = {
  ambiente: ambienteSchema,
  fechaEmision: fecha(),
  establecimiento: texto(3).default("001"),
  puntoEmision: texto(3).default("001"),
  secuencial: z.union([texto(9), z.number().int().nonnegative().max(999_999_999)]),
  codigoNumerico: texto(8).optional(),
};

const infoAdicionalSchema = z
  .record(texto(LIM.texto), texto())
  .refine((r) => Object.keys(r).length <= LIM.camposAdicionales, {
    message: `Máximo ${LIM.camposAdicionales} campos adicionales`,
  })
  .optional()
  .describe("Campos adicionales (máx. 15), p. ej. { Email: '...' }");

const emisorSchema = z.object({
    ruc: texto(13),
    razonSocial: texto(),
    nombreComercial: texto().optional(),
    dirMatriz: texto(),
    dirEstablecimiento: texto().optional(),
    obligadoContabilidad: z.boolean().optional(),
    contribuyenteEspecial: texto(13).optional(),
    contribuyenteRimpe: texto(50).optional(),
    agenteRetencion: texto(8).optional(),
  });

const compradorSchema = z.object({
  tipoIdentificacion: enumDe(TIPOS_IDENTIFICACION),
  identificacion: texto(LIM.identificacion),
  razonSocial: texto(),
  direccion: texto().optional(),
});

export const facturaShape = {
  ...cabecera,
  emisor: emisorSchema,
  comprador: compradorSchema,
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
  infoAdicional: infoAdicionalSchema,
};

export const notaCreditoShape = {
  ...cabecera,
  emisor: emisorSchema,
  comprador: compradorSchema.describe("Comprador de la factura original (no puede ser consumidor final)"),
  documentoModificado: z.object({
    tipo: enumDe(TIPOS_COMPROBANTE).default("factura"),
    numero: texto(17).describe("Número del comprobante que se modifica: 001-001-000000123"),
    fechaEmision: fecha().describe("Fecha de emisión del comprobante que se modifica"),
  }),
  motivo: texto(300).describe("Razón: devolución, descuento, anulación…"),
  items: z.array(itemSchema).min(1).max(LIM.items).describe("Ítems que se devuelven o rebajan (valores sin IVA)"),
  infoAdicional: infoAdicionalSchema,
};

export const retencionShape = {
  ...cabecera,
  emisor: emisorSchema.describe("El agente de retención (quien retiene)"),
  sujetoRetenido: z.object({
    tipoIdentificacion: z.enum(["ruc", "cedula", "pasaporte", "exterior"]),
    identificacion: texto(LIM.identificacion),
    razonSocial: texto(),
    tipoSujeto: z.enum(["personaNatural", "sociedad"]).optional().describe("Solo para identificación del exterior"),
    parteRelacionada: z.boolean().optional(),
  }),
  periodoFiscal: texto(7).optional().describe("mm/aaaa; por defecto el mes de la fecha de emisión"),
  documentos: z
    .array(
      z.object({
        codSustento: texto(2).optional().describe("Código de sustento tributario (ATS); por defecto 01"),
        tipo: enumDe(TIPOS_COMPROBANTE).default("factura"),
        numero: texto(17).describe("Número de la factura del proveedor: 001-001-000000123"),
        fechaEmision: fecha(),
        fechaRegistroContable: fecha().optional(),
        numeroAutorizacion: texto(49).optional(),
        impuestos: z
          .array(z.object({ tarifaIva: enumDe(TARIFAS_IVA).default("15"), baseImponible: monto().nonnegative() }))
          .min(1)
          .max(10)
          .describe("Bases del comprobante de venta por tarifa de IVA"),
        importeTotal: monto().nonnegative().optional(),
        retenciones: z
          .array(
            z.object({
              impuesto: enumDe(IMPUESTOS_RETENCION),
              codigoRetencion: texto(5)
                .optional()
                .describe("Obligatorio para renta e ISD (p. ej. 312, 3440). Para IVA se deduce del porcentaje"),
              baseImponible: monto().nonnegative(),
              porcentaje: z.number().min(0).max(100),
            }),
          )
          .min(1)
          .max(20),
        pagos: z
          .array(z.object({ formaPago: enumDe(FORMAS_PAGO), total: monto().optional() }))
          .max(LIM.pagos)
          .optional(),
      }),
    )
    .min(1)
    .max(50),
  infoAdicional: infoAdicionalSchema,
};

export function json(datos: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(datos, null, 2) }] };
}

export function error(e: unknown) {
  const mensaje = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: `Error: ${mensaje}` }], isError: true };
}
