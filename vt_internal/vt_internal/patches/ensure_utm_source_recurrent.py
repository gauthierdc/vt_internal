"""Crée l'enregistrement UTM Source « Récurrent » (idempotent).

Aucun document existant n'est modifié : si l'enregistrement est déjà là,
on ne le réécrit pas. La position de ``Quotation.utm_source`` est ajustée
dans ``after_migrate`` (voir ``vt_internal.vt_internal.origine``).
"""

from vt_internal.vt_internal.origine import ensure_recurrent_utm_source


def execute():
	ensure_recurrent_utm_source()
