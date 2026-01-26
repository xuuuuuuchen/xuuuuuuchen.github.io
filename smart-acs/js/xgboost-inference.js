/**
 * XGBoost JSON Model Inference Engine for Browser
 * Directly loads and runs XGBoost models saved in JSON format
 */

class XGBoostModel {
    constructor() {
        this.trees = [];
        this.baseScore = 0.5;
        this.numClass = 2;
        this.objective = 'binary:logistic';
    }

    /**
     * Load model from XGBoost JSON format
     */
    async loadFromURL(url) {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`Failed to load model from ${url}: ${response.status}`);
        }
        const modelData = await response.json();
        this._parseModel(modelData);
        return this;
    }

    /**
     * Load model from JSON object
     */
    loadFromJSON(modelData) {
        this._parseModel(modelData);
        return this;
    }

    _parseModel(modelData) {
        const learner = modelData.learner;
        const gbm = learner.gradient_booster.model;
        
        // Parse model parameters
        const objParam = learner.objective || {};
        if (objParam.name) {
            this.objective = objParam.name;
        }
        
        // Get number of classes from learner params
        const learnerParams = learner.learner_model_param || {};
        this.numClass = parseInt(learnerParams.num_class || '2');
        this.baseScore = parseFloat(learnerParams.base_score || '0.5');
        
        // Parse trees
        const treesData = gbm.trees;
        this.trees = treesData.map(tree => this._parseTree(tree));
    }

    _parseTree(treeData) {
        // XGBoost JSON tree format has arrays for each property
        const tree = {
            leftChildren: treeData.left_children,
            rightChildren: treeData.right_children,
            splitIndices: treeData.split_indices,
            splitConditions: treeData.split_conditions,
            baseWeights: treeData.base_weights,
            defaultLeft: treeData.default_left || []
        };
        return tree;
    }

    /**
     * Predict for a single sample
     * @param {number[]} features - Array of feature values
     * @returns {Object} - {prediction: number, probabilities: number[]}
     */
    predict(features) {
        if (this.numClass <= 2) {
            return this._predictBinary(features);
        } else {
            return this._predictMulticlass(features);
        }
    }

    _predictBinary(features) {
        // Sum all tree outputs
        let sum = 0;
        for (const tree of this.trees) {
            sum += this._evaluateTree(tree, features);
        }
        
        // Apply sigmoid for binary classification
        const prob = 1 / (1 + Math.exp(-sum));
        
        return {
            prediction: prob >= 0.5 ? 1 : 0,
            probabilities: [1 - prob, prob]
        };
    }

    _predictMulticlass(features) {
        // For multiclass, trees are grouped by class
        const treesPerClass = this.trees.length / this.numClass;
        const scores = new Array(this.numClass).fill(0);
        
        for (let i = 0; i < this.trees.length; i++) {
            const classIdx = i % this.numClass;
            scores[classIdx] += this._evaluateTree(this.trees[i], features);
        }
        
        // Apply softmax
        const maxScore = Math.max(...scores);
        const expScores = scores.map(s => Math.exp(s - maxScore));
        const sumExp = expScores.reduce((a, b) => a + b, 0);
        const probabilities = expScores.map(e => e / sumExp);
        
        // Find prediction (class with highest probability)
        let prediction = 0;
        let maxProb = probabilities[0];
        for (let i = 1; i < probabilities.length; i++) {
            if (probabilities[i] > maxProb) {
                maxProb = probabilities[i];
                prediction = i;
            }
        }
        
        return {
            prediction,
            probabilities
        };
    }

    _evaluateTree(tree, features) {
        let nodeIdx = 0;
        
        while (tree.leftChildren[nodeIdx] !== -1) {
            const splitIdx = tree.splitIndices[nodeIdx];
            const splitValue = tree.splitConditions[nodeIdx];
            const featureValue = features[splitIdx];
            
            // Handle missing values
            if (featureValue === null || featureValue === undefined || isNaN(featureValue)) {
                // Use default direction
                if (tree.defaultLeft[nodeIdx]) {
                    nodeIdx = tree.leftChildren[nodeIdx];
                } else {
                    nodeIdx = tree.rightChildren[nodeIdx];
                }
            } else if (featureValue < splitValue) {
                nodeIdx = tree.leftChildren[nodeIdx];
            } else {
                nodeIdx = tree.rightChildren[nodeIdx];
            }
        }
        
        return tree.baseWeights[nodeIdx];
    }
}

/**
 * Model Manager - handles loading and caching multiple models
 */
class ModelManager {
    constructor(basePath = './models') {
        this.basePath = basePath;
        this.models = {};
        this.loading = {};
    }

    /**
     * Get or load a model
     * @param {string} modelType - 'core' or 'full'
     * @param {string} outputType - 'revas' or 'treatment'
     */
    async getModel(modelType, outputType) {
        const key = `${modelType}_${outputType}`;
        
        // Return cached model if available
        if (this.models[key]) {
            return this.models[key];
        }
        
        // Wait if already loading
        if (this.loading[key]) {
            return this.loading[key];
        }
        
        // Load model
        const filename = `xgboost_${modelType}_${outputType}_combined.json`;
        const url = `${this.basePath}/${filename}`;
        
        console.log(`Loading model: ${filename}`);
        
        this.loading[key] = (async () => {
            const model = new XGBoostModel();
            await model.loadFromURL(url);
            this.models[key] = model;
            delete this.loading[key];
            console.log(`Model loaded: ${filename}`);
            return model;
        })();
        
        return this.loading[key];
    }

    /**
     * Preload all models
     */
    async preloadAll() {
        const configs = [
            ['core', 'revas'],
            ['core', 'treatment'],
            ['full', 'revas'],
            ['full', 'treatment']
        ];
        
        await Promise.all(configs.map(([type, output]) => this.getModel(type, output)));
        console.log('All models preloaded');
    }
}

// Export for use in browser
window.XGBoostModel = XGBoostModel;
window.ModelManager = ModelManager;
