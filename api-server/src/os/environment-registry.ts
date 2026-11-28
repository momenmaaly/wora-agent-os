/**
 * Live environment and capability registry.
 *
 * Cloud is the primary execution environment. Local workers are fallback or
 * explicit-local capacity only after their owner-granted capabilities and a
 * recent authenticated heartbeat are present. Missing infrastructure is
 * reported as unavailable, never replaced by a simulated capability.
 */
import { browserAvailability } from '../runtime/browser.js';
import { runtimeStatus } from '../runtime/cloud.js';
import { listDevices, type DeviceRecord, type LocalCapability } from './governance.js';
import { expireLocalJobs, listLocalJobs } from './local-workers.js';

export type EnvironmentKind = 'cloud' | 'local';

export interface EnvironmentCapability {
  id: LocalCapability | 'browser';
  available: boolean;
  grant?: string[];
  reason?: string;
}

export interface EnvironmentRecord {
  id: string;
  kind: EnvironmentKind;
  label: string;
  online: boolean;
  operational: boolean;
  capabilities: EnvironmentCapability[];
  resources: Record<string, unknown>;
  lastSeenAt: string | null;
  metadata: Record<string, unknown>;
}

function localEnvironment(device: DeviceRecord): EnvironmentRecord {
  const effective = device.reportedCapabilities.filter((capability) => device.grantedCapabilities.includes(capability));
  return {
    id: device.id,
    kind: 'local',
    label: device.name,
    online: device.online,
    operational: device.status === 'paired' && device.online,
    capabilities: (['shell', 'fs.read', 'fs.write', 'fs.list', 'browser', 'desktop'] as LocalCapability[]).map((id) => ({
      id,
      available: effective.includes(id),
      grant: device.grantedCapabilities,
      reason: effective.includes(id) ? undefined : device.grantedCapabilities.includes(id) ? 'Worker has not reported this capability' : 'Owner did not grant this capability',
    })),
    resources: device.resources,
    lastSeenAt: device.lastSeenAt,
    metadata: { platform: device.platform, protocolVersion: device.protocolVersion, fingerprint: device.fingerprint },
  };
}

export async function environmentRegistry(workspaceId: string): Promise<{
  generatedAt: string;
  primary: 'cloud';
  cloud: EnvironmentRecord;
  local: EnvironmentRecord[];
  routing: { default: 'cloud'; fallback: 'local'; rule: string };
  localJobs: { active: number; queued: number };
}> {
  expireLocalJobs(workspaceId);
  const [cloud, browser] = await Promise.all([runtimeStatus(workspaceId), browserAvailability()]);
  const cloudOperational = cloud['operational'] === true;
  const browserOperational = browser['available'] === true;
  const cloudCapabilities: EnvironmentCapability[] = ['shell', 'fs.read', 'fs.write', 'fs.list', 'browser'].map((id) => ({
    id: id as LocalCapability | 'browser',
    available: id === 'browser' ? browserOperational : cloudOperational,
    reason: id === 'browser' ? (browserOperational ? undefined : browser.reason) : (cloudOperational ? undefined : String(cloud['truth'] ?? 'Cloud runtime is not operational')),
  }));
  const local = listDevices(workspaceId).map(localEnvironment);
  const jobs = listLocalJobs(workspaceId, { limit: 200 });
  return {
    generatedAt: new Date().toISOString(),
    primary: 'cloud',
    cloud: {
      id: 'cloud',
      kind: 'cloud',
      label: 'WORA Cloud Computer',
      online: cloudOperational,
      operational: cloudOperational,
      capabilities: cloudCapabilities,
      resources: { selected: cloud['selected'] ?? null, limits: cloud['limits'] ?? null },
      lastSeenAt: null,
      metadata: {
        configuredProvider: cloud['configuredProvider'], isolated: cloud['isolated'] === true,
        activeSessions: cloud['activeSessions'], truth: cloud['truth'], browser: browserOperational ? 'available' : browser.reason,
      },
    },
    local,
    routing: {
      default: 'cloud',
      fallback: 'local',
      rule: 'Cloud is selected first. Local is selected only for an explicit local target, a required local-only capability/resource, or when the cloud has no operational provider and an authenticated worker with the required granted capability is online.',
    },
    localJobs: {
      active: jobs.filter((job) => job.status === 'queued' || job.status === 'claimed').length,
      queued: jobs.filter((job) => job.status === 'queued').length,
    },
  };
}
