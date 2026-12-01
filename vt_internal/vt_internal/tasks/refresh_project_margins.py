"""Tâche planifiée « Marges projet » (fréquence : quotidienne, la nuit).

Recalcule les marges du dossier jaune sur les projets ouverts ou modifiés
récemment. Câblage dans hooks.py (scheduler_events.daily).
"""


def refresh_open_and_recent_projects():
	from vt_internal.vt_internal.utils.project_margins import (
		refresh_open_and_recent_projects as run,
	)

	run()
