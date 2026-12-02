import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { cargarCertificado, firmarComprobante } from "../src/core/firma.js";
import { construirRetencion, type DatosRetencion } from "../src/core/retencion.js";
import { leerComprobante } from "../src/core/ride/leerComprobante.js";
import { generarRide } from "../src/core/ride/ride.js";
import { crearServidor } from "../src/server.js";
import { generarP12Prueba } from "./helpers/certificado.js";
import { verificarFirma } from "./helpers/verificarFirma.js";
import { hayValidadorXsd, validarContraXsd } from "./helpers/xsd.js";

function datos(extra: Partial<DatosRetencion> = {}): DatosRetencion {
  return {
    ambiente: "pruebas",
    fechaEmision: "2026-12-03",
    establecimiento: "001",
    puntoEmision: "003",
    secuencial: 45,
    codigoNumerico: "99887766",
    emisor: { ruc: "1792146739001", razonSocial: "AGENTE S.A.", dirMatriz: "Cuenca", obligadoContabilidad: true },
    sujetoRetenido: { tipoIdentificacion: "ruc", identificacion: "1792146739001", razonSocial: "Proveedor S.A." },
    documentos: [
      {
        numero: "002-001-000000890",
        fechaEmision: "2026-12-01",
        impuestos: [
          { tarifaIva: "15", baseImponible: 1000 },
          { tarifaIva: "0", baseImponible: 200 },
        ],
        retenciones: [
          { impuesto: "renta", codigoRetencion: "3440", baseImponible: 1200, porcentaje: 2.75 },
          { impuesto: "iva", baseImponible: 150, porcentaje: 30 },
        ],
      },
    ],
    ...extra,
  };
}

const doc0 = () => datos().documentos[0]!;

