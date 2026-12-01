"""Verificador XMLDSig/XAdES-BES independiente (C14N de libxml2 vía lxml + cryptography).

Comprueba los digests de las tres referencias y el SignatureValue de un comprobante firmado,
y que una alteración del comprobante invalida la firma.
Uso: python scripts/verificar_firma.py firmado.xml cert.pem
"""
import base64
import copy
import hashlib
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
from lxml import etree

DS = "http://www.w3.org/2000/09/xmldsig#"
NS = {"ds": DS}
ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature"


def verificar(data: bytes, cert_pem: bytes, verbose: bool = True) -> bool:
    root = etree.fromstring(data)
    sig = root.find("ds:Signature", NS)
    if sig is None:
        print("  no hay ds:Signature")
        return False

    def por_id(uri: str):
        nodos = root.xpath("//*[@Id=$u or @id=$u]", u=uri[1:])
        assert len(nodos) == 1, f"referencia ambigua o inexistente: {uri}"
        return nodos[0]

    for ref in sig.findall("ds:SignedInfo/ds:Reference", NS):
        uri = ref.get("URI")
        el = por_id(uri)
        if ref.find(f"ds:Transforms/ds:Transform[@Algorithm='{ENVELOPED}']", NS) is not None:
            el = copy.deepcopy(el)
            el.remove(el.find("ds:Signature", NS))
        digest = base64.b64encode(hashlib.sha1(etree.tostring(el, method="c14n")).digest()).decode()
        ok = digest == ref.find("ds:DigestValue", NS).text
        if verbose:
            print(f"  referencia {uri}: {'OK' if ok else 'FALLA'}")
        if not ok:
            return False

    signed_info = etree.tostring(sig.find("ds:SignedInfo", NS), method="c14n")
    valor = base64.b64decode(sig.find("ds:SignatureValue", NS).text)
    try:
        x509.load_pem_x509_certificate(cert_pem).public_key().verify(
            valor, signed_info, padding.PKCS1v15(), hashes.SHA1()
        )
    except Exception:
        if verbose:
            print("  SignatureValue: FALLA")
        return False
    if verbose:
        print("  SignatureValue: OK")
    return True


if __name__ == "__main__":
    xml = open(sys.argv[1], "rb").read()
    cert = open(sys.argv[2], "rb").read()
    print("Comprobante firmado:")
    original = verificar(xml, cert)
    alterado = verificar(xml.replace(b"<importeTotal>", b"<importeTotal>9", 1), cert, verbose=False)
    print(f"Comprobante alterado rechazado: {'OK' if not alterado else 'FALLA'}")
    sys.exit(0 if original and not alterado else 1)
