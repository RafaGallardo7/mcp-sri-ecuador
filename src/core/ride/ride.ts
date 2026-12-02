import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { barrasCode128 } from "./code128.js";
import {
  leerComprobante,
  type ComprobanteLeido,
  type DetalleLeido,
  type FacturaLeida,
  type NotaCreditoLeida,
  type RetencionLeida,
  type SubtotalTarifa,
} from "./leerComprobante.js";

export interface OpcionesRide {
  /** Número de autorización. Si se omite, se usa el de la respuesta del SRI o la clave de acceso (esquema offline). */
  numeroAutorizacion?: string;
  /** Fecha y hora de autorización tal como la devuelve el SRI. */
  fechaAutorizacion?: string;
  /** Logo del emisor en PNG o JPG (bytes o base64, con o sin prefijo data:). */
  logo?: Uint8Array | string;
}

export interface ResultadoRide {
  pdf: Uint8Array;
  tipo: ComprobanteLeido["tipo"];
  claveAcceso: string;
  numero: string;
  paginas: number;
  advertencias: string[];
}

// Medidas en puntos (A4).
const ANCHO = 595.28;
const ALTO = 841.89;
const MARGEN = 28;
const UTIL = ANCHO - 2 * MARGEN;
const NEGRO = rgb(0, 0, 0);
const GRIS = rgb(0.45, 0.45, 0.45);
const FONDO = rgb(0.93, 0.93, 0.93);

/** Deja solo caracteres que las fuentes estándar de PDF (WinAnsi) pueden dibujar. */
export function textoSeguro(valor: string): string {
  return valor
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .split("")
    .map((c) => {
      const code = c.charCodeAt(0);
      if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || c === "€") return c;
      const base = c.normalize("NFD").replace(/[̀-ͯ]/g, "");
      return base.length === 1 && base.charCodeAt(0) <= 0x7e ? base : "?";
    })
    .join("");
}

const dinero = (n: number) => n.toFixed(2);

/** Formatea cantidades y precios sin ceros de sobra (máx. 6 decimales, mín. 2). */
function decimal(valor: string): string {
  const n = Number(valor);
  if (!Number.isFinite(n)) return valor;
  const s = n.toFixed(6).replace(/0+$/, "");
  const [entero, dec = ""] = s.split(".");
  return `${entero}.${dec.padEnd(2, "0")}`;
}

class Lienzo {
  page!: PDFPage;
  y = MARGEN;
  paginas = 0;

  constructor(
    readonly doc: PDFDocument,
    readonly normal: PDFFont,
    readonly negrita: PDFFont,
  ) {
    this.nuevaPagina();
  }

  nuevaPagina() {
    this.page = this.doc.addPage([ANCHO, ALTO]);
    this.y = MARGEN;
    this.paginas++;
  }

  /** Asegura `alto` puntos disponibles; si no hay, abre otra página. Devuelve true si cambió de página. */
  reservar(alto: number): boolean {
    if (this.y + alto > ALTO - MARGEN) {
      this.nuevaPagina();
      return true;
    }
    return false;
  }

  /** Veces que se intentó dibujar fuera del área imprimible (no debería ocurrir nunca). */
  desbordes = 0;

  texto(t: string, x: number, yTop: number, size = 8, bold = false, color = NEGRO) {
    if (yTop + size > ALTO - MARGEN + 0.5) this.desbordes++;
    this.page.drawText(textoSeguro(t), {
      x,
      y: ALTO - yTop - size,
      size,
      font: bold ? this.negrita : this.normal,
      color,
    });
  }

  textoDerecha(t: string, xDerecha: number, yTop: number, size = 8, bold = false) {
    const s = textoSeguro(t);
    const w = (bold ? this.negrita : this.normal).widthOfTextAtSize(s, size);
    this.texto(s, xDerecha - w, yTop, size, bold);
  }

