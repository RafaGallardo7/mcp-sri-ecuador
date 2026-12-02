import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PDFDocument } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { guardarPdf } from "../src/core/archivos.js";
import { construirFactura, type DatosFactura } from "../src/core/factura.js";
import { cargarCertificado, firmarComprobante } from "../src/core/firma.js";
import { barrasCode128, codificarCode128 } from "../src/core/ride/code128.js";
import { leerFactura } from "../src/core/ride/leerFactura.js";
import { generarRideFactura, textoSeguro } from "../src/core/ride/ride.js";
import { crearServidor } from "../src/server.js";
import { generarP12Prueba } from "./helpers/certificado.js";

// PNG de 1×1 px (rojo) para probar el logo.
const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

function datos(extra: Partial<DatosFactura> = {}): DatosFactura {
  return {
    ambiente: "pruebas",
    fechaEmision: "2026-12-01",
    establecimiento: "001",
    puntoEmision: "002",
    secuencial: 123,
    codigoNumerico: "12345678",
    emisor: {
      ruc: "1792146739001",
      razonSocial: "EMPRESA DE PRUEBA S.A.",
      nombreComercial: "Prueba & Cía",
      dirMatriz: "Av. Remigio Crespo, Cuenca",
      obligadoContabilidad: true,
      contribuyenteRimpe: "CONTRIBUYENTE RÉGIMEN RIMPE",
    },
    comprador: { tipoIdentificacion: "cedula", identificacion: "1710034065", razonSocial: "Juan Pérez Ñáñez", direccion: "Calle Larga" },
    items: [
      { codigoPrincipal: "P1", descripcion: "Servicio premium", cantidad: 2, precioUnitario: 50, tarifaIva: "15" },
      { codigoPrincipal: "L1", descripcion: "Libro", cantidad: 1, precioUnitario: 10, descuento: 1, tarifaIva: "0" },
    ],
    pagos: [{ formaPago: "tarjetaCredito" }],
    infoAdicional: { Email: "juan@example.com" },
    ...extra,
  };
}

/** Decodifica las barras de vuelta a texto (prueba de ida y vuelta independiente del codificador). */
function decodificar(modulos: number[]): string {
  const PATRONES: string[] = [];
  // Reconstruye la tabla codificando cada valor por separado a partir de un dígito conocido.
  for (let v = 0; v < 100; v++) {
    const barras = barrasCode128(String(v).padStart(2, "0"));
    PATRONES[v] = barras.slice(6, 12).join("");
  }
  const simbolos: string[] = [];
  for (let i = 0; i + 6 <= modulos.length; i += 6) simbolos.push(modulos.slice(i, i + 6).join(""));
  // simbolos[0] = inicio, último = checksum + parada (7 anchos, desalineado), así que tomamos los del medio.
  const valores = simbolos.slice(1, -2).map((s) => PATRONES.indexOf(s));
  return valores.map((v) => String(v).padStart(2, "0")).join("");
}

describe("Code 128", () => {
  it("calcula el dígito de control del subconjunto C", () => {
    // 105 (inicio C) + 12·1 + 34·2 = 185 → 185 mod 103 = 82
    expect(codificarCode128("1234")).toEqual([105, 12, 34, 82, 106]);
  });

  it("con cantidad impar de dígitos empieza en B y cambia a C", () => {
    const v = codificarCode128("12345");
    expect(v.slice(0, 3)).toEqual([104, 17, 99]);
    expect(v.slice(3, 5)).toEqual([23, 45]);
  });

  it("cada símbolo mide 11 módulos y la parada 13", () => {
    const clave = "0112202601179214673900120010020000001231234567818";
    const valores = codificarCode128(clave);
    const total = barrasCode128(clave).reduce((a, b) => a + b, 0);
    expect(total).toBe((valores.length - 1) * 11 + 13);
  });

  it("las barras se decodifican de vuelta al mismo número", () => {
    const pares = "11223344556677889900";
    expect(decodificar(barrasCode128(pares))).toBe(pares);
  });

  it("rechaza caracteres fuera de Code 128 B", () => {
    expect(() => codificarCode128("ñ")).toThrow(/no soportado/);
  });
});

