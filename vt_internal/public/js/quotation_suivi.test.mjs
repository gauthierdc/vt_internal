// Le dialogue « Statut de suivi » ne doit exiger la description que côté client.
// Un contrôle serveur avait bloqué l'enregistrement de tous les devis : le
// dialogue se fermait quand même et laissait une ligne de suivi invalide.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const messages = [];
const dialogs = [];
const handlers = {};

global.__ = (text) => text;
global.frappe = {
	ui: {
		form: {
			on(doctype, map) {
				handlers[doctype] = map;
			},
		},
		Dialog: class Dialog {
			constructor(opts) {
				this.opts = opts;
				this.hidden = false;
				this.values = {};
				this.fields_dict = {};
				for (const field of opts.fields || []) {
					this.fields_dict[field.fieldname] = { df: { ...field } };
					if (field.default !== undefined) this.values[field.fieldname] = field.default;
				}
				dialogs.push(this);
			}
			show() {
				this.shown = true;
			}
			hide() {
				this.hidden = true;
			}
			get_value(fieldname) {
				return this.values[fieldname];
			}
			set_value(fieldname, value) {
				this.values[fieldname] = value;
			}
			set_df_property(fieldname, prop, value) {
				this.fields_dict[fieldname].df[prop] = value;
			}
		},
	},
	db: {
		get_value: () => Promise.resolve({ message: {} }),
		get_list: () => Promise.resolve([]),
	},
	datetime: {
		get_today: () => "2026-12-01",
		add_days: () => "2026-12-08",
	},
	msgprint(msg) {
		messages.push(msg);
	},
};

vm.runInThisContext(fs.readFileSync(new URL("./quotation.js", import.meta.url), "utf8"), {
	filename: "quotation.js",
});

function openSuivi(doc = {}) {
	messages.length = 0;
	const children = doc.custom_status_internes || [];
	const state = { children, saves: [], values: [] };
	const buttons = {};
	const frm = {
		doc: {
			status: "Open",
			docstatus: 0,
			...doc,
			custom_status_internes: children,
		},
		sidebar: { add_user_action() {} },
		add_custom_button(label, fn) {
			buttons[label] = fn;
		},
		remove_custom_button() {},
		add_web_link() {},
		set_intro() {},
		add_child(table, row) {
			const list = this.doc[table] || (this.doc[table] = []);
			list.push(row);
			return row;
		},
		set_value(field, value) {
			state.values.push([field, value]);
			if (typeof field === "string") this.doc[field] = value;
		},
		save(action) {
			state.saves.push(action || "Save");
		},
		clear_table() {},
	};

	handlers.Quotation.refresh(frm);
	buttons["Statut de suivi"]();
	const dialog = dialogs.at(-1);
	assert.equal(dialog.shown, true);
	return { frm, dialog, state };
}

test("la description du dialogue de suivi est obligatoire", () => {
	const { dialog } = openSuivi();
	const description = dialog.opts.fields.find((field) => field.fieldname === "description");

	assert.equal(dialog.opts.title, "Mettre à jour le statut de suivi");
	assert.equal(description.fieldtype, "Small Text");
	assert.equal(description.reqd, 1);
});

test("sans valeurs, le dialogue reste ouvert et aucune ligne n'est ajoutée", () => {
	const { dialog, state } = openSuivi();

	assert.doesNotThrow(() => dialog.opts.primary_action(undefined));
	assert.doesNotThrow(() => dialog.opts.primary_action(null));

	assert.equal(dialog.hidden, false);
	assert.deepEqual(state.children, []);
	assert.deepEqual(state.saves, []);
	assert.deepEqual(state.values, []);
	assert.deepEqual(messages, []);
});

