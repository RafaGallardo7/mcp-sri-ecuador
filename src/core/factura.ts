import {
  AMBIENTES,
  CODIGOS_IMPUESTO,
  FORMAS_PAGO,
  TARIFAS_IVA,
  TIPOS_COMPROBANTE,
  TIPOS_IDENTIFICACION,
  TIPO_EMISION_NORMAL,
  type Ambiente,
  type FormaPago,
  type TarifaIva,
  type TipoIdentificacion,
} from "./catalogos.js";
import { formatearFechaXml, generarClaveAcceso } from "./claveAcceso.js";
import { validarIdentificacionPorTipo, validarRuc } from "./identificacion.js";
import { hoja, limpiarTexto, nodo, serializarXml, type NodoXml } from "./xml.js";

export interface Emisor {
  ruc: string;
  razonSocial: string;
  nombreComercial?: string;
  dirMatriz: string;
  dirEstablecimiento?: string;
  obligadoContabilidad?: boolean;
  contribuyenteEspecial?: string;
  /** Leyenda RIMPE, p. ej. "CONTRIBUYENTE RÉGIMEN RIMPE". */
  contribuyenteRimpe?: string;
  /** Número de resolución de agente de retención. */
  agenteRetencion?: string;
}

export interface Comprador {
  tipoIdentificacion: TipoIdentificacion;
  identificacion: string;
  razonSocial: string;
  direccion?: string;
}

export interface ItemFactura {
  codigoPrincipal: string;
  codigoAuxiliar?: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  descuento?: number;
  tarifaIva: TarifaIva;
}

export interface PagoFactura {
  formaPago: FormaPago;
  /** Si se omite en un único pago, se usa el importe total. */
  total?: number;
  plazo?: number;
  unidadTiempo?: string;
}

export interface DatosFactura {
  ambiente: Ambiente;
  fechaEmision: Date | string;
  establecimiento: string;
  puntoEmision: string;
  secuencial: string | number;
  codigoNumerico?: string;
  emisor: Emisor;
  comprador: Comprador;
  items: ItemFactura[];
  pagos?: PagoFactura[];
  propina?: number;
  infoAdicional?: Record<string, string>;
}

export interface TotalImpuesto {
  codigo: string;
  codigoPorcentaje: string;
  tarifa: number;
  baseImponible: number;
  valor: number;
}

export interface ResultadoFactura {
  claveAcceso: string;
  xml: string;
  totales: {
    totalSinImpuestos: number;
    totalDescuento: number;
    impuestos: TotalImpuesto[];
    propina: number;
    importeTotal: number;
  };
  advertencias: string[];
}

/** Redondeo comercial a 2 decimales evitando errores de coma flotante. */
export function redondear2(valor: number): number {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}


export const dec2 = (n: number) => redondear2(n).toFixed(2);
export const dec6 = (n: number) => String(Number(n.toFixed(6)));

export interface LineaCalculada {
  item: ItemFactura;
  descuento: number;
  base: number;
  tarifa: (typeof TARIFAS_IVA)[TarifaIva];
  valorIva: number;
}

/** Calcula bases, IVA por línea y totales por tarifa (común a factura y nota de crédito). */
export function calcularItems(items: ItemFactura[]): {
  lineas: LineaCalculada[];
  impuestos: TotalImpuesto[];
  totalSinImpuestos: number;
  totalDescuento: number;
  totalIva: number;
} {
  if (items.length === 0) throw new Error("El comprobante debe tener al menos un ítem");
  const grupos = new Map<string, TotalImpuesto>();
  let totalSinImpuestos = 0;
  let totalDescuento = 0;

  const lineas = items.map((item, i) => {
    if (item.cantidad <= 0) throw new Error(`Ítem ${i + 1}: la cantidad debe ser mayor a 0`);
    if (item.precioUnitario < 0) throw new Error(`Ítem ${i + 1}: el precio no puede ser negativo`);
    const descuento = redondear2(item.descuento ?? 0);
    const base = redondear2(item.cantidad * item.precioUnitario - descuento);
    if (base < 0) throw new Error(`Ítem ${i + 1}: el descuento supera el subtotal`);

    const tarifa = TARIFAS_IVA[item.tarifaIva];
    const valorIva = redondear2((base * tarifa.tarifa) / 100);

    totalSinImpuestos += base;
    totalDescuento += descuento;

    const grupo = grupos.get(tarifa.codigo) ?? {
      codigo: CODIGOS_IMPUESTO.iva,
      codigoPorcentaje: tarifa.codigo,
      tarifa: tarifa.tarifa,
      baseImponible: 0,
      valor: 0,
    };
    grupo.baseImponible += base;
    grupos.set(tarifa.codigo, grupo);
    return { item, descuento, base, tarifa, valorIva };
  });

  const impuestos = [...grupos.values()].map((g) => ({
    ...g,
    baseImponible: redondear2(g.baseImponible),
    valor: redondear2((redondear2(g.baseImponible) * g.tarifa) / 100),
  }));
  return {
    lineas,
    impuestos,
    totalSinImpuestos: redondear2(totalSinImpuestos),
    totalDescuento: redondear2(totalDescuento),
    totalIva: redondear2(impuestos.reduce((acc, g) => acc + g.valor, 0)),
  };
}

