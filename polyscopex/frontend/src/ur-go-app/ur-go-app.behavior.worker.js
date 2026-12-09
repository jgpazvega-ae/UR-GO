// UR GO application node (behavior worker, bundled as ur-go-app.worker.js).
// UR GO is read-only by design: it contributes NO robot script. The preamble builder stays empty on purpose; if this ever needs
// to emit script, that is a safety-relevant change that must be reviewed (see docs/security.md).
const api = require('@universal-robots/contribution-api');

const NODE_TYPE = 'urgo-ur-go-app';

const applicationBehaviors = {
  // factory is required; `type` and `version` are mandatory fields of the node
  factory: async () => ({ type: NODE_TYPE, version: '0.1.0' }),
  generatePreamble: () => new api.ScriptBuilder(),
  upgradeNode: (_loadedNode, defaultNode) => defaultNode,
  downgradeNode: (_loadedNode, defaultNode) => defaultNode,
};

api.registerApplicationBehavior(applicationBehaviors);
