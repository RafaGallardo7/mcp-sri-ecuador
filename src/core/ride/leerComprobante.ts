import { DOMParser, type Element } from "@xmldom/xmldom";
import { FORMAS_PAGO, TARIFAS_IVA } from "../catalogos.js";

/** Campos comunes a todos los comprobantes leídos. */
export interface ComprobanteBase {
  ambiente: "pruebas" | "produccion";
  tipoEmision: string;
  claveAcceso: string;
  numero: string;
  fechaEmision: string;
  infoAdicional: Array<{ nombre: string; valor: string }>;
  /** Presentes cuando el XML es la respuesta de autorización del SRI. */
  autorizacion?: { estado?: string; numeroAutorizacion?: string; fechaAutorizacion?: string };
  emisor: {
    ruc: string;
    razonSocial: string;
    nombreComercial?: string;
    dirMatriz: string;
    dirEstablecimiento?: string;
    contribuyenteEspecial?: string;
    obligadoContabilidad?: string;
    contribuyenteRimpe?: string;
    agenteRetencion?: string;
  };
}

export interface DetalleLeido {
  codigoPrincipal: string;
  codigoAuxiliar?: string;
  descripcion: string;
  cantidad: string;
  precioUnitario: string;
  descuento: string;
  precioTotalSinImpuesto: string;
}

export interface SubtotalTarifa {
  nombre: string;
  base: number;
  valor: number;
  tarifa: number;
}

/** Datos de una factura leídos de su XML, en el formato que necesita el RIDE. */
export interface FacturaLeida extends ComprobanteBase {
  tipo: "factura";
  comprador: { identificacion: string; razonSocial: string; direccion?: string };
  guiaRemision?: string;
  detalles: Array<{
    codigoPrincipal: string;
    codigoAuxiliar?: string;
    descripcion: string;
    cantidad: string;
    precioUnitario: string;
    descuento: string;
    precioTotalSinImpuesto: string;
  }>;
  totales: {
    /** Subtotales por tarifa de IVA, p. ej. { "15%": 100, "0%": 20 }. */
    subtotalesPorTarifa: Array<{ nombre: string; base: number; valor: number; tarifa: number }>;
    totalSinImpuestos: number;
    totalDescuento: number;
    ice: number;
    irbpnr: number;
    propina: number;
    importeTotal: number;
  };
  pagos: Array<{ formaPago: string; descripcion: string; total: number; plazo?: string; unidadTiempo?: string }>;
}

export interface NotaCreditoLeida extends ComprobanteBase {
  tipo: "notaCredito";
  comprador: { identificacion: string; razonSocial: string };
  documentoModificado: { tipo: string; nombre: string; numero: string; fechaEmision: string };
  motivo: string;
  detalles: DetalleLeido[];
  totales: {
    subtotalesPorTarifa: SubtotalTarifa[];
    totalSinImpuestos: number;
    totalDescuento: number;
    ice: number;
    valorModificacion: number;
  };
}

export interface RetencionLeida extends ComprobanteBase {
  tipo: "comprobanteRetencion";
  sujetoRetenido: { identificacion: string; razonSocial: string };
  periodoFiscal: string;
  retenciones: Array<{
    comprobante: string;
    numero: string;
    fechaEmision: string;
    impuesto: string;
    codigoRetencion: string;
    baseImponible: number;
    porcentaje: number;
    valorRetenido: number;
  }>;
  totalRetenido: number;
}

export type ComprobanteLeido = FacturaLeida | NotaCreditoLeida | RetencionLeida;

/** Nombres impresos de los tipos de comprobante (tabla 3). */
export const NOMBRES_COMPROBANTE: Record<string, string> = {
  "01": "FACTURA",
  "03": "LIQUIDACIÓN DE COMPRA",
  "04": "NOTA DE CRÉDITO",
  "05": "NOTA DE DÉBITO",
  "06": "GUÍA DE REMISIÓN",
  "07": "COMPROBANTE DE RETENCIÓN",
};

const NOMBRES_IMPUESTO_RETENCION: Record<string, string> = { "1": "RENTA", "2": "IVA", "6": "ISD" };