describe("leerFactura", () => {
  it("lee la factura generada por construirFactura", () => {
    const { xml, claveAcceso } = construirFactura(datos());
    const f = leerFactura(xml);
    expect(f.claveAcceso).toBe(claveAcceso);
    expect(f.numero).toBe("001-002-000000123");
    expect(f.ambiente).toBe("pruebas");
    expect(f.comprador.razonSocial).toBe("Juan Pérez Ñáñez");
    expect(f.detalles).toHaveLength(2);
    expect(f.totales.importeTotal).toBe(124);
    expect(f.totales.subtotalesPorTarifa).toEqual(
      expect.arrayContaining([
        { nombre: "15%", base: 100, valor: 15, tarifa: 15 },
        { nombre: "0%", base: 9, valor: 0, tarifa: 0 },
      ]),
    );
    expect(f.pagos[0]).toMatchObject({ formaPago: "19", descripcion: "TARJETA DE CRÉDITO", total: 124 });
    expect(f.infoAdicional).toEqual([{ nombre: "Email", valor: "juan@example.com" }]);
  });

  it("lee la factura firmada (ignora la firma)", () => {
    const p = generarP12Prueba();
    const firmado = firmarComprobante(construirFactura(datos()).xml, cargarCertificado(p.p12, p.clave));
    expect(leerFactura(firmado).detalles).toHaveLength(2);
  });

  it("lee la respuesta de autorización del SRI con el comprobante en CDATA", () => {
    const { xml, claveAcceso } = construirFactura(datos());
    const respuesta = `<autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>${claveAcceso}</numeroAutorizacion>
      <fechaAutorizacion>2026-12-01T10:20:30-05:00</fechaAutorizacion><ambiente>PRUEBAS</ambiente>
      <comprobante><![CDATA[${xml}]]></comprobante></autorizacion>`;
    const f = leerFactura(respuesta);
    expect(f.autorizacion).toEqual({
      estado: "AUTORIZADO",
      numeroAutorizacion: claveAcceso,
      fechaAutorizacion: "2026-12-01T10:20:30-05:00",
    });
    expect(f.claveAcceso).toBe(claveAcceso);
  });

  it("explica el error si no es una factura o el XML está roto", () => {
    expect(() => leerFactura("<notaCredito><infoTributaria/></notaCredito>")).toThrow(/solo admite facturas/);
    expect(() => leerFactura("<factura><sin-cerrar>")).toThrow(/XML inválido/);
  });
});

