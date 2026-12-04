/** The latest status of one breakpoint on one instance, as the hub holds it. */
export interface StoredStatus {
  orgId: string;
  environmentId: string;
  breakpointId: string;
  instanceId: string;
  /** What the SDK sent; shown as `unknown` when this hub does not know it. */
  status: string;
  message: string | undefined;
  /** The generation of the breakpoint the instance answered for. */
  generation: number;
  updatedAtMs: number;
}

/** What the hub keeps in memory of the statuses of an environment's instances. */
export interface StatusStore {
  /** Keeps `status` unless the stored one is for a newer generation; answers whether it was kept. */
  record: (status: StoredStatus) => boolean;
  get: (environmentId: string, breakpointId: string, instanceId: string) => StoredStatus | undefined;
  /** The stored statuses of a breakpoint, by instance. */
  ofBreakpoint: (environmentId: string, breakpointId: string) => ReadonlyMap<string, StoredStatus>;
  /** Notes when the instance was last sent its list. */
  markSent: (environmentId: string, instanceId: string, atMs: number) => void;
  sentAt: (environmentId: string, instanceId: string) => number | undefined;
  /** The statuses recorded since the last call, the latest of each breakpoint and instance, once. */
  takeChanged: () => StoredStatus[];
  /** Forgets a breakpoint's statuses, as when it is deleted. */
  removeBreakpoint: (environmentId: string, breakpointId: string) => void;
  /**
   * Forgets the written statuses and list times of the instances not in `onlineIds`: the table keeps them, and an
   * instance that churns, such as a pod, would otherwise stay in memory for good.
   */
  forgetOffline: (environmentId: string, onlineIds: ReadonlySet<string>) => void;
}

interface EnvironmentStatuses {
  byBreakpoint: Map<string, Map<string, StoredStatus>>;
  sent: Map<string, number>;
}

interface State {
  environments: Map<string, EnvironmentStatuses>;
  /** The statuses not yet taken for writing, the latest of each pair. */
  changed: Map<string, StoredStatus>;
}

// UUIDs have no space, so `<breakpointId> <instanceId>` names one pair
const pairOf = (breakpointId: string, instanceId: string): string => `${breakpointId} ${instanceId}`;

const environmentOf = (state: State, environmentId: string): EnvironmentStatuses => {
  const found = state.environments.get(environmentId) ?? { byBreakpoint: new Map(), sent: new Map() };
  state.environments.set(environmentId, found);
  return found;
};

const record = (state: State, status: StoredStatus): boolean => {
  const { byBreakpoint } = environmentOf(state, status.environmentId);
  const ofInstances = byBreakpoint.get(status.breakpointId) ?? new Map<string, StoredStatus>();
  const stored = ofInstances.get(status.instanceId);
  if (stored !== undefined && stored.generation > status.generation) {
    return false;
  }
  ofInstances.set(status.instanceId, status);
  byBreakpoint.set(status.breakpointId, ofInstances);
  state.changed.set(pairOf(status.breakpointId, status.instanceId), status);
  return true;
};

const removeBreakpoint = (state: State, environmentId: string, breakpointId: string): void => {
  const environment = state.environments.get(environmentId);
  for (const instanceId of environment?.byBreakpoint.get(breakpointId)?.keys() ?? []) {
    state.changed.delete(pairOf(breakpointId, instanceId));
  }
  environment?.byBreakpoint.delete(breakpointId);
};

const forgetOffline = (state: State, environmentId: string, onlineIds: ReadonlySet<string>): void => {
  const environment = state.environments.get(environmentId);
  if (environment === undefined) {
    return;
  }
  for (const [breakpointId, ofInstances] of environment.byBreakpoint) {
    for (const instanceId of [...ofInstances.keys()]) {
      if (!onlineIds.has(instanceId) && !state.changed.has(pairOf(breakpointId, instanceId))) {
        ofInstances.delete(instanceId);
      }
    }
    if (ofInstances.size === 0) {
      environment.byBreakpoint.delete(breakpointId);
    }
  }
  for (const instanceId of [...environment.sent.keys()]) {
    if (!onlineIds.has(instanceId)) {
      environment.sent.delete(instanceId);
    }
  }
};

/** An empty store: it holds each pair's latest status and the instances' list times, bounded by what is online. */
export const createStatusStore = (): StatusStore => {
  const state: State = { environments: new Map(), changed: new Map() };
  return {
    record: (status) => record(state, status),
    get: (environmentId, breakpointId, instanceId) =>
      state.environments.get(environmentId)?.byBreakpoint.get(breakpointId)?.get(instanceId),
    ofBreakpoint: (environmentId, breakpointId) =>
      state.environments.get(environmentId)?.byBreakpoint.get(breakpointId) ?? new Map(),
    markSent: (environmentId, instanceId, atMs) => {
      environmentOf(state, environmentId).sent.set(instanceId, atMs);
    },
    sentAt: (environmentId, instanceId) => state.environments.get(environmentId)?.sent.get(instanceId),
    takeChanged: () => {
      const taken = [...state.changed.values()];
      state.changed.clear();
      return taken;
    },
    removeBreakpoint: (environmentId, breakpointId) => {
      removeBreakpoint(state, environmentId, breakpointId);
    },
    forgetOffline: (environmentId, onlineIds) => {
      forgetOffline(state, environmentId, onlineIds);
    },
  };
};
