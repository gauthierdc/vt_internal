"""noindex pour tout le site servi par cette application.

bureau.verretransparence.fr est l'ERP interne. Chaque réponse produite
par l'app (pages, login, bureau, API, /builder_assets, PDF, etc.)
porte X-Robots-Tag: noindex, nofollow. Les documents HTML reçoivent
aussi la balise meta robots. Le corps des autres réponses n'est pas
modifié : l'en-tête seul suffit pour un PDF ou une image, et il ne
change rien pour un navigateur.

robots.txt ne doit pas contenir de Disallow. Interdire le crawl
empêche Google de relire les URLs déjà indexées, donc de voir le
noindex, et elles restent dans les résultats.

Les fichiers sous /assets et /files sont servis par le proxy, avant
l'application. Ce hook ne les voit pas.
"""

import re

ROBOTS_DIRECTIVES = "noindex, nofollow"
_ROBOTS_META = f'<meta name="robots" content="{ROBOTS_DIRECTIVES}">'

_HEAD_TAG = re.compile(r"<head\b[^>]*>", re.IGNORECASE)
_ROBOTS_META_TAG = re.compile(
	r"""<meta\b[^>]*\bname\s*=\s*['"]robots['"]""",
	re.IGNORECASE,
)


def apply_noindex(response=None, request=None):
	"""Hook after_request. Toutes les réponses de l'app, quel que soit le chemin.

	`request` est passé par Frappe. Il n'est pas lu : login, bureau, API
	et fichiers servis par l'app reçoivent le même en-tête.
	"""
	if response is None or not hasattr(response, "headers"):
		return
	_ = request

	response.headers["X-Robots-Tag"] = ROBOTS_DIRECTIVES
	_inject_robots_meta(response)


def _inject_robots_meta(response):
	"""Ajoute la meta robots dans le <head> HTML. Sans effet sur un PDF ou une image."""
	if not _is_html_document(response):
		return
	try:
		html = response.get_data(as_text=True)
	except Exception:
		return
	if not html or _ROBOTS_META_TAG.search(html):
		return
	head = _HEAD_TAG.search(html)
	if not head:
		return
	end = head.end()
	updated = html[:end] + _ROBOTS_META + html[end:]
	try:
		response.set_data(updated)
	except Exception:
		return
	# Le corps a changé : un validateur calculé avant l'injection serait faux.
	for stale in ("ETag", "Content-MD5"):
		if stale in response.headers:
			del response.headers[stale]


def _is_html_document(response):
	mimetype = (getattr(response, "mimetype", None) or "").lower()
	if mimetype != "text/html":
		return False
	if getattr(response, "direct_passthrough", False):
		return False
	if response.headers.get("Content-Encoding"):
		return False
	charset = (response.headers.get("Content-Type") or "").lower()
	if "charset=" in charset and "utf-8" not in charset and "utf8" not in charset:
		return False
	return True
