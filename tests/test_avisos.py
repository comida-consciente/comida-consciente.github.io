"""Novedades y versión nueva (v0.20): la pieza común va pegada tal cual en el <script>, la versión
actual tiene sus novedades, la app de Android dice la misma versión y lleva el plugin de Play, y la
web sigue sin conectarse a nada (el aviso de versión nueva lo da sw.js)."""

import json
import re

from tests.csp import APP, csp_actual

RAIZ = APP.parent
HTML = APP.read_text(encoding="utf-8").replace("\r\n", "\n")
VERSION = re.search(r"const VERSION='([^']+)'", HTML).group(1)
VAULT = RAIZ.parent / "Vault_Proyectos" / "Comun" / "avisos-version.js"


def pieza_pegada() -> str:
    m = re.search(r"/\* ==== avisos-version\.js \(inicio\).*?==== \*/\n(.*?)/\* ==== avisos-version\.js \(fin\) ==== \*/", HTML, re.S)
    assert m, "no está la pieza avisos-version.js entre sus marcas"
    return m.group(1)


def test_la_pieza_es_la_del_vault():
    if VAULT.is_file():
        assert pieza_pegada() == VAULT.read_text(encoding="utf-8").replace("\r\n", "\n"), \
            "la pieza pegada en index.html no es igual que Vault_Proyectos/Comun/avisos-version.js"


def test_la_version_actual_tiene_sus_novedades():
    assert re.search(r"'" + re.escape(VERSION) + r"':\s*\[", HTML), f"faltan las novedades de la {VERSION} (pon [] si no hay nada que contar)"


def test_la_app_de_android_dice_la_misma_version_y_lleva_el_plugin():
    gradle = (RAIZ / "app-android" / "android" / "app" / "build.gradle").read_text(encoding="utf-8")
    assert f'versionName "{VERSION[1:]}"' in gradle
    pkg = json.loads((RAIZ / "app-android" / "package.json").read_text(encoding="utf-8"))
    assert pkg["version"] == VERSION[1:]
    assert "@capawesome/capacitor-app-update" in pkg["dependencies"]


def test_la_web_sigue_sin_conectarse():
    assert "connect-src 'none'" in (csp_actual(HTML) or "")
    assert "avisoWeb:'sw'" in HTML
