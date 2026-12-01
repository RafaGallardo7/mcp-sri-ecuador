/**
 * Catálogos de la Ficha Técnica de Comprobantes Electrónicos (esquema offline) del SRI.
 * Mantener sincronizado con la última versión publicada en sri.gob.ec.
 */

/** Tabla 3: tipos de comprobante. */
export const TIPOS_COMPROBANTE = {
  factura: "01",
  liquidacionCompra: "03",
  notaCredito: "04",
  notaDebito: "05",
  guiaRemision: "06",
  comprobanteRetencion: "07",
} as const;

export type TipoComprobante = keyof typeof TIPOS_COMPROBANTE;
export type CodigoTipoComprobante = (typeof TIPOS_COMPROBANTE)[TipoComprobante];

/** Tabla 4: ambiente. */
export const AMBIENTES = {
  pruebas: "1",
  produccion: "2",
} as const;

export type Ambiente = keyof typeof AMBIENTES;

/** Tabla 2: tipo de emisión (solo existe emisión normal en el esquema offline). */
export const TIPO_EMISION_NORMAL = "1";

/** Tabla 6: tipo de identificación del comprador. */
export const TIPOS_IDENTIFICACION = {
  ruc: "04",
  cedula: "05",
  pasaporte: "06",
  consumidorFinal: "07",
  exterior: "08",
} as const;

export type TipoIdentificacion = keyof typeof TIPOS_IDENTIFICACION;

/** Identificación fija para ventas a consumidor final. */
export const IDENTIFICACION_CONSUMIDOR_FINAL = "9999999999999";

/** Tabla 16: código de impuesto. */
export const CODIGOS_IMPUESTO = {
  iva: "2",
  ice: "3",
  irbpnr: "5",
} as const;

/**
 * Tabla 17: código de porcentaje de IVA.
 * Desde abril de 2024 la tarifa general es 15 % (código 4).
 */
export const TARIFAS_IVA = {
  "0": { codigo: "0", tarifa: 0, nombre: "0%" },
  "12": { codigo: "2", tarifa: 12, nombre: "12%" },
  "14": { codigo: "3", tarifa: 14, nombre: "14%" },
  "15": { codigo: "4", tarifa: 15, nombre: "15%" },
  "5": { codigo: "5", tarifa: 5, nombre: "5%" },
  noObjeto: { codigo: "6", tarifa: 0, nombre: "No objeto de impuesto" },
  exento: { codigo: "7", tarifa: 0, nombre: "Exento de IVA" },
  "13": { codigo: "10", tarifa: 13, nombre: "13%" },
} as const;

export type TarifaIva = keyof typeof TARIFAS_IVA;

/** Tabla 24: formas de pago más usadas. */
export const FORMAS_PAGO = {
  sinSistemaFinanciero: "01",
  compensacionDeudas: "15",
  tarjetaDebito: "16",
  dineroElectronico: "17",
  tarjetaPrepago: "18",
  tarjetaCredito: "19",
  otrosConSistemaFinanciero: "20",
  endosoTitulos: "21",
} as const;

export type FormaPago = keyof typeof FORMAS_PAGO;

/** Endpoints de los web services offline del SRI. */
export const ENDPOINTS_SRI = {
  pruebas: {
    recepcion:
      "https://celcer.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline",
    autorizacion:
      "https://celcer.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline",
  },
  produccion: {
    recepcion:
      "https://cel.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline",
    autorizacion:
      "https://cel.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline",
  },
} as const;
