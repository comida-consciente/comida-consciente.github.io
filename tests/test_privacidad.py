"""«Borrar tus datos» (v0.17.1): la web de privacidad, la hoja de la app y el README dicen lo mismo."""

import re

from tests.csp import APP

RAIZ = APP.parent
HTML = APP.read_text(encoding="utf-8")
README = (RAIZ / "README.md").read_text(encoding="utf-8")
WEB = (RAIZ / "privacidad.html").read_text(encoding="utf-8")

FRASES = [
    "Para borrar una opinión",
    "inigo.caraballo.apps@gmail.com",
    "Se borra todo lo que se envió con ella, también de cualquier copia, en un máximo de 30 días",
]


def plano(t):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>|\*\*|`", "", t))


def test_la_hoja_y_el_readme_dicen_lo_mismo_de_borrar():
    hoja = plano(HTML[HTML.index("function openPriv"):HTML.index("const POLITICA_URL")])
    for f in FRASES:
        assert f in hoja, f
        assert f in plano(README), f


def test_la_web_tiene_el_apartado_con_su_ancla_y_el_plazo():
    assert 'id="borrar-datos"' in WEB
    assert "máximo de 30 días" in plano(WEB)
    assert "Borrar datos de Comida Consciente" in plano(WEB)
