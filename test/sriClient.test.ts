import { describe, expect, it, vi } from "vitest";
import { ENDPOINTS_SRI } from "../src/core/catalogos.js";
import { SriClient, parsearRespuestaAutorizacion, parsearRespuestaRecepcion } from "../src/core/sriClient.js";

const CLAVE = "2110201101179214673900110020010000000011234567813";

const RECEPCION_DEVUELTA = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
<ns2:validarComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.recepcion">
<RespuestaRecepcionComprobante><estado>DEVUELTA</estado><comprobantes><comprobante>
<claveAcceso>${CLAVE}</claveAcceso><mensajes><mensaje>
<identificador>35</identificador><mensaje>ARCHIVO NO CUMPLE ESTRUCTURA XML</mensaje>
<informacionAdicional>Se encontró error en la estructura</informacionAdicional><tipo>ERROR</tipo>
</mensaje></mensajes></comprobante></comprobantes></RespuestaRecepcionComprobante>
</ns2:validarComprobanteResponse></soap:Body></soap:Envelope>`;

const AUTORIZADO = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
<ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion">
<RespuestaAutorizacionComprobante><claveAccesoConsultada>${CLAVE}</claveAccesoConsultada>
<numeroComprobantes>1</numeroComprobantes><autorizaciones><autorizacion>
<estado>AUTORIZADO</estado><numeroAutorizacion>${CLAVE}</numeroAutorizacion>
<fechaAutorizacion>2026-11-30T10:00:00-05:00</fechaAutorizacion><ambiente>PRUEBAS</ambiente>
<comprobante><![CDATA[<?xml version="1.0"?><factura><infoTributaria><ambiente>1</ambiente></infoTributaria></factura>]]></comprobante>
<mensajes/></autorizacion></autorizaciones></RespuestaAutorizacionComprobante>
</ns2:autorizacionComprobanteResponse></soap:Body></soap:Envelope>`;

function respuesta(cuerpo: string, status = 200) {
  return new Response(cuerpo, { status, headers: { "Content-Type": "text/xml" } });
}

describe("parsers", () => {
  it("parsea una recepción DEVUELTA con mensajes anidados", () => {
    const r = parsearRespuestaRecepcion(RECEPCION_DEVUELTA);
    expect(r.estado).toBe("DEVUELTA");
    expect(r.claveAcceso).toBe(CLAVE);
    expect(r.mensajes).toEqual([
      {
        identificador: "35",
        mensaje: "ARCHIVO NO CUMPLE ESTRUCTURA XML",
        informacionAdicional: "Se encontró error en la estructura",
        tipo: "ERROR",
      },
    ]);
  });

  it("parsea una autorización sin confundir campos del comprobante embebido", () => {
    const r = parsearRespuestaAutorizacion(AUTORIZADO);
    expect(r.numeroComprobantes).toBe(1);
    expect(r.autorizaciones[0]).toMatchObject({
      estado: "AUTORIZADO",
      numeroAutorizacion: CLAVE,
      ambiente: "PRUEBAS",
      mensajes: [],
    });
    expect(r.autorizaciones[0]!.comprobante).toContain("<factura>");
  });

  it("falla si la recepción no trae estado", () => {
    expect(() => parsearRespuestaRecepcion("<x/>")).toThrow(/estado/);
  });
});

describe("SriClient", () => {
  it("envía el comprobante en base64 al endpoint de pruebas", async () => {
    const fetchMock = vi.fn(async () => respuesta(RECEPCION_DEVUELTA));
    const cliente = new SriClient({ ambiente: "pruebas", fetch: fetchMock as unknown as typeof fetch });

    const r = await cliente.enviarComprobante("<factura/>");

    expect(r.estado).toBe("DEVUELTA");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINTS_SRI.pruebas.recepcion);
    expect(String(init.body)).toContain(`<xml>${Buffer.from("<factura/>").toString("base64")}</xml>`);
  });

  it("consulta autorización en producción", async () => {
    const fetchMock = vi.fn(async () => respuesta(AUTORIZADO));
    const cliente = new SriClient({ ambiente: "produccion", fetch: fetchMock as unknown as typeof fetch });

    const r = await cliente.consultarAutorizacion(CLAVE);

    expect(r.autorizaciones[0]!.estado).toBe("AUTORIZADO");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINTS_SRI.produccion.autorizacion);
    expect(String(init.body)).toContain(`<claveAccesoComprobante>${CLAVE}</claveAccesoComprobante>`);
  });

  it("propaga errores HTTP con el faultstring", async () => {
    const fetchMock = vi.fn(async () => respuesta("<faultstring>Servicio no disponible</faultstring>", 500));
    const cliente = new SriClient({ ambiente: "pruebas", fetch: fetchMock as unknown as typeof fetch });
    await expect(cliente.consultarAutorizacion(CLAVE)).rejects.toThrow(/500: Servicio no disponible/);
  });

  it("llama a fetch sin cambiar su `this` (requisito de Cloudflare Workers)", async () => {
    // Simula el fetch nativo de Workers, que falla si se invoca como método de otro objeto.
    const fetchEstricto = function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(respuesta(AUTORIZADO));
    } as unknown as typeof fetch;
    const cliente = new SriClient({ ambiente: "pruebas", fetch: fetchEstricto });
    await expect(cliente.consultarAutorizacion(CLAVE)).resolves.toMatchObject({ numeroComprobantes: 1 });
  });

  it("valida la clave antes de llamar al SRI", async () => {
    const fetchMock = vi.fn();
    const cliente = new SriClient({ ambiente: "pruebas", fetch: fetchMock as unknown as typeof fetch });
    await expect(cliente.consultarAutorizacion("123")).rejects.toThrow(/49/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