describe("comprobante de retención 2.0.0", () => {
  it("calcula valores retenidos por impuesto", () => {
    const r = construirRetencion(datos());
    expect(r.totales).toEqual({ totalRetenido: 78, porImpuesto: { renta: 33, iva: 45, isd: 0 } });
    expect(r.advertencias).toEqual([]);
    expect(r.claveAcceso.slice(8, 10)).toBe("07");
    expect(r.xml).toContain('<comprobanteRetencion id="comprobante" version="2.0.0">');
    expect(r.xml).toContain("<periodoFiscal>12/2026</periodoFiscal>");
    expect(r.xml).toContain("<parteRel>NO</parteRel>");
    expect(r.xml).toContain("<numDocSustento>002001000000890</numDocSustento>");
    expect(r.xml).toContain("<importeTotal>1350.00</importeTotal>");
    expect(r.xml).toContain("<porcentajeRetener>2.75</porcentajeRetener>");
  });

  it("deduce el código de retención de IVA según la tabla 20 de la ficha técnica", () => {
    const codigo = (porcentaje: number) => {
      const xml = construirRetencion(
        datos({ documentos: [{ ...doc0(), retenciones: [{ impuesto: "iva", baseImponible: 150, porcentaje }] }] }),
      ).xml;
      return /<codigoRetencion>(\d+)<\/codigoRetencion>/.exec(xml)![1];
    };
    expect([10, 20, 30, 50, 70, 100, 0].map(codigo)).toEqual(["9", "10", "1", "11", "2", "3", "7"]);
    expect(() => codigo(25)).toThrow(/no hay código de IVA para 25/);
  });

  it("exige el código para renta e ISD", () => {
    expect(() =>
      construirRetencion(datos({ documentos: [{ ...doc0(), retenciones: [{ impuesto: "renta", baseImponible: 100, porcentaje: 1 }] }] })),
    ).toThrow(/codigoRetencion/);
  });

  it("advierte si la base de IVA retenida supera el IVA de la factura", () => {
    const r = construirRetencion(
      datos({ documentos: [{ ...doc0(), retenciones: [{ impuesto: "iva", baseImponible: 1000, porcentaje: 30 }] }] }),
    );
    expect(r.advertencias).toContainEqual(expect.stringMatching(/supera el IVA/));
  });

  it("valida sujeto, periodo y documentos", () => {
    expect(() =>
      construirRetencion(datos({ sujetoRetenido: { tipoIdentificacion: "exterior", identificacion: "X1", razonSocial: "Ext" } })),
    ).toThrow(/tipoSujeto/);
    expect(() => construirRetencion(datos({ periodoFiscal: "13/2026" }))).toThrow(/Periodo fiscal/);
    expect(() => construirRetencion(datos({ documentos: [] }))).toThrow(/documento sustento/);
    expect(() =>
      construirRetencion(datos({ documentos: [{ ...doc0(), numeroAutorizacion: "123" }] })),
    ).toThrow(/autorización/);
  });

  it("del exterior incluye tipoSujetoRetenido", () => {
    const xml = construirRetencion(
      datos({ sujetoRetenido: { tipoIdentificacion: "exterior", identificacion: "US1", razonSocial: "Foreign LLC", tipoSujeto: "sociedad" } }),
    ).xml;
    expect(xml).toContain("<tipoIdentificacionSujetoRetenido>08</tipoIdentificacionSujetoRetenido>");
    expect(xml).toContain("<tipoSujetoRetenido>02</tipoSujetoRetenido>");
  });

  it("se firma y la firma verifica de forma independiente", () => {
    const p = generarP12Prueba();
    const firmado = firmarComprobante(construirRetencion(datos()).xml, cargarCertificado(p.p12, p.clave));
    expect(verificarFirma(firmado, p.certPem)).toEqual({ valida: true, errores: [] });
  });

  it.runIf(hayValidadorXsd)("cumple el XSD oficial ComprobanteRetencion_V2.0.0 (también firmado)", () => {
    const p = generarP12Prueba();
    const xml = construirRetencion(
      datos({
        sujetoRetenido: { ...datos().sujetoRetenido, parteRelacionada: true },
        documentos: [
          {
            ...doc0(),
            fechaRegistroContable: "2026-12-02",
            numeroAutorizacion: "0112202601179214673900110020010000008901234567811",
            pagos: [{ formaPago: "otrosConSistemaFinanciero" }],
          },
          {
            numero: "002-001-000000891",
            fechaEmision: "2026-12-02",
            impuestos: [{ tarifaIva: "15", baseImponible: 100 }],
            retenciones: [{ impuesto: "iva", baseImponible: 15, porcentaje: 100 }],
          },
        ],
        infoAdicional: { Email: "a@b.c" },
      }),
    ).xml;
    expect(validarContraXsd(xml)).toEqual([]);
    expect(validarContraXsd(firmarComprobante(xml, cargarCertificado(p.p12, p.clave)))).toEqual([]);
  });

  it("el RIDE lista cada retención con su documento sustento", async () => {
    const xml = construirRetencion(datos()).xml;
    const leida = leerComprobante(xml);
    expect(leida.tipo).toBe("comprobanteRetencion");
    if (leida.tipo !== "comprobanteRetencion") return;
    expect(leida.periodoFiscal).toBe("12/2026");
    expect(leida.totalRetenido).toBe(78);
    expect(leida.retenciones).toEqual([
      expect.objectContaining({ comprobante: "FACTURA", numero: "002-001-000000890", impuesto: "RENTA", codigoRetencion: "3440", valorRetenido: 33 }),
      expect.objectContaining({ impuesto: "IVA", codigoRetencion: "1", porcentaje: 30, valorRetenido: 45 }),
    ]);
    const ride = await generarRide(xml, { fechaAutorizacion: "x" });
    expect(ride.tipo).toBe("comprobanteRetencion");
  });

  it("lee también retenciones del esquema anterior 1.0.0", () => {
    const xml = `<comprobanteRetencion id="comprobante" version="1.0.0"><infoTributaria><ambiente>1</ambiente><tipoEmision>1</tipoEmision>
      <razonSocial>A</razonSocial><ruc>1792146739001</ruc><claveAcceso>${"1".repeat(49)}</claveAcceso><codDoc>07</codDoc>
      <estab>001</estab><ptoEmi>001</ptoEmi><secuencial>000000001</secuencial><dirMatriz>Q</dirMatriz></infoTributaria>
      <infoCompRetencion><fechaEmision>01/12/2026</fechaEmision><tipoIdentificacionSujetoRetenido>04</tipoIdentificacionSujetoRetenido>
      <razonSocialSujetoRetenido>P</razonSocialSujetoRetenido><identificacionSujetoRetenido>1792146739001</identificacionSujetoRetenido>
      <periodoFiscal>12/2026</periodoFiscal></infoCompRetencion><impuestos><impuesto><codigo>2</codigo><codigoRetencion>1</codigoRetencion>
      <baseImponible>15.00</baseImponible><porcentajeRetener>30</porcentajeRetener><valorRetenido>4.50</valorRetenido>
      <codDocSustento>01</codDocSustento><numDocSustento>001001000000001</numDocSustento><fechaEmisionDocSustento>01/12/2026</fechaEmisionDocSustento>
      </impuesto></impuestos></comprobanteRetencion>`;
    const leida = leerComprobante(xml);
    expect(leida.tipo === "comprobanteRetencion" && leida.retenciones[0]).toMatchObject({
      numero: "001-001-000000001",
      impuesto: "IVA",
      valorRetenido: 4.5,
    });
  });
});

