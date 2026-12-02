import { randomInt } from "node:crypto";
import {
  AMBIENTES,
  TIPOS_COMPROBANTE,
  TIPO_EMISION_NORMAL,
  type Ambiente,
  type TipoComprobante,
} from "./catalogos.js";

/**
 * Dígito verificador módulo 11 tal como lo define la ficha técnica del SRI:
 * pesos 2..7 de derecha a izquierda; 11 → 0 y 10 → 1.
 */
export function digitoModulo11(numero: string): number {
  if (!/^\d+$/.test(numero)) {
    throw new Error("El número para módulo 11 solo puede contener dígitos");
  }
  let suma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    suma += Number(numero[i]) * peso;
    peso = peso === 7 ? 2 : peso + 1;
  }
  const digito = 11 - (suma % 11);
  if (digito === 11) return 0;
  if (digito === 10) return 1;
  return digito;
}

export interface DatosClaveAcceso {
  /** Fecha de emisión del comprobante. */
  fechaEmision: Date | string;
  tipoComprobante: TipoComprobante;
  /** RUC del emisor (13 dígitos). */
  ruc: string;
  ambiente: Ambiente;
  /** Código de establecimiento, p. ej. "001". */
  establecimiento: string;
  /** Código de punto de emisión, p. ej. "001". */
  puntoEmision: string;
  /** Secuencial del comprobante (hasta 9 dígitos). */
  secuencial: string | number;
  /** 8 dígitos; si no se envía, se genera al azar. */
  codigoNumerico?: string;
}

export interface ClaveAccesoDesglosada {
  fechaEmision: string;
  tipoComprobante: string;
  ruc: string;
  ambiente: string;
  establecimiento: string;
  puntoEmision: string;
  secuencial: string;
  codigoNumerico: string;
  tipoEmision: string;
  digitoVerificador: string;
}

function soloDigitos(valor: string, longitud: number, campo: string): string {
  if (!/^\d+$/.test(valor) || valor.length > longitud) {
    throw new Error(`${campo} debe tener hasta ${longitud} dígitos numéricos`);
  }
  return valor.padStart(longitud, "0");
}

/** Convierte una fecha a ddmmaaaa usando sus componentes de calendario. */
export function formatearFechaClave(fecha: Date | string): string {
  const { dia, mes, anio } = partesFecha(fecha);
  return `${dia}${mes}${anio}`;
}

/** Convierte una fecha a dd/mm/aaaa (formato de fechaEmision en el XML). */
export function formatearFechaXml(fecha: Date | string): string {
  const { dia, mes, anio } = partesFecha(fecha);
  return `${dia}/${mes}/${anio}`;
}

/** Comprueba que día/mes/año formen una fecha real (p. ej. rechaza 31/02) dentro de 2000-2099. */
function fechaReal(dia: string, mes: string, anio: string, original: string) {
  const d = Number(dia);
  const m = Number(mes);
  const a = Number(anio);
  const diasDelMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
  if (m < 1 || m > 12 || d < 1 || d > diasDelMes) throw new Error(`Fecha inexistente: "${original}"`);
  // El XSD del SRI solo admite años 20xx en las fechas de los comprobantes.
  if (a < 2000 || a > 2099) throw new Error(`Año fuera de rango (2000-2099): "${original}"`);
  return { dia, mes, anio };
}

function partesFecha(fecha: Date | string): { dia: string; mes: string; anio: string } {
  if (typeof fecha === "string") {
    const texto = fecha.trim();
    // Acepta "aaaa-mm-dd" y "dd/mm/aaaa" sin pasar por zonas horarias.
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
    if (iso) return fechaReal(iso[3]!, iso[2]!, iso[1]!, fecha);
    const ec = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
    if (ec) return fechaReal(ec[1]!, ec[2]!, ec[3]!, fecha);
    throw new Error(`Fecha no reconocida: "${fecha}". Usa aaaa-mm-dd o dd/mm/aaaa`);
  }
  if (Number.isNaN(fecha.getTime())) throw new Error("Fecha inválida");
  return {
    dia: String(fecha.getDate()).padStart(2, "0"),
    mes: String(fecha.getMonth() + 1).padStart(2, "0"),
    anio: String(fecha.getFullYear()),
  };
}

export function generarCodigoNumerico(): string {
  return String(randomInt(0, 100_000_000)).padStart(8, "0");
}

/** Genera la clave de acceso de 49 dígitos de un comprobante electrónico. */
export function generarClaveAcceso(datos: DatosClaveAcceso): string {
  const ruc = datos.ruc.trim();
  if (!/^\d{13}$/.test(ruc)) throw new Error("El RUC debe tener 13 dígitos");

  const base =
    formatearFechaClave(datos.fechaEmision) +
    TIPOS_COMPROBANTE[datos.tipoComprobante] +
    ruc +
    AMBIENTES[datos.ambiente] +
    soloDigitos(datos.establecimiento, 3, "establecimiento") +
    soloDigitos(datos.puntoEmision, 3, "puntoEmision") +
    soloDigitos(String(datos.secuencial), 9, "secuencial") +
    soloDigitos(datos.codigoNumerico ?? generarCodigoNumerico(), 8, "codigoNumerico") +
    TIPO_EMISION_NORMAL;

  return base + String(digitoModulo11(base));
}

/** Separa una clave de acceso en sus campos. */
export function desglosarClaveAcceso(clave: string): ClaveAccesoDesglosada {
  if (!/^\d{49}$/.test(clave)) throw new Error("La clave de acceso debe tener 49 dígitos");
  return {
    fechaEmision: `${clave.slice(0, 2)}/${clave.slice(2, 4)}/${clave.slice(4, 8)}`,
    tipoComprobante: clave.slice(8, 10),
    ruc: clave.slice(10, 23),
    ambiente: clave.slice(23, 24),
    establecimiento: clave.slice(24, 27),
    puntoEmision: clave.slice(27, 30),
    secuencial: clave.slice(30, 39),
    codigoNumerico: clave.slice(39, 47),
    tipoEmision: clave.slice(47, 48),
    digitoVerificador: clave.slice(48, 49),
  };
}

/** Verifica longitud y dígito verificador de una clave de acceso. */
export function validarClaveAcceso(clave: string): boolean {
  if (!/^\d{49}$/.test(clave)) return false;
  return digitoModulo11(clave.slice(0, 48)) === Number(clave[48]);
}
