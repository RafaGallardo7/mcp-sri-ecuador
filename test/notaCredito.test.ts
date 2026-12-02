import { describe, expect, it } from "vitest";
import { construirFactura } from "../src/core/factura.js";
import { cargarCertificado, firmarComprobante } from "../src/core/firma.js";
import { construirNotaCredito, normalizarNumeroComprobante, type DatosNotaCredito } from "../src/core/notaCredito.js";
import { leerComprobante } from "../src/core/ride/leerComprobante.js";
import { generarRide } from "../src/core/ride/ride.js";
import { generarP12Prueba } from "./helpers/certificado.js";
import { verificarFirma } from "./helpers/verificarFirma.js";
import { hayValidadorXsd, validarContraXsd } from "./helpers/xsd.js";

function datos(extra: Partial<DatosNotaCredito> = {}): DatosNotaCredito {
  return {
    ambiente: "pruebas",
    fechaEmision: "2026-12-05",
    establecimiento: "001",
    puntoEmision: "002",
    secuencial: 7,
    codigoNumerico: "11223344",
    emisor: { ruc: "1792146739001", razonSocial: "EMPRESA DE PRUEBA S.A.", dirMatriz: "Cuenca", obligadoContabilidad: true },
    comprador: { tipoIdentificacion: "cedula", identificacion: "1710034065", razonSocial: "Juan Pérez" },
    documentoModificado: { numero: "001-002-000000123", fechaEmision: "2026-12-01" },
    motivo: "Devolución de mercadería",
    items: [
      { codigoPrincipal: "A1", descripcion: "Servicio", cantidad: 1, precioUnitario: 100, tarifaIva: "15" },
      { codigoPrincipal: "L1", descripcion: "Libro", cantidad: 2, precioUnitario: 10, descuento: 2, tarifaIva: "0" },
    ],
    ...extra,
  };
}

describe("nota de crédito 1.1.0", () => {
  it("calcula totales e IVA por tarifa", () => {
    const r = construirNotaCredito(datos());
    expect(r.totales.totalSinImpuestos).toBe(118);
    expect(r.totales.valorModificacion).toBe(133);
    expect(r.totales.impuestos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codigoPorcentaje: "4", baseImponible: 100, valor: 15 }),
        expect.objectContaining({ codigoPorcentaje: "0", baseImponible: 18, valor: 0 }),
      ]),
    );
    expect(r.claveAcceso.slice(8, 10)).toBe("04");
    expect(r.xml).toContain('<notaCredito id="comprobante" version="1.1.0">');
    expect(r.xml).toContain("<codDocModificado>01</codDocModificado>");
    expect(r.xml).toContain("<numDocModificado>001-002-000000123</numDocModificado>");
    expect(r.xml).toContain("<fechaEmisionDocSustento>01/12/2026</fechaEmisionDocSustento>");
    expect(r.xml).toContain("<codigoInterno>A1</codigoInterno>");
    expect(r.xml).not.toContain("<codigoPrincipal>");
  });

  it("normaliza el número del comprobante modificado", () => {
    expect(normalizarNumeroComprobante("001001000000123")).toBe("001-001-000000123");
    expect(normalizarNumeroComprobante("001-001-123")).toBe("001-001-000000123");
    expect(() => normalizarNumeroComprobante("1-1-1")).toThrow(/inválido/);
  });

  it("rechaza consumidor final y motivo vacío o largo", () => {
    expect(() =>
      construirNotaCredito(
        datos({ comprador: { tipoIdentificacion: "consumidorFinal", identificacion: "9999999999999", razonSocial: "CF" } }),
      ),
    ).toThrow(/consumidor final/);
    expect(() => construirNotaCredito(datos({ motivo: "  " }))).toThrow(/motivo/);
    expect(() => construirNotaCredito(datos({ motivo: "x".repeat(301) }))).toThrow(/300/);
  });

  it("une el motivo en una sola línea (el XSD no admite saltos)", () => {
    expect(construirNotaCredito(datos({ motivo: "Devolución\nparcial" })).xml).toContain("<motivo>Devolución parcial</motivo>");
  });

  it("se firma y la firma verifica de forma independiente", () => {
    const p = generarP12Prueba();
    const firmado = firmarComprobante(construirNotaCredito(datos()).xml, cargarCertificado(p.p12, p.clave));
    expect(verificarFirma(firmado, p.certPem)).toEqual({ valida: true, errores: [] });
  });

  it.runIf(hayValidadorXsd)("cumple el XSD oficial NotaCredito_V1.1.0 (también firmada)", () => {
    const p = generarP12Prueba();
    const xml = construirNotaCredito(
      datos({ emisor: { ...datos().emisor, contribuyenteEspecial: "5368", dirEstablecimiento: "Cuenca" }, infoAdicional: { Email: "a@b.c" } }),
    ).xml;
    expect(validarContraXsd(xml)).toEqual([]);
    expect(validarContraXsd(firmarComprobante(xml, cargarCertificado(p.p12, p.clave)))).toEqual([]);
  });

  it("el RIDE muestra el comprobante modificado y el motivo", async () => {
    const xml = construirNotaCredito(datos()).xml;
    const leida = leerComprobante(xml);
    expect(leida.tipo).toBe("notaCredito");
    if (leida.tipo !== "notaCredito") return;
    expect(leida.documentoModificado).toEqual({
      tipo: "01",
      nombre: "FACTURA",
      numero: "001-002-000000123",
      fechaEmision: "01/12/2026",
    });
    expect(leida.motivo).toBe("Devolución de mercadería");
    expect(leida.totales.valorModificacion).toBe(133);
    const ride = await generarRide(xml, { fechaAutorizacion: "x" });
    expect(ride.tipo).toBe("notaCredito");
    expect(ride.paginas).toBe(1);
  });

  it("la factura sigue cumpliendo su XSD tras compartir el cálculo de ítems", () => {
    if (!hayValidadorXsd) return;
    const xml = construirFactura({
      ...datos(),
      comprador: { tipoIdentificacion: "consumidorFinal", identificacion: "9999999999999", razonSocial: "CONSUMIDOR FINAL" },
    }).xml;
    expect(validarContraXsd(xml)).toEqual([]);
  });
});
