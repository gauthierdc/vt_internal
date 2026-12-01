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
				this.fields_dict = {};
				for (const field of opts.fields || []) {
					this.fields_dict[field.fieldname] = { df: { ...field } };
				}
				dialogs.push(this);
			}
			show() {
				this.shown = true;
			}
			hide() {
				this.hidden = true;
			}
			get_value() {}
			set_value() {}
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