test("une description vide ou blanche est refusée dans le dialogue", () => {
	for (const description of ["", "   ", "\n\t ", " \u00a0 "]) {
		const { dialog, state } = openSuivi();

		dialog.opts.primary_action({
			status: "En cours",
			description,
			prob: 20,
			followup_date: "2026-12-08",
		});

		assert.equal(dialog.hidden, false);
		assert.deepEqual(state.children, []);
		assert.deepEqual(state.saves, []);
		assert.deepEqual(state.values, []);
		assert.equal(messages.length, 1);
		assert.match(String(messages[0]), /description/i);
	}
});

test("une description renseignée ajoute la ligne puis ferme le dialogue", () => {
	const { dialog, state, frm } = openSuivi();

	dialog.opts.primary_action({
		status: "Relance manuelle",
		description: "  Client à rappeler jeudi  ",
		prob: 40,
		followup_date: "2026-12-08",
	});

	assert.equal(dialog.hidden, true);
	assert.deepEqual(state.children, [
		{ statut: "Relance manuelle", description: "Client à rappeler jeudi" },
	]);
	assert.equal(frm.doc.custom_probabilite_de_conversion, 40);
	assert.equal(frm.doc.custom_date_de_relance, "2026-12-08");
	assert.deepEqual(state.saves, ["Save"]);
	assert.deepEqual(messages, []);
});

test("un devis soumis est mis à jour sans fermer le dialogue si la description est vide", () => {
	const existing = { statut: "En cours", description: "" };
	const { dialog, state } = openSuivi({
		docstatus: 1,
		custom_status_internes: [existing],
	});

	dialog.opts.primary_action({ status: "Relance manuelle", description: "   " });

	assert.equal(dialog.hidden, false);
	assert.deepEqual(state.children, [existing]);
	assert.deepEqual(state.saves, []);

	dialog.opts.primary_action({ status: "Relance manuelle", description: "Relance faite" });

	assert.equal(dialog.hidden, true);
	assert.deepEqual(state.children, [
		existing,
		{ statut: "Relance manuelle", description: "Relance faite" },
	]);
	assert.deepEqual(state.saves, ["Update"]);
});

const OPTIONAL_STATUSES = [
	"Relance automatique",
	"Absent - À rappeler",
	"Variante",
	"En attente réponse fournisseur",
	"Commande à venir",
];

function chooseStatus(dialog, status) {
	dialog.set_value("status", status);
	dialog.fields_dict.status.df.onchange();
}

test("la description reste obligatoire pour Relance manuelle et En cours", () => {
	for (const status of ["Relance manuelle", "En cours"]) {
		const { dialog, state } = openSuivi();
		chooseStatus(dialog, status);

		assert.equal(dialog.fields_dict.description.df.reqd, 1);

		dialog.opts.primary_action({ status, description: "   " });

		assert.equal(dialog.hidden, false);
		assert.deepEqual(state.children, []);
		assert.deepEqual(state.saves, []);
		assert.match(String(messages.at(-1)), /description/i);
	}
});

test("la description peut être vide pour chaque statut d'exception", () => {
	for (const status of OPTIONAL_STATUSES) {
		const { dialog, state } = openSuivi();
		chooseStatus(dialog, status);

		assert.equal(dialog.fields_dict.description.df.reqd, 0);

		dialog.opts.primary_action({ status, description: "   " });

		assert.equal(dialog.hidden, true, status);
		assert.deepEqual(state.children, [{ statut: status, description: "" }]);
		assert.deepEqual(state.saves, ["Save"]);
		assert.deepEqual(messages, []);
	}
});

test("revenir à un statut hors exception rend la description obligatoire", () => {
	const { dialog } = openSuivi();
	chooseStatus(dialog, "Variante");
	assert.equal(dialog.fields_dict.description.df.reqd, 0);
	assert.equal(dialog.fields_dict.variant_number.df.hidden, false);

	chooseStatus(dialog, "En cours");
	assert.equal(dialog.fields_dict.description.df.reqd, 1);
	assert.equal(dialog.fields_dict.variant_number.df.hidden, true);
});