const NOMBRES_FORMA_PAGO: Record<string, string> = {
  [FORMAS_PAGO.sinSistemaFinanciero]: "SIN UTILIZACIÓN DEL SISTEMA FINANCIERO",
  [FORMAS_PAGO.compensacionDeudas]: "COMPENSACIÓN DE DEUDAS",
  [FORMAS_PAGO.tarjetaDebito]: "TARJETA DE DÉBITO",
  [FORMAS_PAGO.dineroElectronico]: "DINERO ELECTRÓNICO",
  [FORMAS_PAGO.tarjetaPrepago]: "TARJETA PREPAGO",
  [FORMAS_PAGO.tarjetaCredito]: "TARJETA DE CRÉDITO",
  [FORMAS_PAGO.otrosConSistemaFinanciero]: "OTROS CON UTILIZACIÓN DEL SISTEMA FINANCIERO",
  [FORMAS_PAGO.endosoTitulos]: "ENDOSO DE TÍTULOS",
};

const TARIFA_POR_CODIGO = new Map<string, { nombre: string; tarifa: number }>(
  Object.values(TARIFAS_IVA).map((t) => [t.codigo, { nombre: t.nombre, tarifa: t.tarifa }]),
);

const hijos = (padre: Element | undefined, nombre: string): Element[] => {
  if (!padre) return [];
  const res: Element[] = [];
  for (let n = padre.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as Element).localName === nombre) res.push(n as Element);
  }
  return res;
};
const hijo = (padre: Element | undefined, nombre: string) => hijos(padre, nombre)[0];
const texto = (padre: Element | undefined, nombre: string): string | undefined => {
  const v = hijo(padre, nombre)?.textContent?.trim();
  return v ? v : undefined;
};
const num = (v: string | undefined) => (v === undefined ? 0 : Number(v));

function parsear(xml: string): Element {
  const errores: string[] = [];
  let doc;
  try {
    doc = new DOMParser({
      onError: (nivel, msg) => {
        if (nivel !== "warning") errores.push(msg);
      },
    }).parseFromString(xml, "text/xml");
  } catch (e) {
    throw new Error(`XML inválido: ${e instanceof Error ? e.message : String(e)}`);
  }
  const raiz = doc.documentElement;
  if (!raiz || errores.length > 0) throw new Error(`XML inválido: ${errores[0] ?? "documento vacío"}`);
  return raiz;
}

function desenvolver(xml: string): { raiz: Element; autorizacion?: ComprobanteBase["autorizacion"] } {
  let raiz = parsear(xml.trim());
  // Respuesta de autorización: puede venir sola o dentro de la respuesta SOAP completa.
  // Puede haber varias autorizaciones de la misma clave (intentos previos): se prefiere la AUTORIZADA.
  const candidatas =
    raiz.localName === "autorizacion" ? [raiz] : (Array.from(raiz.getElementsByTagName("autorizacion")) as Element[]);
  const nodoAut = candidatas.find((a) => texto(a, "estado") === "AUTORIZADO") ?? candidatas[0];
  if (!nodoAut || TIPOS_LEIBLES.has(raiz.localName ?? "")) return { raiz };
  const autorizacion = {
    estado: texto(nodoAut, "estado"),
    numeroAutorizacion: texto(nodoAut, "numeroAutorizacion"),
    fechaAutorizacion: texto(nodoAut, "fechaAutorizacion"),
  };
  const comprobante = hijo(nodoAut, "comprobante")?.textContent?.trim();
  if (!comprobante) throw new Error("La respuesta de autorización no incluye el comprobante");
  raiz = parsear(comprobante);
  return { raiz, autorizacion };
}

const TIPOS_LEIBLES = new Set(["factura", "notaCredito", "comprobanteRetencion"]);

const requerido = (padre: Element | undefined, nombre: string) => {
  const v = texto(padre, nombre);
  if (v === undefined) throw new Error(`Falta el campo obligatorio <${nombre}>`);
  return v;
};

/** Suma totalImpuesto (IVA por tarifa, ICE e IRBPNR) de factura y nota de crédito. */
function leerTotalesImpuesto(info: Element) {
  const subtotales = new Map<string, SubtotalTarifa>();
  let ice = 0;
  let irbpnr = 0;
  for (const ti of hijos(hijo(info, "totalConImpuestos"), "totalImpuesto")) {
    const codigo = texto(ti, "codigo");
    const base = num(texto(ti, "baseImponible"));
    const valor = num(texto(ti, "valor"));
    if (codigo === "2") {
      const cp = texto(ti, "codigoPorcentaje") ?? "";
      const t = TARIFA_POR_CODIGO.get(cp) ?? { nombre: `código ${cp}`, tarifa: Number(texto(ti, "tarifa") ?? 0) };
      const previo = subtotales.get(t.nombre) ?? { nombre: t.nombre, base: 0, valor: 0, tarifa: t.tarifa };
      previo.base += base;
      previo.valor += valor;
      subtotales.set(t.nombre, previo);
    } else if (codigo === "3") {
      ice += valor;
    } else if (codigo === "5") {
      irbpnr += valor;
    }
  }
  return { subtotalesPorTarifa: [...subtotales.values()], ice, irbpnr };
}