export function nodoImpuestoDetalle(tarifa: (typeof TARIFAS_IVA)[TarifaIva], base: number, valorIva: number): NodoXml {
  return nodo("impuesto", [
    hoja("codigo", CODIGOS_IMPUESTO.iva),
    hoja("codigoPorcentaje", tarifa.codigo),
    hoja("tarifa", String(tarifa.tarifa)),
    hoja("baseImponible", dec2(base)),
    hoja("valor", dec2(valorIva)),
  ]);
}

/** Bloque infoTributaria común a todos los comprobantes. */
export function nodoInfoTributaria(ambiente: Ambiente, emisor: Emisor, claveAcceso: string, codDoc: string): NodoXml {
  return nodo("infoTributaria", [
    hoja("ambiente", AMBIENTES[ambiente]),
    hoja("tipoEmision", TIPO_EMISION_NORMAL),
    hoja("razonSocial", emisor.razonSocial),
    hoja("nombreComercial", emisor.nombreComercial),
    hoja("ruc", emisor.ruc.trim()),
    hoja("claveAcceso", claveAcceso),
    hoja("codDoc", codDoc),
    hoja("estab", claveAcceso.slice(24, 27)),
    hoja("ptoEmi", claveAcceso.slice(27, 30)),
    hoja("secuencial", claveAcceso.slice(30, 39)),
    hoja("dirMatriz", emisor.dirMatriz),
    hoja("agenteRetencion", emisor.agenteRetencion),
    hoja("contribuyenteRimpe", emisor.contribuyenteRimpe),
  ]);
}

/** Monto máximo de una factura a consumidor final (Decreto 586, noviembre de 2022). */
export const LIMITE_CONSUMIDOR_FINAL = 50;
/** Para contribuyentes RIMPE Negocio Popular el límite es mayor. */
export const LIMITE_CONSUMIDOR_FINAL_NEGOCIO_POPULAR = 200;

/** Falla si un texto obligatorio queda vacío después de limpiarlo. */
export function exigirTexto(valor: string | undefined, campo: string): void {
  if (!valor || limpiarTexto(valor) === "") throw new Error(`${campo}: no puede estar vacío`);
}

export const siNo = (v: boolean | undefined) => (v === undefined ? undefined : v ? "SI" : "NO");

/** Bloque infoAdicional (máx. 15 campos); undefined si no hay campos. */
export function nodoInfoAdicional(info: Record<string, string> | undefined): NodoXml | undefined {
  const campos = Object.entries(info ?? {});
  return campos.length > 0
    ? nodo(
        "infoAdicional",
        campos.map(([nombre, valor]) => ({ nombre: "campoAdicional", atributos: { nombre }, texto: valor })),
      )
    : undefined;
}

