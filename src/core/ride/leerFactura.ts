import { DOMParser, type Element } from "@xmldom/xmldom";
import { FORMAS_PAGO, TARIFAS_IVA } from "../catalogos.js";

/** Datos de una factura leídos de su XML, en el formato que necesita el RIDE. */
export interface FacturaLeida {
  ambiente: "pruebas" | "produccion";
  tipoEmision: string;
  claveAcceso: string;
  numero: string;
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
  comprador: { identificacion: string; razonSocial: string; direccion?: string };
  fechaEmision: string;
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
  infoAdicional: Array<{ nombre: string; valor: string }>;
  /** Presentes cuando el XML es la respuesta de autorización del SRI. */
  autorizacion?: { estado?: string; numeroAutorizacion?: string; fechaAutorizacion?: string };
}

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

/**
 * Lee una factura electrónica del SRI. Acepta el XML de la factura (firmado o no)
 * o la respuesta de autorización (`<autorizacion>` con el comprobante en CDATA).
 */
export function leerFactura(xml: string): FacturaLeida {
  let raiz = parsear(xml.trim());
  let autorizacion: FacturaLeida["autorizacion"];

  // Respuesta de autorización: puede venir sola o dentro de la respuesta SOAP completa.
  const nodoAut =
    raiz.localName === "autorizacion" ? raiz : (raiz.getElementsByTagName("autorizacion")[0] as Element | undefined);
  if (nodoAut && raiz.localName !== "factura") {
    autorizacion = {
      estado: texto(nodoAut, "estado"),
      numeroAutorizacion: texto(nodoAut, "numeroAutorizacion"),
      fechaAutorizacion: texto(nodoAut, "fechaAutorizacion"),
    };
    const comprobante = hijo(nodoAut, "comprobante")?.textContent?.trim();
    if (!comprobante) throw new Error("La respuesta de autorización no incluye el comprobante");
    raiz = parsear(comprobante);
  }

  if (raiz.localName !== "factura") {
    throw new Error(`Se esperaba una factura (<factura>) y llegó <${raiz.localName}>. Por ahora el RIDE solo admite facturas.`);
  }

  const it = hijo(raiz, "infoTributaria");
  const inf = hijo(raiz, "infoFactura");
  if (!it || !inf) throw new Error("La factura no tiene infoTributaria o infoFactura");

  const requerido = (padre: Element | undefined, nombre: string) => {
    const v = texto(padre, nombre);
    if (v === undefined) throw new Error(`Falta el campo obligatorio <${nombre}>`);
    return v;
  };

  const claveAcceso = requerido(it, "claveAcceso");
  const ambiente = texto(it, "ambiente") === "2" ? "produccion" : "pruebas";

  // Totales por impuesto
  const subtotales = new Map<string, { nombre: string; base: number; valor: number; tarifa: number }>();
  let ice = 0;
  let irbpnr = 0;
  for (const ti of hijos(hijo(inf, "totalConImpuestos"), "totalImpuesto")) {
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

  return {
    ambiente,
    tipoEmision: texto(it, "tipoEmision") ?? "1",
    claveAcceso,
    numero: `${requerido(it, "estab")}-${requerido(it, "ptoEmi")}-${requerido(it, "secuencial")}`,
    emisor: {
      ruc: requerido(it, "ruc"),
      razonSocial: requerido(it, "razonSocial"),
      nombreComercial: texto(it, "nombreComercial"),
      dirMatriz: requerido(it, "dirMatriz"),
      dirEstablecimiento: texto(inf, "dirEstablecimiento"),
      contribuyenteEspecial: texto(inf, "contribuyenteEspecial"),
      obligadoContabilidad: texto(inf, "obligadoContabilidad"),
      contribuyenteRimpe: texto(it, "contribuyenteRimpe"),
      agenteRetencion: texto(it, "agenteRetencion"),
    },
    comprador: {
      identificacion: requerido(inf, "identificacionComprador"),
      razonSocial: requerido(inf, "razonSocialComprador"),
      direccion: texto(inf, "direccionComprador"),
    },
    fechaEmision: requerido(inf, "fechaEmision"),
    guiaRemision: texto(inf, "guiaRemision"),
    detalles: hijos(hijo(raiz, "detalles"), "detalle").map((d) => ({
      codigoPrincipal: texto(d, "codigoPrincipal") ?? texto(d, "codigoInterno") ?? "",
      codigoAuxiliar: texto(d, "codigoAuxiliar") ?? texto(d, "codigoAdicional"),
      descripcion: texto(d, "descripcion") ?? "",
      cantidad: texto(d, "cantidad") ?? "0",
      precioUnitario: texto(d, "precioUnitario") ?? "0",
      descuento: texto(d, "descuento") ?? "0",
      precioTotalSinImpuesto: texto(d, "precioTotalSinImpuesto") ?? "0",
    })),
    totales: {
      subtotalesPorTarifa: [...subtotales.values()],
      totalSinImpuestos: num(texto(inf, "totalSinImpuestos")),
      totalDescuento: num(texto(inf, "totalDescuento")),
      ice,
      irbpnr,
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
    infoAdicional: hijos(hijo(raiz, "infoAdicional"), "campoAdicional").map((c) => ({
      nombre: c.getAttribute("nombre") ?? "",
      valor: c.textContent?.trim() ?? "",
    })),
    autorizacion,
  };
}
