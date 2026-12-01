"""Champs Project de la section « Marges » (dossier jaune).

Source unique des fieldnames : le patch de création, la fixture
`custom/project.json` (sync_on_migrate) et les tests s'y réfèrent.
"""

# Clé du chiffre calculé -> fieldname. L'ordre d'affichage est celui de MARGIN_FIELDS.
FIGURE_FIELDS = {
	"vente_theorique": "custom_vente_theorique",
	"cout_theorique": "custom_cout_theorique",
	"marge_theorique": "custom_marge_theorique",
	"marge_theorique_percent": "custom_marge_theorique_percent",
	"vente_reelle": "custom_vente_reelle",
	"cout_reel": "custom_cout_reel",
	"marge_reelle": "custom_marge_reelle",
	"marge_reelle_percent": "custom_marge_reelle_percent",
	"heures_vendues": "custom_heures_vendues",
	"heures_reelles": "custom_heures_reelles",
	"achats_vendus": "custom_achats_vendus",
	"achats_reels": "custom_achats_reels",
}

CALCULATED_AT_FIELD = "custom_marges_calculees_le"

# Projets ouverts, plus ceux touchés dans cette fenêtre (nuit).
RECENT_PROJECT_DAYS = 30

MARGIN_FIELDS = [
	{
		"fieldname": "custom_marges_section",
		"label": "Marges",
		"fieldtype": "Section Break",
		"insert_after": "total_expense_claim",
		"collapsible": 1,
		"read_only": 0,
		"no_copy": 0,
		"description": (
			"Chiffres du dossier jaune. Recalculés chaque nuit et à la validation "
			"ou l'annulation des pièces liées. Lecture seule."
		),
	},
	{
		"figure": "vente_theorique",
		"fieldname": "custom_vente_theorique",
		"label": "Vente théorique",
		"fieldtype": "Currency",
		"insert_after": "custom_marges_section",
		"read_only": 1,
		"no_copy": 1,
		"description": "Montant HT des lignes de commandes client validées (axe global).",
	},
	{
		"figure": "cout_theorique",
		"fieldname": "custom_cout_theorique",
		"label": "Coût théorique",
		"fieldtype": "Currency",
		"insert_after": "custom_vente_theorique",
		"read_only": 1,
		"no_copy": 1,
		"description": "Quantité x prix de revient des commandes client validées.",
	},
	{
		"figure": "marge_theorique",
		"fieldname": "custom_marge_theorique",
		"label": "Marge théorique (€)",
		"fieldtype": "Currency",
		"insert_after": "custom_cout_theorique",
		"read_only": 1,
		"no_copy": 1,
		"description": "Vente théorique - coût théorique.",
	},
	{
		"figure": "marge_theorique_percent",
		"fieldname": "custom_marge_theorique_percent",
		"label": "Marge théorique (%)",
		"fieldtype": "Percent",
		"insert_after": "custom_marge_theorique",
		"precision": "0",
		"read_only": 1,
		"no_copy": 1,
		"description": "Marge globale théorique du dossier jaune, arrondie à l'entier.",
	},
	{
		"figure": "heures_vendues",
		"fieldname": "custom_heures_vendues",
		"label": "Heures vendues",
		"fieldtype": "Float",
		"insert_after": "custom_marge_theorique_percent",
		"precision": "2",
		"read_only": 1,
		"no_copy": 1,
		"description": "Heures de pose des commandes client non annulées (temps théorique du dossier).",
	},
	{
		"figure": "achats_vendus",
		"fieldname": "custom_achats_vendus",
		"label": "Achats vendus",
		"fieldtype": "Currency",
		"insert_after": "custom_heures_vendues",
		"read_only": 1,
		"no_copy": 1,
		"description": "Vente théorique de l'axe Achats (lignes hors pose).",
	},
	{
		"fieldname": "custom_marges_col",
		"label": "",
		"fieldtype": "Column Break",
		"insert_after": "custom_achats_vendus",
		"read_only": 0,
		"no_copy": 0,
	},
	{
		"figure": "vente_reelle",
		"fieldname": "custom_vente_reelle",
		"label": "Vente réelle",
		"fieldtype": "Currency",
		"insert_after": "custom_marges_col",
		"read_only": 1,
		"no_copy": 1,
		"description": (
			"Total commandé du dossier jaune : vente théorique, ou total vendu du projet "
			"s'il n'y a aucune ligne de commande."
		),
	},
	{
		"figure": "cout_reel",
		"fieldname": "custom_cout_reel",
		"label": "Coût réel",
		"fieldtype": "Currency",
		"insert_after": "custom_vente_reelle",
		"read_only": 1,
		"no_copy": 1,
		"description": (
			"Main-d'œuvre pointée + commandes fournisseur + notes de frais + fabrications. "
			"La matière consommée n'est pas incluse, comme dans le dossier jaune."
		),
	},
	{
		"figure": "marge_reelle",
		"fieldname": "custom_marge_reelle",
		"label": "Marge réelle (€)",
		"fieldtype": "Currency",
		"insert_after": "custom_cout_reel",
		"read_only": 1,
		"no_copy": 1,
		"description": "Bénéfice du dossier jaune : vente réelle - coût réel.",
	},
	{
		"figure": "marge_reelle_percent",
		"fieldname": "custom_marge_reelle_percent",
		"label": "Marge réelle (%)",
		"fieldtype": "Percent",
		"insert_after": "custom_marge_reelle",
		"precision": "0",
		"read_only": 1,
		"no_copy": 1,
		"description": "Marge globale réelle du dossier jaune, arrondie à l'entier.",
	},
	{
		"fieldname": CALCULATED_AT_FIELD,
		"label": "Dernier calcul",
		"fieldtype": "Datetime",
		"insert_after": "custom_marge_reelle_percent",
		"read_only": 1,
		"no_copy": 1,
		"description": "Date et heure du dernier calcul des marges.",
	},
	{
		"figure": "heures_reelles",
		"fieldname": "custom_heures_reelles",
		"label": "Heures réelles",
		"fieldtype": "Float",
		"insert_after": CALCULATED_AT_FIELD,
		"precision": "2",
		"read_only": 1,
		"no_copy": 1,
		"description": "Heures des feuilles de temps non annulées.",
	},
	{
		"figure": "achats_reels",
		"fieldname": "custom_achats_reels",
		"label": "Achats réels",
		"fieldtype": "Currency",
		"insert_after": "custom_heures_reelles",
		"read_only": 1,
		"no_copy": 1,
		"description": (
			"Coût réel de l'axe Achats du dossier jaune : commandes fournisseur "
			"+ notes de frais + fabrications."
		),
	},
]