describe("RIDE en PDF", () => {
  let xml: string;
  beforeAll(() => {
    xml = construirFactura(datos()).xml;
  });

  it("genera un PDF válido de una página con los metadatos de la factura", async () => {
    const r = await generarRideFactura(xml, { fechaAutorizacion: "2026-12-01T10:20:30-05:00" });
    expect(new TextDecoder().decode(r.pdf.slice(0, 5))).toBe("%PDF-");
    expect(r.paginas).toBe(1);
    expect(r.advertencias).toEqual([]);
    const doc = await PDFDocument.load(r.pdf);
    expect(doc.getTitle()).toBe("RIDE Factura 001-002-000000123");
    expect(doc.getSubject()).toBe(`Clave de acceso ${r.claveAcceso}`);
  });

  it("advierte si falta la fecha de autorización o el comprobante no está autorizado", async () => {
    expect((await generarRideFactura(xml)).advertencias).toEqual([expect.stringMatching(/fecha de autorización/)]);
    const noAutorizado = `<autorizacion><estado>NO AUTORIZADO</estado><comprobante><![CDATA[${xml}]]></comprobante></autorizacion>`;
    expect((await generarRideFactura(noAutorizado)).advertencias).toContainEqual(expect.stringMatching(/NO AUTORIZADO/));
  });

  it("pasa a otra página cuando hay muchos ítems", async () => {
    const items = Array.from({ length: 60 }, (_, i) => ({
      codigoPrincipal: `P${i}`,
      descripcion: `Producto número ${i} con una descripción bastante larga para ocupar dos líneas en la tabla del RIDE`,
      cantidad: 1,
      precioUnitario: 1,
      tarifaIva: "15" as const,
    }));
    const r = await generarRideFactura(construirFactura(datos({ items })).xml, { fechaAutorizacion: "x" });
    expect(r.paginas).toBeGreaterThan(1);
    expect((await PDFDocument.load(r.pdf)).getPageCount()).toBe(r.paginas);
  });

  it("incluye el logo y avisa si no es una imagen válida", async () => {
    const conLogo = await generarRideFactura(xml, { fechaAutorizacion: "x", logo: PNG_1PX });
    const sinLogo = await generarRideFactura(xml, { fechaAutorizacion: "x" });
    expect(conLogo.pdf.length).toBeGreaterThan(sinLogo.pdf.length);
    const malo = await generarRideFactura(xml, { fechaAutorizacion: "x", logo: btoa("no soy una imagen") });
    expect(malo.advertencias).toContainEqual(expect.stringMatching(/logo/));
  });

  it("no falla con caracteres que la fuente PDF no puede dibujar", async () => {
    expect(textoSeguro("Café ☕ “ok” – listo ✓")).toBe('Café ? "ok" - listo ?');
    const raro = construirFactura(datos({ infoAdicional: { Nota: "Gracias 🙏 por su compra ✓" } })).xml;
    await expect(generarRideFactura(raro, { fechaAutorizacion: "x" })).resolves.toBeDefined();
  });
});

describe("herramienta sri_generar_ride", () => {
  async function conectar(opciones: Parameters<typeof crearServidor>[0] = {}) {
    const server = crearServidor(opciones);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(st), client.connect(ct)]);
    return client;
  }

  it("devuelve el PDF dentro de la respuesta", async () => {
    const client = await conectar();
    const r = await client.callTool({ name: "sri_generar_ride", arguments: { xml: construirFactura(datos()).xml } });
    const contenido = r.content as Array<{ type: string; text?: string; resource?: { mimeType: string; blob: string; uri: string } }>;
    expect(JSON.parse(contenido[0]!.text!)).toMatchObject({ numero: "001-002-000000123", paginas: 1 });
    expect(contenido[1]!.resource!.mimeType).toBe("application/pdf");
    expect(atob(contenido[1]!.resource!.blob).slice(0, 5)).toBe("%PDF-");
    await client.close();
  });

  it("guarda el PDF en disco cuando el servidor local lo permite", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ride-"));
    try {
      const client = await conectar({ guardarArchivo: guardarPdf });
      const ruta = join(dir, "sub", "factura.pdf");
      const r = await client.callTool({
        name: "sri_generar_ride",
        arguments: { xml: construirFactura(datos()).xml, rutaSalida: ruta },
      });
      const resumen = JSON.parse((r.content as Array<{ text: string }>)[0]!.text);
      expect(resumen.guardadoEn).toBe(ruta);
      expect((await readFile(ruta)).subarray(0, 5).toString()).toBe("%PDF-");
      await client.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("solo guarda archivos .pdf", async () => {
    await expect(guardarPdf(join(tmpdir(), "algo.sh"), new Uint8Array([1]))).rejects.toThrow(/\.pdf/);
  });

  it("informa el error si el XML no es una factura", async () => {
    const client = await conectar();
    const r = await client.callTool({ name: "sri_generar_ride", arguments: { xml: "<hola/>" } });
    expect(r.isError).toBe(true);
    await client.close();
  });
});
