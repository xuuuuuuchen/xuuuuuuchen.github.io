/* Patient workspaces; browser session storage is handled by the encrypted session layer. */
(function (root) {
    'use strict';

    class PatientWorkspaceStore {
        constructor(initialSnapshot) {
            this._patients = new Map();
            this._activeId = null;
            this._nextId = 1;
            if (initialSnapshot !== undefined) this.add(initialSnapshot);
        }

        get activeId() {
            return this._activeId;
        }

        list() {
            return Array.from(this._patients, ([id, patient]) => ({ id, label: patient.label }));
        }

        getActive() {
            const patient = this._patients.get(this._activeId);
            return patient ? structuredClone(patient.snapshot) : null;
        }

        saveActive(snapshot) {
            const patient = this._patients.get(this._activeId);
            if (!patient) return false;
            patient.snapshot = structuredClone(snapshot);
            return true;
        }

        exportState() {
            return structuredClone({version: 1, activeId: this._activeId, nextId: this._nextId, patients: [...this._patients]});
        }

        importState(state) {
            const copy = structuredClone(state);
            if (copy.version !== 1 || !Array.isArray(copy.patients) || !Number.isInteger(copy.nextId)) {
                throw new Error('The saved patient session is not supported.');
            }
            const patients = new Map(copy.patients);
            if (!patients.has(copy.activeId)) throw new Error('The saved active patient is missing.');
            for (const [id, patient] of patients) {
                if (typeof id !== 'string' || typeof patient.label !== 'string' || !patient.snapshot) {
                    throw new Error('The saved patient session is incomplete.');
                }
            }
            this._patients = patients;
            this._activeId = copy.activeId;
            this._nextId = copy.nextId;
        }

        add(snapshot, label) {
            // Clone first: a non-cloneable snapshot must not alter the store.
            const copy = structuredClone(snapshot);
            const sequence = this._nextId++;
            const id = `patient-${sequence}`;
            this._patients.set(id, {
                label: this._normaliseLabel(label) || `Patient ${sequence}`,
                snapshot: copy,
            });
            this._activeId = id;
            return id;
        }

        activate(id) {
            const patient = this._patients.get(id);
            if (!patient) return null;
            const copy = structuredClone(patient.snapshot);
            this._activeId = id;
            return copy;
        }

        remove(id) {
            if (!this._patients.has(id)) return null;
            const ids = Array.from(this._patients.keys());
            const index = ids.indexOf(id);
            this._patients.delete(id);
            if (id === this._activeId) {
                const remainingIds = Array.from(this._patients.keys());
                // Prefer the following card, or the preceding card at the end.
                this._activeId = remainingIds[Math.min(index, remainingIds.length - 1)] || null;
            }
            return this.getActive();
        }

        rename(id, label) {
            const patient = this._patients.get(id);
            const name = this._normaliseLabel(label);
            if (!patient || !name) return false;
            patient.label = name;
            return true;
        }

        _normaliseLabel(label) {
            return typeof label === 'string' ? label.trim().slice(0, 40).trimEnd() : '';
        }
    }

    root.PatientWorkspaceStore = PatientWorkspaceStore;
    if (typeof module !== 'undefined' && module.exports) module.exports = PatientWorkspaceStore;
})(globalThis);
