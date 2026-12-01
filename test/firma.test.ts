import { DOMParser } from "@xmldom/xmldom";
import { beforeAll, describe, expect, it } from "vitest";
import { SignedXml } from "xml-crypto";
import { construirFactura } from "../src/core/factura.js";
import { cargarCertificado, describirCertificado, firmarComprobante, type Certificado } from "../src/core/firma.js";
import { generarP12Prueba, type CertificadoPrueba } from "./helpers/certificado.js";

const NS_DS = "http://www.w3.org/2000/09/xmldsig#";

function facturaDePrueba() {
  return construirFactura({
    ambiente: "pruebas",
    fechaEmision: "2026-12-01",
    establecimiento: "001",
    puntoEmision: "001",
    secuencial: 1,
    codigoNumerico: "12345678",
    emisor: { ruc: "1792146739001", razonSocial: "EMPRESA DE PRUEBA S.A.", nombreComercial: "Prueba & Cía", dirMatriz: "Cuenca" },
    comprador: { tipoIdentificacion: "cedula", identificacion: "1710034065", razonSocial: "Juan Pérez <JP>" },
    items: [{ codigoPrincipal: "P1", descripcion: "Servicio \"premium\"", cantidad: 1, precioUnitario: 100, tarifaIva: "15" }],
    infoAdicional: { Email: "juan@example.com" },
  });
}

/** Verificación independiente con xml-crypto: valida digests de las 3 referencias y el SignatureValue. */
function verificar(xmlFirmado: string, certPem: string): { valida: boolean; errores: string[] } {
  const doc = new DOMParser().parseFromString(xmlFirmado, "text/xml");
  const nodo = doc.getElementsByTagNameNS(NS_DS, "Signature")[0];
  const sig = new SignedXml({ publicCert: certPem, getCertFromKeyInfo: () => null });
  sig.loadSignature(nodo as unknown as Parameters<SignedXml["loadSignature"]>[0]);
  try {
    return { valida: sig.checkSignature(xmlFirmado), errores: [] };
  } catch (e) {
    return { valida: false, errores: [(e as Error).message] };
  }
}

describe("firma XAdES-BES", () => {
  let prueba: CertificadoPrueba;
  let cert: Certificado;

  beforeAll(() => {
    prueba = generarP12Prueba();
    cert = cargarCertificado(prueba.p12, prueba.clave);
  });

  it("carga el .p12 y describe el certificado", () => {
    const info = describirCertificado(cert.certificate);
    expect(info).toMatchObject({ titular: "EMPRESA DE PRUEBA S.A.", vigente: true, serial: String(0x0a1b2c3d4e) });
  });

  it("rechaza una clave incorrecta", () => {
    expect(() => cargarCertificado(prueba.p12, "otra")).toThrow(/clave incorrecta/);
  });

  it("produce una firma que un verificador independiente acepta", () => {
    const { xml } = facturaDePrueba();
    const firmado = firmarComprobante(xml, cert);
    const r = verificar(firmado, prueba.certPem);
    expect(r.errores).toEqual([]);
    expect(r.valida).toBe(true);
  });

  it("detecta cualquier alteración del comprobante después de firmar", () => {
    const firmado = firmarComprobante(facturaDePrueba().xml, cert);
    const alterado = firmado.replace("<importeTotal>115.00</importeTotal>", "<importeTotal>1.00</importeTotal>");
    expect(alterado).not.toBe(firmado);
    expect(verificar(alterado, prueba.certPem).valida).toBe(false);
  });

  it("tiene la estructura XAdES que espera el SRI", () => {
    const firmado = firmarComprobante(facturaDePrueba().xml, cert, { fechaFirma: new Date(2026, 11, 1, 9, 30, 0) });
    expect(firmado).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<factura id="comprobante"/);
    expect(firmado).toMatch(/<ds:Signature xmlns:ds="[^"]+" xmlns:etsi="http:\/\/uri.etsi.org\/01903\/v1.3.2#" Id="Signature\d+">/);
    expect(firmado).toContain('Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"');
    expect(firmado).toContain('URI="#comprobante"');
    expect(firmado).toContain('Type="http://uri.etsi.org/01903#SignedProperties"');
    expect(firmado).toMatch(/<etsi:SigningTime>2026-12-01T09:30:00[+-]\d{2}:\d{2}<\/etsi:SigningTime>/);
    expect(firmado).toContain("<ds:X509IssuerName>CN=EMPRESA DE PRUEBA S.A.,O=PRUEBAS &amp; CIA,C=EC</ds:X509IssuerName>");
    // La firma es el último hijo de la raíz y el resto del comprobante queda intacto.
    expect(firmado.trimEnd().endsWith("</ds:Signature></factura>")).toBe(true);
    expect(firmado.replace(/<ds:Signature[\s\S]*<\/ds:Signature>/, "")).toBe(facturaDePrueba().xml);
  });

  it("no firma con certificado caducado salvo que se permita", () => {
    const vencido = generarP12Prueba({ vencido: true });
    const c = cargarCertificado(vencido.p12, vencido.clave);
    expect(() => firmarComprobante(facturaDePrueba().xml, c)).toThrow(/no está vigente/);
    const firmado = firmarComprobante(facturaDePrueba().xml, c, { permitirCaducado: true });
    expect(verificar(firmado, vencido.certPem).valida).toBe(true);
  });

  it("valida la raíz y evita firmar dos veces", () => {
    expect(() => firmarComprobante('<factura id="otro"></factura>', cert)).toThrow(/id="comprobante"/);
    const firmado = firmarComprobante(facturaDePrueba().xml, cert);
    expect(() => firmarComprobante(firmado, cert)).toThrow(/ya está firmado/);
  });
});
