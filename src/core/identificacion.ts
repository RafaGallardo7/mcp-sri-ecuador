import { IDENTIFICACION_CONSUMIDOR_FINAL } from "./catalogos.js";

export type TipoContribuyente =
  | "persona_natural"
  | "sociedad_privada"
  | "sociedad_publica"
  | "consumidor_final";

export interface ResultadoValidacion {
  valido: boolean;
  tipoDocumento: "cedula" | "ruc" | "consumidor_final" | "desconocido";
  tipoContribuyente?: TipoContribuyente;
  mensaje: string;
}

function provinciaValida(id: string): boolean {
  const provincia = Number(id.slice(0, 2));
  return (provincia >= 1 && provincia <= 24) || provincia === 30;
}

/** Cédula ecuatoriana: 10 dígitos, provincia válida, tercer dígito < 6 y módulo 10. */
export function validarCedula(cedula: string): ResultadoValidacion {
  const id = cedula.trim();
  const base = { tipoDocumento: "cedula" as const, tipoContribuyente: "persona_natural" as const };
  if (!/^\d{10}$/.test(id)) return { ...base, valido: false, mensaje: "La cédula debe tener 10 dígitos" };
  if (!provinciaValida(id)) return { ...base, valido: false, mensaje: "Código de provincia inválido" };
  if (Number(id[2]) >= 6) return { ...base, valido: false, mensaje: "El tercer dígito debe ser menor a 6" };

  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let producto = Number(id[i]) * (i % 2 === 0 ? 2 : 1);
    if (producto > 9) producto -= 9;
    suma += producto;
  }
  const verificador = (10 - (suma % 10)) % 10;
  if (verificador !== Number(id[9])) {
    return { ...base, valido: false, mensaje: "Dígito verificador incorrecto (módulo 10)" };
  }
  return { ...base, valido: true, mensaje: "Cédula válida" };
}

function verificadorModulo11(digitos: string, coeficientes: number[]): number {
  const suma = coeficientes.reduce((acc, coef, i) => acc + Number(digitos[i]) * coef, 0);
  const residuo = suma % 11;
  return residuo === 0 ? 0 : 11 - residuo;
}

/**
 * RUC ecuatoriano (13 dígitos).
 * - Tercer dígito 0-5: persona natural (cédula + establecimiento).
 * - 6: sector público (módulo 11 sobre 8 dígitos; verificador en la posición 9).
 * - 9: sociedad privada o extranjera (módulo 11 sobre 9 dígitos; verificador en la posición 10).
 *
 * Nota: el SRI ha emitido algunos RUC de sociedades que no cumplen el módulo 11.
 * Si un RUC real falla aquí, confírmalo en el portal del SRI antes de rechazarlo.
 */
export function validarRuc(ruc: string): ResultadoValidacion {
  const id = ruc.trim();
  const base = { tipoDocumento: "ruc" as const };
  if (!/^\d{13}$/.test(id)) return { ...base, valido: false, mensaje: "El RUC debe tener 13 dígitos" };
  if (!provinciaValida(id)) return { ...base, valido: false, mensaje: "Código de provincia inválido" };

  const tercero = Number(id[2]);

  if (tercero < 6) {
    const cedula = validarCedula(id.slice(0, 10));
    if (!cedula.valido) {
      return { ...base, tipoContribuyente: "persona_natural", valido: false, mensaje: `RUC de persona natural: ${cedula.mensaje}` };
    }
    if (id.slice(10) === "000") {
      return { ...base, tipoContribuyente: "persona_natural", valido: false, mensaje: "El código de establecimiento no puede ser 000" };
    }
    return { ...base, tipoContribuyente: "persona_natural", valido: true, mensaje: "RUC de persona natural válido" };
  }

  if (tercero === 6) {
    const verificador = verificadorModulo11(id, [3, 2, 7, 6, 5, 4, 3, 2]);
    const ok = verificador !== 10 && verificador === Number(id[8]) && id.slice(9) !== "0000";
    return {
      ...base,
      tipoContribuyente: "sociedad_publica",
      valido: ok,
      mensaje: ok ? "RUC de entidad pública válido" : "RUC de entidad pública: dígito verificador o establecimiento incorrecto",
    };
  }

  if (tercero === 9) {
    const verificador = verificadorModulo11(id, [4, 3, 2, 7, 6, 5, 4, 3, 2]);
    const ok = verificador !== 10 && verificador === Number(id[9]) && id.slice(10) !== "000";
    return {
      ...base,
      tipoContribuyente: "sociedad_privada",
      valido: ok,
      mensaje: ok
        ? "RUC de sociedad privada válido"
        : "RUC de sociedad privada: no cumple módulo 11 (verifícalo en el portal del SRI; existen RUC emitidos que no lo cumplen)",
    };
  }

  return { ...base, valido: false, mensaje: "Tercer dígito inválido (debe ser 0-6 o 9)" };
}

/** Detecta el tipo de documento por su longitud y lo valida. */
export function validarIdentificacion(identificacion: string): ResultadoValidacion {
  const id = identificacion.trim();
  if (id === IDENTIFICACION_CONSUMIDOR_FINAL) {
    return { valido: true, tipoDocumento: "consumidor_final", tipoContribuyente: "consumidor_final", mensaje: "Consumidor final" };
  }
  if (id.length === 10) return validarCedula(id);
  if (id.length === 13) return validarRuc(id);
  return { valido: false, tipoDocumento: "desconocido", mensaje: "Debe tener 10 (cédula) o 13 (RUC) dígitos" };
}

/**
 * Valida una identificación según el tipo declarado en el comprobante.
 * - Si el largo o el formato no corresponden al tipo, lanza un error: el SRI lo rechazaría siempre.
 * - Si solo falla el dígito verificador, devuelve una advertencia (existen RUC reales que no cumplen módulo 11).
 */
export function validarIdentificacionPorTipo(
  tipo: "ruc" | "cedula" | "pasaporte" | "consumidorFinal" | "exterior",
  identificacion: string,
  campo: string,
): string | undefined {
  const id = identificacion.trim();
  if (id.length === 0) throw new Error(`${campo}: la identificación está vacía`);
  switch (tipo) {
    case "ruc": {
      if (!/^\d{13}$/.test(id)) throw new Error(`${campo}: un RUC tiene 13 dígitos ("${id}" no lo es). ¿Es una cédula?`);
      const v = validarRuc(id);
      return v.valido ? undefined : `${campo}: ${v.mensaje}`;
    }
    case "cedula": {
      if (!/^\d{10}$/.test(id)) throw new Error(`${campo}: una cédula tiene 10 dígitos ("${id}" no lo es). ¿Es un RUC?`);
      const v = validarCedula(id);
      return v.valido ? undefined : `${campo}: ${v.mensaje}`;
    }
    case "consumidorFinal":
      if (id !== IDENTIFICACION_CONSUMIDOR_FINAL) {
        throw new Error(`${campo}: para consumidor final la identificación debe ser ${IDENTIFICACION_CONSUMIDOR_FINAL}`);
      }
      return undefined;
    default:
      // Pasaporte e identificación del exterior: formato libre (hasta 20 caracteres según el XSD).
      if (id.length > 20) throw new Error(`${campo}: admite hasta 20 caracteres`);
      return undefined;
  }
}