/** Construye el XML de una factura (versión 1.1.0) lista para firmar. */
export function construirFactura(datos: DatosFactura): ResultadoFactura {
  const advertencias: string[] = [];

  const rucEmisor = validarRuc(datos.emisor.ruc);
  if (!rucEmisor.valido) advertencias.push(`RUC del emisor: ${rucEmisor.mensaje}`);
  exigirTexto(datos.emisor.razonSocial, "Razón social del emisor");
  exigirTexto(datos.emisor.dirMatriz, "Dirección matriz del emisor");

  const { comprador } = datos;
  const avisoId = validarIdentificacionPorTipo(comprador.tipoIdentificacion, comprador.identificacion, "Comprador");
  if (avisoId) advertencias.push(avisoId);
  exigirTexto(comprador.razonSocial, "Razón social del comprador");

  const calculo = calcularItems(datos.items);
  const detalles: NodoXml[] = calculo.lineas.map(({ item, descuento, base, tarifa, valorIva }) =>
    nodo("detalle", [
      hoja("codigoPrincipal", item.codigoPrincipal),
      hoja("codigoAuxiliar", item.codigoAuxiliar),
      hoja("descripcion", item.descripcion),
      hoja("cantidad", dec6(item.cantidad)),
      hoja("precioUnitario", dec6(item.precioUnitario)),
      hoja("descuento", dec2(descuento)),
      hoja("precioTotalSinImpuesto", dec2(base)),
      nodo("impuestos", [nodoImpuestoDetalle(tarifa, base, valorIva)]),
    ]),
  );
  const { impuestos, totalSinImpuestos, totalDescuento, totalIva } = calculo;
  const propina = redondear2(datos.propina ?? 0);
  const importeTotal = redondear2(totalSinImpuestos + totalIva + propina);

  if (comprador.tipoIdentificacion === "consumidorFinal") {
    const negocioPopular = /NEGOCIO POPULAR/i.test(datos.emisor.contribuyenteRimpe ?? "");
    const limite = negocioPopular ? LIMITE_CONSUMIDOR_FINAL_NEGOCIO_POPULAR : LIMITE_CONSUMIDOR_FINAL;
    if (importeTotal > limite) {
      advertencias.push(
        `Factura a consumidor final por ${dec2(importeTotal)}: desde noviembre de 2022 el límite es USD ${limite}` +
          `${negocioPopular ? " para RIMPE Negocio Popular" : ""}. Identifica al comprador (cédula, RUC o pasaporte).`,
      );
    }
  }

  // Pagos
  const pagos = datos.pagos && datos.pagos.length > 0 ? datos.pagos : [{ formaPago: "sinSistemaFinanciero" as const }];
  if (pagos.length > 1 && pagos.some((p) => p.total === undefined)) {
    throw new Error("Con varios pagos, cada uno debe indicar su total");
  }
  const pagosResueltos = pagos.map((p) => ({ ...p, total: redondear2(p.total ?? importeTotal) }));
  const sumaPagos = redondear2(pagosResueltos.reduce((acc, p) => acc + p.total, 0));
  if (sumaPagos !== importeTotal) {
    advertencias.push(`La suma de pagos (${dec2(sumaPagos)}) no coincide con el importe total (${dec2(importeTotal)})`);
  }

  const claveAcceso = generarClaveAcceso({
    fechaEmision: datos.fechaEmision,
    tipoComprobante: "factura",
    ruc: datos.emisor.ruc,
    ambiente: datos.ambiente,
    establecimiento: datos.establecimiento,
    puntoEmision: datos.puntoEmision,
    secuencial: datos.secuencial,
    ...(datos.codigoNumerico ? { codigoNumerico: datos.codigoNumerico } : {}),
  });

  const { emisor } = datos;

  const raiz = nodo(
    "factura",
    [
      nodoInfoTributaria(datos.ambiente, emisor, claveAcceso, TIPOS_COMPROBANTE.factura),
      nodo("infoFactura", [
        hoja("fechaEmision", formatearFechaXml(datos.fechaEmision)),
        hoja("dirEstablecimiento", emisor.dirEstablecimiento),
        hoja("contribuyenteEspecial", emisor.contribuyenteEspecial),
        hoja("obligadoContabilidad", siNo(emisor.obligadoContabilidad)),
        hoja("tipoIdentificacionComprador", TIPOS_IDENTIFICACION[comprador.tipoIdentificacion]),
        hoja("razonSocialComprador", comprador.razonSocial),
        hoja("identificacionComprador", comprador.identificacion),
        hoja("direccionComprador", comprador.direccion),
        hoja("totalSinImpuestos", dec2(totalSinImpuestos)),
        hoja("totalDescuento", dec2(totalDescuento)),
        nodo(
          "totalConImpuestos",
          impuestos.map((g) =>
            nodo("totalImpuesto", [
              hoja("codigo", g.codigo),
              hoja("codigoPorcentaje", g.codigoPorcentaje),
              hoja("baseImponible", dec2(g.baseImponible)),
              hoja("valor", dec2(g.valor)),
            ]),
          ),
        ),
        hoja("propina", dec2(propina)),
        hoja("importeTotal", dec2(importeTotal)),
        hoja("moneda", "DOLAR"),
        nodo(
          "pagos",
          pagosResueltos.map((p) =>
            nodo("pago", [
              hoja("formaPago", FORMAS_PAGO[p.formaPago]),
              hoja("total", dec2(p.total)),
              hoja("plazo", p.plazo),
              hoja("unidadTiempo", p.unidadTiempo),
            ]),
          ),
        ),
      ]),
      nodo("detalles", detalles),
      nodoInfoAdicional(datos.infoAdicional),
    ],
    { id: "comprobante", version: "1.1.0" },
  );

  return {
    claveAcceso,
    xml: serializarXml(raiz),
    totales: { totalSinImpuestos, totalDescuento, impuestos, propina, importeTotal },
    advertencias,
  };
}