function leerDetalles(raiz: Element): DetalleLeido[] {
  return hijos(hijo(raiz, "detalles"), "detalle").map((d) => ({
    codigoPrincipal: texto(d, "codigoPrincipal") ?? texto(d, "codigoInterno") ?? "",
    codigoAuxiliar: texto(d, "codigoAuxiliar") ?? texto(d, "codigoAdicional"),
    descripcion: texto(d, "descripcion") ?? "",
    cantidad: texto(d, "cantidad") ?? "0",
    precioUnitario: texto(d, "precioUnitario") ?? "0",
    descuento: texto(d, "descuento") ?? "0",
    precioTotalSinImpuesto: texto(d, "precioTotalSinImpuesto") ?? "0",
  }));
}

function leerBase(raiz: Element, info: Element, autorizacion: ComprobanteBase["autorizacion"]): ComprobanteBase {
  const it = hijo(raiz, "infoTributaria");
  if (!it) throw new Error("El comprobante no tiene infoTributaria");
  return {
    ambiente: texto(it, "ambiente") === "2" ? "produccion" : "pruebas",
    tipoEmision: texto(it, "tipoEmision") ?? "1",
    claveAcceso: requerido(it, "claveAcceso"),
    numero: `${requerido(it, "estab")}-${requerido(it, "ptoEmi")}-${requerido(it, "secuencial")}`,
    fechaEmision: requerido(info, "fechaEmision"),
    emisor: {
      ruc: requerido(it, "ruc"),
      razonSocial: requerido(it, "razonSocial"),
      nombreComercial: texto(it, "nombreComercial"),
      dirMatriz: requerido(it, "dirMatriz"),
      dirEstablecimiento: texto(info, "dirEstablecimiento"),
      contribuyenteEspecial: texto(info, "contribuyenteEspecial"),
      obligadoContabilidad: texto(info, "obligadoContabilidad"),
      contribuyenteRimpe: texto(it, "contribuyenteRimpe"),
      agenteRetencion: texto(it, "agenteRetencion"),
    },
    infoAdicional: hijos(hijo(raiz, "infoAdicional"), "campoAdicional").map((c) => ({
      nombre: c.getAttribute("nombre") ?? "",
      valor: c.textContent?.trim() ?? "",
    })),
    ...(autorizacion ? { autorizacion } : {}),
  };
}

/** Formatea 15 dígitos (001001000000123) como 001-001-000000123. */
const conGuiones = (n: string) => (/^\d{15}$/.test(n) ? `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}` : n);

/**
 * Lee un comprobante electrónico del SRI (factura, nota de crédito o comprobante de retención).
 * Acepta el XML del comprobante (firmado o no) o la respuesta de autorización
 * (`<autorizacion>` con el comprobante en CDATA).
 */
