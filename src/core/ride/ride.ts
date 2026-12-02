import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { barrasCode128 } from "./code128.js";
import { leerFactura, type FacturaLeida } from "./leerFactura.js";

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

  texto(t: string, x: number, yTop: number, size = 8, bold = false, color = NEGRO) {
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

/** Genera el RIDE (representación impresa) de una factura electrónica a partir de su XML. */
export async function generarRideFactura(xml: string, opciones: OpcionesRide = {}): Promise<ResultadoRide> {
  return dibujarRide(leerFactura(xml), opciones);
}

export async function dibujarRide(f: FacturaLeida, opciones: OpcionesRide = {}): Promise<ResultadoRide> {
  const advertencias: string[] = [];
  const doc = await PDFDocument.create();
  doc.setTitle(`RIDE Factura ${f.numero}`);
  doc.setAuthor(textoSeguro(f.emisor.razonSocial));
  doc.setCreator("mcp-sri-ecuador");
  doc.setProducer("mcp-sri-ecuador (pdf-lib)");
  doc.setSubject(`Clave de acceso ${f.claveAcceso}`);

  const L = new Lienzo(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));

  const numeroAutorizacion = opciones.numeroAutorizacion ?? f.autorizacion?.numeroAutorizacion ?? f.claveAcceso;
  const fechaAutorizacion = opciones.fechaAutorizacion ?? f.autorizacion?.fechaAutorizacion;
  if (!fechaAutorizacion) advertencias.push("No se indicó la fecha de autorización: el RIDE la muestra vacía.");
  if (f.autorizacion?.estado && f.autorizacion.estado !== "AUTORIZADO") {
    advertencias.push(`El comprobante está en estado ${f.autorizacion.estado}, no AUTORIZADO.`);
  }

  // ---------- Encabezado: emisor (izq.) y autorización (der.) ----------
  const colIzqW = 262;
  const colDerX = MARGEN + colIzqW + 10;
  const colDerW = UTIL - colIzqW - 10;
  const top = L.y;

  // Logo o nombre comercial grande
  let yIzq = top;
  if (opciones.logo) {
    try {
      const img = await cargarLogo(doc, opciones.logo);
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
    for (const l of L.lineas(f.emisor.nombreComercial ?? f.emisor.razonSocial, colIzqW, 15, true).slice(0, 3)) {
      L.texto(l, MARGEN + 4, yIzq + 6, 15, true);
      yIzq += 19;
    }
    yIzq += 14;
  }

  // Caja del emisor
  const filasEmisor: Array<[string, string | undefined]> = [
    ["", f.emisor.razonSocial],
    ["", f.emisor.nombreComercial && f.emisor.nombreComercial !== f.emisor.razonSocial ? f.emisor.nombreComercial : undefined],
    ["Dirección Matriz:", f.emisor.dirMatriz],
    ["Dirección Sucursal:", f.emisor.dirEstablecimiento],
    ["Contribuyente Especial Nro:", f.emisor.contribuyenteEspecial],
    ["OBLIGADO A LLEVAR CONTABILIDAD:", f.emisor.obligadoContabilidad],
    ["", f.emisor.contribuyenteRimpe],
    ["Agente de Retención Resolución No.:", f.emisor.agenteRetencion],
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
  L.texto(`R.U.C.: ${f.emisor.ruc}`, xd, yd, 11, true);
  yd += 18;
  L.texto("FACTURA", xd, yd, 13, true);
  yd += 18;
  L.texto(`No. ${f.numero}`, xd, yd, 10);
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
  L.texto(f.ambiente === "produccion" ? "PRODUCCIÓN" : "PRUEBAS", xd + 128, yd, 7);
  yd += 12;
  L.texto("EMISIÓN:", xd, yd, 7, true);
  L.texto(f.tipoEmision === "1" ? "NORMAL" : f.tipoEmision, xd + 128, yd, 7);
  yd += 14;
  L.texto("CLAVE DE ACCESO", xd, yd, 8, true);
  yd += 12;
  L.barras(f.claveAcceso, xd, yd, wd, 38);
  yd += 42;
  const digitos = f.claveAcceso;
  const anchoDig = L.normal.widthOfTextAtSize(digitos, 6.5);
  L.texto(digitos, xd + Math.max(0, (wd - anchoDig) / 2), yd, 6.5);
  yd += 14;

  const altoCabecera = Math.max(ye - cajaEmisorTop + 4, 0);
  L.caja(MARGEN, cajaEmisorTop, colIzqW, Math.max(altoCabecera, yd - cajaEmisorTop));
  L.caja(colDerX, top, colDerW, Math.max(yd - top, ye + 4 - top));
  L.y = Math.max(ye + 4, yd) + 10;

  if (f.ambiente === "pruebas") {
    L.texto("DOCUMENTO DE PRUEBA - SIN VALIDEZ TRIBUTARIA", MARGEN, L.y, 8, true, GRIS);
    L.y += 14;
  }

  // ---------- Comprador ----------
  const compTop = L.y;
  let yc = compTop + 7;
  const filaComp = (etq: string, val: string, x: number, w: number, y: number) => {
    L.texto(etq, x, y, 7.5, true);
    const ew = L.negrita.widthOfTextAtSize(textoSeguro(etq), 7.5) + 4;
    const ls = L.lineas(val, w - ew, 7.5);
    ls.forEach((l, i) => L.texto(l, x + ew, y + i * 10, 7.5));
    return ls.length * 10;
  };
  const mitad = UTIL * 0.62;
  const h1 = filaComp("Razón Social / Nombres y Apellidos:", f.comprador.razonSocial, MARGEN + 6, mitad - 10, yc);
  filaComp("Identificación:", f.comprador.identificacion, MARGEN + mitad, UTIL - mitad - 6, yc);
  yc += Math.max(h1, 10) + 3;
  filaComp("Fecha Emisión:", f.fechaEmision, MARGEN + 6, mitad - 10, yc);
  if (f.guiaRemision) filaComp("Guía de Remisión:", f.guiaRemision, MARGEN + mitad, UTIL - mitad - 6, yc);
  yc += 13;
  if (f.comprador.direccion) yc += filaComp("Dirección:", f.comprador.direccion, MARGEN + 6, UTIL - 12, yc) + 3;
  L.caja(MARGEN, compTop, UTIL, yc - compTop + 3);
  L.y = yc + 12;

  // ---------- Detalle ----------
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
  const xs: number[] = [];
  columnas.reduce((x, c) => (xs.push(x), x + c.w), MARGEN);

  const encabezadoTabla = () => {
    L.caja(MARGEN, L.y, UTIL, 18, true);
    columnas.forEach((c, i) => {
      const ls = L.lineas(c.t, c.w - 6, 7, true);
      ls.slice(0, 2).forEach((l, j) => L.texto(l, xs[i]! + 3, L.y + (ls.length > 1 ? 2 : 6) + j * 8, 7, true));
    });
    L.y += 18;
  };
  encabezadoTabla();

  for (const d of f.detalles) {
    const celdas = [
      d.codigoPrincipal,
      d.codigoAuxiliar ?? "",
      decimal(d.cantidad),
      d.descripcion,
      decimal(d.precioUnitario),
      dinero(Number(d.descuento)),
      dinero(Number(d.precioTotalSinImpuesto)),
    ].map((v, i) => L.lineas(v, columnas[i]!.w - 6, 7.5));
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

  // ---------- Totales (der.) e información adicional + pagos (izq.) ----------
  const t = f.totales;
  const totalIva = t.subtotalesPorTarifa.reduce((a, s) => a + s.valor, 0);
  const subtotal = (filtro: (s: { tarifa: number; nombre: string }) => boolean) =>
    t.subtotalesPorTarifa.filter(filtro).reduce((a, s) => a + s.base, 0);
  const tarifasConIva = t.subtotalesPorTarifa.filter((s) => s.tarifa > 0);
  const filasTotales: Array<[string, number, boolean?]> = [
    ...(tarifasConIva.length > 0
      ? tarifasConIva.map((s) => [`SUBTOTAL ${s.nombre}`, s.base] as [string, number])
      : [["SUBTOTAL 15%", 0] as [string, number]]),
    ["SUBTOTAL 0%", subtotal((s) => s.nombre === "0%")],
    ["SUBTOTAL NO OBJETO DE IVA", subtotal((s) => s.nombre === "No objeto de impuesto")],
    ["SUBTOTAL EXENTO DE IVA", subtotal((s) => s.nombre === "Exento de IVA")],
    ["SUBTOTAL SIN IMPUESTOS", t.totalSinImpuestos],
    ["TOTAL DESCUENTO", t.totalDescuento],
    ["ICE", t.ice],
    ...(tarifasConIva.length > 0
      ? tarifasConIva.map((s) => [`IVA ${s.nombre}`, s.valor] as [string, number])
      : [["IVA 15%", totalIva] as [string, number]]),
    ["IRBPNR", t.irbpnr],
    ["PROPINA", t.propina],
    ["VALOR TOTAL", t.importeTotal, true],
  ];

  const anchoTot = 210;
  const xTot = MARGEN + UTIL - anchoTot;
  const anchoIzq = UTIL - anchoTot - 12;
  const filaTot = 13;

  // Alto de la información adicional para saber si cabe todo junto
  const lineasInfo = f.infoAdicional.map(({ nombre, valor }) => ({
    nombre,
    ls: L.lineas(valor, anchoIzq - 110, 7.5),
  }));
  const altoInfo = lineasInfo.length > 0 ? 20 + lineasInfo.reduce((a, i) => a + i.ls.length * 9.5 + 2, 0) : 0;
  const altoPagos = 18 + f.pagos.length * 13 + 6;
  const altoTot = filasTotales.length * filaTot;
  L.reservar(Math.max(altoTot, altoInfo + altoPagos + 10));

  const bloqueTop = L.y;
  filasTotales.forEach(([etq, valor, fuerte], i) => {
    const y = bloqueTop + i * filaTot;
    L.caja(xTot, y, anchoTot - 62, filaTot, Boolean(fuerte));
    L.caja(xTot + anchoTot - 62, y, 62, filaTot, Boolean(fuerte));
    L.texto(etq, xTot + 4, y + 3, 7.5, Boolean(fuerte));
    L.textoDerecha(dinero(valor), xTot + anchoTot - 4, y + 3, 7.5, Boolean(fuerte));
  });

  let yi = bloqueTop;
  if (lineasInfo.length > 0) {
    L.caja(MARGEN, yi, anchoIzq, altoInfo);
    L.texto("Información Adicional", MARGEN + 6, yi + 6, 8, true);
    let y = yi + 20;
    for (const { nombre, ls } of lineasInfo) {
      L.texto(nombre, MARGEN + 6, y, 7.5, true);
      ls.forEach((l, j) => L.texto(l, MARGEN + 110, y + j * 9.5, 7.5));
      y += ls.length * 9.5 + 2;
    }
    yi += altoInfo + 10;
  }

  // Formas de pago
  if (f.pagos.length > 0) {
    const wValor = 60;
    L.caja(MARGEN, yi, anchoIzq - wValor, 16, true);
    L.caja(MARGEN + anchoIzq - wValor, yi, wValor, 16, true);
    L.texto("Forma de pago", MARGEN + 6, yi + 4, 7.5, true);
    L.textoDerecha("Valor", MARGEN + anchoIzq - 4, yi + 4, 7.5, true);
    yi += 16;
    for (const p of f.pagos) {
      const plazo = p.plazo ? ` (${p.plazo} ${p.unidadTiempo ?? ""})`.trimEnd() : "";
      L.caja(MARGEN, yi, anchoIzq - wValor, 13);
      L.caja(MARGEN + anchoIzq - wValor, yi, wValor, 13);
      L.texto(`${p.formaPago} - ${p.descripcion}${plazo}`, MARGEN + 6, yi + 3, 7);
      L.textoDerecha(dinero(p.total), MARGEN + anchoIzq - 4, yi + 3, 7.5);
      yi += 13;
    }
  }
  L.y = Math.max(yi, bloqueTop + altoTot) + 12;

  // Pie de página en todas las hojas
  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    const pie = textoSeguro(`Factura ${f.numero} - Clave de acceso ${f.claveAcceso} - Página ${i + 1} de ${paginas.length}`);
    p.drawText(pie, { x: MARGEN, y: MARGEN / 2, size: 6.5, font: L.normal, color: GRIS });
  });

  return {
    pdf: await doc.save(),
    claveAcceso: f.claveAcceso,
    numero: f.numero,
    paginas: paginas.length,
    advertencias,
  };
}
