/**
 * Código de barras Code 128 (subconjuntos B y C) sin dependencias.
 * Se usa para la clave de acceso de 49 dígitos del RIDE: el subconjunto C codifica
 * pares de dígitos, así el código queda compacto y legible por cualquier lector.
 */

/** Anchos de barra/espacio de los 107 símbolos (0–105 y el de parada, 106). */
const PATRONES = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

const START_B = 104;
const START_C = 105;
const CODE_C = 99;
const STOP = 106;

/** Convierte el texto en la secuencia de valores Code 128 (incluye inicio, checksum y parada). */
export function codificarCode128(texto: string): number[] {
  if (texto.length === 0) throw new Error("No se puede codificar un texto vacío");
  const valores: number[] = [];

  if (/^\d+$/.test(texto)) {
    // Solo dígitos: subconjunto C; si la cantidad es impar, el primer dígito va en B.
    let resto = texto;
    if (resto.length % 2 === 1) {
      valores.push(START_B, resto.charCodeAt(0) - 32, CODE_C);
      resto = resto.slice(1);
    } else {
      valores.push(START_C);
    }
    for (let i = 0; i < resto.length; i += 2) valores.push(Number(resto.slice(i, i + 2)));
  } else {
    valores.push(START_B);
    for (const c of texto) {
      const codigo = c.charCodeAt(0);
      if (codigo < 32 || codigo > 126) throw new Error(`Carácter no soportado en Code 128 B: ${JSON.stringify(c)}`);
      valores.push(codigo - 32);
    }
  }

  const checksum = valores.reduce((acc, v, i) => acc + v * (i === 0 ? 1 : i), 0) % 103;
  valores.push(checksum, STOP);
  return valores;
}

/**
 * Devuelve las barras como módulos: un arreglo de anchos alternando barra y espacio,
 * empezando por una barra. La suma total es el ancho en módulos (sin zonas de silencio).
 */
export function barrasCode128(texto: string): number[] {
  return codificarCode128(texto).flatMap((v) => [...PATRONES[v]!].map(Number));
}