describe("herramientas MCP de nota de crédito y retención", () => {
  it("generan el XML y emiten con el flujo completo", async () => {
    const p = generarP12Prueba();
    const enviarComprobante = vi.fn(async () => ({ estado: "RECIBIDA" as const, mensajes: [] }));
    const consultarAutorizacion = vi.fn(async (clave: string) => ({
      claveAccesoConsultada: clave,
      numeroComprobantes: 1,
      autorizaciones: [{ estado: "AUTORIZADO", numeroAutorizacion: clave, fechaAutorizacion: "2026-12-03T10:00:00-05:00", mensajes: [] }],
    }));
    const server = crearServidor({
      crearCliente: () => ({ enviarComprobante, consultarAutorizacion }) as never,
      obtenerCertificado: () => cargarCertificado(p.p12, p.clave),
      esperaAutorizacionMs: 1,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" });
    await Promise.all([server.connect(st), client.connect(ct)]);
    const texto = (r: Awaited<ReturnType<Client["callTool"]>>) => JSON.parse((r.content as Array<{ text: string }>)[0]!.text);

    const args = JSON.parse(JSON.stringify(datos()));
    const xml = texto(await client.callTool({ name: "sri_generar_retencion_xml", arguments: args }));
    expect(xml.totales.totalRetenido).toBe(78);

    const emitida = texto(await client.callTool({ name: "sri_emitir_retencion", arguments: args }));
    expect(emitida.estado).toBe("AUTORIZADO");
    expect(enviarComprobante).toHaveBeenCalledOnce();

    const nc = texto(
      await client.callTool({
        name: "sri_emitir_nota_credito",
        arguments: {
          fechaEmision: "2026-12-05",
          secuencial: 1,
          emisor: { ruc: "1792146739001", razonSocial: "X", dirMatriz: "Q" },
          comprador: { tipoIdentificacion: "cedula", identificacion: "1710034065", razonSocial: "J" },
          documentoModificado: { numero: "001-001-000000001", fechaEmision: "2026-12-01" },
          motivo: "Devolución",
          items: [{ codigoPrincipal: "A", descripcion: "B", cantidad: 1, precioUnitario: 10 }],
        },
      }),
    );
    expect(nc).toMatchObject({ estado: "AUTORIZADO", totales: { valorModificacion: 11.5 } });
    await client.close();
  });
});
