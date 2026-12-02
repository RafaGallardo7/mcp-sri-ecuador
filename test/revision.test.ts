/**
 * Regresiones de la revisión de código (v0.6.1): cada test reproduce un fallo encontrado.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { generarClaveAcceso, formatearFechaXml } from "../src/core/claveAcceso.js";
import { construirFactura, type DatosFactura } from "../src/core/factura.js";
import { cargarCertificado, codigoNumericoEstable, firmarComprobante } from "../src/core/firma.js";
import { validarIdentificacionPorTipo } from "../src/core/identificacion.js";
import { construirNotaCredito } from "../src/core/notaCredito.js";
import { construirRetencion } from "../src/core/retencion.js";
import { limpiarTexto } from "../src/core/xml.js";
import { ambienteDelComprobante, crearServidor } from "../src/server.js";
import worker from "../src/worker.js";
import { generarP12Prueba } from "./helpers/certificado.js";
import { hayValidadorXsd, validarContraXsd } from "./helpers/xsd.js";

const base: DatosFactura = {
  ambiente: "pruebas",
  fechaEmision: "2026-12-01",
  establecimiento: "001",
  puntoEmision: "001",
  secuencial: 1,
  codigoNumerico: "12345678",
  emisor: { ruc: "1792146739001", razonSocial: "EMPRESA S.A.", dirMatriz: "Cuenca" },
  comprador: { tipoIdentificacion: "cedula", identificacion: "1710034065", razonSocial: "Juan Pérez" },
  items: [{ codigoPrincipal: "A", descripcion: "Servicio", cantidad: 1, precioUnitario: 40, tarifaIva: "15" }],
};
const consumidorFinal = { tipoIdentificacion: "consumidorFinal" as const, identificacion: "9999999999999", razonSocial: "CONSUMIDOR FINAL" };

describe("1. lotes JSON-RPC en el servidor público", () => {
  const rpc = (cuerpo: unknown) =>
    new Request("https://x/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify(cuerpo),
    });
  const llamada = (id: number, name = "sri_validar_clave_acceso") => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: { claveAcceso: "1".repeat(49) } },
  });

  it("cada mensaje del lote consume cupo del límite general", async () => {
    let usos = 0;
    const env = { LIMITE_GENERAL: { limit: async () => ({ success: ++usos <= 60 }) } };
    const r = await worker.fetch(rpc(Array.from({ length: 5 }, (_, i) => llamada(i))), env as never);
    expect(r.status).toBe(200);
    expect(usos).toBe(5);
  });

  it("cada consulta al SRI del lote consume cupo del límite del SRI", async () => {
    let usosSri = 0;
    const env = { LIMITE_SRI: { limit: async () => ({ success: ++usosSri <= 3 }) } };
    const r = await worker.fetch(rpc(Array.from({ length: 4 }, (_, i) => llamada(i, "sri_consultar_autorizacion"))), env as never);
    expect(r.status).toBe(429);
  });

  it("rechaza lotes de más de 10 mensajes", async () => {
    const r = await worker.fetch(rpc(Array.from({ length: 11 }, (_, i) => llamada(i))), {} as never);
    expect(r.status).toBe(400);
  });
});

describe("2. código numérico estable para reintentos", () => {
  const p = generarP12Prueba();
  const cert = cargarCertificado(p.p12, p.clave);
  const datos = {
    tipoComprobante: "factura",
    ruc: "1792146739001",
    ambiente: "pruebas",
    establecimiento: "001",
    puntoEmision: "001",
    secuencial: 1,
    fechaEmision: "2026-12-01",
  };

  it("el mismo comprobante da el mismo código; otro secuencial u otro certificado, otro código", () => {
    const a = codigoNumericoEstable(cert, datos);
    expect(a).toMatch(/^\d{8}$/);
    expect(codigoNumericoEstable(cert, { ...datos, secuencial: "000000001" })).toBe(a);
    expect(codigoNumericoEstable(cert, { ...datos, secuencial: 2 })).not.toBe(a);
    const otro = generarP12Prueba();
    expect(codigoNumericoEstable(cargarCertificado(otro.p12, otro.clave), datos)).not.toBe(a);
  });

  it("un reintento de sri_emitir_factura envía la misma clave de acceso", async () => {
    const claves: string[] = [];
    const enviarComprobante = vi.fn(async (xml: string) => {
      claves.push(/<claveAcceso>(\d+)<\/claveAcceso>/.exec(xml)![1]!);
      throw new Error("timeout de red");
    });
    const server = crearServidor({
      crearCliente: () => ({ enviarComprobante, consultarAutorizacion: vi.fn() }) as never,
      obtenerCertificado: () => cert,
      esperaAutorizacionMs: 1,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" });
    await Promise.all([server.connect(st), client.connect(ct)]);
    const { codigoNumerico: _, ...sinCodigo } = base;
    await client.callTool({ name: "sri_emitir_factura", arguments: sinCodigo });
    await client.callTool({ name: "sri_emitir_factura", arguments: sinCodigo });
    expect(claves).toHaveLength(2);
    expect(claves[0]).toBe(claves[1]);
    await client.close();
  });
});

describe("3. sri_enviar_comprobante usa el ambiente del XML", () => {
  it("lee el ambiente del comprobante", () => {
    expect(ambienteDelComprobante(construirFactura(base).xml)).toBe("pruebas");
    expect(ambienteDelComprobante(construirFactura({ ...base, ambiente: "produccion" }).xml)).toBe("produccion");
  });

  it("envía al ambiente del XML y se niega si se pide otro", async () => {
    const ambientes: string[] = [];
    const server = crearServidor({
      ambientePorDefecto: "produccion",
      crearCliente: (a) => {
        ambientes.push(a);
        return { enviarComprobante: vi.fn(async () => ({ estado: "RECIBIDA", mensajes: [] })), consultarAutorizacion: vi.fn() } as never;
      },
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" });
    await Promise.all([server.connect(st), client.connect(ct)]);
    const xml = construirFactura(base).xml; // ambiente de pruebas
    await client.callTool({ name: "sri_enviar_comprobante", arguments: { xmlFirmado: xml } });
    expect(ambientes).toEqual(["pruebas"]);
    const r = await client.callTool({ name: "sri_enviar_comprobante", arguments: { xmlFirmado: xml, ambiente: "produccion" } });
    expect(r.isError).toBe(true);
    await client.close();
  });
});

describe("4. tipo de identificación y número deben corresponder", () => {
  it("RUC con 10 dígitos o cédula con 13 es un error", () => {
    expect(() =>
      construirFactura({ ...base, comprador: { ...base.comprador, tipoIdentificacion: "ruc", identificacion: "1710034065" } }),
    ).toThrow(/RUC tiene 13 dígitos/);
    expect(() =>
      construirFactura({ ...base, comprador: { ...base.comprador, tipoIdentificacion: "cedula", identificacion: "1792146739001" } }),
    ).toThrow(/cédula tiene 10 dígitos/);
    expect(() =>
      construirRetencion({
        ...base,
        sujetoRetenido: { tipoIdentificacion: "ruc", identificacion: "1710034065", razonSocial: "P" },
        documentos: [
          {
            numero: "001-001-1",
            fechaEmision: "2026-12-01",
            impuestos: [{ tarifaIva: "15", baseImponible: 10 }],
            retenciones: [{ impuesto: "iva", baseImponible: 1.5, porcentaje: 30 }],
          },
        ],
      }),
    ).toThrow(/RUC tiene 13 dígitos/);
  });

  it("el dígito verificador incorrecto sigue siendo solo una advertencia", () => {
    expect(validarIdentificacionPorTipo("ruc", "1792146738001", "X")).toMatch(/X:/);
    expect(validarIdentificacionPorTipo("pasaporte", "AB123", "X")).toBeUndefined();
  });
});

describe("5. límite de factura a consumidor final", () => {
  it("advierte sobre USD 50", () => {
    expect(construirFactura({ ...base, comprador: consumidorFinal }).advertencias).toEqual([]); // 46.00
    const caro = construirFactura({ ...base, comprador: consumidorFinal, items: [{ ...base.items[0]!, precioUnitario: 100 }] });
    expect(caro.advertencias).toContainEqual(expect.stringMatching(/USD 50/));
  });

  it("para RIMPE Negocio Popular el límite es USD 200", () => {
    const emisor = { ...base.emisor, contribuyenteRimpe: "CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE" };
    const items = [{ ...base.items[0]!, precioUnitario: 100 }]; // 115.00
    expect(construirFactura({ ...base, emisor, comprador: consumidorFinal, items }).advertencias).toEqual([]);
    const mayor = [{ ...base.items[0]!, precioUnitario: 200 }]; // 230.00
    expect(construirFactura({ ...base, emisor, comprador: consumidorFinal, items: mayor }).advertencias).toContainEqual(
      expect.stringMatching(/USD 200/),
    );
  });
});

describe("6. fechas inexistentes", () => {
  it("rechaza 31 de febrero, meses 13 y años fuera de 20xx", () => {
    expect(() => formatearFechaXml("2026-02-31")).toThrow(/inexistente/);
    expect(() => formatearFechaXml("01/13/2026")).toThrow(/inexistente/);
    expect(() => formatearFechaXml("2199-01-01")).toThrow(/Año/);
    expect(formatearFechaXml("2028-02-29")).toBe("29/02/2028");
    expect(() => generarClaveAcceso({ ...base, ruc: base.emisor.ruc, tipoComprobante: "factura", fechaEmision: "2026-02-29" })).toThrow(
      /inexistente/,
    );
  });
});

describe("7 y 8. saltos de línea, caracteres de control y espacios", () => {
  it("limpiarTexto deja una sola línea sin caracteres de control", () => {
    expect(limpiarTexto("  Juan\n\tPérez\u0007  S.A.\r\n ")).toBe("Juan Pérez S.A.");
  });

  it("el XML generado queda limpio, firmable y válido contra el XSD", () => {
    const sucio = construirFactura({
      ...base,
      emisor: { ...base.emisor, ruc: " 1792146739001 ", razonSocial: "EMPRESA\nS.A." },
      comprador: { tipoIdentificacion: "cedula", identificacion: " 1710034065 ", razonSocial: "Juan\u0007\nPérez" },
      items: [{ ...base.items[0]!, descripcion: "Línea 1\nLínea 2" }],
      infoAdicional: { "Nota\n": "uno\ndos" },
    });
    expect(sucio.xml).toContain("<razonSocialComprador>Juan Pérez</razonSocialComprador>");
    expect(sucio.xml).toContain("<identificacionComprador>1710034065</identificacionComprador>");
    expect(sucio.xml).toContain("<ruc>1792146739001</ruc>");
    expect(sucio.xml).toContain('<campoAdicional nombre="Nota">uno dos</campoAdicional>');
    expect(sucio.xml).not.toMatch(/[\u0000-\u0008]/);
    const p = generarP12Prueba();
    const firmado = firmarComprobante(sucio.xml, cargarCertificado(p.p12, p.clave));
    if (hayValidadorXsd) {
      expect(validarContraXsd(sucio.xml)).toEqual([]);
      expect(validarContraXsd(firmado)).toEqual([]);
    }
  });

  it("un texto obligatorio que queda vacío es un error", () => {
    expect(() => construirFactura({ ...base, comprador: { ...base.comprador, razonSocial: " \n " } })).toThrow(/no puede estar vacío/);
    expect(() =>
      construirNotaCredito({
        ...base,
        documentoModificado: { numero: "001-001-1", fechaEmision: "2026-11-30" },
        motivo: "\n\n",
      }),
    ).toThrow(/motivo/);
  });
});

describe("9. código de sustento de la retención", () => {
  it("exige 2 dígitos", () => {
    expect(() =>
      construirRetencion({
        ...base,
        sujetoRetenido: { tipoIdentificacion: "ruc", identificacion: "1792146739001", razonSocial: "P" },
        documentos: [
          {
            codSustento: "1",
            numero: "001-001-1",
            fechaEmision: "2026-12-01",
            impuestos: [{ tarifaIva: "15", baseImponible: 10 }],
            retenciones: [{ impuesto: "iva", baseImponible: 1.5, porcentaje: 30 }],
          },
        ],
      }),
    ).toThrow(/sustento tributario tiene 2 dígitos/);
  });
});

describe("10. varias autorizaciones de la misma clave", () => {
  it("se prefiere la AUTORIZADA aunque no venga primero", async () => {
    const { elegirAutorizacion } = await import("../src/core/emision.js");
    const rechazada = { estado: "NO AUTORIZADO", fechaAutorizacion: "2026-12-01T10:00:00-05:00", mensajes: [] };
    const autorizada = { estado: "AUTORIZADO", numeroAutorizacion: "1", fechaAutorizacion: "2026-12-01T09:00:00-05:00", mensajes: [] };
    expect(elegirAutorizacion([rechazada, autorizada])).toBe(autorizada);
    // Sin ninguna autorizada: la más reciente por fecha.
    const vieja = { estado: "NO AUTORIZADO", fechaAutorizacion: "2026-11-30T10:00:00-05:00", mensajes: [] };
    expect(elegirAutorizacion([vieja, rechazada])).toBe(rechazada);
    expect(elegirAutorizacion([])).toBeUndefined();
  });

  it("la emisión informa AUTORIZADO aunque el SRI liste antes un intento rechazado", async () => {
    const { emitirComprobante } = await import("../src/core/emision.js");
    const p = generarP12Prueba();
    const { xml, claveAcceso } = construirFactura(base);
    const r = await emitirComprobante({
      xml,
      claveAcceso,
      certificado: cargarCertificado(p.p12, p.clave),
      esperaMs: 0,
      cliente: {
        enviarComprobante: async () => ({ estado: "RECIBIDA", mensajes: [] }),
        consultarAutorizacion: async () => ({
          numeroComprobantes: 2,
          autorizaciones: [
            { estado: "NO AUTORIZADO", mensajes: [{ identificador: "35" }] },
            { estado: "AUTORIZADO", numeroAutorizacion: claveAcceso, fechaAutorizacion: "2026-12-01T10:00:00-05:00", mensajes: [] },
          ],
        }),
      },
    });
    expect(r.estado).toBe("AUTORIZADO");
    expect(r.numeroAutorizacion).toBe(claveAcceso);
  });

  it("el RIDE toma la autorización AUTORIZADA de la respuesta del SRI", async () => {
    const { leerComprobante } = await import("../src/core/ride/leerComprobante.js");
    const { xml, claveAcceso } = construirFactura(base);
    const respuesta = `<RespuestaAutorizacionComprobante><autorizaciones>
      <autorizacion><estado>NO AUTORIZADO</estado><comprobante><![CDATA[${xml}]]></comprobante></autorizacion>
      <autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>${claveAcceso}</numeroAutorizacion>
        <fechaAutorizacion>2026-12-01T10:00:00-05:00</fechaAutorizacion><comprobante><![CDATA[${xml}]]></comprobante></autorizacion>
      </autorizaciones></RespuestaAutorizacionComprobante>`;
    expect(leerComprobante(respuesta).autorizacion).toMatchObject({ estado: "AUTORIZADO", numeroAutorizacion: claveAcceso });
  });
});

describe("12. el RIDE no corta el bloque final", () => {
  it("con muchos campos adicionales largos y muchas formas de pago, pasa a otra página sin salirse", async () => {
    const { generarRide } = await import("../src/core/ride/ride.js");
    const { PDFDocument } = await import("pdf-lib");
    const infoAdicional = Object.fromEntries(
      Array.from({ length: 15 }, (_, i) => [`Campo ${i + 1}`, `Valor largo ${i + 1} `.repeat(18).slice(0, 300)]),
    );
    const pagos = Array.from({ length: 20 }, () => ({ formaPago: "otrosConSistemaFinanciero" as const, total: 2.3, plazo: 30, unidadTiempo: "dias" }));
    const xml = construirFactura({ ...base, infoAdicional, pagos }).xml;
    const ride = await generarRide(xml, { fechaAutorizacion: "2026-12-01T10:00:00-05:00" });
    expect(ride.paginas).toBeGreaterThan(1);
    expect(ride.advertencias.filter((a) => /fuera del área/.test(a))).toEqual([]);
    expect((await PDFDocument.load(ride.pdf)).getPageCount()).toBe(ride.paginas);
  });
});
