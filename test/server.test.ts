import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crearServidor } from "../src/server.js";

const CLAVE_PRODUCCION = "2110201101179214673900120020010000000011234567810";

describe("servidor MCP (end-to-end en memoria)", () => {
  let client: Client;
  const consultarAutorizacion = vi.fn(async () => ({ numeroComprobantes: 0, autorizaciones: [] }));
  const crearCliente = vi.fn(() => ({ consultarAutorizacion, enviarComprobante: vi.fn() }));

  beforeEach(async () => {
    const server = crearServidor({ crearCliente });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterEach(async () => {
    await client.close();
    vi.clearAllMocks();
  });

  function texto(r: Awaited<ReturnType<Client["callTool"]>>): string {
    return (r.content as Array<{ type: string; text: string }>)[0]!.text;
  }

  it("expone las 14 herramientas", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "sri_consultar_autorizacion",
      "sri_emitir_factura",
      "sri_emitir_nota_credito",
      "sri_emitir_retencion",
      "sri_enviar_comprobante",
      "sri_firmar_comprobante",
      "sri_generar_clave_acceso",
      "sri_generar_factura_xml",
      "sri_generar_nota_credito_xml",
      "sri_generar_retencion_xml",
      "sri_generar_ride",
      "sri_info_certificado",
      "sri_validar_clave_acceso",
      "sri_validar_identificacion",
    ]);
    // Las herramientas que emiten piden confirmación al cliente MCP.
    const emitir = tools.find((t) => t.name === "sri_emitir_factura");
    expect(emitir?.annotations?.destructiveHint).toBe(true);
  });

  it("las herramientas de firma explican cómo configurar el certificado si falta", async () => {
    const r = await client.callTool({ name: "sri_info_certificado", arguments: {} });
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(/SRI_P12_PATH/);
  });

  it("sri_generar_clave_acceso usa valores por defecto", async () => {
    const r = await client.callTool({
      name: "sri_generar_clave_acceso",
      arguments: { fechaEmision: "2026-11-30", ruc: "1792146739001", secuencial: 7, codigoNumerico: "00000001" },
    });
    const datos = JSON.parse(texto(r));
    expect(datos.claveAcceso).toHaveLength(49);
    expect(datos.desglose).toMatchObject({ tipoComprobante: "01", ambiente: "1", establecimiento: "001", secuencial: "000000007" });
  });

  it("sri_generar_factura_xml devuelve XML y totales", async () => {
    const r = await client.callTool({
      name: "sri_generar_factura_xml",
      arguments: {
        fechaEmision: "2026-11-30",
        secuencial: 1,
        emisor: { ruc: "1792146739001", razonSocial: "EMPRESA S.A.", dirMatriz: "Cuenca" },
        comprador: { tipoIdentificacion: "consumidorFinal", identificacion: "9999999999999", razonSocial: "CONSUMIDOR FINAL" },
        items: [{ codigoPrincipal: "A1", descripcion: "Producto", cantidad: 1, precioUnitario: 10 }],
      },
    });
    expect(r.isError).toBeFalsy();
    const datos = JSON.parse(texto(r));
    expect(datos.totales.importeTotal).toBe(11.5);
    expect(datos.xml).toContain("<codigoPorcentaje>4</codigoPorcentaje>");
  });

  it("devuelve isError en vez de lanzar", async () => {
    const r = await client.callTool({
      name: "sri_generar_clave_acceso",
      arguments: { fechaEmision: "mañana", ruc: "1792146739001", secuencial: 1 },
    });
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(/Fecha no reconocida/);
  });

  it("sri_consultar_autorizacion toma el ambiente de la clave de acceso", async () => {
    await client.callTool({ name: "sri_consultar_autorizacion", arguments: { claveAcceso: CLAVE_PRODUCCION } });
    expect(crearCliente).toHaveBeenCalledWith("produccion");
    expect(consultarAutorizacion).toHaveBeenCalledWith(CLAVE_PRODUCCION);
  });

  it("sri_validar_identificacion", async () => {
    const r = await client.callTool({ name: "sri_validar_identificacion", arguments: { identificacion: "1760001550001" } });
    expect(JSON.parse(texto(r))).toMatchObject({ valido: true, tipoContribuyente: "sociedad_publica" });
  });
});
