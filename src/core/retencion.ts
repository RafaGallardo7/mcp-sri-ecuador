import {
  FORMAS_PAGO,
  TARIFAS_IVA,
  TIPOS_COMPROBANTE,
  TIPOS_IDENTIFICACION,
  type Ambiente,
  type FormaPago,
  type TarifaIva,
  type TipoComprobante,
  type TipoIdentificacion,
} from "./catalogos.js";
import { formatearFechaXml, generarClaveAcceso } from "./claveAcceso.js";
import { dec2, exigirTexto, nodoInfoAdicional, nodoInfoTributaria, redondear2, siNo, type Emisor } from "./factura.js";
import { validarIdentificacionPorTipo, validarRuc } from "./identificacion.js";
import { normalizarNumeroComprobante } from "./notaCredito.js";
import { hoja, nodo, serializarXml } from "./xml.js";

/** Tabla 19 de la ficha técnica: impuesto a retener. */
export const IMPUESTOS_RETENCION = { renta: "1", iva: "2", isd: "6" } as const;
export type ImpuestoRetencion = keyof typeof IMPUESTOS_RETENCION;

/** Tabla 20 de la ficha técnica: código de retención de IVA según el porcentaje. */
export const CODIGOS_RETENCION_IVA: Record<string, string> = {
  "10": "9",
  "20": "10",
  "30": "1",
  "50": "11",
  "70": "2",
  "100": "3",
};
/** Retención de IVA en 0 % y "no procede retención" (ficha técnica, tabla 20). */
export const CODIGO_RETENCION_IVA_CERO = "7";
export const CODIGO_RETENCION_IVA_NO_PROCEDE = "8";

export interface SujetoRetenido {
  tipoIdentificacion: Exclude<TipoIdentificacion, "consumidorFinal">;
  identificacion: string;
  razonSocial: string;
  /** Solo para identificación del exterior: persona natural o sociedad. */
  tipoSujeto?: "personaNatural" | "sociedad";
  /** Si el proveedor es parte relacionada del agente de retención. Por defecto: no. */
  parteRelacionada?: boolean;
}

export interface RetencionAplicada {
  impuesto: ImpuestoRetencion;
  /**
   * Código de retención. Para IVA se deduce del porcentaje si se omite (tabla 20).
   * Para renta usa el código vigente del concepto (p. ej. 312, 3440); cambia por resolución del SRI.
   */
  codigoRetencion?: string;
  baseImponible: number;
  /** Porcentaje a retener, p. ej. 30 para IVA o 2.75 para renta. */
  porcentaje: number;
}

export interface DocumentoSustento {
  /** Código de sustento tributario (tabla 5 del ATS), p. ej. "01" crédito tributario de IVA. Por defecto "01". */
  codSustento?: string;
  /** Tipo del comprobante que sustenta la retención. Por defecto: factura. */
  tipo?: TipoComprobante;
  /** Número del comprobante: 001-001-000000123. */
  numero: string;
  fechaEmision: Date | string;
  fechaRegistroContable?: Date | string;
  /** Número de autorización del comprobante de venta (10 a 49 dígitos). */
  numeroAutorizacion?: string;
  /** Bases del comprobante de venta por tarifa de IVA (sin IVA). */
  impuestos: Array<{ tarifaIva: TarifaIva; baseImponible: number }>;
  /** Importe total del comprobante de venta. Si se omite: bases + IVA. */
  importeTotal?: number;
  retenciones: RetencionAplicada[];
  /** Pagos del comprobante de venta. Por defecto: un pago por el importe total sin sistema financiero. */
  pagos?: Array<{ formaPago: FormaPago; total?: number }>;
}

export interface DatosRetencion {
  ambiente: Ambiente;
  fechaEmision: Date | string;
  establecimiento: string;
  puntoEmision: string;
  secuencial: string | number;
  codigoNumerico?: string;
  /** El agente de retención. */
  emisor: Emisor;
  sujetoRetenido: SujetoRetenido;
  /** Periodo fiscal mm/aaaa. Por defecto: el mes de la fecha de emisión. */
  periodoFiscal?: string;
  documentos: DocumentoSustento[];
  infoAdicional?: Record<string, string>;
}

export interface ResultadoRetencion {
  claveAcceso: string;
  xml: string;
  totales: {
    totalRetenido: number;
    porImpuesto: Record<ImpuestoRetencion, number>;
  };
  advertencias: string[];
}

/** Porcentajes y tarifas: sin ceros sobrantes (el XSD limita a 3 dígitos en total). */
const porcentajeXml = (n: number) => String(Number(n.toFixed(2)));

