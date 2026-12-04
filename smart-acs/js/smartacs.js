/**
 * SMART-ACS V3b in-browser inference.
 *
 * - Model file: models/smartacs_v3b.json (made by tools/export_v3b_models.py from the V3b checkpoints).
 * - Prediction = mean over the 5 fold boosters of their probabilities (as V3b).
 * - Each booster: margin = base_margin[class] + sum of leaf values; binary -> sigmoid, 3-class -> softmax.
 * - Features are cast to float32 and compared `x < split` (missing -> default branch), as xgboost does.
 * - buildFeatures() maps the form to the model columns exactly as xc_xgb.load() builds them.
 *
 * Works in the browser (window.SmartACS) and in Node (module.exports) for the verification test.
 */
(function (root) {
    'use strict';

    // Age is recorded in bands; the data stores each band's midpoint (age_num).
    const AGE_BANDS = [
        ['18-25', 21.5], ['26-30', 28.0], ['31-40', 35.5], ['41-50', 45.5], ['51-60', 55.5],
        ['61-70', 65.5], ['71-80', 75.5], ['81-89', 85.0], ['90+', 92.5]
    ];
    const ETHNICITY_GROUPS = ['White', 'Asian', 'Black', 'Other'];  // White = reference
    const TROP_FLOOR = 3;      // hs-cTnT below 3 ng/L is stored as 1.5 in the data
    const EGFR_CAP = 90;       // eGFR above 90 is stored as 91 in the data

    const f32 = Math.fround;
    const num = v => (v === null || v === undefined || v === '' || Number.isNaN(+v)) ? NaN : +v;
    const flag = v => (v === true || v === 1 || v === '1' || v === 'yes') ? 1 : 0;

    function buildFeatures(form, modelType) {
        const band = AGE_BANDS.find(b => b[0] === form.age_band);
        if (!band) throw new Error('Unknown age band: ' + form.age_band);
        const eth = ETHNICITY_GROUPS.includes(form.ethnicity) ? form.ethnicity : 'Other';
        const x = {
            age_num: band[1],
            female: form.sex === 'female' ? 1 : 0,
            ethnicityAsian: eth === 'Asian' ? 1 : 0,
            ethnicityBlack: eth === 'Black' ? 1 : 0,
            ethnicityOther: eth === 'Other' ? 1 : 0,
            smoking: flag(form.smoking),
            htn: flag(form.htn),
            hyperlip: flag(form.hyperlip),
            dm_hx: flag(form.dm_hx),
            ihd_hx: flag(form.ihd_hx),
            cva_hx: flag(form.cva_hx),
            pvd_hx: flag(form.pvd_hx),
            sbp: num(form.sbp),
            hr: num(form.hr)
        };
        if (modelType === 'full') {
            let trop = num(form.trop1);
            if (trop < TROP_FLOOR) trop = 1.5;
            let egfr = num(form.egfr);
            if (egfr > EGFR_CAP) egfr = 91;
            x.ecg_ischaemic = form.ecg_ischaemic === 'yes' ? 1 : 0;   // not available -> 0, as in training
            x.log_trop1 = Math.log(trop);
            x.hb = num(form.hb);
            x.egfr = egfr;
            x.log_lac = Math.log(num(form.lac));                       // missing stays NaN
        }
        return x;
    }

    function boosterMargin(bst, x) {
        const s = bst.base_margin.slice();
        const trees = bst.trees;
        for (let i = 0; i < trees.length; i++) {
            const t = trees[i];
            let n = 0;
            while (t.l[n] !== -1) {
                const v = x[t.f[n]];
                if (Number.isNaN(v)) n = t.d[n] ? t.l[n] : t.r[n];
                else n = f32(v) < f32(t.c[n]) ? t.l[n] : t.r[n];
            }
            s[bst.tree_class[i]] += t.c[n];
        }
        return s;
    }

    function boosterProb(bst, x) {
        const m = boosterMargin(bst, x);
        if (bst.num_class <= 1) return [1 / (1 + Math.exp(-m[0]))];
        const mx = Math.max(...m);
        const e = m.map(v => Math.exp(v - mx));
        const tot = e.reduce((a, b) => a + b, 0);
        return e.map(v => v / tot);
    }

    class Model {
        constructor(data) { this.data = data; }

        static async load(url) {
            const r = await fetch(url);
            if (!r.ok) throw new Error('Failed to load ' + url + ': ' + r.status);
            return new Model(await r.json());
        }

        /** Fetch the encrypted model (tools/encrypt_model.js); returns raw bytes, decrypt later with a password. */
        static async fetchEncrypted(url) {
            const r = await fetch(url);
            if (!r.ok) throw new Error('Failed to load ' + url + ': ' + r.status);
            const b64 = (await r.text()).trim();       // base64 text (tools/encrypt_model.js)
            const bin = atob(b64);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }

        /** Decrypt + unzip the model. Throws Model.WrongPassword if the password is wrong. */
        static async decrypt(buf, password) {
            const subtle = (root.crypto || globalThis.crypto).subtle;
            if (String.fromCharCode(...buf.slice(0, 4)) !== 'SACS' || buf[4] !== 1) throw new Error('Unknown model file format');
            const iter = new DataView(buf.buffer, buf.byteOffset + 5, 4).getUint32(0);
            const salt = buf.slice(9, 25), iv = buf.slice(25, 37), ct = buf.slice(37);
            const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
            const key = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' },
                base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
            let gz;
            try { gz = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct); }
            catch (e) { throw new Model.WrongPassword(); }
            const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
            return new Model(JSON.parse(await new Response(stream).text()));
        }

        vector(features, modelType) {
            return this.data.columns[modelType].map(c => {
                if (!(c in features)) throw new Error('Missing feature ' + c);
                return features[c];
            });
        }

        /** Mean probability over the 5 folds. revasc -> P(revasc); mgmt -> [invasive, medical, nil]. */
        predictVector(task, modelType, vec) {
            const folds = this.data.models[task + '_' + modelType];
            let acc = null;
            for (const b of folds) {
                const p = boosterProb(b, vec);
                acc = acc ? acc.map((a, i) => a + p[i]) : p.slice();
            }
            const mean = acc.map(a => a / folds.length);
            return task === 'revasc' ? mean[0] : mean;
        }

        /** Full result for one form: probabilities plus the published operating-threshold labels. */
        predict(form, modelType) {
            const vec = this.vector(buildFeatures(form, modelType), modelType);
            const pRevasc = this.predictVector('revasc', modelType, vec);
            const pMgmt = this.predictVector('mgmt', modelType, vec);
            const thr = this.data.thresholds;
            return {
                revasc: pRevasc,
                revascRuleOut: pRevasc < thr['revasc_' + modelType].rule_out,
                revascThreshold: thr['revasc_' + modelType].rule_out,
                mgmt: { invasive: pMgmt[0], medical: pMgmt[1], nil: pMgmt[2] },
                nilLabel: (1 - pMgmt[2]) < thr['mgmt_' + modelType].nil_score_cut,
                nilThreshold: thr['mgmt_' + modelType].p_nil_above
            };
        }
    }

    Model.WrongPassword = class WrongPassword extends Error {
        constructor() { super('Incorrect access password'); this.name = 'WrongPassword'; }
    };

    const api = { Model, buildFeatures, AGE_BANDS, ETHNICITY_GROUPS };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.SmartACS = api;
})(typeof window !== 'undefined' ? window : globalThis);
