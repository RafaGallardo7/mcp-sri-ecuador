import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { emitirComprobante } from "../src/core/emision.js";
import { construirFactura } from "../src/core/factura.js";
import { cargarCertificado, type Certificado } from "../src/core/firma.js";
import type { RespuestaAutorizacion, RespuestaRecepcion } from "../src/core/sriClient.js";
import { crearServidor } from "../src/server.js";
import { generarP12Prueba } from "./helpers/certificado.js";

const datosFactura = {
  ambiente: "pruebas" as const,
  fechaEmision: "2026-12-01",
  establecimiento: "001",
  puntoEmision: "001",
  secuencial: 5,
  emisor: { ruc: "1792146739001", razonSocial: "EMPRESA S.A.", dirMatriz: "Cuenca" },
  comprador: { tipoIdentificacion: "consumidorFinal" as const, identificacion: "9999999999999", razonSocial: "CONSUMIDOR FINAL" },
  items: [{ codigoPrincipal: "A", descripcion: "Producto", cantidad: 1, precioUnitario: 10, tarifaIva: "15" as const }],
};

const recibida: RespuestaRecepcion = { estado: "RECIBIDA", mensajes: [] };
const autorizada = (clave: string): RespuestaAutorizacion => ({
  numeroComprobantes: 1,
  autorizaciones: [{ estado: "AUTORIZADO", numeroAutorizacion: clave, fechaAutorizacion: "2026-12-01T10:00:00-05:00", mensajes: [] }],
});
const enProceso: RespuestaAutorizacion = { numeroComprobantes: 0, autorizaciones: [] };

describe("emitirComprobante", () => {
  let certificado: Certificado;
  beforeAll(() => {
    const p = generarP12Prueba();
    certificado = cargarCertificado(p.p12, p.clave);
  });

  function preparar() {
    const { xml, claveAcceso } = construirFactura(datosFactura);
    const cliente = { enviarComprobante: vi.fn(), consultarAutorizacion: vi.fn() };
    return { xml, claveAcceso, cliente };
  }

  it("firma, envía y devuelve AUTORIZADO", async () => {
    const { xml, claveAcceso, cliente } = preparar();
    cliente.enviarComprobante.mockResolvedValue(recibida);
    cliente.consultarAutorizacion.mockResolvedValue(autorizada(claveAcceso));

    const r = await emitirComprobante({ xml, claveAcceso, certificado, cliente, esperaMs: 0 });

    expect(r).toMatchObject({ estado: "AUTORIZADO", numeroAutorizacion: claveAcceso });
    expect(cliente.enviarComprobante.mock.calls[0]![0]).toContain("<ds:SignatureValue");
  });

  it("reintenta mientras el SRI procesa", async () => {
    const { xml, claveAcceso, cliente } = preparar();
    cliente.enviarComprobante.mockResolvedValue(recibida);
    cliente.consultarAutorizacion
      .mockResolvedValueOnce(enProceso)
      .mockResolvedValueOnce(enProceso)
      .mockResolvedValueOnce(autorizada(claveAcceso));

    const r = await emitirComprobante({ xml, claveAcceso, certificado, cliente, esperaMs: 0 });

    expect(r.estado).toBe("AUTORIZADO");
    expect(cliente.consultarAutorizacion).toHaveBeenCalledTimes(3);
  });

  it("devuelve EN PROCESO si se agotan los intentos", async () => {
    const { xml, claveAcceso, cliente } = preparar();
    cliente.enviarComprobante.mockResolvedValue(recibida);
    cliente.consultarAutorizacion.mockResolvedValue(enProceso);

    const r = await emitirComprobante({ xml, claveAcceso, certificado, cliente, esperaMs: 0, intentos: 2 });

    expect(r.estado).toBe("EN PROCESO");
    expect(cliente.consultarAutorizacion).toHaveBeenCalledTimes(2);
  });

  it("no consulta autorización si el SRI devuelve el comprobante", async () => {
    const { xml, claveAcceso, cliente } = preparar();
    const mensajes = [{ identificador: "35", mensaje: "ARCHIVO NO CUMPLE ESTRUCTURA XML", tipo: "ERROR" }];
    cliente.enviarComprobante.mockResolvedValue({ estado: "DEVUELTA", mensajes });

    const r = await emitirComprobante({ xml, claveAcceso, certificado, cliente, esperaMs: 0 });

    expect(r).toMatchObject({ estado: "DEVUELTA", mensajes });
    expect(cliente.consultarAutorizacion).not.toHaveBeenCalled();
  });

  it("si la clave ya estaba registrada (error 43), consulta la autorización existente", async () => {
    const { xml, claveAcceso, cliente } = preparar();
    cliente.enviarComprobante.mockResolvedValue({
      estado: "DEVUELTA",
      mensajes: [{ identificador: "43", mensaje: "CLAVE ACCESO REGISTRADA", tipo: "ERROR" }],
    });
    cliente.consultarAutorizacion.mockResolvedValue(autorizada(claveAcceso));

    const r = await emitirComprobante({ xml, claveAcceso, certificado, cliente, esperaMs: 0 });
    expect(r.estado).toBe("AUTORIZADO");
  });

  it("propaga NO AUTORIZADO con sus mensajes", async () => {
    const { xml, claveAcceso, cliente } = preparar();
    cliente.enviarComprobante.mockResolvedValue(recibida);
    const mensajes = [{ identificador: "39", mensaje: "FIRMA INVALIDA", tipo: "ERROR" }];
    cliente.consultarAutorizacion.mockResolvedValue({
      numeroComprobantes: 1,
      autorizaciones: [{ estado: "NO AUTORIZADO", mensajes }],
    });

    const r = await emitirComprobante({ xml, claveAcceso, certificado, cliente, esperaMs: 0 });
    expect(r).toMatchObject({ estado: "NO AUTORIZADO", mensajes });
  });
});

describe("sri_emitir_factura (MCP)", () => {
  it("emite de punta a punta con certificado y SRI simulados", async () => {
    const p = generarP12Prueba();
    const enviarComprobante = vi.fn().mockResolvedValue(recibida);
    const consultarAutorizacion = vi.fn().mockImplementation(async (clave: string) => autorizada(clave));
    const server = crearServidor({
      obtenerCertificado: () => cargarCertificado(p.p12, p.clave),
      crearCliente: () => ({ enviarComprobante, consultarAutorizacion }),
      esperaAutorizacionMs: 0,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([server.connect(st), client.connect(ct)]);

    const r = await client.callTool({ name: "sri_emitir_factura", arguments: { ...datosFactura, ambiente: undefined } });
    const datos = JSON.parse((r.content as Array<{ text: string }>)[0]!.text);

    expect(r.isError).toBeFalsy();
    expect(datos).toMatchObject({ estado: "AUTORIZADO", ambiente: "pruebas", totales: { importeTotal: 11.5 } });
    expect(datos.xmlFirmado).toContain("<ds:Signature");

    const info = await client.callTool({ name: "sri_info_certificado", arguments: {} });
    expect(JSON.parse((info.content as Array<{ text: string }>)[0]!.text)).toMatchObject({ vigente: true });
    await client.close();
  });
});