export function leerComprobante(xml: string): ComprobanteLeido {
  const { raiz, autorizacion } = desenvolver(xml);

  if (raiz.localName === "factura") {
    const inf = hijo(raiz, "infoFactura");
    if (!inf) throw new Error("La factura no tiene infoFactura");
    const t = leerTotalesImpuesto(inf);
    return {
      tipo: "factura",
      ...leerBase(raiz, inf, autorizacion),
      comprador: {
        identificacion: requerido(inf, "identificacionComprador"),
        razonSocial: requerido(inf, "razonSocialComprador"),
        direccion: texto(inf, "direccionComprador"),
      },
      guiaRemision: texto(inf, "guiaRemision"),
      detalles: leerDetalles(raiz),
      totales: {
        subtotalesPorTarifa: t.subtotalesPorTarifa,
        totalSinImpuestos: num(texto(inf, "totalSinImpuestos")),
        totalDescuento: num(texto(inf, "totalDescuento")),
        ice: t.ice,
        irbpnr: t.irbpnr,
        propina: num(texto(inf, "propina")),
        importeTotal: num(texto(inf, "importeTotal")),
      },
      pagos: hijos(hijo(inf, "pagos"), "pago").map((p) => {
        const formaPago = texto(p, "formaPago") ?? "";
        return {
          formaPago,
          descripcion: NOMBRES_FORMA_PAGO[formaPago] ?? `FORMA DE PAGO ${formaPago}`,
          total: num(texto(p, "total")),
          plazo: texto(p, "plazo"),
          unidadTiempo: texto(p, "unidadTiempo"),
        };
      }),
    };
  }

  if (raiz.localName === "notaCredito") {
    const inf = hijo(raiz, "infoNotaCredito");
    if (!inf) throw new Error("La nota de crédito no tiene infoNotaCredito");
    const t = leerTotalesImpuesto(inf);
    const detalles = leerDetalles(raiz);
    const codDoc = requerido(inf, "codDocModificado");
    return {
      tipo: "notaCredito",
      ...leerBase(raiz, inf, autorizacion),
      comprador: {
        identificacion: requerido(inf, "identificacionComprador"),
        razonSocial: requerido(inf, "razonSocialComprador"),
      },
      documentoModificado: {
        tipo: codDoc,
        nombre: NOMBRES_COMPROBANTE[codDoc] ?? `COMPROBANTE ${codDoc}`,
        numero: requerido(inf, "numDocModificado"),
        fechaEmision: requerido(inf, "fechaEmisionDocSustento"),
      },
      motivo: requerido(inf, "motivo"),
      detalles,
      totales: {
        subtotalesPorTarifa: t.subtotalesPorTarifa,
        totalSinImpuestos: num(texto(inf, "totalSinImpuestos")),
        totalDescuento: detalles.reduce((a, d) => a + num(d.descuento), 0),
        ice: t.ice,
        valorModificacion: num(texto(inf, "valorModificacion")),
      },
    };
  }

  if (raiz.localName === "comprobanteRetencion") {
    const inf = hijo(raiz, "infoCompRetencion");
    if (!inf) throw new Error("El comprobante de retención no tiene infoCompRetencion");
    const periodoFiscal = requerido(inf, "periodoFiscal");
    const retenciones: RetencionLeida["retenciones"] = [];
    // Versión 2.0.0: retenciones agrupadas por documento sustento.
    for (const doc of hijos(hijo(raiz, "docsSustento"), "docSustento")) {
      const codDoc = texto(doc, "codDocSustento") ?? "";
      for (const r of hijos(hijo(doc, "retenciones"), "retencion")) {
        retenciones.push({
          comprobante: NOMBRES_COMPROBANTE[codDoc.padStart(2, "0")] ?? `COMPROBANTE ${codDoc}`,
          numero: conGuiones(texto(doc, "numDocSustento") ?? ""),
          fechaEmision: texto(doc, "fechaEmisionDocSustento") ?? "",
          impuesto: NOMBRES_IMPUESTO_RETENCION[texto(r, "codigo") ?? ""] ?? texto(r, "codigo") ?? "",
          codigoRetencion: texto(r, "codigoRetencion") ?? "",
          baseImponible: num(texto(r, "baseImponible")),
          porcentaje: num(texto(r, "porcentajeRetener")),
          valorRetenido: num(texto(r, "valorRetenido")),
        });
      }
    }
    // Versión 1.0.0: impuestos con el documento sustento en cada línea.
    for (const i of hijos(hijo(raiz, "impuestos"), "impuesto")) {
      const codDoc = texto(i, "codDocSustento") ?? "";
      retenciones.push({
        comprobante: NOMBRES_COMPROBANTE[codDoc.padStart(2, "0")] ?? `COMPROBANTE ${codDoc}`,
        numero: conGuiones(texto(i, "numDocSustento") ?? ""),
        fechaEmision: texto(i, "fechaEmisionDocSustento") ?? "",
        impuesto: NOMBRES_IMPUESTO_RETENCION[texto(i, "codigo") ?? ""] ?? texto(i, "codigo") ?? "",
        codigoRetencion: texto(i, "codigoRetencion") ?? "",
        baseImponible: num(texto(i, "baseImponible")),
        porcentaje: num(texto(i, "porcentajeRetener")),
        valorRetenido: num(texto(i, "valorRetenido")),
      });
    }
    return {
      tipo: "comprobanteRetencion",
      ...leerBase(raiz, inf, autorizacion),
      sujetoRetenido: {
        identificacion: requerido(inf, "identificacionSujetoRetenido"),
        razonSocial: requerido(inf, "razonSocialSujetoRetenido"),
      },
      periodoFiscal,
      retenciones,
      totalRetenido: Math.round(retenciones.reduce((a, r) => a + r.valorRetenido, 0) * 100) / 100,
    };
  }

  throw new Error(
    `No se reconoce el comprobante <${raiz.localName}>. El RIDE admite factura, nota de crédito y comprobante de retención.`,
  );
}

/** Lee una factura; falla si el XML es otro tipo de comprobante. */
export function leerFactura(xml: string): FacturaLeida {
  const c = leerComprobante(xml);
  if (c.tipo !== "factura") throw new Error(`Se esperaba una factura y llegó: ${c.tipo}`);
  return c;
}
