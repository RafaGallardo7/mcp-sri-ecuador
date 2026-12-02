"""Valida comprobantes del SRI contra los XSD oficiales (test/xsd).

Uso: python scripts/validar_xsd.py comprobante.xml [otro.xml ...]
El esquema se elige por la raíz del XML y su atributo version. Requiere: pip install lxml
"""
import sys
from pathlib import Path

from lxml import etree

XSD = Path(__file__).resolve().parent.parent / "test" / "xsd"
ESQUEMAS = {
    ("factura", "1.1.0"): "factura_V1.1.0.xsd",
    ("notaCredito", "1.1.0"): "NotaCredito_V1.1.0.xsd",
    ("comprobanteRetencion", "2.0.0"): "ComprobanteRetencion_V2.0.0.xsd",
}

# Los XSD importan xmldsig sin red: el parser no descarga nada.
parser = etree.XMLParser(no_network=True, resolve_entities=False, load_dtd=False)
cache = {}


def validar(ruta: str) -> list[str]:
    try:
        doc = etree.parse(ruta, parser)
    except (etree.XMLSyntaxError, OSError) as e:
        return [f"XML mal formado o ilegible: {e}"]
    raiz = doc.getroot()
    clave = (etree.QName(raiz).localname, raiz.get("version"))
    if clave not in ESQUEMAS:
        return [f"No hay XSD para <{clave[0]}> versión {clave[1]}"]
    if clave not in cache:
        cache[clave] = etree.XMLSchema(etree.parse(str(XSD / ESQUEMAS[clave]), parser))
    esquema = cache[clave]
    if esquema.validate(doc):
        return []
    return [f"línea {e.line}: {e.message}" for e in esquema.error_log]


def main() -> int:
    fallos = 0
    for ruta in sys.argv[1:]:
        errores = validar(ruta)
        if errores:
            fallos += 1
            print(f"✗ {ruta}")
            for e in errores:
                print(f"    {e}")
        else:
            print(f"✓ {ruta}")
    return 1 if fallos else 0


if __name__ == "__main__":
    sys.exit(main())
