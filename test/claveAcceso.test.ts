import { describe, expect, it } from "vitest";
import {
  desglosarClaveAcceso,
  digitoModulo11,
  formatearFechaClave,
  generarClaveAcceso,
  validarClaveAcceso,
} from "../src/core/claveAcceso.js";

// Ejemplo de la ficha técnica del SRI (esquema offline).
const CLAVE_FICHA_TECNICA = "2110201101179214673900110020010000000011234567813";

describe("digitoModulo11", () => {
  it("coincide con el ejemplo de la ficha técnica", () => {
    expect(digitoModulo11(CLAVE_FICHA_TECNICA.slice(0, 48))).toBe(3);
  });

  it("convierte 11 en 0 y 10 en 1", () => {
    // "0" → suma 0 → 11 - 0 = 11 → 0
    expect(digitoModulo11("0")).toBe(0);
    // "5" → 5*2 = 10 → 11 - 10 = 1 (caso normal) ; "1" → 2 → 9
    expect(digitoModulo11("1")).toBe(9);
    // "6": 12 % 11 = 1 → 11 - 1 = 10 → 1
    expect(digitoModulo11("6")).toBe(1);
  });

  it("rechaza caracteres no numéricos", () => {
    expect(() => digitoModulo11("12a4")).toThrow();
  });
});

describe("generarClaveAcceso", () => {
  it("reproduce la clave de la ficha técnica", () => {
    const clave = generarClaveAcceso({
      fechaEmision: "2011-10-21",
      tipoComprobante: "factura",
      ruc: "1792146739001",
      ambiente: "pruebas",
      establecimiento: "002",
      puntoEmision: "001",
      secuencial: 1,
      codigoNumerico: "12345678",
    });
    expect(clave).toBe(CLAVE_FICHA_TECNICA);
    expect(clave).toHaveLength(49);
  });

  it("genera un código numérico aleatorio válido si no se envía", () => {
    const clave = generarClaveAcceso({
      fechaEmision: new Date(2026, 10, 30),
      tipoComprobante: "notaCredito",
      ruc: "1792146739001",
      ambiente: "produccion",
      establecimiento: "1",
      puntoEmision: "1",
      secuencial: "123",
    });
    expect(validarClaveAcceso(clave)).toBe(true);
    const d = desglosarClaveAcceso(clave);
    expect(d.fechaEmision).toBe("30/11/2026");
    expect(d.tipoComprobante).toBe("04");
    expect(d.ambiente).toBe("2");
    expect(d.establecimiento).toBe("001");
    expect(d.secuencial).toBe("000000123");
  });

  it("valida las entradas", () => {
    const base = {
      fechaEmision: "2026-11-30",
      tipoComprobante: "factura" as const,
      ruc: "1792146739001",
      ambiente: "pruebas" as const,
      establecimiento: "001",
      puntoEmision: "001",
      secuencial: 1,
    };
    expect(() => generarClaveAcceso({ ...base, ruc: "123" })).toThrow(/RUC/);
    expect(() => generarClaveAcceso({ ...base, secuencial: "1234567890" })).toThrow(/secuencial/);
    expect(() => generarClaveAcceso({ ...base, fechaEmision: "30-11-2026" })).toThrow(/Fecha/);
  });
});

describe("formatearFechaClave", () => {
  it("acepta aaaa-mm-dd y dd/mm/aaaa sin desfase de zona horaria", () => {
    expect(formatearFechaClave("2026-01-01")).toBe("01012026");
    expect(formatearFechaClave("01/01/2026")).toBe("01012026");
  });
});

describe("validarClaveAcceso", () => {
  it("detecta un dígito verificador alterado", () => {
    expect(validarClaveAcceso(CLAVE_FICHA_TECNICA)).toBe(true);
    expect(validarClaveAcceso(CLAVE_FICHA_TECNICA.slice(0, 48) + "4")).toBe(false);
    expect(validarClaveAcceso("123")).toBe(false);
  });
});