  /** Corta el texto en líneas que caben en `ancho`. */
  lineas(t: string, ancho: number, size = 8, bold = false): string[] {
    const font = bold ? this.negrita : this.normal;
    const palabras = textoSeguro(t).split(" ").filter(Boolean);
    const res: string[] = [];
    let actual = "";
    for (const p of palabras) {
      let palabra = p;
      // Palabras más largas que el ancho (p. ej. correos o claves) se parten a la fuerza.
      while (font.widthOfTextAtSize(palabra, size) > ancho) {
        let i = palabra.length - 1;
        while (i > 1 && font.widthOfTextAtSize(palabra.slice(0, i), size) > ancho) i--;
        if (actual) {
          res.push(actual);
          actual = "";
        }
        res.push(palabra.slice(0, i));
        palabra = palabra.slice(i);
      }
      const candidato = actual ? `${actual} ${palabra}` : palabra;
      if (font.widthOfTextAtSize(candidato, size) <= ancho) actual = candidato;
      else {
        if (actual) res.push(actual);
        actual = palabra;
      }
    }
    if (actual) res.push(actual);
    return res.length > 0 ? res : [""];
  }

  caja(x: number, yTop: number, w: number, h: number, relleno = false) {
    if (yTop + h > ALTO - MARGEN + 0.5) this.desbordes++;
    this.page.drawRectangle({
      x,
      y: ALTO - yTop - h,
      width: w,
      height: h,
      borderColor: NEGRO,
      borderWidth: 0.6,
      ...(relleno ? { color: FONDO } : {}),
    });
  }

  linea(x1: number, yTop: number, x2: number) {
    this.page.drawLine({ start: { x: x1, y: ALTO - yTop }, end: { x: x2, y: ALTO - yTop }, thickness: 0.4, color: NEGRO });
  }

  barras(texto: string, x: number, yTop: number, ancho: number, alto: number) {
    const modulos = barrasCode128(texto);
    const total = modulos.reduce((a, b) => a + b, 0);
    const m = ancho / total;
    let cx = x;
    modulos.forEach((w, i) => {
      if (i % 2 === 0) this.page.drawRectangle({ x: cx, y: ALTO - yTop - alto, width: w * m, height: alto, color: NEGRO });
      cx += w * m;
    });
  }
}

async function cargarLogo(doc: PDFDocument, logo: Uint8Array | string): Promise<PDFImage> {
  const bytes =
    typeof logo === "string" ? Uint8Array.from(atob(logo.replace(/^data:[^,]+,/, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0)) : logo;
  const esPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const esJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (esPng) return doc.embedPng(bytes);
  if (esJpg) return doc.embedJpg(bytes);
  throw new Error("El logo debe ser PNG o JPG");
}

const TITULOS: Record<ComprobanteLeido["tipo"], string> = {
  factura: "FACTURA",
  notaCredito: "NOTA DE CRÉDITO",
  comprobanteRetencion: "COMPROBANTE DE RETENCIÓN",
};

/**
 * Genera el RIDE (representación impresa) de un comprobante electrónico a partir de su XML:
 * factura, nota de crédito o comprobante de retención (firmado, sin firmar o la respuesta de autorización).
 */
export async function generarRide(xml: string, opciones: OpcionesRide = {}): Promise<ResultadoRide> {
  return dibujarRide(leerComprobante(xml), opciones);
}

/** @deprecated Usa `generarRide`, que además admite notas de crédito y retenciones. */
export const generarRideFactura = generarRide;

export async function dibujarRide(c: ComprobanteLeido, opciones: OpcionesRide = {}): Promise<ResultadoRide> {
  const advertencias: string[] = [];
  const titulo = TITULOS[c.tipo];
  const doc = await PDFDocument.create();
  doc.setTitle(textoSeguro(`RIDE ${titulo.charAt(0)}${titulo.slice(1).toLowerCase()} ${c.numero}`));
  doc.setAuthor(textoSeguro(c.emisor.razonSocial));
  doc.setCreator("mcp-sri-ecuador");
  doc.setProducer("mcp-sri-ecuador (pdf-lib)");
  doc.setSubject(`Clave de acceso ${c.claveAcceso}`);

  const L = new Lienzo(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));

  const numeroAutorizacion = opciones.numeroAutorizacion ?? c.autorizacion?.numeroAutorizacion ?? c.claveAcceso;
  const fechaAutorizacion = opciones.fechaAutorizacion ?? c.autorizacion?.fechaAutorizacion;
  if (!fechaAutorizacion) advertencias.push("No se indicó la fecha de autorización: el RIDE la muestra vacía.");
  if (c.autorizacion?.estado && c.autorizacion.estado !== "AUTORIZADO") {
    advertencias.push(`El comprobante está en estado ${c.autorizacion.estado}, no AUTORIZADO.`);
  }

  await encabezado(L, c, titulo, numeroAutorizacion, fechaAutorizacion, opciones.logo, advertencias);

  if (c.ambiente === "pruebas") {
    L.texto("DOCUMENTO DE PRUEBA - SIN VALIDEZ TRIBUTARIA", MARGEN, L.y, 8, true, GRIS);
    L.y += 14;
  }

  if (c.tipo === "factura") cuerpoFactura(L, c);
  else if (c.tipo === "notaCredito") cuerpoNotaCredito(L, c);
  else cuerpoRetencion(L, c);

  if (L.desbordes > 0) advertencias.push(`Parte del contenido quedó fuera del área imprimible (${L.desbordes} elementos).`);

  // Pie de página en todas las hojas
  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    const pie = textoSeguro(`${titulo} ${c.numero} - Clave de acceso ${c.claveAcceso} - Página ${i + 1} de ${paginas.length}`);
    p.drawText(pie, { x: MARGEN, y: MARGEN / 2, size: 6.5, font: L.normal, color: GRIS });
  });

  return {
    pdf: await doc.save(),
    tipo: c.tipo,
    claveAcceso: c.claveAcceso,
    numero: c.numero,
    paginas: paginas.length,
    advertencias,
  };
}

