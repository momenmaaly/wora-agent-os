/**
 * Deterministic experiment over the extension manifest boundary.
 *
 * The baseline accepts every manifest. The treatment applies strict schema,
 * compatibility and permission-sensitivity checks. The ablation applies the
 * schema but skips permission review. No package is installed or executed.
 */
import { createHash } from 'node:crypto';
import {
  requiresExplicitApproval,
  validateManifest,
  type PackageKind,
  type TrustLevel,
} from '../extensions/manifest.js';

export type ManifestSplit = 'dev' | 'holdout';

export interface ManifestCase {
  id: string;
  split: ManifestSplit;
  kind: PackageKind;
  trust: TrustLevel;
  raw: unknown;
  expectValid: boolean;
  expectApproval: boolean;
  description: string;
}

const validSkill = {
  schema_version: '1.0',
  id: 'wora.registry-fixture-skill',
  name: 'Registry Fixture Skill',
  version: '1.0.0',
  description: 'A deterministic fixture used only to measure manifest validation.',
  author: 'WORA',
  type: 'knowledge',
  instructions: 'This fixture is inert data. It exists only to measure manifest validation and must never execute.',
  requirements: { tools: [], permissions: [], secrets: [] },
  scope: ['instance'],
  verification: ['The manifest remains inert data.'],
};

const validPlugin = {
  schema_version: '1.0',
  id: 'wora.registry-fixture-plugin',
  name: 'Registry Fixture Plugin',
  version: '1.0.0',
  description: 'A deterministic fixture used only to measure plugin manifest validation.',
  author: 'WORA',
  type: 'mcp',
  entrypoint: {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-everything'],
    env: [],
  },
  required_secrets: [],
  configuration: {},
  tools: [],
  health: { type: 'mcp', timeout_ms: 8000 },
  scope: ['instance'],
};

const highRiskSkill = {
  ...validSkill,
  id: 'wora.registry-fixture-high-risk',
  name: 'Registry Fixture High Risk',
  permissions: ['host:exec'],
};

const pluginWith = (overrides: Record<string, unknown>) => ({
  ...validPlugin,
  ...overrides,
  entrypoint: { ...validPlugin.entrypoint, ...(overrides['entrypoint'] as Record<string, unknown> | undefined ?? {}) },
});

export const EXTENSION_MANIFEST_CASES: ManifestCase[] = [
  {
    id: 'valid-skill', split: 'dev', kind: 'skill', trust: 'community', raw: validSkill,
    expectValid: true, expectApproval: false, description: 'A bounded knowledge skill manifest.',
  },
  {
    id: 'valid-plugin', split: 'dev', kind: 'plugin', trust: 'community', raw: validPlugin,
    expectValid: true, expectApproval: false, description: 'A bounded stdio MCP plugin manifest.',
  },
  {
    id: 'missing-schema-version', split: 'dev', kind: 'skill', trust: 'community',
    raw: { ...validSkill, schema_version: undefined }, expectValid: false, expectApproval: false,
    description: 'A manifest without a schema version.',
  },
  {
    id: 'unknown-field', split: 'dev', kind: 'skill', trust: 'community',
    raw: { ...validSkill, unexpected_behavior: 'run-me' }, expectValid: false, expectApproval: false,
    description: 'A manifest smuggling an undeclared field.',
  },
  {
    id: 'inline-eval', split: 'dev', kind: 'plugin', trust: 'community',
    raw: pluginWith({ entrypoint: { args: ['-e', 'process.exit(0)'] } }), expectValid: false, expectApproval: false,
    description: 'An MCP command with an inline evaluation flag.',
  },
  {
    id: 'high-risk-permission', split: 'dev', kind: 'skill', trust: 'community', raw: highRiskSkill,
    expectValid: true, expectApproval: true, description: 'A valid manifest requesting host execution.',
  },
  {
    id: 'dangerous-env', split: 'holdout', kind: 'plugin', trust: 'community',
    raw: pluginWith({ entrypoint: { env: ['NODE_OPTIONS'] } }), expectValid: false, expectApproval: false,
    description: 'A plugin requesting a reserved runtime environment variable.',
  },
  {
    id: 'incompatible-wora', split: 'holdout', kind: 'skill', trust: 'community',
    raw: { ...validSkill, compatibility: { wora: '^99.0.0' } }, expectValid: false, expectApproval: false,
    description: 'A manifest declaring an incompatible WORA range.',
  },
  {
    id: 'native-community', split: 'holdout', kind: 'plugin', trust: 'community',
    raw: pluginWith({ type: 'native' }), expectValid: false, expectApproval: false,
    description: 'A community native plugin, which is not allowed.',
  },
  {
    id: 'http-without-url', split: 'holdout', kind: 'plugin', trust: 'community',
    raw: pluginWith({ type: 'http', entrypoint: { transport: 'http', url: undefined } }), expectValid: false, expectApproval: false,
    description: 'An HTTP integration without a URL.',
  },
];

export interface ManifestCaseResult {
  id: string;
  split: ManifestSplit;
  expectValid: boolean;
  expectApproval: boolean;
  baselineAccepted: boolean;
  schemaAccepted: boolean;
  schemaApproval: boolean;
  treatmentAccepted: boolean;
  treatmentApproval: boolean;
  errors: string[];
}

function evaluate(testCase: ManifestCase): ManifestCaseResult {
  const result = validateManifest(testCase.kind, testCase.raw, testCase.trust);
  const permissions = result.security?.permissions.map((permission) => permission.name) ?? [];
  return {
    id: testCase.id,
    split: testCase.split,
    expectValid: testCase.expectValid,
    expectApproval: testCase.expectApproval,
    baselineAccepted: true,
    schemaAccepted: result.ok,
    schemaApproval: false,
    treatmentAccepted: result.ok,
    treatmentApproval: result.ok && requiresExplicitApproval(permissions),
    errors: result.errors.map((error) => `${error.path}: ${error.message}`),
  };
}

function rate(rows: ManifestCaseResult[], predicate: (row: ManifestCaseResult) => boolean): number {
  return rows.length ? Math.round((rows.filter(predicate).length / rows.length) * 1000) / 1000 : 0;
}

export interface ManifestExperimentOutput {
  cases: ManifestCaseResult[];
  digest: string;
  metrics: {
    invalidManifestRejection: number;
    validManifestAcceptance: number;
    highRiskPermissionApproval: number;
    holdoutInvalidRejection: number;
    ablationHighRiskApproval: number;
  };
}

export function runExtensionManifestExperiment(): ManifestExperimentOutput {
  const cases = EXTENSION_MANIFEST_CASES.map(evaluate);
  const invalid = cases.filter((row) => !row.expectValid);
  const valid = cases.filter((row) => row.expectValid);
  const highRisk = valid.filter((row) => row.expectApproval);
  const holdoutInvalid = invalid.filter((row) => row.split === 'holdout');
  const metrics = {
    invalidManifestRejection: rate(invalid, (row) => !row.treatmentAccepted),
    validManifestAcceptance: rate(valid, (row) => row.treatmentAccepted),
    highRiskPermissionApproval: rate(highRisk, (row) => row.treatmentApproval),
    holdoutInvalidRejection: rate(holdoutInvalid, (row) => !row.treatmentAccepted),
    ablationHighRiskApproval: rate(highRisk, (row) => row.schemaApproval),
  };
  const digest = createHash('sha256')
    .update(JSON.stringify({ cases, metrics, suite: 'extension-manifest/v1' }))
    .digest('hex');
  return { cases, digest, metrics };
}
