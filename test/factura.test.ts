import { describe, expect, it } from "vitest";
import { validarClaveAcceso } from "../src/core/claveAcceso.js";
import { construirFactura, redondear2, type DatosFactura } from "../src/core/factura.js";

const base: DatosFactura = {
  ambiente: "pruebas",
  fechaEmision: "2026-11-30",
  establecimiento: "001",
  puntoEmision: "001",
  secuencial: 1,
  codigoNumerico: "12345678",
  emisor: {
    ruc: "1792146739001",
    razonSocial: "EMPRESA DE PRUEBA S.A.",
    nombreComercial: "Prueba & Cía",
    dirMatriz: "Av. Siempre Viva 123, Cuenca",
    obligadoContabilidad: true,
  },
  comprador: {
    tipoIdentificacion: "cedula",
    identificacion: "1710034065",
    razonSocial: "Juan Pérez",
  },
  items: [
    { codigoPrincipal: "P001", descripcion: "Servicio de consultoría", cantidad: 2, precioUnitario: 50, tarifaIva: "15" },
    { codigoPrincipal: "P002", descripcion: "Libro", cantidad: 1, precioUnitario: 20, descuento: 2, tarifaIva: "0" },
  ],
  infoAdicional: { Email: "cliente@example.com" },
};

describe("construirFactura", () => {
  it("calcula totales e IVA por tarifa", () => {
    const { totales, advertencias } = construirFactura(base);
    expect(advertencias).toEqual([]);
    expect(totales.totalSinImpuestos).toBe(118);
    expect(totales.totalDescuento).toBe(2);
    expect(totales.impuestos).toEqual([
      { codigo: "2", codigoPorcentaje: "4", tarifa: 15, baseImponible: 100, valor: 15 },
      { codigo: "2", codigoPorcentaje: "0", tarifa: 0, baseImponible: 18, valor: 0 },
    ]);
    expect(totales.importeTotal).toBe(133);
  });

  it("genera XML 1.1.0 con clave de acceso válida y texto escapado", () => {
    const { xml, claveAcceso } = construirFactura(base);
    expect(validarClaveAcceso(claveAcceso)).toBe(true);
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect(xml).toContain('<factura id="comprobante" version="1.1.0">');
    expect(xml).toContain(`<claveAcceso>${claveAcceso}</claveAcceso>`);
    expect(xml).toContain("<fechaEmision>30/11/2026</fechaEmision>");
    expect(xml).toContain("<nombreComercial>Prueba &amp; Cía</nombreComercial>");
    expect(xml).toContain("<obligadoContabilidad>SI</obligadoContabilidad>");
    expect(xml).toContain("<tipoIdentificacionComprador>05</tipoIdentificacionComprador>");
    expect(xml).toContain("<importeTotal>133.00</importeTotal>");
    expect(xml).toContain('<campoAdicional nombre="Email">cliente@example.com</campoAdicional>');
    expect(xml).toContain("<formaPago>01</formaPago>");
    // Campos opcionales vacíos no aparecen
    expect(xml).not.toContain("<direccionComprador>");
  });

  it("respeta el orden de infoTributaria exigido por el XSD", () => {
    const { xml } = construirFactura(base);
    const orden = ["ambiente", "tipoEmision", "razonSocial", "nombreComercial", "ruc", "claveAcceso", "codDoc", "estab", "ptoEmi", "secuencial", "dirMatriz"];
    const posiciones = orden.map((t) => xml.indexOf(`<${t}>`));
    expect(posiciones.every((p) => p >= 0)).toBe(true);
    expect([...posiciones].sort((a, b) => a - b)).toEqual(posiciones);
  });

  it("redondea sin errores de coma flotante", () => {
    expect(redondear2(1.005)).toBe(1.01);
    const { totales } = construirFactura({
      ...base,
      items: [{ codigoPrincipal: "X", descripcion: "x", cantidad: 3, precioUnitario: 0.1, tarifaIva: "15" }],
    });
    expect(totales.totalSinImpuestos).toBe(0.3);
    expect(totales.importeTotal).toBe(0.35);
  });

  it("valida consumidor final y advierte identificaciones inválidas", () => {
    expect(() =>
      construirFactura({ ...base, comprador: { tipoIdentificacion: "consumidorFinal", identificacion: "123", razonSocial: "CF" } }),
    ).toThrow(/9999999999999/);

    const { advertencias } = construirFactura({
      ...base,
      comprador: { ...base.comprador, identificacion: "1710034066" },
    });
    expect(advertencias[0]).toMatch(/comprador/i);
  });

  it("advierte si los pagos no cuadran y exige total con varios pagos", () => {
    const { advertencias } = construirFactura({ ...base, pagos: [{ formaPago: "tarjetaCredito", total: 100 }] });
    expect(advertencias.some((a) => a.includes("suma de pagos"))).toBe(true);

    expect(() =>
      construirFactura({ ...base, pagos: [{ formaPago: "tarjetaCredito" }, { formaPago: "sinSistemaFinanciero", total: 10 }] }),
    ).toThrow(/varios pagos/);
  });

  it("rechaza facturas sin ítems o con descuentos mayores al subtotal", () => {
    expect(() => construirFactura({ ...base, items: [] })).toThrow();
    expect(() =>
      construirFactura({
        ...base,
        items: [{ codigoPrincipal: "X", descripcion: "x", cantidad: 1, precioUnitario: 5, descuento: 6, tarifaIva: "15" }],
      }),
    ).toThrow(/descuento/);
  });
});