// ---------------------------------------------------------------------------
// Secciones
// ---------------------------------------------------------------------------

async function encabezado(
  L: Lienzo,
  c: ComprobanteLeido,
  titulo: string,
  numeroAutorizacion: string,
  fechaAutorizacion: string | undefined,
  logo: OpcionesRide["logo"],
  advertencias: string[],
) {
  const colIzqW = 262;
  const colDerX = MARGEN + colIzqW + 10;
  const colDerW = UTIL - colIzqW - 10;
  const top = L.y;

  // Logo o nombre comercial grande
  let yIzq = top;
  if (logo) {
    try {
      const img = await cargarLogo(L.doc, logo);
      const escala = Math.min(colIzqW / img.width, 80 / img.height);
      const w = img.width * escala;
      const h = img.height * escala;
      L.page.drawImage(img, { x: MARGEN + (colIzqW - w) / 2, y: ALTO - top - h, width: w, height: h });
      yIzq += h + 8;
    } catch (e) {
      advertencias.push(`No se pudo usar el logo: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (yIzq === top) {
    for (const l of L.lineas(c.emisor.nombreComercial ?? c.emisor.razonSocial, colIzqW, 15, true).slice(0, 3)) {
      L.texto(l, MARGEN + 4, yIzq + 6, 15, true);
      yIzq += 19;
    }
    yIzq += 14;
  }

  // Caja del emisor
  const e = c.emisor;
  const filasEmisor: Array<[string, string | undefined]> = [
    ["", e.razonSocial],
    ["", e.nombreComercial && e.nombreComercial !== e.razonSocial ? e.nombreComercial : undefined],
    ["Dirección Matriz:", e.dirMatriz],
    ["Dirección Sucursal:", e.dirEstablecimiento],
    ["Contribuyente Especial Nro:", e.contribuyenteEspecial],
    ["OBLIGADO A LLEVAR CONTABILIDAD:", e.obligadoContabilidad],
    ["", e.contribuyenteRimpe],
    ["Agente de Retención Resolución No.:", e.agenteRetencion],
  ];
  const cajaEmisorTop = yIzq;
  let ye = cajaEmisorTop + 8;
  filasEmisor.forEach(([etiqueta, valor], i) => {
    if (!valor) return;
    if (!etiqueta) {
      for (const l of L.lineas(valor, colIzqW - 12, i === 0 ? 9 : 8, true)) {
        L.texto(l, MARGEN + 6, ye, i === 0 ? 9 : 8, true);
        ye += 12;
      }
    } else {
      L.texto(etiqueta, MARGEN + 6, ye, 7, true);
      ye += 10;
      for (const l of L.lineas(valor, colIzqW - 12, 8)) {
        L.texto(l, MARGEN + 6, ye, 8);
        ye += 10;
      }
    }
    ye += 2;
  });

  // Caja de autorización
  let yd = top + 8;
  const xd = colDerX + 8;
  const wd = colDerW - 16;
  L.texto(`R.U.C.: ${e.ruc}`, xd, yd, 11, true);
  yd += 18;
  for (const l of L.lineas(titulo, wd, 13, true)) {
    L.texto(l, xd, yd, 13, true);
    yd += 16;
  }
  yd += 2;
  L.texto(`No. ${c.numero}`, xd, yd, 10);
  yd += 18;
  L.texto("NÚMERO DE AUTORIZACIÓN", xd, yd, 8, true);
  yd += 11;
  for (const l of L.lineas(numeroAutorizacion, wd, 8)) {
    L.texto(l, xd, yd, 8);
    yd += 10;
  }
  yd += 4;
  L.texto("FECHA Y HORA DE AUTORIZACIÓN:", xd, yd, 7, true);
  L.texto(fechaAutorizacion ?? "", xd + 128, yd, 7);
  yd += 12;
  L.texto("AMBIENTE:", xd, yd, 7, true);
  L.texto(c.ambiente === "produccion" ? "PRODUCCIÓN" : "PRUEBAS", xd + 128, yd, 7);
  yd += 12;
  L.texto("EMISIÓN:", xd, yd, 7, true);
  L.texto(c.tipoEmision === "1" ? "NORMAL" : c.tipoEmision, xd + 128, yd, 7);
  yd += 14;
  L.texto("CLAVE DE ACCESO", xd, yd, 8, true);
  yd += 12;
  L.barras(c.claveAcceso, xd, yd, wd, 38);
  yd += 42;
  const anchoDig = L.normal.widthOfTextAtSize(c.claveAcceso, 6.5);
  L.texto(c.claveAcceso, xd + Math.max(0, (wd - anchoDig) / 2), yd, 6.5);
  yd += 14;

  const fondo = Math.max(ye + 4, yd);
  L.caja(MARGEN, cajaEmisorTop, colIzqW, fondo - cajaEmisorTop);
  L.caja(colDerX, top, colDerW, fondo - top);
  L.y = fondo + 10;
}

/** Recuadro de datos del comprador / sujeto retenido: filas con hasta dos pares etiqueta-valor. */
function cajaDatos(L: Lienzo, filas: Array<[string, string | undefined, string?, string?]>) {
  const top = L.y;
  let y = top + 7;
  const par = (etq: string, val: string, x: number, w: number, yy: number) => {
    L.texto(etq, x, yy, 7.5, true);
    const ew = L.negrita.widthOfTextAtSize(textoSeguro(etq), 7.5) + 4;
    const ls = L.lineas(val, w - ew, 7.5);
    ls.forEach((l, i) => L.texto(l, x + ew, yy + i * 10, 7.5));
    return ls.length * 10;
  };
  const mitad = UTIL * 0.62;
  for (const [e1, v1, e2, v2] of filas) {
    if (!v1 && !v2) continue;
    const ancho1 = e2 ? mitad - 10 : UTIL - 12;
    const h1 = v1 ? par(e1, v1, MARGEN + 6, ancho1, y) : 0;
    const h2 = e2 && v2 ? par(e2, v2, MARGEN + mitad, UTIL - mitad - 6, y) : 0;
    y += Math.max(h1, h2, 10) + 3;
  }
  L.caja(MARGEN, top, UTIL, y - top + 3);
  L.y = y + 12;
}

function tablaDetalle(L: Lienzo, detalles: DetalleLeido[]) {
  const columnas = [
    { t: "Cod. Principal", w: 62, a: "izq" as const },
    { t: "Cod. Auxiliar", w: 58, a: "izq" as const },
    { t: "Cant.", w: 44, a: "der" as const },
    { t: "Descripción", w: 0, a: "izq" as const },
    { t: "Precio Unitario", w: 62, a: "der" as const },
    { t: "Descuento", w: 50, a: "der" as const },
    { t: "Precio Total", w: 58, a: "der" as const },
  ];
  columnas[3]!.w = UTIL - columnas.reduce((a, c) => a + c.w, 0);
  const filas = detalles.map((d) => [
    d.codigoPrincipal,
    d.codigoAuxiliar ?? "",
    decimal(d.cantidad),
    d.descripcion,
    decimal(d.precioUnitario),
    dinero(Number(d.descuento)),
    dinero(Number(d.precioTotalSinImpuesto)),
  ]);
  tabla(L, columnas, filas);
}

/** Tabla con encabezado gris que se repite al cambiar de página. */
function tabla(L: Lienzo, columnas: Array<{ t: string; w: number; a: "izq" | "der" }>, filas: string[][]) {
  const xs: number[] = [];
  columnas.reduce((x, c) => (xs.push(x), x + c.w), MARGEN);

  const encabezadoTabla = () => {
    const altos = columnas.map((c) => Math.min(L.lineas(c.t, c.w - 6, 7, true).length, 3));
    const alto = Math.max(...altos) * 8 + 8;
    L.caja(MARGEN, L.y, UTIL, alto, true);
    columnas.forEach((c, i) => {
      const ls = L.lineas(c.t, c.w - 6, 7, true).slice(0, 3);
      ls.forEach((l, j) => {
        const y = L.y + (alto - ls.length * 8) / 2 + j * 8;
        if (c.a === "der") L.textoDerecha(l, xs[i]! + c.w - 3, y, 7, true);
        else L.texto(l, xs[i]! + 3, y, 7, true);
      });
    });
    L.y += alto;
  };
  encabezadoTabla();

  for (const fila of filas) {
    const celdas = fila.map((v, i) => L.lineas(v, columnas[i]!.w - 6, 7.5));
    const alto = Math.max(...celdas.map((c) => c.length)) * 9.5 + 6;
    if (L.reservar(alto + 4)) encabezadoTabla();
    L.caja(MARGEN, L.y, UTIL, alto);
    celdas.forEach((ls, i) => {
      ls.forEach((l, j) => {
        const y = L.y + 4 + j * 9.5;
        if (columnas[i]!.a === "der") L.textoDerecha(l, xs[i]! + columnas[i]!.w - 3, y, 7.5);
        else L.texto(l, xs[i]! + 3, y, 7.5);
      });
    });
    for (let i = 1; i < xs.length; i++) {
      L.page.drawLine({
        start: { x: xs[i]!, y: ALTO - L.y },
        end: { x: xs[i]!, y: ALTO - L.y - alto },
        thickness: 0.4,
        color: NEGRO,
      });
    }
    L.y += alto;
  }
  L.y += 12;
}

const ANCHO_TOTALES = 210;

/** Filas de subtotales por tarifa de IVA comunes a factura y nota de crédito. */
function filasSubtotales(subtotales: SubtotalTarifa[], totalSinImpuestos: number, totalDescuento: number, ice: number) {
  const suma = (filtro: (s: SubtotalTarifa) => boolean) => subtotales.filter(filtro).reduce((a, s) => a + s.base, 0);
  const conIva = subtotales.filter((s) => s.tarifa > 0);
  const filas: Array<[string, number, boolean?]> = [
    ...(conIva.length > 0 ? conIva.map((s) => [`SUBTOTAL ${s.nombre}`, s.base] as [string, number]) : [["SUBTOTAL 15%", 0] as [string, number]]),
    ["SUBTOTAL 0%", suma((s) => s.nombre === "0%")],
    ["SUBTOTAL NO OBJETO DE IVA", suma((s) => s.nombre === "No objeto de impuesto")],
    ["SUBTOTAL EXENTO DE IVA", suma((s) => s.nombre === "Exento de IVA")],
    ["SUBTOTAL SIN IMPUESTOS", totalSinImpuestos],
    ["TOTAL DESCUENTO", totalDescuento],
    ["ICE", ice],
  ];
  const iva: Array<[string, number]> =
    conIva.length > 0
      ? conIva.map((s) => [`IVA ${s.nombre}`, s.valor] as [string, number])
      : [["IVA 15%", subtotales.reduce((a, s) => a + s.valor, 0)]];
  return { filas, iva };
}

/**
 * Bloque inferior: totales a la derecha; información adicional y, opcionalmente, formas de pago
 * a la izquierda. La columna izquierda se dibuja fila por fila y continúa en otra página si no cabe.
 */
function bloqueFinal(
  L: Lienzo,
  infoAdicional: Array<{ nombre: string; valor: string }>,
  filasTotales: Array<[string, number, boolean?]>,
  pagos?: FacturaLeida["pagos"],
) {
  const xTot = MARGEN + UTIL - ANCHO_TOTALES;
  const anchoIzq = filasTotales.length > 0 ? UTIL - ANCHO_TOTALES - 12 : UTIL;
  const filaTot = 13;
  const altoTot = filasTotales.length * filaTot;

  // Los totales van juntos: si no caben en lo que queda de la página, todo el bloque empieza en la siguiente.
  L.reservar(altoTot);
  const bloqueTop = L.y;
  const paginaTotales = L.paginas;
  filasTotales.forEach(([etq, valor, fuerte], i) => {
    const y = bloqueTop + i * filaTot;
    L.caja(xTot, y, ANCHO_TOTALES - 62, filaTot, Boolean(fuerte));
    L.caja(xTot + ANCHO_TOTALES - 62, y, 62, filaTot, Boolean(fuerte));
    L.texto(etq, xTot + 4, y + 3, 7.5, Boolean(fuerte));
    L.textoDerecha(dinero(valor), xTot + ANCHO_TOTALES - 4, y + 3, 7.5, Boolean(fuerte));
  });

  // Columna izquierda, fila por fila.
  const fila = (alto: number, dibujar: (y: number) => void) => {
    L.reservar(alto);
    dibujar(L.y);
    L.y += alto;
  };

  if (infoAdicional.length > 0) {
    fila(18, (y) => {
      L.caja(MARGEN, y, anchoIzq, 18, true);
      L.texto("Información Adicional", MARGEN + 6, y + 5, 8, true);
    });
    const anchoNombre = 104;
    for (const { nombre, valor } of infoAdicional) {
      const nombres = L.lineas(nombre, anchoNombre - 8, 7.5, true);
      const valores = L.lineas(valor, anchoIzq - anchoNombre - 8, 7.5);
      const alto = Math.max(nombres.length, valores.length) * 9.5 + 5;
      fila(alto, (y) => {
        L.caja(MARGEN, y, anchoIzq, alto);
        nombres.forEach((l, j) => L.texto(l, MARGEN + 6, y + 3 + j * 9.5, 7.5, true));
        valores.forEach((l, j) => L.texto(l, MARGEN + anchoNombre, y + 3 + j * 9.5, 7.5));
      });
    }
    L.y += 10;
  }

  if (pagos && pagos.length > 0) {
    const wValor = 60;
    const encabezado = (y: number) => {
      L.caja(MARGEN, y, anchoIzq - wValor, 16, true);
      L.caja(MARGEN + anchoIzq - wValor, y, wValor, 16, true);
      L.texto("Forma de pago", MARGEN + 6, y + 4, 7.5, true);
      L.textoDerecha("Valor", MARGEN + anchoIzq - 4, y + 4, 7.5, true);
    };
    fila(16, encabezado);
    for (const p of pagos) {
      const plazo = p.plazo ? ` (${p.plazo} ${p.unidadTiempo ?? ""})`.trimEnd() : "";
      const lineas = L.lineas(`${p.formaPago} - ${p.descripcion}${plazo}`, anchoIzq - wValor - 12, 7);
      const alto = lineas.length * 9 + 4;
      const pagina = L.paginas;
      L.reservar(alto);
      if (L.paginas !== pagina) {
        // En la página nueva se repite el encabezado de la tabla.
        encabezado(L.y);
        L.y += 16;
      }
      L.caja(MARGEN, L.y, anchoIzq - wValor, alto);
      L.caja(MARGEN + anchoIzq - wValor, L.y, wValor, alto);
      lineas.forEach((l, j) => L.texto(l, MARGEN + 6, L.y + 3 + j * 9, 7));
      L.textoDerecha(dinero(p.total), MARGEN + anchoIzq - 4, L.y + 3, 7.5);
      L.y += alto;
    }
  }

  // Si la columna izquierda siguió en otra página, los totales ya quedaron atrás.
  const finTotales = L.paginas === paginaTotales ? bloqueTop + altoTot : 0;
  L.y = Math.max(L.y, finTotales) + 12;
}

// ---------------------------------------------------------------------------
// Cuerpos por tipo de comprobante
// ---------------------------------------------------------------------------

function cuerpoFactura(L: Lienzo, f: FacturaLeida) {
  cajaDatos(L, [
    ["Razón Social / Nombres y Apellidos:", f.comprador.razonSocial, "Identificación:", f.comprador.identificacion],
    ["Fecha Emisión:", f.fechaEmision, "Guía de Remisión:", f.guiaRemision],
    ["Dirección:", f.comprador.direccion],
  ]);
  tablaDetalle(L, f.detalles);
  const t = f.totales;
  const { filas, iva } = filasSubtotales(t.subtotalesPorTarifa, t.totalSinImpuestos, t.totalDescuento, t.ice);
  bloqueFinal(
    L,
    f.infoAdicional,
    [...filas, ...iva, ["IRBPNR", t.irbpnr], ["PROPINA", t.propina], ["VALOR TOTAL", t.importeTotal, true]],
    f.pagos,
  );
}

function cuerpoNotaCredito(L: Lienzo, n: NotaCreditoLeida) {
  cajaDatos(L, [
    ["Razón Social / Nombres y Apellidos:", n.comprador.razonSocial, "Identificación:", n.comprador.identificacion],
    ["Fecha Emisión:", n.fechaEmision],
    ["Comprobante que se modifica:", `${n.documentoModificado.nombre} ${n.documentoModificado.numero}`],
    ["Fecha Emisión (Comprobante a modificar):", n.documentoModificado.fechaEmision],
    ["Razón de Modificación:", n.motivo],
  ]);
  tablaDetalle(L, n.detalles);
  const t = n.totales;
  const { filas, iva } = filasSubtotales(t.subtotalesPorTarifa, t.totalSinImpuestos, t.totalDescuento, t.ice);
  bloqueFinal(L, n.infoAdicional, [...filas, ...iva, ["VALOR TOTAL", t.valorModificacion, true]]);
}

function cuerpoRetencion(L: Lienzo, r: RetencionLeida) {
  cajaDatos(L, [
    ["Razón Social / Nombres y Apellidos:", r.sujetoRetenido.razonSocial, "Identificación:", r.sujetoRetenido.identificacion],
    ["Fecha Emisión:", r.fechaEmision, "Ejercicio Fiscal:", r.periodoFiscal],
  ]);
  const columnas = [
    { t: "Comprobante", w: 78, a: "izq" as const },
    { t: "Número", w: 88, a: "izq" as const },
    { t: "Fecha Emisión", w: 58, a: "izq" as const },
    { t: "Ejercicio Fiscal", w: 52, a: "izq" as const },
    { t: "Base Imponible para la Retención", w: 75, a: "der" as const },
    { t: "Impuesto", w: 48, a: "izq" as const },
    { t: "Código", w: 40, a: "izq" as const },
    { t: "Porcentaje Retención", w: 0, a: "der" as const },
    { t: "Valor Retenido", w: 58, a: "der" as const },
  ];
  columnas[7]!.w = UTIL - columnas.reduce((a, c) => a + c.w, 0);
  tabla(
    L,
    columnas,
    r.retenciones.map((x) => [
      x.comprobante,
      x.numero,
      x.fechaEmision,
      r.periodoFiscal,
      dinero(x.baseImponible),
      x.impuesto,
      x.codigoRetencion,
      `${Number(x.porcentaje.toFixed(2))}%`,
      dinero(x.valorRetenido),
    ]),
  );
  const porImpuesto = new Map<string, number>();
  for (const x of r.retenciones) porImpuesto.set(x.impuesto, (porImpuesto.get(x.impuesto) ?? 0) + x.valorRetenido);
  bloqueFinal(L, r.infoAdicional, [
    ...[...porImpuesto].map(([imp, v]) => [`TOTAL RETENIDO ${imp}`, v] as [string, number]),
    ["VALOR TOTAL RETENIDO", r.totalRetenido, true],
  ]);
}
