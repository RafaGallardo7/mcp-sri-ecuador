import { describe, expect, it } from "vitest";
import { validarCedula, validarIdentificacion, validarRuc } from "../src/core/identificacion.js";

describe("validarCedula", () => {
  it("acepta una cédula válida", () => {
    expect(validarCedula("1710034065").valido).toBe(true);
  });

  it.each([
    ["1710034066", /verificador/],
    ["171003406", /10 dígitos/],
    ["9910034065", /provincia/],
    ["1770034065", /tercer dígito/],
  ])("rechaza %s", (cedula, motivo) => {
    const r = validarCedula(cedula);
    expect(r.valido).toBe(false);
    expect(r.mensaje).toMatch(motivo);
  });
});

describe("validarRuc", () => {
  it("persona natural", () => {
    const r = validarRuc("1710034065001");
    expect(r).toMatchObject({ valido: true, tipoContribuyente: "persona_natural" });
    expect(validarRuc("1710034065000").valido).toBe(false);
  });

  it("sociedad privada (tercer dígito 9)", () => {
    expect(validarRuc("1792146739001")).toMatchObject({ valido: true, tipoContribuyente: "sociedad_privada" });
    expect(validarRuc("1792146738001").valido).toBe(false);
  });

  it("entidad pública (tercer dígito 6)", () => {
    expect(validarRuc("1760001550001")).toMatchObject({ valido: true, tipoContribuyente: "sociedad_publica" });
    expect(validarRuc("1760001540001").valido).toBe(false);
  });

  it("rechaza tercer dígito 7 u 8", () => {
    expect(validarRuc("1780001550001").valido).toBe(false);
  });
});

describe("validarIdentificacion", () => {
  it("detecta el tipo por longitud", () => {
    expect(validarIdentificacion("1710034065").tipoDocumento).toBe("cedula");
    expect(validarIdentificacion("1792146739001").tipoDocumento).toBe("ruc");
    expect(validarIdentificacion("9999999999999")).toMatchObject({ valido: true, tipoDocumento: "consumidor_final" });
    expect(validarIdentificacion("123").valido).toBe(false);
  });
});