/** Construye el XML de un comprobante de retención (versión 2.0.0, con documentos sustento) listo para firmar. */
export function construirRetencion(datos: DatosRetencion): ResultadoRetencion {
  const advertencias: string[] = [];

  const rucEmisor = validarRuc(datos.emisor.ruc);
  if (!rucEmisor.valido) advertencias.push(`RUC del agente de retención: ${rucEmisor.mensaje}`);

  const sujeto = datos.sujetoRetenido;
  if ((sujeto.tipoIdentificacion as string) === "consumidorFinal") {
    throw new Error("El sujeto retenido debe estar identificado (RUC, cédula, pasaporte o identificación del exterior)");
  }
  const avisoId = validarIdentificacionPorTipo(sujeto.tipoIdentificacion, sujeto.identificacion, "Sujeto retenido");
  if (avisoId) advertencias.push(avisoId);
  exigirTexto(sujeto.razonSocial, "Razón social del sujeto retenido");
  exigirTexto(datos.emisor.razonSocial, "Razón social del agente de retención");
  exigirTexto(datos.emisor.dirMatriz, "Dirección matriz del agente de retención");
  if (sujeto.tipoIdentificacion === "exterior" && !sujeto.tipoSujeto) {
    throw new Error("Para identificación del exterior indica tipoSujeto: personaNatural o sociedad");
  }

  if (datos.documentos.length === 0) throw new Error("Incluye al menos un documento sustento (la factura del proveedor)");

  const fechaEmision = formatearFechaXml(datos.fechaEmision);
  const periodoFiscal = datos.periodoFiscal ?? fechaEmision.slice(3);
  if (!/^(0[1-9]|1[0-2])\/20\d{2}$/.test(periodoFiscal)) throw new Error(`Periodo fiscal inválido: "${periodoFiscal}". Usa mm/aaaa`);

  const porImpuesto: Record<ImpuestoRetencion, number> = { renta: 0, iva: 0, isd: 0 };

  const docsSustento = datos.documentos.map((doc, d) => {
    const etiqueta = `Documento ${d + 1}`;
    if (doc.impuestos.length === 0) throw new Error(`${etiqueta}: indica las bases por tarifa de IVA del comprobante`);
    if (doc.retenciones.length === 0) throw new Error(`${etiqueta}: indica al menos una retención`);
    const codSustento = (doc.codSustento ?? "01").trim();
    if (!/^\d{2}$/.test(codSustento)) {
      throw new Error(`${etiqueta}: el código de sustento tributario tiene 2 dígitos (p. ej. "01"), llegó "${doc.codSustento}"`);
    }
    if (doc.numeroAutorizacion && !/^\d{10,49}$/.test(doc.numeroAutorizacion.trim())) {
      throw new Error(`${etiqueta}: el número de autorización debe tener de 10 a 49 dígitos`);
    }

    const impuestos = doc.impuestos.map(({ tarifaIva, baseImponible }) => {
      if (baseImponible < 0) throw new Error(`${etiqueta}: la base imponible no puede ser negativa`);
      const tarifa = TARIFAS_IVA[tarifaIva];
      const base = redondear2(baseImponible);
      return { tarifa, base, valor: redondear2((base * tarifa.tarifa) / 100) };
    });
    const totalSinImpuestos = redondear2(impuestos.reduce((a, i) => a + i.base, 0));
    const totalIva = redondear2(impuestos.reduce((a, i) => a + i.valor, 0));
    const importeTotal = redondear2(doc.importeTotal ?? totalSinImpuestos + totalIva);

    const retenciones = doc.retenciones.map((r, i) => {
      if (r.porcentaje < 0 || r.porcentaje > 100) throw new Error(`${etiqueta}, retención ${i + 1}: porcentaje fuera de rango`);
      if (r.baseImponible < 0) throw new Error(`${etiqueta}, retención ${i + 1}: la base no puede ser negativa`);
      let codigo = r.codigoRetencion?.trim();
      if (!codigo) {
        if (r.impuesto !== "iva") {
          throw new Error(`${etiqueta}, retención ${i + 1}: indica el codigoRetencion del concepto de ${r.impuesto} (p. ej. 312 o 3440)`);
        }
        codigo = r.porcentaje === 0 ? CODIGO_RETENCION_IVA_CERO : CODIGOS_RETENCION_IVA[porcentajeXml(r.porcentaje)];
        if (!codigo) {
          throw new Error(
            `${etiqueta}, retención ${i + 1}: no hay código de IVA para ${r.porcentaje} %. ` +
              `Porcentajes válidos: ${Object.keys(CODIGOS_RETENCION_IVA).join(", ")} (o indica codigoRetencion)`,
          );
        }
      }
      if (codigo.length > 5) throw new Error(`${etiqueta}, retención ${i + 1}: el código de retención admite hasta 5 caracteres`);
      const base = redondear2(r.baseImponible);
      const valor = redondear2((base * r.porcentaje) / 100);
      porImpuesto[r.impuesto] = redondear2(porImpuesto[r.impuesto] + valor);
      if (r.impuesto === "iva" && base > totalIva + 0.01) {
        advertencias.push(`${etiqueta}: la base de retención de IVA (${dec2(base)}) supera el IVA del comprobante (${dec2(totalIva)})`);
      }
      return nodo("retencion", [
        hoja("codigo", IMPUESTOS_RETENCION[r.impuesto]),
        hoja("codigoRetencion", codigo),
        hoja("baseImponible", dec2(base)),
        hoja("porcentajeRetener", porcentajeXml(r.porcentaje)),
        hoja("valorRetenido", dec2(valor)),
      ]);
    });

    const pagos = doc.pagos && doc.pagos.length > 0 ? doc.pagos : [{ formaPago: "sinSistemaFinanciero" as const }];
    if (pagos.length > 1 && pagos.some((p) => p.total === undefined)) {
      throw new Error(`${etiqueta}: con varios pagos, cada uno debe indicar su total`);
    }
    const pagosResueltos = pagos.map((p) => ({ formaPago: p.formaPago, total: redondear2(p.total ?? importeTotal) }));
    const sumaPagos = redondear2(pagosResueltos.reduce((a, p) => a + p.total, 0));
    if (sumaPagos !== importeTotal) {
      advertencias.push(`${etiqueta}: la suma de pagos (${dec2(sumaPagos)}) no coincide con el importe total (${dec2(importeTotal)})`);
    }

    return nodo("docSustento", [
      hoja("codSustento", codSustento),
      hoja("codDocSustento", TIPOS_COMPROBANTE[doc.tipo ?? "factura"]),
      hoja("numDocSustento", normalizarNumeroComprobante(doc.numero).replace(/-/g, "")),
      hoja("fechaEmisionDocSustento", formatearFechaXml(doc.fechaEmision)),
      hoja("fechaRegistroContable", doc.fechaRegistroContable ? formatearFechaXml(doc.fechaRegistroContable) : undefined),
      hoja("numAutDocSustento", doc.numeroAutorizacion),
      hoja("pagoLocExt", "01"),
      hoja("totalSinImpuestos", dec2(totalSinImpuestos)),
      hoja("importeTotal", dec2(importeTotal)),
      nodo(
        "impuestosDocSustento",
        impuestos.map((i) =>
          nodo("impuestoDocSustento", [
            hoja("codImpuestoDocSustento", "2"),
            hoja("codigoPorcentaje", i.tarifa.codigo),
            hoja("baseImponible", dec2(i.base)),
            hoja("tarifa", porcentajeXml(i.tarifa.tarifa)),
            hoja("valorImpuesto", dec2(i.valor)),
          ]),
        ),
      ),
      nodo("retenciones", retenciones),
      nodo(
        "pagos",
        pagosResueltos.map((p) => nodo("pago", [hoja("formaPago", FORMAS_PAGO[p.formaPago]), hoja("total", dec2(p.total))])),
      ),
    ]);
  });

  const claveAcceso = generarClaveAcceso({
    fechaEmision: datos.fechaEmision,
    tipoComprobante: "comprobanteRetencion",
    ruc: datos.emisor.ruc,
    ambiente: datos.ambiente,
    establecimiento: datos.establecimiento,
    puntoEmision: datos.puntoEmision,
    secuencial: datos.secuencial,
    ...(datos.codigoNumerico ? { codigoNumerico: datos.codigoNumerico } : {}),
  });

  const { emisor } = datos;
  const raiz = nodo(
    "comprobanteRetencion",
    [
      nodoInfoTributaria(datos.ambiente, emisor, claveAcceso, TIPOS_COMPROBANTE.comprobanteRetencion),
      nodo("infoCompRetencion", [
        hoja("fechaEmision", fechaEmision),
        hoja("dirEstablecimiento", emisor.dirEstablecimiento),
        hoja("contribuyenteEspecial", emisor.contribuyenteEspecial),
        hoja("obligadoContabilidad", siNo(emisor.obligadoContabilidad)),
        hoja("tipoIdentificacionSujetoRetenido", TIPOS_IDENTIFICACION[sujeto.tipoIdentificacion]),
        hoja(
          "tipoSujetoRetenido",
          sujeto.tipoIdentificacion === "exterior" ? (sujeto.tipoSujeto === "sociedad" ? "02" : "01") : undefined,
        ),
        hoja("parteRel", siNo(sujeto.parteRelacionada ?? false)),
        hoja("razonSocialSujetoRetenido", sujeto.razonSocial),
        hoja("identificacionSujetoRetenido", sujeto.identificacion),
        hoja("periodoFiscal", periodoFiscal),
      ]),
      nodo("docsSustento", docsSustento),
      nodoInfoAdicional(datos.infoAdicional),
    ],
    { id: "comprobante", version: "2.0.0" },
  );

  return {
    claveAcceso,
    xml: serializarXml(raiz),
    totales: {
      totalRetenido: redondear2(porImpuesto.renta + porImpuesto.iva + porImpuesto.isd),
      porImpuesto,
    },
    advertencias,
  };
}
