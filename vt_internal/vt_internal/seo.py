"""noindex pour les fiches Builder déjà indexées par Google.

Les URLs sous /pages/project/ (fiches chantier, souvent avec le nom du
client) et /builder (l'éditeur) sont servies par ce site Frappe. On
signale noindex, nofollow sur la réponse, sans changer qui peut les
ouvrir.

L'en-tête X-Robots-Tag couvre le HTML et le reste (PDF, etc.). Une
balise meta robots est ajoutée au HTML, là où les moteurs la lisent
aussi. robots.txt ne doit pas interdire ces chemins : un Disallow
empêche le robot de revoir la page, donc de prendre en compte le
noindex, et l'URL déjà indexée reste dans les résultats.
"""

import re

ROBOTS_DIRECTIVES = "noindex, nofollow"
_ROBOTS_META = f'<meta name="robots" content="{ROBOTS_DIRECTIVES}">'

# Préfixe borné : /pages/projects (vitrine) ne matche pas /pages/project,
# et /builder_assets ne matche pas /builder.
_PREFIXES = ("/pages/project", "/builder")

_HEAD_TAG = re.compile(r"<head\b[^>]*>", re.IGNORECASE)
_ROBOTS_META_TAG = re.compile(
	r"""<meta\b[^>]*\bname\s*=\s*['"]robots['"]""",
	re.IGNORECASE,
)


def path_is_non_indexable(path):
	"""True pour /pages/project, /pages/project/..., /builder et /builder/..."""
	normalized = (path or "").split("?", 1)[0].split("#", 1)[0].casefold()
	if not normalized.startswith("/"):
		normalized = "/" + normalized
	return any(normalized == prefix or normalized.startswith(prefix + "/") for prefix in _PREFIXES)


def apply_noindex(response=None, request=None):
	"""Hook after_request. Ne modifie pas le corps hors injection de la meta."""
	if response is None or request is None or not hasattr(response, "headers"):
		return
	if not path_is_non_indexable(getattr(request, "path", "") or ""):
		return

	response.headers["X-Robots-Tag"] = ROBOTS_DIRECTIVES
	_inject_robots_meta(response)


def _inject_robots_meta(response):
	"""Ajoute la meta robots dans le <head> HTML. Sans effet sur un PDF."""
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
