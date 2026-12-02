import { TIPOS_COMPROBANTE, TIPOS_IDENTIFICACION, type Ambiente, type TipoComprobante } from "./catalogos.js";
import { formatearFechaXml, generarClaveAcceso } from "./claveAcceso.js";
import {
  calcularItems,
  dec2,
  dec6,
  exigirTexto,
  nodoImpuestoDetalle,
  nodoInfoAdicional,
  nodoInfoTributaria,
  siNo,
  type Comprador,
  type Emisor,
  type ItemFactura,
  type TotalImpuesto,
} from "./factura.js";
import { validarIdentificacionPorTipo, validarRuc } from "./identificacion.js";
import { hoja, limpiarTexto, nodo, serializarXml, type NodoXml } from "./xml.js";

export interface DocumentoModificado {
  /** Tipo del comprobante que se modifica. Por defecto: factura. */
  tipo?: TipoComprobante;
  /** Número del comprobante modificado: 001-001-000000123. */
  numero: string;
  /** Fecha de emisión del comprobante modificado (aaaa-mm-dd o dd/mm/aaaa). */
  fechaEmision: Date | string;
}

export interface DatosNotaCredito {
  ambiente: Ambiente;
  fechaEmision: Date | string;
  establecimiento: string;
  puntoEmision: string;
  secuencial: string | number;
  codigoNumerico?: string;
  emisor: Emisor;
  comprador: Comprador;
  documentoModificado: DocumentoModificado;
  /** Razón de la nota de crédito (devolución, descuento, anulación…), hasta 300 caracteres. */
  motivo: string;
  /** Ítems que se devuelven o rebajan, con sus valores sin IVA. */
  items: ItemFactura[];
  infoAdicional?: Record<string, string>;
}

export interface ResultadoNotaCredito {
  claveAcceso: string;
  xml: string;
  totales: {
    totalSinImpuestos: number;
    impuestos: TotalImpuesto[];
    /** Valor total de la nota de crédito, IVA incluido. */
    valorModificacion: number;
  };
  advertencias: string[];
}

/** Normaliza 001-001-000000123 (acepta también 001001000000123). */
export function normalizarNumeroComprobante(numero: string): string {
  const limpio = numero.replace(/\s+/g, "");
  const m = /^(\d{3})-?(\d{3})-?(\d{1,9})$/.exec(limpio);
  if (!m) throw new Error(`Número de comprobante inválido: "${numero}". Formato esperado: 001-001-000000123`);
  return `${m[1]}-${m[2]}-${m[3]!.padStart(9, "0")}`;
}

/** Construye el XML de una nota de crédito (versión 1.1.0) lista para firmar. */
export function construirNotaCredito(datos: DatosNotaCredito): ResultadoNotaCredito {
  const advertencias: string[] = [];

  const rucEmisor = validarRuc(datos.emisor.ruc);
  if (!rucEmisor.valido) advertencias.push(`RUC del emisor: ${rucEmisor.mensaje}`);

  const { comprador } = datos;
  if (comprador.tipoIdentificacion === "consumidorFinal") {
    throw new Error("Una nota de crédito no se puede emitir a consumidor final: identifica al comprador (cédula, RUC o pasaporte)");
  }
  const avisoId = validarIdentificacionPorTipo(comprador.tipoIdentificacion, comprador.identificacion, "Comprador");
  if (avisoId) advertencias.push(avisoId);
  exigirTexto(comprador.razonSocial, "Razón social del comprador");
  exigirTexto(datos.emisor.razonSocial, "Razón social del emisor");
  exigirTexto(datos.emisor.dirMatriz, "Dirección matriz del emisor");

  const motivo = limpiarTexto(datos.motivo);
  if (motivo.length === 0) throw new Error("Indica el motivo de la nota de crédito");
  if (motivo.length > 300) throw new Error("El motivo admite hasta 300 caracteres");

  const doc = datos.documentoModificado;
  const numDocModificado = normalizarNumeroComprobante(doc.numero);
  const tipoModificado = doc.tipo ?? "factura";

  const calculo = calcularItems(datos.items);
  const detalles: NodoXml[] = calculo.lineas.map(({ item, descuento, base, tarifa, valorIva }) =>
    nodo("detalle", [
      hoja("codigoInterno", item.codigoPrincipal),
      hoja("codigoAdicional", item.codigoAuxiliar),
      hoja("descripcion", item.descripcion),
      hoja("cantidad", dec6(item.cantidad)),
      hoja("precioUnitario", dec6(item.precioUnitario)),
      hoja("descuento", dec2(descuento)),
      hoja("precioTotalSinImpuesto", dec2(base)),
      nodo("impuestos", [nodoImpuestoDetalle(tarifa, base, valorIva)]),
    ]),
  );
  const { impuestos, totalSinImpuestos, totalIva } = calculo;
  const valorModificacion = Number(dec2(totalSinImpuestos + totalIva));

  const claveAcceso = generarClaveAcceso({
    fechaEmision: datos.fechaEmision,
    tipoComprobante: "notaCredito",
    ruc: datos.emisor.ruc,
    ambiente: datos.ambiente,
    establecimiento: datos.establecimiento,
    puntoEmision: datos.puntoEmision,
    secuencial: datos.secuencial,
    ...(datos.codigoNumerico ? { codigoNumerico: datos.codigoNumerico } : {}),
  });

  const { emisor } = datos;
  const raiz = nodo(
    "notaCredito",
    [
      nodoInfoTributaria(datos.ambiente, emisor, claveAcceso, TIPOS_COMPROBANTE.notaCredito),
      nodo("infoNotaCredito", [
        hoja("fechaEmision", formatearFechaXml(datos.fechaEmision)),
        hoja("dirEstablecimiento", emisor.dirEstablecimiento),
        hoja("tipoIdentificacionComprador", TIPOS_IDENTIFICACION[comprador.tipoIdentificacion]),
        hoja("razonSocialComprador", comprador.razonSocial),
        hoja("identificacionComprador", comprador.identificacion),
        hoja("contribuyenteEspecial", emisor.contribuyenteEspecial),
        hoja("obligadoContabilidad", siNo(emisor.obligadoContabilidad)),
        hoja("codDocModificado", TIPOS_COMPROBANTE[tipoModificado]),
        hoja("numDocModificado", numDocModificado),
        hoja("fechaEmisionDocSustento", formatearFechaXml(doc.fechaEmision)),
        hoja("totalSinImpuestos", dec2(totalSinImpuestos)),
        hoja("valorModificacion", dec2(valorModificacion)),
        hoja("moneda", "DOLAR"),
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
        hoja("motivo", motivo),
      ]),
      nodo("detalles", detalles),
      nodoInfoAdicional(datos.infoAdicional),
    ],
    { id: "comprobante", version: "1.1.0" },
  );

  return {
    claveAcceso,
    xml: serializarXml(raiz),
    totales: { totalSinImpuestos, impuestos, valorModificacion },
    advertencias,
  };
}
